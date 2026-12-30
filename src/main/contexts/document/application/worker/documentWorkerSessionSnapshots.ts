/**
 * 文档 worker Session 快照构造、状态映射与输入校验辅助函数。
 * @author zhenghq
 */
import {
  completeDocumentTask,
  failDocumentTask,
  markDocumentTaskPartial,
  calculateDocumentTaskProgress,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask'
import { parseDocumentTargetId } from '../../../../../shared/contexts/document/domain/documentTargetLocator'
import type {
  DocumentRunRequest,
  DocumentWorkspaceSnapshot
} from '../../../../../shared/contexts/document/domain/documentWorkspace'

/**
 * 创建带任务状态的快照。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param task 任务状态。
 * @param metadata 可覆盖的快照字段。
 * @returns 工作台快照。
 * @author zhenghq
 */
export function createSnapshot(
  jobId: string,
  generation: number,
  task: DocumentTaskState,
  metadata: Partial<DocumentWorkspaceSnapshot> = {}
): DocumentWorkspaceSnapshot {
  const source = metadata.source
  const translation = metadata.translation
  const languagePair = metadata.languagePair
  return {
    jobId,
    generation,
    task: { ...task, progress: { ...task.progress } },
    percent: metadata.percent ?? calculateDocumentTaskProgress(task),
    ...(source ? { source } : {}),
    ...(translation ? { translation } : {}),
    ...(metadata.sourcePreference !== undefined ? { sourcePreference: metadata.sourcePreference } : {}),
    ...(metadata.targetPreference !== undefined ? { targetPreference: metadata.targetPreference } : {}),
    ...(languagePair ? { languagePair } : {}),
    ...(metadata.completionReport ? { completionReport: metadata.completionReport } : {}),
    ...(metadata.retryableFailedBlocks !== undefined
      ? { retryableFailedBlocks: metadata.retryableFailedBlocks }
      : {}),
    ...(metadata.runMode ? { runMode: metadata.runMode } : {}),
    ...(metadata.errorCode ? { errorCode: metadata.errorCode } : {})
  }
}

/**
 * 从已有快照提取可复用的模型元数据。
 * @param snapshot 已有快照。
 * @returns 快照元数据。
 * @author zhenghq
 */
export function snapshotMetadata(snapshot: DocumentWorkspaceSnapshot): Partial<DocumentWorkspaceSnapshot> {
  return {
    ...(snapshot.source ? { source: snapshot.source } : {}),
    ...(snapshot.translation ? { translation: snapshot.translation } : {}),
    ...(snapshot.sourcePreference ? { sourcePreference: snapshot.sourcePreference } : {}),
    ...(snapshot.targetPreference ? { targetPreference: snapshot.targetPreference } : {}),
    ...(snapshot.languagePair ? { languagePair: snapshot.languagePair } : {}),
    ...(snapshot.completionReport ? { completionReport: snapshot.completionReport } : {}),
    ...(snapshot.retryableFailedBlocks !== undefined
      ? { retryableFailedBlocks: snapshot.retryableFailedBlocks }
      : {}),
    ...(snapshot.runMode ? { runMode: snapshot.runMode } : {})
  }
}

/**
 * 根据 worker 终态创建任务状态。
 * @param current 当前任务状态。
 * @param status worker 终态。
 * @param percent 总进度。
 * @param errorCode 失败分类。
 * @returns 终态任务状态。
 * @author zhenghq
 */
export function terminalTask(
  current: DocumentTaskState,
  status: 'completed' | 'partial' | 'failed',
  percent: number,
  errorCode?: string
): DocumentTaskState {
  if (status === 'completed') {
    return completeDocumentTask(current, {
      failedBlocks: 0,
      warningCount: current.warningCount
    })
  }
  if (status === 'partial') {
    return {
      ...markDocumentTaskPartial(current, {
        failedBlocks: 0,
        warningCount: current.warningCount
      }),
      phase: 'translate',
      progress: { completed: percent, total: 100 }
    }
  }
  return failDocumentTask(current, errorCode ?? 'worker-failed')
}

/**
 * 把 worker 阶段映射为任务运行状态。
 * @param phase worker 阶段。
 * @returns 对应运行状态。
 * @author zhenghq
 */
export function statusForPhase(phase: DocumentTaskState['phase']): DocumentTaskState['status'] {
  if (phase === 'validate') return 'validating'
  if (phase === 'parse') return 'parsing'
  if (phase === 'ocr') return 'ocr'
  if (phase === 'translate') return 'translating'
  if (phase === 'layout') return 'rendering'
  return 'exporting'
}

/**
 * 校验单个稳定目标标识，不接受路径片段或控制字符。
 * @param targetId 未信任目标标识。
 * @returns 是否为可定位的目标标识。
 * @author zhenghq
 */
export function isValidTargetId(targetId: string): boolean {
  return typeof targetId === 'string' && targetId.trim().length > 0 && targetId.length <= 512 &&
    !/[\u0000-\u001f\u007f]/u.test(targetId) && parseDocumentTargetId(targetId) !== null
}

/**
 * 校验运行请求。
 * @param request 未信任请求。
 * @returns 是否合法且路径已批准。
 * @author zhenghq
 */
export function isValidRunRequest(
  request: DocumentRunRequest,
  isApprovedPath: (path: string) => boolean
): boolean {
  return Boolean(request) && typeof request === 'object' &&
    typeof request.path === 'string' && request.path.trim().length > 0 &&
    Number.isInteger(request.generation) && request.generation >= 1 &&
    (request.mode === undefined || request.mode === 'ocr' || request.mode === 'translation') &&
    (request.sourceLang === undefined || typeof request.sourceLang === 'string') &&
    (request.targetLang === undefined || typeof request.targetLang === 'string') &&
    isApprovedPath(request.path)
}

/**
 * 校验资源标识，不接受路径片段。
 * @param assetId 未信任资源标识。
 * @returns 是否为受控标识。
 * @author zhenghq
 */
export function isValidAssetId(assetId: string): boolean {
  return typeof assetId === 'string' && assetId.length > 0 && assetId.length <= 128 &&
    !assetId.includes('/') && !assetId.includes('\\') && !assetId.includes('..') &&
    !assetId.includes('\u0000')
}

/**
 * 从源文件名推导 PDF 保存名称。
 * @param snapshot 当前终态快照。
 * @returns 安全的建议文件名。
 * @author zhenghq
 */
export function suggestedExportName(snapshot: DocumentWorkspaceSnapshot): string {
  const fileName = snapshot.source?.source.fileName ?? 'document'
  const base = fileName.replace(/\.[^.]+$/u, '').replace(/[\\/:*?"<>|\u0000-\u001f]/gu, '_')
  return `${base || 'document'}.pdf`
}
