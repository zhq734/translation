/**
 * 文档 worker 生产执行器，缓存解析与 OCR 结果并完成翻译和导出。
 * @author zhenghq
 */
import { basename } from 'node:path'
import { createHash } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import {
  DOCUMENT_MAX_FILE_BYTES,
  DOCUMENT_ZIP_TAIL_BYTES,
  getDocumentZipCentralDirectoryRange,
  validateDocumentFile
} from '../../../../../shared/contexts/document/domain/documentFormat.ts'
import {
  createDocumentWorkerExportProgressMessage,
  createDocumentWorkerProgressMessage,
  createDocumentWorkerResultMessage,
  createDocumentWorkerTranslationSnapshotMessage,
  createDocumentWorkerTranslationUpdateMessage,
  resolveDocumentWorkerErrorCode,
  type DocumentWorkerExportPayload,
  type DocumentWorkerRequestMessage,
  type DocumentWorkerResponseMessage
} from '../../../../../shared/documentWorkerProtocol.ts'
import {
  calculateDocumentTaskProgress,
  createDocumentTaskState,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask.ts'
import {
  collectRetryableDocumentTargetIds,
  validateDocumentCompletionReport
} from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import type { DocumentCompletionReport } from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import type { DocumentLanguageResolution } from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import { buildPartialExportDocument } from '../../../../../shared/contexts/document/domain/documentPartialExport.ts'
import { applyDocumentManualTranslationEdits } from '../../../../../shared/contexts/document/domain/documentManualTranslationEdits.ts'
import type { DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentRunRequest } from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
import type { DocumentParseInput } from '../../infrastructure/documentParserShared.ts'
import {
  retryFailedDocumentTranslationPipeline,
  runDocumentTranslationPipeline,
  type DocumentPipelineResult
} from '../../../../documentTranslationPipeline.ts'
import type { DocumentWorkerExecutor } from './documentWorkerHost.ts'
import type { DocumentWorkerProductionDependencies } from './documentWorkerProductionDependencies.ts'

interface CachedWorkerJob {
  /** 任务标识。 */
  jobId: string
  /** 最近一次已接受的代际。 */
  generation: number
  /** 原始运行请求，保留语言偏好。 */
  request: DocumentRunRequest
  /** 解析输入。 */
  input: DocumentParseInput
  /** 解析后的源文档。 */
  source: DocumentModel
  /** 当前译文模型。 */
  translation: DocumentModel
  /** 冻结的语言方向。 */
  languageResolution: DocumentLanguageResolution
  /** 最近一次完成报告。 */
  completionReport: DocumentCompletionReport
  /** 最近一次流水线终态，用于计算与阶段一致的最终百分比。 */
  task: DocumentTaskState
  /** 可重试目标集合。 */
  retryableTargetIds: string[]
  /** 资源字节缓存。 */
  assetBytes: Map<string, Uint8Array>
}

/** worker 内正在执行任务的资源登记，使翻译阶段可提前读取已声明图片。 */
interface RunningWorkerJob {
  /** 当前运行代际。 */
  generation: number
  /** 解析完成后的源文档；解析完成前为 null。 */
  source: DocumentModel | null
  /** 运行期已登记的资源字节。 */
  assetBytes: Map<string, Uint8Array>
}

/** 导出授权错误，携带稳定错误分类。 */
class DocumentWorkerExportError extends Error {
  /**
   * 创建导出授权错误。
   * @param code 稳定错误分类。
   * @author zhenghq
   */
  constructor(readonly code: string) {
    super(code)
    this.name = 'DocumentWorkerExportError'
  }
}

/**
 * 将错误映射为 worker 可回送的稳定分类。
 * @param error 捕获的异常。
 * @param fallback 未识别时的分类。
 * @returns 稳定错误分类。
 * @author zhenghq
 */
function resolveProductionErrorCode(error: unknown, fallback: string): string {
  if (error instanceof DocumentWorkerExportError) return error.code
  if (error && typeof error === 'object' && 'code' in error && typeof error.code === 'string') {
    return error.code
  }
  return resolveDocumentWorkerErrorCode(error) === 'worker-failed'
    ? fallback
    : resolveDocumentWorkerErrorCode(error)
}

/**
 * 读取并校验 worker 请求中的本地文件，生成与主进程一致的安全解析输入。
 * @param request 已通过消息校验的运行请求。
 * @param signal 取消信号。
 * @param maxBytesInput 当前设置允许的最大文件字节数；未提供时使用共享默认上限。
 * @returns 文档解析输入。
 * @author zhenghq
 */
async function loadWorkerInput(
  request: DocumentRunRequest,
  signal: AbortSignal,
  maxBytesInput?: number
): Promise<DocumentParseInput> {
  if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
  const fileStat = await stat(request.path)
  if (!fileStat.isFile() || fileStat.size === 0) throw Object.assign(new Error('invalid-file'), { code: 'invalid-file' })
  const maxBytes = maxBytesInput ?? DOCUMENT_MAX_FILE_BYTES
  if (fileStat.size > maxBytes) throw Object.assign(new Error('too-large'), { code: 'too-large' })
  const bytes = new Uint8Array(await readFile(request.path))
  if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
  if (bytes.byteLength !== fileStat.size) throw Object.assign(new Error('file-changed'), { code: 'file-changed' })
  const tail = bytes.subarray(Math.max(0, bytes.byteLength - DOCUMENT_ZIP_TAIL_BYTES))
  const zipRange = getDocumentZipCentralDirectoryRange(tail, bytes.byteLength)
  const zipDirectory = zipRange ? bytes.subarray(zipRange.start, zipRange.end) : undefined
  const validation = validateDocumentFile({
    fileName: basename(request.path),
    size: bytes.byteLength,
    head: bytes.subarray(0, Math.min(bytes.byteLength, 8192)),
    tail,
    ...(zipDirectory ? { zipDirectory } : {}),
    maxBytes,
    readable: true
  })
  if (!validation.ok) throw Object.assign(new Error(validation.code), { code: validation.code })
  return {
    path: request.path,
    fileName: basename(request.path),
    format: validation.format,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    bytes
  }
}

/**
 * 创建生产文档 worker 执行器，缓存解析与 OCR 结果并在 worker 内完成翻译和导出。
 * @param dependencies 解析、OCR、翻译、字体与 PDF 导出能力。
 * @returns 可交给 DocumentWorkerHost 的执行器。
 * @author zhenghq
 */
export function createDocumentWorkerExecutor(
  dependencies: DocumentWorkerProductionDependencies
): DocumentWorkerExecutor {
  const jobs = new Map<string, CachedWorkerJob>()
  const runningJobs = new Map<string, RunningWorkerJob>()
  const modelFingerprint = dependencies.getModelFingerprint?.() ?? 'document-translation-model'

  /**
   * 比较前后两份译文快照并发送发生变化的顶层区块。
   * 流水线原位替换页面区块树，发送完整区块可同时覆盖表格和图片 OCR 区域，
   * 又不会重复传输未变化的页面与资源。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param previous 上一次已发送的译文快照。
   * @param current 当前最新译文快照。
   * @param completed 当前阶段已完成目标数。
   * @param total 当前阶段目标总数。
   * @param emit 响应发送函数。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishTranslationDelta = (
    jobId: string,
    generation: number,
    previous: DocumentModel,
    current: DocumentModel,
    completed: number,
    total: number,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): void => {
    const previousPages = new Map(previous.pages.map((page) => [page.pageId, page]))
    for (const page of current.pages) {
      const previousPage = previousPages.get(page.pageId)
      if (!previousPage) continue
      const previousBlocks = new Map(previousPage.blocks.map((block) => [block.blockId, block]))
      for (const block of page.blocks) {
        const previousBlock = previousBlocks.get(block.blockId)
        if (!previousBlock || JSON.stringify(previousBlock) === JSON.stringify(block)) continue
        emit(createDocumentWorkerTranslationUpdateMessage(jobId, generation, {
          pageId: page.pageId,
          blockId: block.blockId,
          block,
          completed,
          total
        }))
      }
    }
  }

  /**
   * 发布首次翻译骨架；后续变化只发送顶层区块增量。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param source 已完成解析与 OCR 的源文档。
   * @param translation 翻译开始时的完整译文骨架。
   * @param languageResolution 本任务冻结的语言方向。
   * @param completed 当前翻译阶段已完成目标数。
   * @param total 当前翻译阶段目标总数。
   * @param emit 响应发送函数。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishTranslationSnapshot = (
    jobId: string,
    generation: number,
    source: DocumentModel,
    translation: DocumentModel,
    languageResolution: DocumentLanguageResolution,
    completed: number,
    total: number,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): void => {
    emit(createDocumentWorkerTranslationSnapshotMessage(jobId, generation, {
      source,
      translation,
      languageResolution,
      completed,
      total
    }))
  }

  /**
   * 将流水线结果转换为缓存快照。
   * @param job 当前缓存任务。
   * @param result 流水线结果。
   * @returns 无返回值。
   * @author zhenghq
   */
  const commitResult = (job: CachedWorkerJob, result: DocumentPipelineResult): void => {
    job.generation = result.task.generation
    job.task = result.task
    job.source = result.source
    job.translation = result.translation
    job.languageResolution = result.languageResolution ?? job.languageResolution
    if (result.completionReport) job.completionReport = result.completionReport
    job.retryableTargetIds = result.retryableTargetIds ??
      collectRetryableDocumentTargetIds(job.completionReport)
  }

  /**
   * 构造成功终态载荷。
   * @param job 当前任务。
   * @returns 可安全发送的终态载荷。
   * @author zhenghq
   */
  const resultPayload = (job: CachedWorkerJob): {
    status: 'completed' | 'partial' | 'failed'
    percent: number
    errorCode?: string
    source: DocumentModel
    translation: DocumentModel
    languageResolution: DocumentLanguageResolution
    completionReport: DocumentCompletionReport
    retryableTargetIds: string[]
    runMode: 'translation' | 'ocr'
  } => ({
    status: job.completionReport.status === 'completed'
      ? 'completed'
      : job.completionReport.status === 'partial' ? 'partial' : 'failed',
    percent: calculateDocumentTaskProgress({
      ...job.task,
      status: job.task.status === 'cancelled'
        ? 'failed'
        : job.completionReport.status === 'completed' ? 'completed' : 'partial'
    }),
    ...(job.completionReport.status === 'failed' ? { errorCode: 'translation-failed' } : {}),
    source: job.source,
    translation: job.translation,
    languageResolution: job.languageResolution,
    completionReport: job.completionReport,
    retryableTargetIds: [...job.retryableTargetIds],
    runMode: job.request.mode ?? 'translation'
  })

  /**
   * 执行一次完整翻译并发送终态。
   * @param message 已校验运行请求。
   * @param signal 取消信号。
   * @param emit 响应发送函数。
   * @returns 无返回值。
   * @author zhenghq
   */
  const run = async (
    message: Extract<DocumentWorkerRequestMessage, { type: 'run' }>,
    signal: AbortSignal,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): Promise<void> => {
    const input = await loadWorkerInput(message.request, signal, dependencies.getMaxFileBytes?.())
    // 流水线开始前先建立资源缓存，解析与 OCR 期间读取到的资源才能立即登记；
    // 后续创建任务快照时直接复用同一 Map，避免重试或导出再次读取文件。
    const assetBytes = new Map<string, Uint8Array>()
    // 运行期即登记资源，使译文快照渲染阶段能读取已声明图片；任务结束后撤销。
    const running: RunningWorkerJob = { generation: message.generation, source: null, assetBytes }
    runningJobs.set(message.jobId, running)
    try {
      await runPipeline(message, signal, emit, input, assetBytes, running)
    } finally {
      // 仅清理本次登记，避免同名任务的并发重跑被误删。
      if (runningJobs.get(message.jobId) === running) runningJobs.delete(message.jobId)
    }
  }

  /**
   * 执行翻译流水线并把结果写入任务缓存。
   * @param message 已校验运行请求。
   * @param signal 取消信号。
   * @param emit 响应发送函数。
   * @param input 解析输入。
   * @param assetBytes 运行期资源字节缓存。
   * @param running 运行期资源登记。
   * @returns 无返回值。
   * @author zhenghq
   */
  const runPipeline = async (
    message: Extract<DocumentWorkerRequestMessage, { type: 'run' }>,
    signal: AbortSignal,
    emit: (response: DocumentWorkerResponseMessage) => void,
    input: DocumentParseInput,
    assetBytes: Map<string, Uint8Array>,
    running: RunningWorkerJob
  ): Promise<void> => {
    const task = createDocumentTaskState(message.jobId, message.generation)
    let sourceSnapshot: DocumentModel | null = null
    let languageResolution: DocumentLanguageResolution | null = null
    let previousTranslation: DocumentModel | null = null
    let translationCompleted = 0
    let translationTotal = 0
    const pipeline = await runDocumentTranslationPipeline(input, task, signal, {
      parse: async (parseInput) => {
        const parsed = await dependencies.parse(parseInput, signal, (assetId, bytes) => {
          assetBytes.set(assetId, bytes)
        })
        running.source = parsed
        sourceSnapshot = parsed
        return parsed
      },
      loadAssetBytes: async (asset) => {
        const cached = assetBytes.get(asset.assetId)
        if (cached) return cached
        const loaded = await dependencies.loadAssetBytes(asset)
        if (loaded) {
          assetBytes.set(asset.assetId, loaded)
        }
        return loaded
      },
      recognizeImage: (bytes, ocrSignal) => dependencies.recognizeImage(bytes, ocrSignal),
      translate: (text, translateSignal, languagePair, onDelta) =>
        dependencies.translate(text, translateSignal, languagePair, onDelta, {
          jobId: message.jobId,
          generation: message.generation,
          bypassCache: message.request.bypassCache === true
        }),
      onProgress: (state) => {
        if (state.phase === 'translate') {
          translationCompleted = state.progress.completed
          translationTotal = state.progress.total
        }
        emit(createDocumentWorkerProgressMessage(message.jobId, message.generation, {
          percent: calculateDocumentTaskProgress(state),
          phase: state.phase,
          completed: state.progress.completed,
          total: state.progress.total,
          warningCount: state.warningCount
        }))
      },
      publishLanguageResolution: (resolution) => {
        languageResolution = resolution
      },
      publishTranslation: (translation) => {
        if (!previousTranslation) {
          if (!sourceSnapshot || !languageResolution) return
          publishTranslationSnapshot(
            message.jobId,
            message.generation,
            sourceSnapshot,
            translation,
            languageResolution,
            translationCompleted,
            translationTotal,
            emit
          )
        } else {
          publishTranslationDelta(
            message.jobId,
            message.generation,
            previousTranslation,
            translation,
            translationCompleted,
            translationTotal,
            emit
          )
        }
        previousTranslation = translation
      },
      concurrency: dependencies.getTranslationConcurrency?.(),
      ocrConcurrency: dependencies.getOcrConcurrency?.(),
      maxOcrImages: dependencies.getMaxOcrImages?.(),
      glossary: dependencies.getGlossary?.(),
      readTranslationCache: dependencies.readTranslationCache
        ? (key) => dependencies.readTranslationCache!(message.jobId, message.generation, key)
        : undefined,
      writeTranslationCache: dependencies.writeTranslationCache
        ? (key, value) => dependencies.writeTranslationCache!(
          message.jobId,
          message.generation,
          key,
          value
        )
        : undefined,
      getParserVersion: dependencies.getParserVersion
        ? () => dependencies.getParserVersion!()
        : undefined,
      bypassCache: message.request.bypassCache === true,
      getModelFingerprint: () => modelFingerprint
    }, {
      sourcePreference: message.request.sourceLang ?? 'auto',
      targetPreference: message.request.targetLang ?? 'auto'
    }, message.request.mode ?? 'translation')
    languageResolution = pipeline.languageResolution ?? {
      sourcePreference: message.request.sourceLang ?? 'auto',
      targetPreference: message.request.targetLang ?? 'auto',
      languagePair: pipeline.languagePair ?? { sourceLang: 'auto', targetLang: 'ZH' }
    }
    const job: CachedWorkerJob = {
      jobId: message.jobId,
      generation: message.generation,
      request: { ...message.request },
      input,
      source: pipeline.source,
      translation: pipeline.translation,
      languageResolution,
      completionReport: pipeline.completionReport!,
      task: pipeline.task,
      retryableTargetIds: pipeline.retryableTargetIds ?? [],
      assetBytes
    }
    if (!job.completionReport) throw new Error('completion-report-missing')
    jobs.set(message.jobId, job)
    emit(createDocumentWorkerResultMessage(message.jobId, message.generation, resultPayload(job)))
  }

  /**
   * 使用缓存源文重试失败、未完成与疑似未翻译目标。
   * @param message 已校验重试请求。
   * @param signal 取消信号。
   * @param emit 响应发送函数。
   * @returns 无返回值。
   * @author zhenghq
   */
  const retry = async (
    message:
      | Extract<DocumentWorkerRequestMessage, { type: 'retry' }>
      | Extract<DocumentWorkerRequestMessage, { type: 'retry-failed-target' }>
      | Extract<DocumentWorkerRequestMessage, { type: 'retranslate-target' }>,
    signal: AbortSignal,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): Promise<void> => {
    const job = jobs.get(message.jobId)
    if (!job) throw new DocumentWorkerExportError('job-not-found')
    const isSingleTarget = message.type !== 'retry'
    const generation = isSingleTarget ? message.nextGeneration : message.generation
    if (isSingleTarget
      ? message.generation !== job.generation || generation <= job.generation
      : generation <= job.generation) {
      throw new DocumentWorkerExportError('generation-conflict')
    }
    // 重试会推进代际，需登记运行期资源，保证译文快照渲染阶段仍可读取图片。
    const runningRetry: RunningWorkerJob = {
      generation,
      source: job.source,
      assetBytes: job.assetBytes
    }
    runningJobs.set(message.jobId, runningRetry)
    const targetIds = isSingleTarget ? [message.targetId] : job.retryableTargetIds
    const bypassCache = message.type === 'retranslate-target'
      ? true
      : message.type === 'retry' && message.request.bypassCache === true
    const task = {
      ...createDocumentTaskState(job.jobId, generation),
      phase: 'translate' as const,
      status: 'translating' as const,
      progress: { completed: 0, total: targetIds.length }
    }
    let previousTranslation: DocumentModel | null = null
    let retryCompleted = 0
    let retryTotal = task.progress.total
    const result = await retryFailedDocumentTranslationPipeline(
      job.source,
      job.translation,
      targetIds,
      task,
      signal,
      {
        parse: async () => job.source,
        loadAssetBytes: async (asset) => job.assetBytes.get(asset.assetId) ?? null,
        recognizeImage: async () => ({ text: '', lines: [], engine: 'system' }),
        translate: (text, translateSignal, languagePair, onDelta) =>
          dependencies.translate(text, translateSignal, languagePair, onDelta, {
            jobId: message.jobId,
            generation,
            bypassCache
          }),
        onProgress: (state) => {
          retryCompleted = state.progress.completed
          retryTotal = state.progress.total
          emit(createDocumentWorkerProgressMessage(message.jobId, generation, {
            percent: calculateDocumentTaskProgress(state),
            phase: state.phase,
            completed: state.progress.completed,
            total: state.progress.total,
            warningCount: state.warningCount
          }))
        },
        publishTranslation: (translation) => {
          if (!previousTranslation) {
            publishTranslationSnapshot(
              message.jobId,
              generation,
              job.source,
              translation,
              job.languageResolution,
              retryCompleted,
              retryTotal,
              emit
            )
          } else {
            publishTranslationDelta(
              message.jobId,
              generation,
              previousTranslation,
              translation,
              retryCompleted,
              retryTotal,
              emit
            )
          }
          previousTranslation = translation
        },
        concurrency: dependencies.getTranslationConcurrency?.(),
        ocrConcurrency: dependencies.getOcrConcurrency?.(),
        maxOcrImages: dependencies.getMaxOcrImages?.(),
        glossary: dependencies.getGlossary?.(),
        readTranslationCache: dependencies.readTranslationCache
          ? (key) => dependencies.readTranslationCache!(message.jobId, generation, key)
          : undefined,
        writeTranslationCache: dependencies.writeTranslationCache
          ? (key, value) => dependencies.writeTranslationCache!(
            message.jobId,
            generation,
            key,
            value
          )
          : undefined,
        getParserVersion: dependencies.getParserVersion
          ? () => dependencies.getParserVersion!()
          : undefined,
        bypassCache,
        getModelFingerprint: () => modelFingerprint
      },
      job.languageResolution,
      { preserveTranslationOnFailure: message.type === 'retranslate-target' }
    )
    job.request = {
      ...job.request,
      generation,
      ...(bypassCache ? { bypassCache: true } : {})
    }
    commitResult(job, result)
    emit(createDocumentWorkerResultMessage(message.jobId, generation, resultPayload(job)))
    if (runningJobs.get(message.jobId) === runningRetry) runningJobs.delete(message.jobId)
  }

  /**
   * 复用已解析和已识别的源模型切换 OCR 原文/译文模式，不重新解析或 OCR。
   * @param message 已校验模式切换请求。
   * @param signal 取消信号。
   * @param emit 响应发送函数。
   * @returns 无返回值。
   * @author zhenghq
   */
  const switchMode = async (
    message: Extract<DocumentWorkerRequestMessage, { type: 'switch-mode' }>,
    signal: AbortSignal,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): Promise<void> => {
    const job = jobs.get(message.jobId)
    if (!job) throw new DocumentWorkerExportError('job-not-found')
    if (message.generation !== job.generation) {
      throw new DocumentWorkerExportError('generation-conflict')
    }
    if (message.nextGeneration <= job.generation) {
      throw new DocumentWorkerExportError('generation-conflict')
    }
    // 模式切换会推进代际，需登记运行期资源，保证译文快照渲染阶段仍可读取图片。
    const runningSwitch: RunningWorkerJob = {
      generation: message.nextGeneration,
      source: job.source,
      assetBytes: job.assetBytes
    }
    runningJobs.set(message.jobId, runningSwitch)
    const task = createDocumentTaskState(message.jobId, message.nextGeneration)
    let previousTranslation: DocumentModel | null = null
    let translationCompleted = 0
    let translationTotal = 0
    const pipeline = await runDocumentTranslationPipeline(
      job.input,
      task,
      signal,
      {
        parse: async () => job.source,
        loadAssetBytes: async (asset) => job.assetBytes.get(asset.assetId) ?? null,
        recognizeImage: async () => ({ text: '', lines: [], engine: 'system' }),
        translate: (text, translateSignal, languagePair, onDelta) =>
          dependencies.translate(text, translateSignal, languagePair, onDelta, {
            jobId: message.jobId,
            generation: message.nextGeneration,
            bypassCache: false
          }),
        onProgress: (state) => {
          if (state.phase === 'translate') {
            translationCompleted = state.progress.completed
            translationTotal = state.progress.total
          }
          emit(createDocumentWorkerProgressMessage(message.jobId, message.nextGeneration, {
            percent: calculateDocumentTaskProgress(state),
            phase: state.phase,
            completed: state.progress.completed,
            total: state.progress.total,
            warningCount: state.warningCount
          }))
        },
        publishLanguageResolution: () => undefined,
        publishTranslation: (translation) => {
          if (!previousTranslation) {
            publishTranslationSnapshot(
              message.jobId,
              message.nextGeneration,
              job.source,
              translation,
              job.languageResolution,
              translationCompleted,
              translationTotal,
              emit
            )
          } else {
            publishTranslationDelta(
              message.jobId,
              message.nextGeneration,
              previousTranslation,
              translation,
              translationCompleted,
              translationTotal,
              emit
            )
          }
          previousTranslation = translation
        },
        concurrency: dependencies.getTranslationConcurrency?.(),
        ocrConcurrency: dependencies.getOcrConcurrency?.(),
        maxOcrImages: dependencies.getMaxOcrImages?.(),
        glossary: dependencies.getGlossary?.(),
        readTranslationCache: dependencies.readTranslationCache
          ? (key) => dependencies.readTranslationCache!(message.jobId, message.nextGeneration, key)
          : undefined,
        writeTranslationCache: dependencies.writeTranslationCache
          ? (key, value) => dependencies.writeTranslationCache!(
            message.jobId,
            message.nextGeneration,
            key,
            value
          )
          : undefined,
        getParserVersion: dependencies.getParserVersion
          ? () => dependencies.getParserVersion!()
          : undefined,
        bypassCache: false,
        getModelFingerprint: () => modelFingerprint
      },
      {
        sourcePreference: job.request.sourceLang ?? 'auto',
        targetPreference: job.request.targetLang ?? 'auto'
      },
      message.mode,
      {
        reusedSource: job.source,
        reusedLanguageResolution: job.languageResolution
      }
    )
    job.request = {
      ...job.request,
      generation: message.nextGeneration,
      mode: message.mode
    }
    commitResult(job, pipeline)
    emit(createDocumentWorkerResultMessage(
      message.jobId,
      message.nextGeneration,
      resultPayload(job)
    ))
    if (runningJobs.get(message.jobId) === runningSwitch) runningJobs.delete(message.jobId)
  }

  /**
   * 复验完成报告并按显式完整/部分模式导出 PDF。
   * @param message 已校验导出请求。
   * @param signal 取消信号。
   * @param emit 响应发送函数。
   * @returns 无返回值。
   * @author zhenghq
   */
  const exportPdf = async (
    message: Extract<DocumentWorkerRequestMessage, { type: 'export' }>,
    signal: AbortSignal,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): Promise<void> => {
    const job = jobs.get(message.jobId)
    if (!job) throw new DocumentWorkerExportError('job-not-found')
    if (message.generation !== job.generation) throw new DocumentWorkerExportError('completion-mismatch')
    if (message.request.mode === 'partial' && message.request.confirmPartialExport !== true) {
      throw new DocumentWorkerExportError('partial-export-not-confirmed')
    }
    const currentReport = job.completionReport
    const requestedReport = message.request.completionReport
    if (!requestedReport) throw new DocumentWorkerExportError('completion-mismatch')
    const validation = validateDocumentCompletionReport(requestedReport, {
      jobId: job.jobId,
      generation: job.generation,
      documentId: job.source.documentId,
      modelFingerprint: currentReport.modelFingerprint,
      total: currentReport.total,
      translated: currentReport.translated,
      unchanged: currentReport.unchanged,
      failed: currentReport.failed,
      pending: currentReport.pending,
      suspectUntranslated: currentReport.suspectUntranslated
    })
    if (!validation.ok) throw new DocumentWorkerExportError(validation.code)
    if (message.request.mode === 'complete') {
      if (currentReport.status !== 'completed' || currentReport.failed > 0 ||
        currentReport.pending > 0 || currentReport.suspectUntranslated > 0) {
        throw new DocumentWorkerExportError('completion-mismatch')
      }
    }
    // Renderer 的手动编辑可能尚未通过流式回写进入 worker 缓存，导出前必须
    // 先应用白名单编辑，再据此执行完整/部分导出复验。
    const translatedModel = applyDocumentManualTranslationEdits(
      job.translation,
      message.request.manualTranslationEdits ?? []
    )
    if (!translatedModel) throw new DocumentWorkerExportError('invalid-request')
    const ocrOnly = (job.request.mode ?? 'translation') === 'ocr'
    const partial = !ocrOnly && message.request.mode === 'partial'
      ? buildPartialExportDocument(job.source, translatedModel, currentReport)
      : undefined
    // OCR 原文直接导出已完成 OCR 的源模型，不能为满足翻译计数而伪造部分译文目录。
    if (!ocrOnly && !partial) {
      buildPartialExportDocument(job.source, translatedModel, currentReport)
    }
    if (signal.aborted) throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
    // OCR 原文导出明确使用已完成识别的源模型，确保底图与透明文字层来自同一任务快照。
    const exportModel = ocrOnly ? job.source : partial?.model ?? translatedModel
    const output = await dependencies.exportPdf(exportModel, {
      loadFontBytes: () => dependencies.loadFontBytes(),
      loadAssetBytes: async (assetId) => job.assetBytes.get(assetId) ?? null,
      ...(ocrOnly && job.input.format === 'pdf' ? { sourcePdfBytes: job.input.bytes } : {})
    }, {
      ...(partial ? { partialExport: partial.summary } : {}),
      ...(message.request.textLayer !== undefined ? { textLayer: message.request.textLayer } : {}),
      sourceOnly: ocrOnly,
      signal,
      onProgress: (progress) => {
        emit(createDocumentWorkerExportProgressMessage(message.jobId, message.generation, {
          phase: 'composing',
          percent: Math.min(80, Math.max(1, Math.round(
            progress.completedPages / Math.max(1, progress.totalPages) * 80
          ))),
          completedPages: progress.completedPages,
          totalPages: progress.totalPages
        }))
      }
    })
    const payload: DocumentWorkerExportPayload = {
      bytes: output.bytes,
      warnings: output.warnings,
      ...(partial ? { partial: partial.summary } : {})
    }
    emit(createDocumentWorkerResultMessage(message.jobId, message.generation, {
      status: currentReport.status === 'completed' ? 'completed' : 'partial',
      percent: 100,
      source: job.source,
      translation: job.translation,
      languageResolution: job.languageResolution,
      completionReport: currentReport,
      retryableTargetIds: [...job.retryableTargetIds],
      export: payload
    }))
  }

  /**
   * 读取当前任务已声明资源，优先复用内存缓存，未命中时按资源元数据加载并缓存。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param assetId 已声明资源标识。
   * @returns 资源字节与 MIME，或稳定错误分类。
   * @author zhenghq
   */
  const readAsset = async (
    jobId: string,
    generation: number,
    assetId: string
  ): Promise<{ ok: true; mimeType?: string; bytes: Uint8Array } | { ok: false; code: string }> => {
    const running = runningJobs.get(jobId)
    const job = jobs.get(jobId)
    let assets: DocumentModel['assets'] | undefined
    let assetBytes: Map<string, Uint8Array> | undefined
    if (running && running.generation === generation) {
      // 运行期任务尚未写入终态缓存，改用解析阶段登记的资源声明与字节。
      assets = running.source?.assets
      assetBytes = running.assetBytes
    } else if (job && job.generation === generation) {
      assets = [...job.source.assets, ...job.translation.assets]
      assetBytes = job.assetBytes
    }
    if (!assets || !assetBytes) return { ok: false, code: 'asset-not-found' }
    const asset = assets.find((candidate) => candidate.assetId === assetId)
    if (!asset) return { ok: false, code: 'asset-not-found' }
    try {
      const cached = assetBytes.get(assetId)
      if (cached) {
        return { ok: true, ...(asset.mimeType ? { mimeType: asset.mimeType } : {}), bytes: cached }
      }
      const bytes = await dependencies.loadAssetBytes(asset)
      if (!bytes) return { ok: false, code: 'asset-not-found' }
      assetBytes.set(assetId, bytes)
      return { ok: true, ...(asset.mimeType ? { mimeType: asset.mimeType } : {}), bytes }
    } catch {
      return { ok: false, code: 'asset-unavailable' }
    }
  }

  return {
    async execute(message, signal, emit): Promise<void> {
      try {
        if (message.type === 'asset-request') return
        if (message.type === 'run') return await run(message, signal, emit)
        if (message.type === 'retry' || message.type === 'retry-failed-target' ||
          message.type === 'retranslate-target') return await retry(message, signal, emit)
        if (message.type === 'switch-mode') return await switchMode(message, signal, emit)
        if (message.type === 'export') return await exportPdf(message, signal, emit)
      } catch (error) {
        if (signal.aborted || resolveDocumentWorkerErrorCode(error) === 'cancelled') {
          throw Object.assign(new Error('cancelled'), { name: 'AbortError' })
        }
        throw Object.assign(new Error(resolveProductionErrorCode(error, 'worker-failed')), {
          code: resolveProductionErrorCode(error, 'worker-failed')
        })
      }
    },
    readAsset
  }
}
