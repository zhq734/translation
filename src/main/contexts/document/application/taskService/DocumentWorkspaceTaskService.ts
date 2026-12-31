import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { readFile, stat } from 'node:fs/promises'
import {
  DOCUMENT_MAX_FILE_BYTES,
  DOCUMENT_ZIP_TAIL_BYTES,
  getDocumentZipCentralDirectoryRange,
  validateDocumentFile
} from '../../../../../shared/contexts/document/domain/documentFormat.ts'
import {
  calculateDocumentTaskProgress,
  createDocumentTaskState,
  requestDocumentTaskCancellation,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type { DocumentAsset, DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  collectRetryableDocumentTargetIds,
  selectDocumentWorkspaceSnapshot,
  type DocumentCompletionReport
} from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import type {
  DocumentAssetResult,
  DocumentExportRequest,
  DocumentExportResult,
  DocumentRunRequest,
  DocumentRunResult,
  DocumentSourceResult,
  DocumentWorkspaceSnapshot
} from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
import { findDocumentTarget, parseDocumentTargetId } from '../../../../../shared/contexts/document/domain/documentTargetLocator.ts'
import { decodeDocumentText, type DocumentParseInput } from '../../infrastructure/documentParserShared.ts'
import { sanitizeHtmlPreview } from '../../../../documentTextParser.ts'
import {
  normalizePackagePath,
  readPackageBytes,
  loadSafeDocumentPackage
} from '../../infrastructure/documentPackageShared.ts'
import {
  DOCUMENT_HEAD_BYTES,
  hashBytes,
  isTerminalDocumentTaskStatus,
  type ActiveDocumentJob,
  type DocumentCompletionHistoryEntry,
  type DocumentWorkspaceTaskServiceDependencies
} from './types.ts'
import { exportDocumentWorkspacePdf } from './pdfExport.ts'
import {
  processDocumentWorkspaceJob,
  retryDocumentWorkspaceJob,
  type DocumentWorkspaceTaskRunnerContext
} from './runner.ts'

/**
 * 文档工作台任务服务，负责把文件校验、解析、OCR、翻译、进度和导出串成受控链路。
 * @author zhenghq
 */
export class DocumentWorkspaceTaskService {
  private readonly dependencies: DocumentWorkspaceTaskServiceDependencies
  private active: ActiveDocumentJob | null = null
  private highestGeneration = 0
  private starting = false
  private disposed = false
  /** 当前 Renderer 已创建但尚未返回 jobId 的启动请求，用于去重重复点击。 */
  private pendingGeneration: number | null = null

  /**
   * 创建任务服务。
   * @param dependencies 主进程能力与界面事件依赖。
   * @author zhenghq
   */
  constructor(dependencies: DocumentWorkspaceTaskServiceDependencies) {
    this.dependencies = dependencies
  }

  /**
   * 接受一个已批准文件的翻译任务并立即返回，后续通过事件推送进度。
   * @param request 文档运行请求。
   * @param onAccepted 任务生成 jobId 后的同步登记回调；必须先于任何进度事件执行。
   * @returns 接受结果或稳定拒绝分类。
   * @author zhenghq
   */
  async run(
    request: DocumentRunRequest,
    onAccepted?: (jobId: string) => void
  ): Promise<DocumentRunResult> {
    if (this.disposed) return { accepted: false, code: 'service-disposed' }
    if (!request || typeof request.path !== 'string' || !request.path.trim() ||
      !Number.isInteger(request.generation) || request.generation < 1) {
      return { accepted: false, code: 'invalid-request' }
    }
    if (!this.dependencies.isApprovedPath(request.path)) {
      return { accepted: false, code: 'path-not-approved' }
    }
    // 启动中的首个请求尚未完成文件读取，此时 highestGeneration 仍为旧值；
    // 同代际重复请求必须先识别为 busy，避免误返回可重试的代际冲突。
    if (request.generation <= this.highestGeneration &&
      !(this.starting && this.pendingGeneration === request.generation)) {
      return {
        accepted: false,
        code: 'generation-conflict',
        suggestedGeneration: this.highestGeneration + 1
      }
    }
    // Renderer 在 runDocument 返回 jobId 前无法区分自身重复启动；
    // 同一代际的重复请求只保留首个，避免同一文件被并发解析和翻译。
    if (this.starting && this.pendingGeneration === request.generation) {
      return { accepted: false, code: 'busy' }
    }
    if (this.starting || (this.active && !this.active.settled)) {
      return { accepted: false, code: 'busy' }
    }

    this.starting = true
    this.pendingGeneration = request.generation
    try {
      const maxFileBytes = this.dependencies.maxFileBytes?.() ?? DOCUMENT_MAX_FILE_BYTES
      let fileStat: Awaited<ReturnType<typeof stat>>
      try {
        fileStat = await stat(request.path)
      } catch {
        return { accepted: false, code: 'unreadable' }
      }
      if (!fileStat.isFile()) return { accepted: false, code: 'unreadable' }
      if (fileStat.size === 0) return { accepted: false, code: 'empty-file' }
      if (fileStat.size > maxFileBytes) return { accepted: false, code: 'too-large' }

      let bytes: Uint8Array
      try {
        bytes = new Uint8Array(await readFile(request.path))
      } catch {
        return { accepted: false, code: 'unreadable' }
      }
      if (bytes.byteLength !== fileStat.size) return { accepted: false, code: 'file-changed' }
      const tail = bytes.subarray(Math.max(0, bytes.byteLength - DOCUMENT_ZIP_TAIL_BYTES))
      const zipRange = getDocumentZipCentralDirectoryRange(tail, bytes.byteLength)
      const zipDirectory = zipRange
        ? bytes.subarray(zipRange.start, zipRange.end)
        : undefined
      const validation = validateDocumentFile({
        fileName: basename(request.path),
        size: bytes.byteLength,
        head: bytes.subarray(0, Math.min(bytes.byteLength, DOCUMENT_HEAD_BYTES)),
        tail,
        ...(zipDirectory ? { zipDirectory } : {}),
        readable: true,
        maxBytes: maxFileBytes
      })
      if (!validation.ok) return { accepted: false, code: validation.code }

      const jobId = randomUUID()
      const input: DocumentParseInput = {
        path: request.path,
        fileName: basename(request.path),
        format: validation.format,
        sha256: hashBytes(bytes),
        bytes
      }
      const job: ActiveDocumentJob = {
        jobId,
        generation: request.generation,
        request: { ...request },
        controller: new AbortController(),
        input,
        task: createDocumentTaskState(jobId, request.generation),
        failedTargetIds: [],
        retryableTargetIds: [],
        cacheHitTargetIds: [],
        preserveTranslationOnFailure: false,
        assetBytes: new Map(),
        cancelled: false,
        settled: false,
        historySaved: false,
        exportPercent: 0,
        exportCompletedPages: 0
      }
      this.highestGeneration = request.generation
      this.active = job
      // Renderer 收到首条含资源声明的进度后会立即请求资源，登记必须先于事件发送。
      onAccepted?.(jobId)
      this.emitProgress(job, job.task)
      void this.process(job)
      return { accepted: true, jobId }
    } finally {
      this.starting = false
      this.pendingGeneration = null
    }
  }

  /**
   * 请求取消当前任务；只有任务标识和代际同时匹配时才生效。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @returns 是否实际发出了取消请求。
   * @author zhenghq
   */
  cancel(jobId: string, generation: number): boolean {
    const job = this.active
    if (!job || job.jobId !== jobId || job.generation !== generation || job.settled) return false
    job.cancelled = true
    job.task = requestDocumentTaskCancellation(job.task)
    job.controller.abort()
    this.emitCompleted(job, job.task)
    return true
  }

  /**
   * 切换已结算任务的 OCR 原文/译文模式，并复用已解析和已识别的源模型。
   * @param jobId 当前任务标识。
   * @param generation 当前任务代际。
   * @param nextGeneration 切换后的新代际。
   * @param mode 目标运行模式。
   * @returns 是否接受切换以及稳定拒绝分类。
   * @author zhenghq
   */
  switchMode(
    jobId: string,
    generation: number,
    nextGeneration: number,
    mode: DocumentRunRequest['mode']
  ): DocumentRunResult {
    const job = this.active
    if (this.disposed) return { accepted: false, code: 'service-disposed' }
    if (!job || job.jobId !== jobId || job.generation !== generation) {
      return { accepted: false, code: 'not-ready' }
    }
    if (mode !== 'translation' && mode !== 'ocr') {
      return { accepted: false, code: 'invalid-request' }
    }
    if (!Number.isSafeInteger(nextGeneration) || nextGeneration <= this.highestGeneration) {
      return {
        accepted: false,
        code: 'generation-conflict',
        suggestedGeneration: Math.max(job.generation, this.highestGeneration) + 1
      }
    }
    if (!job.settled || this.starting || isTerminalDocumentTaskStatus(job.task.status) === false ||
      !job.source || !job.languageResolution) {
      return { accepted: false, code: 'not-ready' }
    }
    if ((job.request.mode ?? 'translation') === mode) {
      return { accepted: false, code: 'invalid-request' }
    }

    job.generation = nextGeneration
    job.request = { ...job.request, generation: nextGeneration, mode }
    job.controller = new AbortController()
    job.task = createDocumentTaskState(job.jobId, nextGeneration)
    job.failedTargetIds = []
    job.retryableTargetIds = []
    job.cacheHitTargetIds = []
    job.completionReport = undefined
    job.cancelled = false
    job.settled = false
    job.lastSnapshot = undefined
    job.historySaved = false
    job.lastExportPath = undefined
    job.exportPercent = 0
    job.exportCompletedPages = 0
    this.highestGeneration = nextGeneration
    const reusedSource = job.source
    void this.process(job, reusedSource)
    return { accepted: true, jobId: job.jobId }
  }

  /**
   * 使用新的代际重新翻译当前任务中失败的目标，不重新解析文档或执行 OCR。
   * @param generation Renderer 生成的新任务代际。
   * @returns 是否接受重试以及稳定拒绝分类。
   * @author zhenghq
   */
  retryFailed(generation: number): DocumentRunResult {
    const job = this.active
    const retryableTargetIds = this.resolveRetryableTargetIds(job)
    return this.startRetry(generation, retryableTargetIds)
  }

  /**
   * 仅重试当前完成报告中的一个可重试目标，不重新解析文档或执行 OCR。
   * @param generation Renderer 生成的新任务代际。
   * @param targetId 当前完成报告中的稳定目标标识。
   * @returns 是否接受重试以及稳定拒绝分类。
   * @author zhenghq
   */
  retryFailedTarget(generation: number, targetId: string): DocumentRunResult {
    const job = this.active
    if (typeof targetId !== 'string' || targetId.trim().length === 0 || targetId.length > 512 ||
      parseDocumentTargetId(targetId) === null) {
      return { accepted: false, code: 'invalid-target' }
    }
    if (!job?.completionReport) {
      return { accepted: false, code: 'not-ready' }
    }
    const retryableTargetIds = this.resolveRetryableTargetIds(job)
    if (!retryableTargetIds.includes(targetId)) {
      return { accepted: false, code: 'not-retryable-target' }
    }
    return this.startRetry(generation, [targetId])
  }

  /**
   * 强制重译当前文档中的任意成功目标，绕过缓存且失败时保留旧译文。
   * @param generation Renderer 生成的新任务代际。
   * @param targetId 当前文档中的稳定目标标识。
   * @returns 是否接受重译以及稳定拒绝分类。
   * @author zhenghq
   */
  retranslateTarget(generation: number, targetId: string): DocumentRunResult {
    const job = this.active
    if (typeof targetId !== 'string' || targetId.trim().length === 0 || targetId.length > 512 ||
      parseDocumentTargetId(targetId) === null) {
      return { accepted: false, code: 'invalid-target' }
    }
    if (!job?.source || !job.translation || !job.completionReport) {
      return { accepted: false, code: 'not-ready' }
    }
    if (!findDocumentTarget(job.source, targetId)) {
      return { accepted: false, code: 'invalid-target' }
    }
    return this.startRetry(generation, [targetId], {
      allowCompleted: true,
      bypassCache: true,
      preserveTranslationOnFailure: true
    })
  }

  /**
   * 校验任务终态与新代际后，启动指定目标集合的重试。
   * @param generation Renderer 生成的新任务代际。
   * @param targetIds 本轮允许请求的稳定目标标识。
   * @returns 是否接受重试以及稳定拒绝分类。
   * @author zhenghq
   */
  private startRetry(
    generation: number,
    targetIds: readonly string[],
    options: {
      allowCompleted?: boolean
      bypassCache?: boolean
      preserveTranslationOnFailure?: boolean
    } = {}
  ): DocumentRunResult {
    const job = this.active
    if (this.disposed) return { accepted: false, code: 'service-disposed' }
    if ((job?.request.mode ?? 'translation') === 'ocr') {
      return { accepted: false, code: 'no-retryable-failures' }
    }
    if (!Number.isInteger(generation) || generation < 1) {
      return { accepted: false, code: 'invalid-request' }
    }
    if (generation <= this.highestGeneration) {
      return {
        accepted: false,
        code: 'generation-conflict',
        suggestedGeneration: this.highestGeneration + 1
      }
    }
    const retryableTargetIds = [...new Set(targetIds)]
    const completionStatus = this.resolveCompletionStatus(job)
    const retryableTerminal = completionStatus
      ? completionStatus === 'partial' || completionStatus === 'failed'
      : job?.task.status === 'partial' ||
        (job?.task.status === 'failed' && retryableTargetIds.length > 0)
    const forceRetranslate = options.allowCompleted === true &&
      completionStatus === 'completed' && retryableTargetIds.length > 0
    if (this.starting || !job || !job.settled || (!retryableTerminal && !forceRetranslate)) {
      return { accepted: false, code: 'not-ready' }
    }
    if (!job.source || !job.translation || !job.languageResolution ||
      retryableTargetIds.length === 0) {
      return { accepted: false, code: 'no-retryable-failures' }
    }

    job.generation = generation
    job.task = {
      ...createDocumentTaskState(job.jobId, generation),
      phase: 'translate',
      status: 'translating',
      progress: { completed: 0, total: retryableTargetIds.length }
    }
    // 新代际必须丢弃上一代际的可重试集合；否则即使本轮全部成功，快照仍会
    // 暴露旧的 retryableFailedBlocks，导致 completed 被界面误判为仍有失败块。
    job.retryableTargetIds = []
    job.completionReport = undefined
    job.preserveTranslationOnFailure = options.preserveTranslationOnFailure === true
    if (options.bypassCache === true) {
      job.request = { ...job.request, bypassCache: true }
    }
    // 新代际允许重新进入运行态；旧终态快照只用于拒绝旧事件，不能阻止本次重试。
    job.lastSnapshot = undefined
    job.historySaved = false
    job.controller = new AbortController()
    job.cancelled = false
    job.settled = false
    this.highestGeneration = generation
    this.emitProgress(job, job.task)
    void this.retry(job, retryableTargetIds)
    return { accepted: true, jobId: job.jobId }
  }

  /**
   * 读取当前任务最近一次终态的完成报告快照。
   * @returns 单条历史快照；尚无完成报告时返回空数组。
   * @author zhenghq
   */
  getHistory(): DocumentCompletionHistoryEntry[] {
    const job = this.active
    if (!job?.completionReport) return []
    return [{
      jobId: job.jobId,
      generation: job.generation,
      completionReport: job.completionReport
    }]
  }

  /**
   * 读取当前任务模型中的图片资源；只允许已解析资源标识。
   * @param assetId 资源标识。
   * @returns 受控资源读取结果。
   * @author zhenghq
   */
  async getAsset(assetId: string): Promise<DocumentAssetResult> {
    const job = this.active
    if (this.disposed || !job || typeof assetId !== 'string' || !assetId || assetId.includes('/') || assetId.includes('\\') || assetId.includes('..')) {
      return { ok: false, code: 'asset-not-found' }
    }
    const asset = job.source?.assets.find((candidate) => candidate.assetId === assetId) ??
      job.translation?.assets.find((candidate) => candidate.assetId === assetId)
    if (!asset) return { ok: false, code: 'asset-not-found' }
    try {
      const bytes = await this.loadAsset(job, asset)
      if (!bytes) return { ok: false, code: 'asset-not-found' }
      return { ok: true, mimeType: asset.mimeType, bytes }
    } catch {
      return { ok: false, code: 'asset-unavailable' }
    }
  }

  /**
   * 读取当前活动 PDF 的原始字节，或返回 HTML 的受控净化预览。
   * HTML 不返回原始脚本与远程资源，也不暴露本地路径；其他格式返回 source-not-found。
   * @returns 受控源文件读取结果。
   * @author zhenghq
   */
  getSource(): DocumentSourceResult {
    const job = this.active
    if (this.disposed || !job) return { ok: false, code: 'source-not-found' }
    if (job.input.format === 'html') {
      if (!job.sanitizedHtmlSource) {
        const sanitized = sanitizeHtmlPreview(decodeDocumentText(job.input.bytes)).html
        job.sanitizedHtmlSource = new TextEncoder().encode(sanitized)
      }
      return {
        ok: true,
        mimeType: 'text/html; charset=utf-8',
        bytes: new Uint8Array(job.sanitizedHtmlSource)
      }
    }
    if (job.input.format !== 'pdf') return { ok: false, code: 'source-not-found' }
    return {
      ok: true,
      mimeType: 'application/pdf',
      bytes: new Uint8Array(job.input.bytes)
    }
  }

  /**
   * 校验任务终态、代际和显式导出模式后，将当前译文或 OCR 原文模型导出为 PDF。
   * @param request 当前任务标识、代际、完整/部分导出模式及透明文字层选项。
   * @returns 保存、取消或拒绝结果。
   * @author zhenghq
   */
  async exportPdf(request: DocumentExportRequest): Promise<DocumentExportResult> {
    return exportDocumentWorkspacePdf({
      isDisposed: () => this.disposed,
      getActiveJob: () => this.active,
      dependencies: this.dependencies,
      loadAsset: (job, asset) => this.loadAsset(job, asset)
    }, request)
  }

  /**
   * 取消当前任务正在执行的 PDF 导出；任务终态本身保持不变。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @returns 是否找到并中止了正在执行的导出。
   * @author zhenghq
   */
  cancelExport(jobId: string, generation: number): boolean {
    const job = this.active
    if (!job || job.jobId !== jobId || job.generation !== generation || !job.exportController) {
      return false
    }
    job.exportController.abort()
    return true
  }

  /**
   * 打开当前任务本会话最近一次成功导出文件所在目录。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @returns 是否成功调用系统文件管理器。
   * @author zhenghq
   */
  async openExportFolder(jobId: string, generation: number): Promise<boolean> {
    const job = this.active
    if (!job || job.jobId !== jobId || job.generation !== generation ||
      !job.lastExportPath || !this.dependencies.openExportFolder) return false
    try {
      await this.dependencies.openExportFolder(job.lastExportPath)
      return true
    } catch {
      return false
    }
  }

  /**
   * 打开本任务指定成功导出文件所在目录。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param filePath 主进程曾成功导出的文件路径。
   * @returns 路径属于当前任务本次代际且文件管理器调用成功时返回 true。
   * @author zhenghq
   */
  async openExportFolderPath(
    jobId: string,
    generation: number,
    filePath: string
  ): Promise<boolean> {
    const job = this.active
    if (!job || job.jobId !== jobId || job.generation !== generation ||
      job.lastExportPath !== filePath || !this.dependencies.openExportFolder) return false
    try {
      await this.dependencies.openExportFolder(filePath)
      return true
    } catch {
      return false
    }
  }

  /**
   * 释放当前任务并取消所有仍在运行的工作。
   * @returns 无返回值。
   * @author zhenghq
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    const job = this.active
    this.active = null
    if (job) {
      job.cancelled = true
      job.controller.abort()
      this.releaseJob(job)
    }
  }

  /**
   * 清空任务持有的模型、源文件、资源和快照引用，帮助关闭窗口后及时释放内存。
   * @param job 待释放任务。
   * @returns 无返回值。
   * @author zhenghq
   */
  private releaseJob(job: ActiveDocumentJob): void {
    job.source = undefined
    job.translation = undefined
    job.input.bytes = new Uint8Array(0)
    job.assetBytes.clear()
    job.sanitizedHtmlSource = undefined
    job.lastSnapshot = undefined
    job.completionReport = undefined
    job.failedTargetIds = []
    job.retryableTargetIds = []
  }

  /**
   * 执行解析、OCR、翻译和版面合成。
   * @param job 当前任务。
   * @param reusedSource 复用的已解析源模型。
   * @returns 无返回值。
   * @author zhenghq
   */
  private process(job: ActiveDocumentJob, reusedSource?: DocumentModel): Promise<void> {
    return processDocumentWorkspaceJob(this.runnerContext(), job, reusedSource)
  }

  /**
   * 构造任务运行流程所需的内部上下文。
   * @returns 任务流程上下文。
   * @author zhenghq
   */
  private runnerContext(): DocumentWorkspaceTaskRunnerContext {
    return {
      dependencies: this.dependencies,
      loadAsset: (job, asset) => this.loadAsset(job, asset),
      emitProgress: (job, task) => this.emitProgress(job, task),
      emitTranslationUpdates: (job, previous, current, completed, total) =>
        this.emitTranslationUpdates(job, previous, current, completed, total),
      emitCompleted: (job, task) => this.emitCompleted(job, task)
    }
  }

  /**
   * 执行失败目标重试，并在完成后推送同一任务的新代际终态。
   * @param job 当前任务。
   * @param retryableTargetIds 本代际需要重试的目标快照。
   * @returns 无返回值。
   * @author zhenghq
   */
  private retry(job: ActiveDocumentJob, retryableTargetIds: readonly string[]): Promise<void> {
    return retryDocumentWorkspaceJob(this.runnerContext(), job, retryableTargetIds)
  }

  /**
   * 读取资源字节，优先使用任务缓存，再读取受控包内路径。
   * @param job 当前任务。
   * @param asset 资源模型。
   * @returns 资源字节或 null。
   * @author zhenghq
   */
  private async loadAsset(job: ActiveDocumentJob, asset: DocumentAsset): Promise<Uint8Array | null> {
    const cached = job.assetBytes.get(asset.assetId)
    if (cached) return cached
    if (this.dependencies.loadAssetBytes) {
      const loaded = await this.dependencies.loadAssetBytes(asset, job.input)
      if (loaded) {
        job.assetBytes.set(asset.assetId, loaded)
        return loaded
      }
    }
    if (!asset.storageKey || (job.input.format !== 'docx' && job.input.format !== 'epub')) return null
    const storageKey = normalizePackagePath(asset.storageKey)
    if (!storageKey) return null
    const packageInfo = await loadSafeDocumentPackage(job.input)
    const bytes = await readPackageBytes(packageInfo, storageKey)
    if (bytes) job.assetBytes.set(asset.assetId, bytes)
    return bytes
  }

  /**
   * 构造带源文档与译文的界面快照。
   * @param job 当前任务。
   * @param task 当前任务状态。
   * @returns 可安全发送给 Renderer 的快照。
   * @author zhenghq
   */
  private snapshot(job: ActiveDocumentJob, task: DocumentTaskState): DocumentWorkspaceSnapshot {
    const retryableTargetIds = this.resolveRetryableTargetIds(job)
    const completionReport = this.resolveCompletionReport(job)
    // 完成报告描述的是目标级终态；快照必须同步校正阶段、计数和失败数，
    // 否则迟到的运行态任务状态会让界面停留在 80% 或误判导出条件。
    const effectiveTask = completionReport
      ? {
          ...task,
          status: completionReport.status,
          phase: 'export' as const,
          progress: {
            completed: completionReport.translated + completionReport.unchanged,
            total: completionReport.total
          },
          phaseCompleted: true,
          failedBlocks: completionReport.failed
        }
      : task
    return {
      jobId: job.jobId,
      generation: job.generation,
      runMode: job.request.mode ?? 'translation',
      task: { ...effectiveTask, progress: { ...effectiveTask.progress } },
      percent: calculateDocumentTaskProgress(effectiveTask),
      ...(job.source ? { source: job.source } : {}),
      ...(job.translation ? { translation: job.translation } : {}),
      ...(job.languageResolution ? {
        sourcePreference: job.languageResolution.sourcePreference,
        targetPreference: job.languageResolution.targetPreference,
        languagePair: job.languageResolution.languagePair
      } : {}),
      ...(job.completionReport ? { completionReport: job.completionReport } : {}),
      ...(job.cacheHitTargetIds.length > 0
        ? { cacheHitTargetIds: [...job.cacheHitTargetIds] }
        : {}),
      ...(retryableTargetIds.length > 0
        ? { retryableFailedBlocks: retryableTargetIds.length }
        : {}),
      ...(effectiveTask.errorCode ? { errorCode: effectiveTask.errorCode } : {})
    }
  }

  /**
   * 读取与当前任务标识和代际严格匹配的完成报告状态。
   * @param job 当前任务；尚未创建时省略。
   * @returns 同代际完成报告状态；没有有效报告时返回 undefined。
   * @author zhenghq
   */
  private resolveCompletionStatus(
    job: ActiveDocumentJob | null | undefined
  ): DocumentCompletionReport['status'] | undefined {
    return this.resolveCompletionReport(job)?.status
  }

  /**
   * 读取与当前任务标识和代际严格匹配的完成报告。
   * @param job 当前任务；尚未创建时省略。
   * @returns 同代际完成报告；没有有效报告时返回 undefined。
   * @author zhenghq
   */
  private resolveCompletionReport(
    job: ActiveDocumentJob | null | undefined
  ): DocumentCompletionReport | undefined {
    const report = job?.completionReport
    if (!job || !report || report.jobId !== job.jobId || report.generation !== job.generation) {
      return undefined
    }
    return report
  }

  /**
   * 解析当前任务需要重试的目标；完整完成报告优先，旧版冗余数组仅作兼容兜底。
   * @param job 当前任务；尚未创建时省略。
   * @returns 去重且保持稳定顺序的可重试目标标识。
   * @author zhenghq
   */
  private resolveRetryableTargetIds(job: ActiveDocumentJob | null | undefined): string[] {
    if (!job) return []
    const fromReport = collectRetryableDocumentTargetIds(job.completionReport)
    const candidates = fromReport.length > 0 ? fromReport : job.retryableTargetIds
    return [...new Set(candidates)]
  }

  /**
   * 推送运行中进度。
   * @param job 当前任务。
   * @param task 当前状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  private emitProgress(job: ActiveDocumentJob, task: DocumentTaskState): void {
    if (this.disposed || this.active !== job) return
    const incoming = this.snapshot(job, task)
    const accepted = job.lastSnapshot
      ? selectDocumentWorkspaceSnapshot(job.lastSnapshot, incoming)
      : incoming
    if (accepted === job.lastSnapshot) return
    job.lastSnapshot = accepted
    this.dependencies.sendProgress(accepted)
  }

  /**
   * 比较前后两份译文快照并推送发生变化的顶层区块。
   * 仅发送当前未取消、未终结任务的区块，避免迟到结果覆盖新任务或终态。
   * @param job 当前任务。
   * @param previous 上一次已推送的译文快照。
   * @param current 当前最新译文快照。
   * @param completed 当前翻译阶段已完成目标数。
   * @param total 当前翻译阶段目标总数。
   * @returns 无返回值。
   * @author zhenghq
   */
  private emitTranslationUpdates(
    job: ActiveDocumentJob,
    previous: DocumentModel,
    current: DocumentModel,
    completed: number,
    total: number
  ): void {
    if (!this.dependencies.sendTranslationUpdate || job.cancelled || job.settled ||
      job.controller.signal.aborted || this.active !== job) {
      return
    }
    const previousPages = new Map(previous.pages.map((page) => [page.pageId, page]))
    for (const page of current.pages) {
      const previousPage = previousPages.get(page.pageId)
      if (!previousPage) continue
      const previousBlocks = new Map(previousPage.blocks.map((block) => [block.blockId, block]))
      for (const block of page.blocks) {
        const previousBlock = previousBlocks.get(block.blockId)
        if (!previousBlock || JSON.stringify(previousBlock) === JSON.stringify(block)) continue
        this.dependencies.sendTranslationUpdate({
          jobId: job.jobId,
          generation: job.generation,
          pageId: page.pageId,
          blockId: block.blockId,
          block,
          completed,
          total: Math.max(1, total)
        })
      }
    }
  }

  /**
   * 推送终态事件；同一任务只发送一次。
   * @param job 当前任务。
   * @param task 当前状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  private emitCompleted(job: ActiveDocumentJob, task: DocumentTaskState): void {
    if (this.disposed || this.active !== job || job.settled) return
    job.settled = true
    job.task = task
    const incoming = this.snapshot(job, task)
    this.saveHistory(job, incoming)
    const accepted = job.lastSnapshot
      ? selectDocumentWorkspaceSnapshot(job.lastSnapshot, incoming)
      : incoming
    if (accepted === job.lastSnapshot) return
    job.lastSnapshot = accepted
    this.dependencies.sendCompleted(accepted)
  }

  /**
   * 保存完成或部分完成任务的完整历史快照。
   * 保存必须在终态快照去重返回前发起，且每个任务代际最多尝试一次。
   * @param job 当前任务。
   * @param snapshot 当前终态快照。
   * @returns 无返回值。
   * @author zhenghq
   */
  private saveHistory(job: ActiveDocumentJob, snapshot: DocumentWorkspaceSnapshot): void {
    if (job.historySaved || !this.dependencies.saveHistory ||
      (snapshot.task.status !== 'completed' && snapshot.task.status !== 'partial') ||
      !snapshot.source || !snapshot.translation || !snapshot.languagePair) {
      return
    }
    job.historySaved = true
    void this.dependencies.saveHistory(snapshot).catch(() => undefined)
  }
}
