/**
 * 文档 worker 宿主与父端口消息桥。
 * @author zhenghq
 */
import {
  DOCUMENT_WORKER_PROTOCOL_VERSION,
  createDocumentWorkerAssetResultMessage,
  createDocumentWorkerCancelledMessage,
  createDocumentWorkerFailureMessage,
  parseDocumentWorkerAssetResult,
  parseDocumentWorkerRequest,
  resolveDocumentWorkerErrorCode,
  sanitizeDocumentWorkerError,
  type DocumentWorkerAssetRequestMessage,
  type DocumentWorkerRequestMessage,
  type DocumentWorkerResponseMessage
} from '../../../../../shared/documentWorkerProtocol.ts'
import type { DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { isDocumentWorkerCacheRpcMessage } from './documentWorkerCacheRpc.ts'
import { isDocumentWorkerTranslationRpcMessage } from './documentWorkerTranslationRpc.ts'

export interface DocumentWorkerExecutor {
  /**
   * 执行一次 worker 请求，并通过 emit 发布进度与终态。
   * @param message 已校验请求。
   * @param signal 当前任务取消信号。
   * @param emit 响应发送函数；宿主会再次校验任务代际。
   * @returns 执行完成 Promise。
   * @author zhenghq
   */
  execute(
    message: DocumentWorkerRequestMessage,
    signal: AbortSignal,
    emit: (response: DocumentWorkerResponseMessage) => void
  ): Promise<void>
  /**
   * 读取当前任务已声明的资源字节。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param assetId 已声明资源标识。
   * @returns 资源字节与 MIME，或稳定错误分类。
   * @author zhenghq
   */
  readAsset?(
    jobId: string,
    generation: number,
    assetId: string
  ): Promise<{ ok: true; mimeType?: string; bytes: Uint8Array } | { ok: false; code: string }>
}

/** worker 宿主当前任务快照。 */
interface ActiveWorkerRequest {
  /** 任务标识。 */
  jobId: string
  /** 任务代际。 */
  generation: number
  /** 取消控制器。 */
  controller: AbortController
  /** 是否已发送终态。 */
  settled: boolean
  /** 当前任务模型已声明的资源标识。 */
  assetIds: Set<string>
}

/**
 * 文档 worker 宿主，负责请求校验、代际隔离、取消和终态幂等。
 * @author zhenghq
 */
export class DocumentWorkerHost {
  private active: ActiveWorkerRequest | null = null
  private disposed = false

  /**
   * 创建 worker 宿主。
   * @param executor 实际重任务执行器。
   * @param send 向父进程发送响应的函数。
   * @author zhenghq
   */
  constructor(
    private readonly executor: DocumentWorkerExecutor,
    private readonly send: (response: DocumentWorkerResponseMessage) => void
  ) {}

  /**
   * 处理一条未信任消息；非法请求不启动执行器。
   * @param value 父进程传入的消息。
   * @returns 处理完成 Promise。
   * @author zhenghq
   */
  async handle(value: unknown): Promise<void> {
    if (this.disposed) return
    // 资源结果属于父进程对 worker 请求的答复，不得被当作新的执行任务。
    if (parseDocumentWorkerAssetResult(value)) return
    // 缓存 RPC 由独立宿主处理，任务宿主不得将其误判为协议请求。
    if (isDocumentWorkerCacheRpcMessage(value)) return
    // 翻译 RPC 由独立客户端处理，任务宿主不得将其误判为协议请求。
    if (isDocumentWorkerTranslationRpcMessage(value)) return
    // 组件结果交给独立 RPC 客户端，不作为新的文档任务处理。@author zhenghq
    if (value && typeof value === 'object' && (value as Record<string, unknown>).type === 'component-result') return
    const message = parseDocumentWorkerRequest(value)
    if (!message) {
      const fallback = this.resolveInvalidEnvelope(value)
      this.send(createDocumentWorkerFailureMessage(fallback.jobId, fallback.generation, 'invalid-request'))
      return
    }
    if (message.type === 'cancel') {
      this.cancel(message.jobId, message.generation)
      return
    }
    if (message.type === 'asset-request') {
      await this.readAsset(message)
      return
    }
    await this.run(message)
  }

  /**
   * 释放宿主并取消活动任务。
   * @returns 无返回值。
   * @author zhenghq
   */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.active?.controller.abort()
    this.active = null
  }

  /**
   * 从非法消息中提取可用于回送错误的非敏感代际字段。
   * @param value 原始消息。
   * @returns 任务标识与代际；缺失时使用稳定占位值。
   * @author zhenghq
   */
  private resolveInvalidEnvelope(value: unknown): { jobId: string; generation: number } {
    const record = value && typeof value === 'object' ? value as Record<string, unknown> : {}
    const jobId = typeof record.jobId === 'string' && record.jobId.trim()
      ? record.jobId.slice(0, 128)
      : 'invalid-job'
    const generation = Number.isInteger(record.generation) && Number(record.generation) >= 1
      ? Number(record.generation)
      : 1
    return { jobId, generation }
  }

  /**
   * 处理匹配当前任务的取消请求；重复取消不会再次发送终态。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @returns 无返回值。
   * @author zhenghq
   */
  private cancel(jobId: string, generation: number): void {
    const active = this.active
    if (!active || active.jobId !== jobId || active.generation !== generation) return
    if (active.settled) return
    active.settled = true
    active.controller.abort()
    this.send(createDocumentWorkerCancelledMessage(jobId, generation))
  }

  /**
   * 处理当前任务已声明资源的读取请求，拒绝旧代际与未声明资源。
   * @param message 已校验资源请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  private async readAsset(message: DocumentWorkerAssetRequestMessage): Promise<void> {
    const active = this.active
    const allowed = Boolean(active &&
      active.jobId === message.jobId &&
      active.generation === message.generation &&
      active.assetIds.has(message.assetId) &&
      this.executor.readAsset)
    if (!allowed || !active || !this.executor.readAsset) {
      this.send(createDocumentWorkerAssetResultMessage(
        message.jobId,
        message.generation,
        message.requestId,
        message.assetId,
        { code: 'asset-not-found' }
      ))
      return
    }
    try {
      const result = await this.executor.readAsset(message.jobId, message.generation, message.assetId)
      if (this.disposed || this.active !== active || active.jobId !== message.jobId ||
        active.generation !== message.generation) return
      this.send(result.ok
        ? createDocumentWorkerAssetResultMessage(
            message.jobId,
            message.generation,
            message.requestId,
            message.assetId,
            { bytes: result.bytes, ...(result.mimeType ? { mimeType: result.mimeType } : {}) }
          )
        : createDocumentWorkerAssetResultMessage(
            message.jobId,
            message.generation,
            message.requestId,
            message.assetId,
            { code: result.code === 'asset-unavailable' ? result.code : 'asset-not-found' }
          ))
    } catch {
      if (this.disposed || this.active !== active) return
      this.send(createDocumentWorkerAssetResultMessage(
        message.jobId,
        message.generation,
        message.requestId,
        message.assetId,
        { code: 'asset-unavailable' }
      ))
    }
  }

  /**
   * 启动新请求；新任务会先取消旧任务，旧任务迟到响应被代际校验丢弃。
   * @param message 已校验的非取消请求。
   * @returns 执行完成 Promise。
   * @author zhenghq
   */
  private async run(message: Exclude<DocumentWorkerRequestMessage, { type: 'cancel' | 'asset-request' }>): Promise<void> {
    const previous = this.active
    if (previous && !previous.settled) {
      previous.controller.abort()
    }
    // 模式切换与单目标重试沿用同一任务：响应代际取 nextGeneration，并复用已声明资源集合。
    const generation = message.type === 'switch-mode' ||
      message.type === 'retry-failed-target' || message.type === 'retranslate-target'
      ? message.nextGeneration
      : message.generation
    const active: ActiveWorkerRequest = {
      jobId: message.jobId,
      generation,
      controller: new AbortController(),
      settled: false,
      assetIds: previous && previous.jobId === message.jobId ? previous.assetIds : new Set()
    }
    this.active = active
    const emit = (response: DocumentWorkerResponseMessage): void => {
      if (!this.isCurrent(active, response)) return
      if (active.settled) return
      if (response.type !== 'progress' && response.type !== 'translation-snapshot' &&
        response.type !== 'translation-update') {
        active.settled = true
      }
      this.send(response)
    }
    try {
      const resourceAwareEmit = (response: DocumentWorkerResponseMessage): void => {
        // 译文快照在翻译阶段开始时就携带完整资源声明，必须在终态之前登记，
        // 否则运行期渲染译文图片时宿主会以未声明资源为由拒绝读取。
        const declareAssets = (model: DocumentModel | undefined): void => {
          if (!model) return
          for (const asset of model.assets) active.assetIds.add(asset.assetId)
        }
        if (response.type === 'result') {
          declareAssets(response.payload.source)
          declareAssets(response.payload.translation)
        } else if (response.type === 'translation-snapshot') {
          declareAssets(response.payload.source)
          declareAssets(response.payload.translation)
        }
        emit(response)
      }
      await this.executor.execute(message, active.controller.signal, resourceAwareEmit)
      if (active.settled) return
      active.settled = true
      this.send(createDocumentWorkerFailureMessage(
        active.jobId,
        active.generation,
        'missing-terminal-message'
      ))
    } catch (error) {
      if (active.settled || this.active !== active) return
      active.settled = true
      if (active.controller.signal.aborted || resolveDocumentWorkerErrorCode(error) === 'cancelled') {
        this.send(createDocumentWorkerCancelledMessage(active.jobId, active.generation))
        return
      }
      this.send(createDocumentWorkerFailureMessage(
        active.jobId,
        active.generation,
        resolveDocumentWorkerErrorCode(error)
      ))
      // 保留脱敏函数调用，确保实现层始终经过统一错误信息策略。
      sanitizeDocumentWorkerError(error)
    }
  }

  /**
   * 判断响应是否仍属于当前活动任务。
   * @param active 当前活动请求。
   * @param response 待发送响应。
   * @returns 是否允许发送。
   * @author zhenghq
   */
  private isCurrent(active: ActiveWorkerRequest, response: DocumentWorkerResponseMessage): boolean {
    return this.active === active &&
      response.version === DOCUMENT_WORKER_PROTOCOL_VERSION &&
      response.jobId === active.jobId &&
      response.generation === active.generation
  }
}

/**
 * 创建 Electron utility process 消息桥，把父端口消息交给宿主处理。
 * @param host worker 宿主。
 * @param port 父端口最小接口。
 * @returns 注销函数。
 * @author zhenghq
 */
export function connectDocumentWorkerPort(
  host: DocumentWorkerHost,
  port: {
    on(event: 'message', listener: (event: { data: unknown }) => void): void
    off(event: 'message', listener: (event: { data: unknown }) => void): void
    postMessage(message: DocumentWorkerResponseMessage): void
  }
): () => void {
  const listener = (event: { data: unknown }): void => {
    void host.handle(event.data)
  }
  port.on('message', listener)
  return () => {
    port.off('message', listener)
    host.dispose()
  }
}


/** worker 生产执行器的文件解析、OCR、翻译、字体与 PDF 导出依赖。 */
