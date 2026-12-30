import type {
  DocumentWorkerProgressPayload,
  DocumentWorkerProgressMessage,
  DocumentWorkerExportProgressMessage,
  DocumentWorkerTranslationUpdatePayload,
  DocumentWorkerTranslationUpdateMessage,
  DocumentWorkerTranslationSnapshotPayload,
  DocumentWorkerTranslationSnapshotMessage,
  DocumentWorkerResultPayload,
  DocumentWorkerResultMessage,
  DocumentWorkerFailureMessage,
  DocumentWorkerCancelledMessage,
  DocumentWorkerAssetRequestMessage,
  DocumentWorkerAssetResultMessage
} from '../../documentWorkerProtocol.ts'
import { DOCUMENT_WORKER_PROTOCOL_VERSION, sanitizeDocumentWorkerError } from '../../documentWorkerProtocol.ts'

/**
 * 创建 worker 进度消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param payload 进度载荷。
 * @returns 进度消息。
 * @author zhenghq
 */
export function createDocumentWorkerProgressMessage(
  jobId: string,
  generation: number,
  payload: DocumentWorkerProgressPayload
): DocumentWorkerProgressMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'progress',
    jobId,
    generation,
    payload
  }
}

/**
 * 创建 worker 导出进度消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param payload 导出阶段、百分比与页面计数。
 * @returns 导出进度消息。
 * @author zhenghq
 */
export function createDocumentWorkerExportProgressMessage(
  jobId: string,
  generation: number,
  payload: DocumentWorkerExportProgressMessage['payload']
): DocumentWorkerExportProgressMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'export-progress',
    jobId,
    generation,
    payload
  }
}

/**
 * 创建 worker 块级增量译文消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param payload 区块快照与目标完成计数。
 * @returns 块级增量译文消息。
 * @author zhenghq
 */
export function createDocumentWorkerTranslationUpdateMessage(
  jobId: string,
  generation: number,
  payload: DocumentWorkerTranslationUpdatePayload
): DocumentWorkerTranslationUpdateMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'translation-update',
    jobId,
    generation,
    payload
  }
}

/**
 * 创建 worker 首次翻译骨架消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param payload 完整源文、译文骨架与可选语言方向。
 * @returns 翻译骨架消息。
 * @author zhenghq
 */
export function createDocumentWorkerTranslationSnapshotMessage(
  jobId: string,
  generation: number,
  payload: DocumentWorkerTranslationSnapshotPayload
): DocumentWorkerTranslationSnapshotMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'translation-snapshot',
    jobId,
    generation,
    payload
  }
}

/**
 * 创建 worker 成功终态消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param payload 终态载荷。
 * @returns 成功终态消息。
 * @author zhenghq
 */
export function createDocumentWorkerResultMessage(
  jobId: string,
  generation: number,
  payload: DocumentWorkerResultPayload
): DocumentWorkerResultMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'result',
    jobId,
    generation,
    payload
  }
}

/**
 * 创建 worker 失败终态消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param code 稳定错误分类。
 * @returns 失败终态消息。
 * @author zhenghq
 */
export function createDocumentWorkerFailureMessage(
  jobId: string,
  generation: number,
  code: string
): DocumentWorkerFailureMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'failure',
    jobId,
    generation,
    payload: {
      code,
      message: sanitizeDocumentWorkerError({ code })
    }
  }
}

/**
 * 创建 worker 取消终态消息。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @returns 取消终态消息。
 * @author zhenghq
 */
export function createDocumentWorkerCancelledMessage(
  jobId: string,
  generation: number
): DocumentWorkerCancelledMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'cancelled',
    jobId,
    generation,
    payload: { code: 'cancelled' }
  }
}

/**
 * 创建 worker 向主进程发起的资源请求。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param requestId 资源请求标识。
 * @param assetId 已声明资源标识。
 * @returns 资源请求消息。
 * @author zhenghq
 */
export function createDocumentWorkerAssetRequestMessage(
  jobId: string,
  generation: number,
  requestId: string,
  assetId: string
): DocumentWorkerAssetRequestMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'asset-request',
    jobId,
    generation,
    requestId,
    assetId
  }
}

/**
 * 创建主进程返回的资源结果。
 * @param jobId 任务标识。
 * @param generation 任务代际。
 * @param requestId 对应资源请求标识。
 * @param assetId 对应资源标识。
 * @param payload 成功字节与 MIME，或失败分类。
 * @returns 资源结果消息。
 * @author zhenghq
 */
export function createDocumentWorkerAssetResultMessage(
  jobId: string,
  generation: number,
  requestId: string,
  assetId: string,
  payload: { mimeType?: string; bytes?: Uint8Array; code?: string }
): DocumentWorkerAssetResultMessage {
  return {
    version: DOCUMENT_WORKER_PROTOCOL_VERSION,
    type: 'asset-result',
    jobId,
    generation,
    requestId,
    assetId,
    ...(payload.mimeType !== undefined ? { mimeType: payload.mimeType } : {}),
    ...(payload.bytes !== undefined ? { bytes: payload.bytes } : {}),
    ...(payload.code !== undefined ? { code: payload.code } : {})
  }
}
