/**
 * 文档翻译工作区相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer, webUtils } from 'electron'
import type {
  Api,
  DocumentApprovedAssetRequest,
  DocumentApprovedExportRequest,
  DocumentApprovedSourceRequest,
  DocumentAssetResult,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResult,
  DocumentFileSelectionResult,
  DocumentHistoryEntry,
  DocumentPlatformCapability,
  DocumentRunRequest,
  DocumentRunResult,
  DocumentSourceResult,
  DocumentSwitchModeRequest,
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const documentApi = {
  /**
   * 通过主进程文件选择器一次导入并校验多个本地文档。
   * @returns 每个候选文件的选择、取消或拒绝结果。
   * @author zhenghq
   */
  selectDocumentFiles: (): Promise<DocumentFileSelectionResult[]> =>
    ipcRenderer.invoke('document:select-files'),
  /**
   * 重新校验拖放得到的本地路径，并在主进程登记为当前窗口可运行文件。
   * @param path 拖放文件对应的本地绝对路径。
   * @returns 选择、取消或拒绝结果。
   * @author zhenghq
   */
  approveDocumentFile: (path: string): Promise<DocumentFileSelectionResult> =>
    ipcRenderer.invoke('document:approve-file', path),
  /**
   * 重新校验拖放得到的多个本地路径，并在主进程登记为当前窗口可运行文件。
   * @param paths 拖放文件对应的本地绝对路径列表。
   * @returns 每个候选文件的选择或拒绝结果。
   * @author zhenghq
   */
  approveDocumentFiles: (paths: string[]): Promise<DocumentFileSelectionResult[]> =>
    ipcRenderer.invoke('document:approve-files', paths),
  /**
   * 查询当前平台是否允许启用文档翻译。
   * @returns 平台能力结果。
   * @author zhenghq
   */
  getDocumentPlatformCapability: (): Promise<DocumentPlatformCapability> =>
    ipcRenderer.invoke('document:get-platform-capability'),
  /**
   * 启动当前文档窗口已批准文件的翻译任务。
   * @param request 文件路径、任务代际与可选语言偏好。
   * @returns 主进程是否接受任务。
   * @author zhenghq
   */
  runDocument: (request: DocumentRunRequest): Promise<DocumentRunResult> =>
    ipcRenderer.invoke('document:run', request),
  /**
   * 在不重新解析或 OCR 的前提下切换当前文档的运行模式。
   * @param request 当前任务身份、新代际与目标模式。
   * @returns 主进程是否接受切换。
   * @author zhenghq
   */
  switchDocumentMode: (request: DocumentSwitchModeRequest): Promise<DocumentRunResult> =>
    ipcRenderer.invoke('document:switch-mode', request),
  /**
   * 使用新代际重新翻译当前文档中的失败项。
   * @param jobId 任务标识。
   * @param generation Renderer 生成的新任务代际。
   * @returns 主进程是否接受重试。
   * @author zhenghq
   */
  retryFailedDocument: (jobId: string, generation: number): Promise<DocumentRunResult> =>
    ipcRenderer.invoke('document:retry-failed', jobId, generation),
  /**
   * 使用新代际仅重试当前文档中的一个失败目标。
   * @param jobId 任务标识。
   * @param generation Renderer 生成的新任务代际。
   * @param targetId 稳定目标标识。
   * @returns 主进程是否接受重试。
   * @author zhenghq
   */
  retryFailedDocumentTarget: (jobId: string, generation: number, targetId: string): Promise<DocumentRunResult> =>
    ipcRenderer.invoke('document:retry-failed-target', jobId, generation, targetId),
  /**
   * 强制重新翻译当前文档中的指定译文目标。
   * @param jobId 任务标识。
   * @param generation Renderer 生成的新任务代际。
   * @param targetId 稳定目标标识。
   * @returns 主进程是否接受重译。
   * @author zhenghq
   */
  retranslateDocumentTarget: (jobId: string, generation: number, targetId: string): Promise<DocumentRunResult> =>
    ipcRenderer.invoke('document:retranslate-target', jobId, generation, targetId),
  /**
   * 取消当前文档翻译任务。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @returns 是否实际发出了取消请求。
   * @author zhenghq
   */
  cancelDocument: (jobId: string, generation: number): Promise<boolean> =>
    ipcRenderer.invoke('document:cancel', jobId, generation),
  /**
   * 释放已关闭文档标签对应的任务与资源。
   * @param jobId 任务标识。
   * @returns 是否找到并释放了任务服务。
   * @author zhenghq
   */
  releaseDocumentJob: (jobId: string): Promise<boolean> =>
    ipcRenderer.invoke('document:release', jobId),
  /**
   * 校验当前任务并导出完整或已确认的部分 PDF。
   * @param request 当前任务标识、代际与导出模式。
   * @returns 保存、取消或拒绝结果。
   * @author zhenghq
   */
  exportDocumentPdf: (request: DocumentExportRequest): Promise<DocumentExportResult> =>
    ipcRenderer.invoke('document:export-pdf', request),
  /**
   * 导出已重新授权历史文档中的已保存译文，不恢复旧任务。
   * @param request 已批准源信息、建议文件名与译文模型。
   * @returns 保存、取消或拒绝结果。
   * @author zhenghq
   */
  exportApprovedDocumentPdf: (
    request: DocumentApprovedExportRequest
  ): Promise<DocumentExportResult> =>
    ipcRenderer.invoke('document:export-approved-pdf', request),
  /**
   * 取消当前正在执行的文档 PDF 导出。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @returns 是否实际中止了导出。
   * @author zhenghq
   */
  cancelDocumentExport: (jobId: string, generation: number): Promise<boolean> =>
    ipcRenderer.invoke('document:cancel-export', { jobId, generation }),
  /**
   * 在系统文件管理器中定位当前任务最近一次成功导出的文件。
   * @param jobId 任务标识。
   * @param generation 任务代际。
   * @param filePath 主进程成功导出时返回的最终文件路径。
   * @returns 是否成功打开文件管理器。
   * @author zhenghq
   */
  openDocumentExportFolder: (
    jobId: string,
    generation: number,
    filePath?: string
  ): Promise<boolean> =>
    ipcRenderer.invoke('document:open-export-folder', { jobId, generation, filePath }),
  /**
   * 订阅文档 PDF 导出进度。
   * @param callback 接收阶段、总百分比与页级计数的回调。
   * @returns 取消订阅函数。
   * @author zhenghq
   */
  onDocumentExportProgress: (
    callback: (progress: DocumentExportProgress) => void
  ): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: DocumentExportProgress): void => {
      callback(progress)
    }
    ipcRenderer.on('document:export-progress', listener)
    return () => ipcRenderer.removeListener('document:export-progress', listener)
  },
  /**
   * 读取按更新时间倒序排列的文档任务安全摘要。
   * @returns 历史列表；不包含正文、源路径或资源字节。
   * @author zhenghq
   */
  listDocumentHistory: (): Promise<DocumentHistoryEntry[]> =>
    ipcRenderer.invoke('document:list-history'),
  /**
   * 打开指定历史任务的完整只读快照。
   * @param jobId 任务标识。
   * @returns 可恢复快照；任务不存在时返回 null。
   * @author zhenghq
   */
  openDocumentHistory: (jobId: string): Promise<{ snapshot: DocumentWorkspaceSnapshot } | null> =>
    ipcRenderer.invoke('document:open-history', jobId),
  /**
   * 删除指定任务历史及其源文件对应的翻译缓存。
   * @param jobId 任务标识。
   * @returns 是否实际删除了历史条目。
   * @author zhenghq
   */
  deleteDocumentHistory: (jobId: string): Promise<boolean> =>
    ipcRenderer.invoke('document:delete-history', jobId),
  /**
   * 清空全部文档翻译缓存与任务历史，不修改用户设置。
   * @returns 清空完成后的 Promise。
   * @author zhenghq
   */
  clearDocumentCache: (): Promise<void> =>
    ipcRenderer.invoke('document:clear-cache'),
  /**
   * 仅清空文档翻译缓存，不删除任务历史或修改用户设置。
   * @returns 清空完成后的 Promise。
   * @author zhenghq
   */
  clearDocumentTranslationCache: (): Promise<void> =>
    ipcRenderer.invoke('document:clear-translation-cache'),
  /**
   * 读取当前任务中的受控图片资源。
   * @param jobId 任务标识。
   * @param assetId 解析阶段生成的资源标识。
   * @returns 资源字节或稳定错误分类。
   * @author zhenghq
   */
  getDocumentAsset: (jobId: string, assetId: string): Promise<DocumentAssetResult> =>
    ipcRenderer.invoke('document:get-asset', jobId, assetId),
  /**
   * 读取当前活动 PDF 任务的原始字节，供 PDF.js 原生预览。
   * @param jobId 任务标识。
   * @returns 受控源文件读取结果。
   * @author zhenghq
   */
  getDocumentSource: (jobId: string): Promise<DocumentSourceResult> =>
    ipcRenderer.invoke('document:get-source', jobId),
  /**
   * 读取重新授权历史文件中的受控图片资源。
   * @param request 源文件快照与资源元数据。
   * @returns 资源字节或稳定错误分类。
   * @author zhenghq
   */
  getApprovedDocumentAsset: (request: DocumentApprovedAssetRequest): Promise<DocumentAssetResult> =>
    ipcRenderer.invoke('document:get-approved-asset', request),
  /**
   * 读取重新授权历史文件的源预览字节。
   * @param request 源文件路径、格式、大小与 SHA-256。
   * @returns 源预览字节或稳定错误分类。
   * @author zhenghq
   */
  getApprovedDocumentSource: (request: DocumentApprovedSourceRequest): Promise<DocumentSourceResult> =>
    ipcRenderer.invoke('document:get-approved-source', request),
  /**
   * 订阅文档翻译进度事件。
   * @param callback 进度快照回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onDocumentProgress(callback: (snapshot: DocumentWorkspaceSnapshot) => void) {
    const listener = (_event: unknown, snapshot: DocumentWorkspaceSnapshot): void => callback(snapshot)
    ipcRenderer.on('document:progress', listener)
    return () => ipcRenderer.removeListener('document:progress', listener)
  },
  /**
   * 订阅单个文档翻译区块的增量事件。
   * @param callback 块级译文更新回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onDocumentBlockTranslated(callback: (update: DocumentWorkspaceTranslationUpdate) => void) {
    const listener = (_event: unknown, update: DocumentWorkspaceTranslationUpdate): void => callback(update)
    ipcRenderer.on('document:block-translated', listener)
    return () => ipcRenderer.removeListener('document:block-translated', listener)
  },
  /**
   * 订阅文档翻译终态事件。
   * @param callback 终态快照回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onDocumentCompleted(callback: (snapshot: DocumentWorkspaceSnapshot) => void) {
    const listener = (_event: unknown, snapshot: DocumentWorkspaceSnapshot): void => callback(snapshot)
    ipcRenderer.on('document:completed', listener)
    return () => ipcRenderer.removeListener('document:completed', listener)
  },
  /**
   * 从 Electron 拖放 File 对象读取受信任的本地路径。
   * @param file Renderer 拖放事件中的文件对象。
   * @returns 文件绝对路径；非本地文件返回空字符串。
   * @author zhenghq
   */
  getDocumentDroppedFilePath(file: File): string {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  },
} satisfies Partial<Api>
