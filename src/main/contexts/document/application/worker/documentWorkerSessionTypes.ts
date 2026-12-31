/**
 * 文档 worker Session 的依赖契约与内部状态类型。
 * @author zhenghq
 */
import type { ComponentId } from '../../../../../shared/optionalComponents'
import type { DocumentTranslationCacheEntry } from '../../../../../shared/contexts/document/domain/documentTranslation'
import type {
  DocumentAssetResult,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResult,
  DocumentRunRequest,
  DocumentSourceResult,
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from '../../../../../shared/contexts/document/domain/documentWorkspace'
import type { DocumentWorkerProcess } from './documentWorkerClient'
import type { DocumentWorkerTranslationRpcRequest } from './documentWorkerTranslationRpc'
import type { DocumentWorkerStartOptions } from './documentWorkerProductionEntry'

export interface DocumentWorkerSaveDialogResult {
  /** 用户是否取消保存。 */
  canceled: boolean
  /** 用户选择的保存路径。 */
  filePath?: string
}

/** 文档 worker Session 的主进程依赖。 */
export interface DocumentWorkerSessionDependencies {
  /** 为固定组件准备资源，返回完整目录或取消的 null。@author zhenghq */
  prepareComponent?: (id: ComponentId, allowDownload?: boolean) => Promise<string | null>
  /** 判断路径是否已由当前文档窗口批准。 */
  isApprovedPath(path: string): boolean
  /** 创建 utility process。 */
  createProcess(path: string): DocumentWorkerProcess
  /** 返回不含凭据的 worker 启动配置。 */
  startOptions(): DocumentWorkerStartOptions
  /** 推送运行中快照。 */
  sendProgress(snapshot: DocumentWorkspaceSnapshot): void
  /** 推送终态快照。 */
  sendCompleted(snapshot: DocumentWorkspaceSnapshot): void
  /**
   * 记录一次成功产出译文的文档任务。
   * @param targetLang 当前任务冻结的实际目标语言，未知时为 undefined。
   * @returns 无返回值。
   * @author zhenghq
   */
  onTranslationCompleted?(targetLang: string | undefined): void
  /** 推送可立即渲染的单个译文区块。 */
  sendTranslationUpdate?(update: DocumentWorkspaceTranslationUpdate): void
  /** 推送受控 PDF 导出进度。 */
  sendExportProgress?(progress: DocumentExportProgress): void
  /** 在系统文件管理器中定位最近一次成功导出的文件。 */
  openExportFolder?(filePath: string): Promise<void>
  /** 使用主进程凭据执行流式翻译。 */
  translate(
    request: DocumentWorkerTranslationRpcRequest,
    signal: AbortSignal,
    onDelta: (delta: string) => void
  ): Promise<string>
  /** 显示 PDF 保存对话框。 */
  showSaveDialog(suggestedName: string): Promise<DocumentWorkerSaveDialogResult>
  /** 将 PDF 字节写入用户选择的位置。 */
  writeFile(path: string, bytes: Uint8Array): Promise<void>
  /** 将已完成的临时 PDF 原子替换为目标文件。 */
  rename(source: string, target: string): Promise<void>
  /** 清理写入或替换失败时遗留的临时文件。 */
  unlink(path: string): Promise<void>
  /** 读取主进程已缓存的资源字节。 */
  getAssetBytes(assetId: string): Promise<Uint8Array | null>
  /** 读取当前任务的源文件字节。 */
  getSourceBytes(path?: string): Promise<DocumentSourceResult>
  /** 读取当前任务代际的持久化翻译缓存。 */
  readTranslationCache?(key: string): Promise<DocumentTranslationCacheEntry | null>
  /** 写入当前任务代际的完整成功目标翻译缓存。 */
  writeTranslationCache?(key: string, value: DocumentTranslationCacheEntry): Promise<void>
  /**
   * 保存完成或部分完成任务的完整历史快照；失败不得影响任务终态。
   * @param snapshot 当前终态快照。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveHistory?(snapshot: DocumentWorkspaceSnapshot): Promise<void>
  /**
   * 更新历史记录的导出状态；失败不得把成功导出反向标记为失败。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param status 导出状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  updateHistoryExportStatus?(jobId: string, generation: number, status: 'saved'): Promise<void>
}

/** Session 当前任务的最小状态。 */
export interface SessionJob {
  /** 任务标识。 */
  jobId: string
  /** 当前代际。 */
  generation: number
  /** 最近一次接受的快照。 */
  snapshot: DocumentWorkspaceSnapshot
  /** 接受任务时已校验的源文件路径；用于解析完成前读取原始预览。 */
  sourcePath: string
  /** 是否已收到终态。 */
  settled: boolean
  /** 导出请求等待器。 */
  exportRequest: PendingExport | null
  /** 本代际最近一次成功导出的文件路径。 */
  lastExportPath?: string
  /** 本代际是否已尝试保存历史快照，保证每个代际最多尝试一次。 */
  historySaved: boolean
  /** 同一任务跨代际重试时不重复统计。 */
  usageRecorded?: boolean
}

/** 当前等待 worker 返回的导出请求。 */
export interface PendingExport {
  /** 对应任务标识。 */
  jobId: string
  /** 对应任务代际。 */
  generation: number
  /** 完成导出 Promise。 */
  resolve(result: DocumentExportResult): void
}

/** 当前等待 worker 返回的资源请求。 */
export interface PendingAsset {
  /** 对应任务标识。 */
  jobId: string
  /** 对应任务代际。 */
  generation: number
  /** 对应资源标识。 */
  assetId: string
  /** 请求成功时返回 MIME 与字节，失败时返回稳定分类。 */
  resolve(result: DocumentAssetResult): void
}

