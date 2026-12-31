import {
  isDocumentSnapshotCompleteForExport,
  validateDocumentCompletionReport
} from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import { applyDocumentManualTranslationEdits } from '../../../../../shared/contexts/document/domain/documentManualTranslationEdits.ts'
import { buildPartialExportDocument } from '../../../../../shared/contexts/document/domain/documentPartialExport.ts'
import {
  createDocumentExportProgress,
  type DocumentExportProgress,
  type DocumentExportRequest,
  type DocumentExportResult
} from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
import type { DocumentAsset } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { writeDocumentFileAtomically } from '../../infrastructure/documentAtomicFile.ts'
import {
  errorCode,
  type ActiveDocumentJob,
  type DocumentWorkspaceTaskServiceDependencies
} from './types.ts'

/**
 * 文档 PDF 导出所需的上下文依赖。
 * @author zhenghq
 */
export interface DocumentWorkspacePdfExportContext {
  /** 服务是否已经释放。 */
  isDisposed(): boolean
  /** 读取当前活动任务。 */
  getActiveJob(): ActiveDocumentJob | null
  /** 任务服务依赖。 */
  dependencies: DocumentWorkspaceTaskServiceDependencies
  /** 读取任务资源字节。 */
  loadAsset(job: ActiveDocumentJob, asset: DocumentAsset): Promise<Uint8Array | null>
}

/**
 * 校验任务终态、代际和显式导出模式后，将当前译文或 OCR 原文模型导出为 PDF。
 * @param context 任务服务的导出上下文依赖。
 * @param request 当前任务标识、代际、完整/部分导出模式及透明文字层选项。
 * @returns 保存、取消或拒绝结果。
 * @author zhenghq
 */
export async function exportDocumentWorkspacePdf(
  context: DocumentWorkspacePdfExportContext,
  request: DocumentExportRequest
): Promise<DocumentExportResult> {
  if (context.isDisposed()) return { status: 'rejected', code: 'service-disposed' }
  if (!request || typeof request !== 'object' ||
    typeof request.jobId !== 'string' || !request.jobId.trim() ||
    !Number.isInteger(request.generation) || request.generation < 1 ||
    (request.mode !== 'complete' && request.mode !== 'partial')) {
    return { status: 'rejected', code: 'invalid-request' }
  }
  const job = context.getActiveJob()
  if (!job || !job.settled || !job.translation) {
    return { status: 'rejected', code: 'not-ready' }
  }
  if (request.jobId !== job.jobId || request.generation !== job.generation) {
    return { status: 'rejected', code: 'completion-mismatch' }
  }
  if (job.exportController) return { status: 'rejected', code: 'export-busy' }
  if (!job.completionReport || !job.source) {
    return { status: 'rejected', code: 'completion-mismatch' }
  }
  // OCR 原文模式不产生翻译目标，但仍必须使用同一任务、代际、文档和模型指纹完成报告。
  const ocrOnly = (job.request.mode ?? 'translation') === 'ocr'
  const validation = validateDocumentCompletionReport(job.completionReport, {
    jobId: job.jobId,
    generation: job.generation,
    documentId: job.source.documentId,
    modelFingerprint: context.dependencies.getModelFingerprint?.() ??
      'document-translation-model',
    total: job.completionReport.total,
    translated: job.completionReport.translated,
    unchanged: job.completionReport.unchanged,
    failed: job.completionReport.failed,
    pending: job.completionReport.pending,
    suspectUntranslated: job.completionReport.suspectUntranslated
  })
  if (!validation.ok) {
    return { status: 'rejected', code: validation.code }
  }
  // completed 是面向用户的完整语义；报告自称完整却仍含失败、未完成或疑似
  // 未翻译目标时属于报告内部矛盾，必须与普通的“部分结果未确认”区分。
  if (job.completionReport.status === 'completed' &&
    (job.completionReport.failed > 0 ||
      job.completionReport.pending > 0 ||
      job.completionReport.suspectUntranslated > 0)) {
    return { status: 'rejected', code: 'completion-mismatch' }
  }
  // 完成报告绑定任务代际，是导出语义的唯一真相；job.task 可能因迟到的运行态事件
  // 暂时落后，不能让它把完整报告误判成部分结果，也不能让 completed 绕过部分报告。
  const complete = isDocumentSnapshotCompleteForExport({
    task: job.task,
    completionReport: job.completionReport
  })
  if (complete) {
    if (request.mode !== 'complete') {
      return { status: 'rejected', code: 'completion-mismatch' }
    }
  } else if (request.mode === 'complete') {
    return { status: 'rejected', code: 'partial-export-not-confirmed' }
  } else if (!ocrOnly &&
    job.completionReport.translated + job.completionReport.unchanged === 0) {
    return { status: 'rejected', code: 'not-ready' }
  }
  const controller = new AbortController()
  job.exportController = controller
  job.exportPercent = 0
  job.exportCompletedPages = 0
  let totalPages = job.source.pages.length
  let warningCount = 0
  const emitProgress = (
    phase: DocumentExportProgress['phase'],
    percent: number,
    completedPages?: number
  ): void => {
    job.exportPercent = Math.max(job.exportPercent, percent)
    if (completedPages !== undefined) {
      job.exportCompletedPages = Math.max(job.exportCompletedPages, completedPages)
    }
    context.dependencies.sendExportProgress?.(createDocumentExportProgress(
      job.jobId,
      job.generation,
      {
        phase,
        percent: job.exportPercent,
        completedPages: job.exportCompletedPages,
        totalPages,
        warningCount
      }
    ))
  }
  try {
    emitProgress('preparing', 0, 0)
    // 手动译文必须先写入当前导出模型；否则部分导出回退会重新套用源文，
    // 完整导出也会继续使用 worker 缓存中的旧译文。
    const translatedModel = applyDocumentManualTranslationEdits(
      job.translation,
      request.manualTranslationEdits ?? []
    )
    if (!translatedModel) return { status: 'rejected', code: 'invalid-request' }
    // OCR 原文没有部分译文回退语义，直接导出已完成 OCR 的源模型。
    const exportDocument = !ocrOnly && request.mode === 'partial'
      ? buildPartialExportDocument(job.source, translatedModel, job.completionReport)
      : undefined
    // 完整导出也必须先按源模型重建目标目录，避免伪造或过期的成功计数进入保存流程。
    if (!ocrOnly && !exportDocument) {
      buildPartialExportDocument(job.source, translatedModel, job.completionReport)
    }
    const save = await context.dependencies.showSaveDialog(
      ocrOnly
        ? `${job.input.fileName.replace(/\.[^.]+$/u, '')}-ocr.pdf`
        : request.mode === 'partial'
        ? `${job.input.fileName.replace(/\.[^.]+$/u, '')}-partial-${exportDocument?.summary.reverted ?? 0}-reverted-translated.pdf`
        : `${job.input.fileName.replace(/\.[^.]+$/u, '')}-translated.pdf`
    )
    if (save.canceled || !save.filePath) return { status: 'cancelled' }
    // OCR 原文导出明确使用任务源模型，避免流水线返回结构变化时误把翻译模型写入双层 PDF。
    const exportModel = ocrOnly ? job.source : exportDocument?.model ?? translatedModel
    totalPages = exportModel.pages.length
    const result = await context.dependencies.exportPdf(exportModel, {
      loadFontBytes: () => context.dependencies.loadFontBytes(),
      loadAssetBytes: async (assetId) => {
        const asset = exportModel.assets.find((candidate) => candidate.assetId === assetId)
        return asset ? context.loadAsset(job, asset) : null
      },
      ...(ocrOnly && job.input.format === 'pdf' ? { sourcePdfBytes: job.input.bytes } : {})
    }, {
      ...(exportDocument ? { partialExport: exportDocument.summary } : {}),
      ...(request.textLayer !== undefined ? { textLayer: request.textLayer } : {}),
      sourceOnly: ocrOnly,
      signal: controller.signal,
      onProgress: (progress) => {
        totalPages = Math.max(1, progress.totalPages)
        emitProgress(
          'composing',
          Math.min(80, Math.max(1, Math.round(progress.completedPages / totalPages * 80))),
          progress.completedPages
        )
      }
    })
    // 生产导出器通过回调报告合成页数；不回调的旧实现由写入阶段以模型总页数收口，
    // 避免服务重复发送同阶段事件造成界面进度抖动。
    job.exportCompletedPages = Math.max(job.exportCompletedPages, totalPages)
    warningCount = result.warnings.length
    emitProgress('writing', 90, totalPages)
    await writeDocumentFileAtomically(save.filePath, result.bytes, {
      writeFile: (path, bytes) => context.dependencies.writeFile(path, bytes),
      rename: (source, target) => context.dependencies.rename(source, target),
      unlink: (path) => context.dependencies.unlink(path)
    }, controller.signal)
    try {
      await context.dependencies.updateHistoryExportStatus?.(
        job.jobId,
        job.generation,
        'saved'
      )
    } catch {
      // PDF 已经成功落盘，历史状态更新失败不能反向把导出结果标记为失败。
    }
    job.lastExportPath = save.filePath
    emitProgress('completed', 100, totalPages)
    return {
      status: 'saved',
      filePath: save.filePath,
      ...(result.warnings.length > 0 ? { warnings: result.warnings } : {})
    }
  } catch (error) {
    if (controller.signal.aborted ||
      (error && typeof error === 'object' && 'name' in error && error.name === 'AbortError')) {
      return { status: 'cancelled' }
    }
    return { status: 'rejected', code: errorCode(error, 'export-failed') }
  } finally {
    if (job.exportController === controller) job.exportController = undefined
  }
}
