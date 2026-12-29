import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { Locale } from '../shared/i18n/locale'
import type {
  Api,
  LogEntry,
  TranslatePayload,
  TranslateDeltaPayload,
  PopupAutoSizeRequest,
  PopupLanguageInteractionScope,
  ManualTranslateRequest,
  Settings,
  DeepLxStatus,
  DeepLxConfigPatch,
  DingTalkConfigPatch,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  MacOSQuarantineResult,
  UpdateStatus,
  EdgeSpeechChunkContext,
  EdgeSpeechResult,
  PronunciationAudioResult,
  PronunciationResult,
  OcrSelectionBeginPayload,
  OcrSelectionReadyPayload,
  OcrSelectionBounds,
  OcrPanelPinRequest,
  OcrSelectionFailedPayload,
  OcrSelectionSnapshotPayload,
  OcrStatus,
  ScreenshotToastKind,
  ScreenshotOcrActionRequest,
  ScreenshotOcrActionResult,
  ScreenshotAnnotatedExportRequest,
  ScreenshotExportImageRequest,
  ScreenshotExportImageResult,
  ScreenshotPinCreateRequest,
  ScreenshotPinCreateResult,
  ScreenshotPinDragRequest,
  ScreenshotPinWheelRequest,
  ScreenshotPinContextMenuRequest,
  ScreenshotPinInitPayload,
  ScreenshotOcrRecognizeResult,
  WebReaderState,
  WebPagePdfExportResult,
  WebTranslationExtractionPayload,
  WebTranslationMode,
  WebTranslationProgressPayload,
  WebTranslationRunPayload,
  WebTranslationRunRequest,
  WebViewBounds,
  CaptureDiagnosticsSummary,
  GlobalShortcutRegistrationState,
  RealtimeSubtitleSnapshot,
  RealtimeSubtitleViewModel,
  RealtimeSubtitleWindowAppearance,
  RealtimeSubtitleMouseInteractionScope,
  RealtimeSubtitlePointerPoint,
  RealtimeSubtitleWindowMoveRequest,
  RealtimeSubtitleDragHitArea,
  DocumentFileSelectionResult,
  DocumentPlatformCapability,
  DocumentAssetResult,
  DocumentApprovedAssetRequest,
  DocumentApprovedSourceRequest,
  DocumentApprovedExportRequest,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResult,
  DocumentHistoryEntry,
  TranslationHistoryEntry,
  DocumentRunRequest,
  DocumentRunResult,
  DocumentSwitchModeRequest,
  DocumentSourceResult,
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from '../shared/types'

/** 同步读取主进程当前已解析的界面语言，供首屏脚本在 DOM 渲染前使用。 */
function getSelectionTranslatorLocale(): Locale {
  try {
    const locale = ipcRenderer.sendSync('i18n:get-current-locale')
    return locale === 'zh-CN' ? 'zh-CN' : 'en-US'
  } catch {
    // 同步通道不可用时保持英文兜底，避免 preload 异常导致整个 API 未暴露。
    return 'en-US'
  }
}

contextBridge.exposeInMainWorld('getSelectionTranslatorLocale', getSelectionTranslatorLocale)

/**
 * 同步读取主进程是否启用 Windows 7 兼容外观。
 * @returns 当前运行时启用 Win7 兼容模式时返回 true。
 * @author zhenghq
 */
function getSelectionTranslatorWin7Compatibility(): boolean {
  try {
    return ipcRenderer.sendSync('app:get-win7-compatibility') === true
  } catch {
    // 同步通道不可用时保持现代系统外观，避免 preload 异常阻断其余 API。
    return false
  }
}

contextBridge.exposeInMainWorld(
  'getSelectionTranslatorWin7Compatibility',
  getSelectionTranslatorWin7Compatibility
)

let ocrPanelTranslationSequence = 0

/**
 * 发起 OCR 面板翻译，在调用前订阅请求专属增量，并在结束后释放监听。
 * @param channel 截图面板或独立结果窗口的翻译通道。
 * @param payload 原文和可选截图会话号。
 * @param onDelta 接收当前请求的译文增量。
 * @returns 完整译文，失败时透传错误。
 * @author zhenghq
 */
async function invokeOcrPanelTranslation(
  channel: 'ocr-selection:panel-translate' | 'ocr-result:translate',
  payload: { text: string; sessionId?: number },
  onDelta: (delta: string) => void
): Promise<string> {
  const requestId = `ocr-panel-${++ocrPanelTranslationSequence}`
  /** 仅转发本请求的合法增量。@param _event IPC 事件。@param value 增量负载。@returns 无返回值。@author zhenghq */
  const listener = (_event: unknown, value: { requestId: string; delta: string }): void => {
    if (value?.requestId === requestId && typeof value.delta === 'string') onDelta(value.delta)
  }
  ipcRenderer.on('ocr-panel:translation-delta', listener)
  try {
    return await ipcRenderer.invoke(channel, { ...payload, requestId })
  } finally {
    ipcRenderer.removeListener('ocr-panel:translation-delta', listener)
  }
}

const api: Api = {
  /**
   * 最小化当前受信任窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  windowMinimize() {
    ipcRenderer.send('window:minimize')
  },
  /**
   * 切换当前受信任窗口的最大化或恢复状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  windowToggleMaximize() {
    ipcRenderer.send('window:toggle-maximize')
  },
  /**
   * 关闭当前受信任窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  windowClose() {
    ipcRenderer.send('window:close')
  },
  /**
   * 读取当前受信任窗口是否已最大化。
   * @returns 最大化状态。
   * @author zhenghq
   */
  windowIsMaximized() {
    return ipcRenderer.invoke('window:is-maximized')
  },
  /**
   * 订阅当前受信任窗口的最大化状态变化。
   * @param callback 最大化状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onWindowMaximizedChanged(callback: (maximized: boolean) => void) {
    const listener = (_event: unknown, maximized: boolean): void => callback(maximized)
    ipcRenderer.on('window:maximized-changed', listener)
    return () => ipcRenderer.removeListener('window:maximized-changed', listener)
  },
  /**
   * 订阅翻译结果。
   * @param callback 翻译负载回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onResult(callback: (payload: TranslatePayload) => void) {
    const listener = (_event: unknown, payload: TranslatePayload): void => callback(payload)
    ipcRenderer.on('translate:result', listener)
    return () => ipcRenderer.removeListener('translate:result', listener)
  },
  /**
   * 订阅流式翻译增量。
   * @param callback 增量负载回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onTranslateDelta(callback: (payload: TranslateDeltaPayload) => void) {
    const listener = (_event: unknown, payload: TranslateDeltaPayload): void => callback(payload)
    ipcRenderer.on('translate:delta', listener)
    return () => ipcRenderer.removeListener('translate:delta', listener)
  },
  /**
   * 订阅主进程打开手动翻译模式的通知。
   * @param callback 手动翻译打开回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onManualTranslateOpen(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('manual-translate:open', listener)
    return () => ipcRenderer.removeListener('manual-translate:open', listener)
  },
  /**
   * 订阅主进程切回划词翻译模式的通知。
   * @param callback 划词模式打开回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onSelectionMode(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('popup:selection-mode', listener)
    return () => ipcRenderer.removeListener('popup:selection-mode', listener)
  },
  /**
   * 请求主进程显示并固定手动翻译模式。
   * @returns 无返回值。
   * @author zhenghq
   */
  openManualTranslate() {
    ipcRenderer.send('manual-translate:open-request')
  },
  /**
   * 复制文本到系统剪贴板。
   * @param text 待复制文本。
   * @returns 系统剪贴板写入完成；失败时拒绝。
   * @author zhenghq
   */
  copy(text: string): Promise<void> {
    return ipcRenderer.invoke('popup:copy', text)
  },
  /**
   * 读取系统剪贴板中的纯文本。
   * @returns 剪贴板文本；无文本时返回空字符串。
   * @author zhenghq
   */
  readClipboardText(): Promise<string> {
    return ipcRenderer.invoke('clipboard:read-text')
  },
  /**
   * 查询单个英文单词的 IPA 音标。
   * @param word 已由 Renderer 识别出的英文单词。
   * @returns 主进程返回的脱敏音标结果。
   * @author zhenghq
   */
  lookupPronunciation: (word: string, requestId?: string): Promise<PronunciationResult> =>
    ipcRenderer.invoke('pronunciation:lookup', word, requestId),
  /**
   * 下载当前音标结果中已登记的词典音频。
   * @param word 当前查询词。
   * @param variantId 主进程返回的变体标识。
   * @returns 临时音频字节或脱敏错误。
   * @author zhenghq
   */
  fetchPronunciationAudio: (
    word: string,
    variantId: string,
    requestId?: string
  ): Promise<PronunciationAudioResult> =>
    ipcRenderer.invoke('pronunciation:audio', word, variantId, requestId),
  /**
   * 取消当前音标查询或音频下载。
   * @param requestId Renderer 生成的请求 ID。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelPronunciationRequest(requestId: string): void {
    ipcRenderer.send('pronunciation:cancel', requestId)
  },
  /**
   * 通知主进程暂停或恢复音标交互期间的自动隐藏。
   * @param active 是否处于音标交互状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPronunciationInteraction(active: boolean): void {
    ipcRenderer.send('pronunciation:interaction', active)
  },
  /**
   * 关闭翻译弹窗。
   * @returns 无返回值。
   * @author zhenghq
   */
  hide() {
    ipcRenderer.send('popup:hide')
  },
  /**
   * 通知主进程语言选择器进入或退出交互保护期。
   * @param active 语言选择器是否正在交互或重译。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPopupLanguageInteraction(active: boolean, scope: PopupLanguageInteractionScope = 'selector'): void {
    ipcRenderer.send('popup:language-interaction', active, scope)
  },
  /**
   * 请求主进程按内容自然尺寸调整弹窗大小。
   * @param size 目标尺寸。
   * @returns 无返回值。
   * @author zhenghq
   */
  resizePopup(size: PopupAutoSizeRequest) {
    ipcRenderer.send('popup:resize', size)
  },
  /**
   * 用户拖动右下角时请求调整弹窗尺寸，不受内容自适应上限约束。
   * @param size 用户目标尺寸。
   * @returns 无返回值。
   * @author zhenghq
   */
  resizePopupManually(size: PopupAutoSizeRequest) {
    ipcRenderer.send('popup:resize-manual', size)
  },
  /**
   * 从翻译弹窗打开设置窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  openSettings() {
    ipcRenderer.send('settings:open')
  },
  /**
   * 通知主进程设置窗口已收到真实指针按下。
   *
   * 后台设置页可能被临时撤销可聚焦性，全局钩子无法可靠区分窗口矩形重叠与
   * 真实点击；由设置页 renderer 回执才能安全恢复输入能力。
   * @returns 无返回值。
   * @author zhenghq
   */
  notifySettingsWindowPointerDown() {
    ipcRenderer.send('settings:pointerdown')
  },
  /**
   * 打开或聚焦独立文档翻译工作台。
   * @returns 无返回值。
   * @author zhenghq
   */
  openDocumentWorkspace() {
    ipcRenderer.send('document:open')
  },
  /**
   * 启动实时字幕采集与翻译。
   * @returns 启动后的字幕快照。
   * @author zhenghq
   */
  startRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:start'),
  /**
   * 停止实时字幕采集并释放音频资源。
   * @returns 停止后的字幕快照。
   * @author zhenghq
   */
  stopRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:stop'),
  /**
   * 暂停实时字幕识别。
   * @returns 暂停后的字幕快照。
   * @author zhenghq
   */
  pauseRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:pause'),
  /**
   * 恢复实时字幕识别。
   * @returns 恢复后的字幕快照。
   * @author zhenghq
   */
  resumeRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:resume'),
  /**
   * 读取实时字幕当前状态。
   * @returns 当前字幕快照。
   * @author zhenghq
   */
  getRealtimeSubtitleStatus: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:get-status'),
  /**
   * 打开 macOS 屏幕录制权限设置页。
   * @returns 打开完成后的 Promise。
   * @author zhenghq
   */
  openRealtimeSubtitleScreenRecordingSettings: (): Promise<void> =>
    ipcRenderer.invoke('subtitle:open-screen-recording-settings'),
  /**
   * 订阅实时字幕快照。
   * @param callback 字幕快照回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitleUpdate(callback: (snapshot: RealtimeSubtitleSnapshot) => void) {
    const listener = (_event: unknown, snapshot: RealtimeSubtitleSnapshot): void => callback(snapshot)
    ipcRenderer.on('subtitle:update', listener)
    return () => ipcRenderer.removeListener('subtitle:update', listener)
  },
  /**
   * 订阅字幕窗专用视图模型。
   * @param callback 视图模型回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitleViewModel(callback: (viewModel: RealtimeSubtitleViewModel) => void) {
    const listener = (_event: unknown, viewModel: RealtimeSubtitleViewModel): void => callback(viewModel)
    ipcRenderer.on('subtitle:view-model', listener)
    return () => ipcRenderer.removeListener('subtitle:view-model', listener)
  },
  /**
   * 订阅字幕窗外观设置。
   * @param callback 外观设置回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitleAppearance(
    callback: (appearance: RealtimeSubtitleWindowAppearance) => void
  ) {
    const listener = (_event: unknown, appearance: RealtimeSubtitleWindowAppearance): void =>
      callback(appearance)
    ipcRenderer.on('subtitle:appearance', listener)
    return () => ipcRenderer.removeListener('subtitle:appearance', listener)
  },
  /**
   * 订阅主进程轮询到的全局指针位置。
   * @param callback 指针位置回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitlePointerPoint(callback: (point: RealtimeSubtitlePointerPoint) => void) {
    const listener = (_event: unknown, point: RealtimeSubtitlePointerPoint): void => {
      if (
        Number.isFinite(point?.x) &&
        Number.isFinite(point.y) &&
        typeof point.insideDragArea === 'boolean'
      ) callback(point)
    }
    ipcRenderer.on('subtitle:pointer-point', listener)
    return () => ipcRenderer.removeListener('subtitle:pointer-point', listener)
  },
  /**
   * 切换字幕窗局部鼠标交互，使点击穿透模式下仍可操作右上角工具栏。
   * @param active 是否进入交互状态。
   * @param scope 交互范围。
   * @returns 无返回值。
   * @author zhenghq
   */
  setRealtimeSubtitleMouseInteraction(
    active: boolean,
    scope: RealtimeSubtitleMouseInteractionScope = 'toolbar'
  ): void {
    ipcRenderer.send('subtitle:mouse-interaction', active, scope)
  },
  /**
   * 将字幕窗移动到新的全局位置。
   * @param request 窗口拖动请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  moveRealtimeSubtitleWindow(request: RealtimeSubtitleWindowMoveRequest): void {
    ipcRenderer.send('subtitle:move-window', request)
  },
  /**
   * 同步拖拽按钮真实矩形，让主进程在点击穿透模式下准确放行鼠标。
   * @param area 相对字幕窗口内容区的拖拽按钮矩形。
   * @returns 无返回值。
   * @author zhenghq
   */
  setRealtimeSubtitleDragHitArea(area: RealtimeSubtitleDragHitArea): void {
    ipcRenderer.send('subtitle:drag-hit-area', area)
  },
  /**
   * 同步字幕卡片真实矩形，让主进程只拦截字幕框内部的鼠标事件。
   * @param area 相对字幕窗口内容区的字幕卡片矩形。
   * @returns 无返回值。
   * @author zhenghq
   */
  setRealtimeSubtitleCardHitArea(area: RealtimeSubtitleDragHitArea): void {
    ipcRenderer.send('subtitle:card-hit-area', area)
  },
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
  /**
   * 打开内置网页翻译阅读器。
   * @param url 可选初始 URL。
   * @returns 无返回值。
   * @author zhenghq
   */
  openWebReader(url?: string) {
    ipcRenderer.send('webview:open', url)
  },
  /**
   * 关闭内置网页翻译阅读器。
   * @returns 无返回值。
   * @author zhenghq
   */
  closeWebReader() {
    ipcRenderer.send('webview:close')
  },
  /**
   * 导航到地址栏提交的网页。
   * @param url 用户输入的 URL。
   * @returns 导航状态。
   * @author zhenghq
   */
  navigateWebReader: (url: string): Promise<WebReaderState> => ipcRenderer.invoke('webview:navigate', url),
  /** 阅读器后退。 */
  webViewBack: (): void => ipcRenderer.send('webview:back'),
  /** 阅读器前进。 */
  webViewForward: (): void => ipcRenderer.send('webview:forward'),
  /** 刷新当前网页。 */
  webViewReload: (): void => ipcRenderer.send('webview:reload'),
  /**
   * 同步原生 WebContentsView 矩形。
   * @param bounds Renderer 占位区矩形。
   * @returns 无返回值。
   * @author zhenghq
   */
  webViewSetBounds: (bounds: WebViewBounds): void => ipcRenderer.send('webview:set-bounds', bounds),
  /** 显式提取当前网页。 */
  webTranslateExtract: (): Promise<WebTranslationExtractionPayload> => ipcRenderer.invoke('web-translate:extract'),
  /**
   * 启动网页批量翻译。
   * @param request 可选翻译范围。
   * @returns 批量翻译结果。
   * @author zhenghq
   */
  webTranslateRun: (request?: WebTranslationRunRequest): Promise<WebTranslationRunPayload> =>
    ipcRenderer.invoke('web-translate:run', request),
  /** 取消网页批量翻译。 */
  webTranslateCancel: (): void => ipcRenderer.send('web-translate:cancel'),
  /**
   * 设置网页原文或译文展示模式。
   * @param mode 原文或译文模式。
   * @returns 写回统计。
   * @author zhenghq
   */
  webTranslateSetMode: (mode: WebTranslationMode) => ipcRenderer.invoke('web-translate:set-mode', mode),
  /**
   * 将当前网页译文导出为带水印 PDF。
   * @returns 保存、取消或拒绝结果。
   * @author zhenghq
   */
  exportWebPagePdf: (): Promise<WebPagePdfExportResult> =>
    ipcRenderer.invoke('web-translate:export-pdf'),
  /**
   * 订阅阅读器导航状态。
   * @param callback 状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onWebReaderState(callback: (state: WebReaderState) => void) {
    const listener = (_event: unknown, state: WebReaderState): void => callback(state)
    ipcRenderer.on('web-reader:state', listener)
    return () => ipcRenderer.removeListener('web-reader:state', listener)
  },
  /**
   * 订阅网页翻译进度。
   * @param callback 进度回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onWebTranslateProgress(callback: (progress: WebTranslationProgressPayload) => void) {
    const listener = (_event: unknown, progress: WebTranslationProgressPayload): void => callback(progress)
    ipcRenderer.on('web-translate:progress', listener)
    return () => ipcRenderer.removeListener('web-translate:progress', listener)
  },
  /** 订阅页面内容更新提示。 */
  onWebTranslatePageUpdated(callback: (updated: boolean) => void) {
    const listener = (_event: unknown, updated: boolean): void => callback(updated)
    ipcRenderer.on('web-translate:page-updated', listener)
    return () => ipcRenderer.removeListener('web-translate:page-updated', listener)
  },
  /**
   * 停止后台翻译服务并退出应用。
   * @returns 无返回值。
   * @author zhenghq
   */
  stopService() {
    ipcRenderer.send('settings:stop-service')
  },
  /**
   * 设置翻译弹窗是否固定。
   * @param pinned 是否固定弹窗。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPinned(pinned: boolean) {
    ipcRenderer.send('popup:set-pinned', pinned)
  },
  /**
   * 订阅翻译弹窗固定状态变化。
   * @param callback 固定状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPinnedChanged(callback: (pinned: boolean) => void) {
    const listener = (_event: unknown, pinned: boolean): void => callback(pinned)
    ipcRenderer.on('popup:pinned', listener)
    return () => ipcRenderer.removeListener('popup:pinned', listener)
  },
  /**
   * 订阅人工调整尺寸后的锁定通知，停止渲染进程内容自适应测量。
   * @param callback 尺寸被人工锁定时的回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPopupSizeLocked(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('popup:size-locked', listener)
    return () => ipcRenderer.removeListener('popup:size-locked', listener)
  },
  /**
   * 订阅主进程完成弹窗隐藏的通知。
   * @param callback 弹窗隐藏后的清理回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPopupHidden(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('popup:hidden', listener)
    return () => ipcRenderer.removeListener('popup:hidden', listener)
  },
  /**
   * 翻译当前选中文字。
   * @returns 无返回值。
   * @author zhenghq
   */
  translateSelection() {
    ipcRenderer.send('selection:translate')
  },
  /** 订阅划词译按钮显示事件；参数为回调，返回取消订阅方法。@author zhenghq */
  onSelectionButtonShow(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('selection:button:show', listener)
    return () => ipcRenderer.removeListener('selection:button:show', listener)
  },
  /** 订阅外部输入框语言选择器打开事件；参数为回调，返回取消订阅方法。@author zhenghq */
  onTripleSpaceLanguagePickerShow(callback: (targetLang: string) => void) {
    const listener = (_event: unknown, targetLang: string): void => callback(targetLang)
    ipcRenderer.on('selection:language-picker:show', listener)
    return () => ipcRenderer.removeListener('selection:language-picker:show', listener)
  },
  /** 订阅外部输入框翻译状态；参数为回调，返回取消订阅方法。@author zhenghq */
  onTripleSpaceLanguagePickerUpdate(callback: (payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }) => void) {
    const listener = (_event: unknown, payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }): void => callback(payload)
    ipcRenderer.on('selection:language-picker:update', listener)
    return () => ipcRenderer.removeListener('selection:language-picker:update', listener)
  },
  /** 发送经主进程校验的目标语言变化；参数为目标语言，无返回值。@author zhenghq */
  changeTripleSpaceTargetLanguage(targetLang: string) {
    ipcRenderer.send('selection:language-picker:change', targetLang)
  },
  /** 打开三击空格原生菜单；参数为可选模型菜单类型，无返回值。@author zhenghq */
  openTripleSpaceLanguageMenu(kind?: 'model') {
    ipcRenderer.send('selection:language-picker:open', kind)
  },
  /**
   * 请求主进程打开 OCR 框选窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  openOcrSelection() {
    ipcRenderer.send('ocr-selection:open')
  },
  /**
   * 请求主进程读取剪贴板图片并进行 OCR 翻译。
   * @returns 无返回值。
   * @author zhenghq
   */
  translateClipboardImage() {
    ipcRenderer.send('ocr-clipboard:translate')
  },
  /**
   * 订阅 OCR 框选模式开始通知：覆盖窗口已显示但屏幕快照尚未就绪。
   * @param callback 框选开始回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrSelectionBegin(callback: (payload: OcrSelectionBeginPayload) => void) {
    const listener = (_event: unknown, payload: OcrSelectionBeginPayload): void => callback(payload)
    ipcRenderer.on('ocr-selection:begin', listener)
    return () => ipcRenderer.removeListener('ocr-selection:begin', listener)
  },
  /**
   * 确认 Renderer 已清理旧截图会话并完成新会话初始化。
   * @param payload 当前截图会话序号。
   * @returns 无返回值。
   * @author zhenghq
   */
  confirmOcrSelectionReady(payload: OcrSelectionReadyPayload) {
    ipcRenderer.send('ocr-selection:ready', payload)
  },
  /**
   * 订阅 OCR 屏幕快照就绪通知，用于填充覆盖层背景图。
   * @param callback 快照就绪回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrSelectionSnapshot(callback: (payload: OcrSelectionSnapshotPayload) => void) {
    const listener = (_event: unknown, payload: OcrSelectionSnapshotPayload): void => callback(payload)
    ipcRenderer.on('ocr-selection:snapshot', listener)
    return () => ipcRenderer.removeListener('ocr-selection:snapshot', listener)
  },
  /**
   * 订阅 OCR 屏幕采集失败通知，覆盖窗口需立即退出框选模式。
   * @param callback 采集失败回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrSelectionFailed(callback: (payload: OcrSelectionFailedPayload) => void) {
    const listener = (_event: unknown, payload: OcrSelectionFailedPayload): void => callback(payload)
    ipcRenderer.on('ocr-selection:failed', listener)
    return () => ipcRenderer.removeListener('ocr-selection:failed', listener)
  },
  /**
   * 提交 OCR 框选截图区域。
   * @param bounds 框选区域。
   * @returns 无返回值。
   * @author zhenghq
   */
  submitOcrSelection(bounds: OcrSelectionBounds) {
    ipcRenderer.send('ocr-selection:submit', bounds)
  },
  /**
   * 取消 OCR 框选。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelOcrSelection() {
    ipcRenderer.send('ocr-selection:cancel')
  },
  /**
   * 请求对当前截图选区执行文字识别，不关闭截图窗口。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  recognizeOcrSelection(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:recognize', request)
  },
  /**
   * 请求将当前截图选区送入现有 OCR 翻译流程。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  translateOcrSelection(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:translate', request)
  },
  /** 将识别结果转为独立置顶窗口；参数为结果数据，返回创建完成状态。@author zhenghq */
  pinOcrPanel(payload: OcrPanelPinRequest): Promise<void> {
    return ipcRenderer.invoke('ocr-selection:panel-pin', payload)
  },
  /** 获取独立 OCR 窗口数据；返回当前窗口数据或空值。@author zhenghq */
  getPinnedOcrPanel(): Promise<OcrPanelPinRequest | null> {
    return ipcRenderer.invoke('ocr-result:init')
  },
  /** 通知独立 OCR 内容首帧已就绪；无参数和返回值。@author zhenghq */
  notifyPinnedOcrPanelReady(): void {
    ipcRenderer.send('ocr-result:ready')
  },
  /** 翻译独立窗口原文；参数为原文与增量回调，返回完整译文。@author zhenghq */
  translatePinnedOcrText(text: string, onDelta: (delta: string) => void): Promise<string> {
    return invokeOcrPanelTranslation('ocr-result:translate', { text }, onDelta)
  },
  /** 设置独立窗口置顶状态；参数为状态，无返回值。@author zhenghq */
  setPinnedOcrPanel(pinned: boolean): void {
    ipcRenderer.send('ocr-result:set-pinned', pinned)
  },
  /** 缩放独立 OCR 窗口并保留当前位置；参数为目标逻辑尺寸，无返回值。@author zhenghq */
  resizePinnedOcrPanel(size: PopupAutoSizeRequest): void {
    ipcRenderer.send('ocr-result:resize', size)
  },
  /** 关闭独立 OCR 窗口；无返回值。@author zhenghq */
  closePinnedOcrPanel(): void {
    ipcRenderer.send('ocr-result:close')
  },
  /** 在截图面板翻译文字。@param text OCR 原文。@param sessionId 当前会话。@param onDelta 增量回调。@returns 完整译文。@author zhenghq */
  translateOcrPanelText(text: string, sessionId: number, onDelta: (delta: string) => void): Promise<string> {
    return invokeOcrPanelTranslation('ocr-selection:panel-translate', { text, sessionId }, onDelta)
  },
  /**
   * 请求将当前截图选区图片复制到系统剪贴板。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  copyOcrSelectionImage(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:copy-image', request)
  },
  /**
   * 请求将当前截图选区图片保存到本地磁盘。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveOcrSelectionImage(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:save-image', request)
  },
  /**
   * 请求将 Renderer 合成的带标注 PNG 复制到系统剪贴板。
   * @param request 带标注导出请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  copyAnnotatedOcrSelectionImage(request: ScreenshotAnnotatedExportRequest) {
    ipcRenderer.send('ocr-selection:copy-annotated-image', request)
  },
  /**
   * 请求将 Renderer 合成的带标注 PNG 保存到本地磁盘。
   * @param request 带标注导出请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveAnnotatedOcrSelectionImage(request: ScreenshotAnnotatedExportRequest) {
    ipcRenderer.send('ocr-selection:save-annotated-image', request)
  },
  /**
   * 将当前带标注截图创建为独立置顶贴图窗口。
   * @param request 贴图创建请求。
   * @returns 创建结果与当前贴图数量。
   * @author zhenghq
   */
  createScreenshotPin(request: ScreenshotPinCreateRequest): Promise<ScreenshotPinCreateResult> {
    return ipcRenderer.invoke('ocr-selection:create-pin', request)
  },
  /**
   * 拖动指定贴图到新的全局位置。
   * @param request 拖动请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  dragScreenshotPin(request: ScreenshotPinDragRequest) {
    ipcRenderer.send('screenshot-pin:drag', request)
  },
  /**
   * 调整指定贴图的缩放或透明度。
   * @param request 滚轮请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  wheelScreenshotPin(request: ScreenshotPinWheelRequest) {
    ipcRenderer.send('screenshot-pin:wheel', request)
  },
  /**
   * 关闭指定贴图。
   * @param pinId 贴图实例标识。
   * @returns 无返回值。
   * @author zhenghq
   */
  closeScreenshotPin(pinId: number) {
    ipcRenderer.send('screenshot-pin:close', pinId)
  },
  /**
   * 打开指定贴图的右键菜单。
   * @param request 菜单请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  showScreenshotPinContextMenu(request: ScreenshotPinContextMenuRequest) {
    ipcRenderer.send('screenshot-pin:context-menu', request)
  },
  /**
   * 订阅贴图窗口初始化负载。
   * @param callback 初始化回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onScreenshotPinInit(callback: (payload: ScreenshotPinInitPayload) => void) {
    const listener = (_event: unknown, payload: ScreenshotPinInitPayload): void => callback(payload)
    ipcRenderer.on('screenshot-pin:init', listener)
    return () => ipcRenderer.removeListener('screenshot-pin:init', listener)
  },
  /**
   * 请求主进程按当前选区返回原始分辨率 PNG，供带标注导出合成底图。
   * @param request 原图导出请求负载。
   * @returns 原始分辨率选区 PNG 字节。
   * @author zhenghq
   */
  requestOcrSelectionExportImage(
    request: ScreenshotExportImageRequest
  ): Promise<ScreenshotExportImageResult> {
    return ipcRenderer.invoke('ocr-selection:export-image', request)
  },
  /**
   * 订阅截图文字识别结果事件。
   * @param callback 识别结果回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrRecognizeResult(callback: (result: ScreenshotOcrRecognizeResult) => void) {
    const listener = (_event: unknown, result: ScreenshotOcrRecognizeResult): void =>
      callback(result)
    ipcRenderer.on('ocr-selection:recognize-result', listener)
    return () => ipcRenderer.removeListener('ocr-selection:recognize-result', listener)
  },
  /**
   * 订阅截图图片复制/保存动作反馈事件。
   * @param callback 动作反馈回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrActionResult(callback: (result: ScreenshotOcrActionResult) => void) {
    const listener = (_event: unknown, result: ScreenshotOcrActionResult): void =>
      callback(result)
    ipcRenderer.on('ocr-selection:action-result', listener)
    return () => ipcRenderer.removeListener('ocr-selection:action-result', listener)
  },
  /**
   * 请求主进程展示独立的截图动作提示窗口。
   * @param payload 提示文本与停留时长。
   * @returns 无返回值。
   * @author zhenghq
   */
  showScreenshotToast(payload: { message: string; kind?: ScreenshotToastKind; displayTimeMs?: number }) {
    ipcRenderer.send('screenshot-toast:show', payload)
  },
  /**
   * 提示窗口渲染进程回传尺寸测量结果，请求主进程居中显示窗口。
   * @param payload 测得的内容尺寸与停留时长。
   * @returns 无返回值。
   * @author zhenghq
   */
  showScreenshotToastWindow(payload: { width: number; height: number; displayTimeMs: number }) {
    ipcRenderer.send('screenshot-toast:show-window', payload)
  },
  /**
   * 订阅主进程转发到提示窗口的展示事件。
   * @param callback 展示回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onShowScreenshotToast(callback: (payload: { message: string; kind: ScreenshotToastKind; displayTimeMs: number }) => void) {
    const listener = (_event: unknown, payload: { message: string; kind: ScreenshotToastKind; displayTimeMs: number }): void =>
      callback(payload)
    ipcRenderer.on('screenshot-toast:show', listener)
    return () => ipcRenderer.removeListener('screenshot-toast:show', listener)
  },
  /**
   * 使用手动语言偏好重新翻译当前文本。
   * @param sourceLang 源语言偏好。
   * @param targetLang 目标语言偏好。
   * @param origin 当前翻译来源。
   * @returns 重新翻译完成后的 Promise。
   * @author zhenghq
   */
  retranslate: (sourceLang: string, targetLang: string, origin?: TranslatePayload['origin']) =>
    ipcRenderer.invoke('popup:retranslate', sourceLang, targetLang, origin),
  /**
   * 请求主进程清空当前划词上下文；无参数。
   * @returns 旧划词请求序号屏障。
   * @author zhenghq
   */
  clearSelectionTranslation: (): Promise<number> => ipcRenderer.invoke('popup:clear-selection'),
  /**
   * 提交手动翻译请求。
   * @param request 手动原文和语言偏好。
   * @returns 翻译流程完成后的 Promise。
   * @author zhenghq
   */
  translateManual: (request: ManualTranslateRequest): Promise<void> =>
    ipcRenderer.invoke('manual-translate:submit', request),
  /**
   * 读取统一翻译历史，收藏项优先。
   * @returns 统一翻译历史列表。
   * @author zhenghq
   */
  listTranslationHistory: (): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:list'),
  /**
   * 设置指定历史记录的收藏状态。
   * @param id 历史记录标识。
   * @param favorite 是否收藏。
   * @returns 更新后的统一翻译历史列表。
   * @author zhenghq
   */
  setTranslationHistoryFavorite: (id: string, favorite: boolean): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:set-favorite', id, favorite),
  /**
   * 删除指定历史记录。
   * @param id 历史记录标识。
   * @returns 删除后的统一翻译历史列表。
   * @author zhenghq
   */
  deleteTranslationHistory: (id: string): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:delete', id),
  /**
   * 清空所有非收藏历史记录。
   * @returns 仅保留收藏项的翻译历史列表。
   * @author zhenghq
   */
  clearUnfavoritedTranslationHistory: (): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:clear-unfavorited'),
  /**
   * 使用历史记录中的原文和语言重新翻译。
   * @param id 历史记录标识。
   * @returns 重新翻译完成后的 Promise。
   * @author zhenghq
   */
  retranslateHistoryEntry: (id: string): Promise<void> =>
    ipcRenderer.invoke('translation-history:retranslate', id),

  /**
   * 请求主进程生成 Edge 在线语音临时音频。
   * @param text 待朗读译文。
   * @param language 目标语言代码。
   * @param requestId 可选请求标识，由 Renderer 生成并用于取消。
   * @param ipa 可选 IPA 音标；提供时由 Edge 按音素精确合成。
   * @param chunk 可选的播放目标和片段序号，用于诊断。
   * @returns 临时音频或脱敏错误。
   * @author zhenghq
   */
  synthesizeEdgeSpeech: (
    text: string,
    language: string,
    requestId?: string,
    ipa?: string,
    chunk?: EdgeSpeechChunkContext
  ): Promise<EdgeSpeechResult> =>
    ipcRenderer.invoke(
      'speech:edge-synthesize',
      requestId || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      text,
      language,
      ipa,
      chunk
    ),

  /**
   * 取消主进程中指定的 Edge 在线语音请求。
   * @param requestId Renderer 生成的请求标识。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelEdgeSpeech: (requestId: string): void => ipcRenderer.send('speech:edge-cancel', requestId),

  /**
   * 读取便携状态，无参数。
   * @returns 本次进程的便携模式及数据目录，不包含凭证。
   * @author zhenghq
   */
  getPortableInfo: () => ipcRenderer.invoke('app:get-portable-info'),
  /**
   * 获取完整设置。
   * @returns 当前设置。
   * @author zhenghq
   */
  getSettings: () => ipcRenderer.invoke('settings:get'),
  /**
   * 保存设置补丁。
   * @param patch 设置补丁。
   * @returns 保存后的设置。
   * @author zhenghq
   */
  setSettings: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:set', patch),
  /**
   * 查询全局快捷键最近一次注册状态。
   * @returns 各快捷键的注册状态。
   * @author zhenghq
   */
  getShortcutRegistrationStates: (): Promise<GlobalShortcutRegistrationState[]> =>
    ipcRenderer.invoke('shortcuts:get-registration'),
  /**
   * 订阅全局快捷键注册状态变化。
   * @param callback 注册状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onShortcutRegistrationChanged(callback: (states: GlobalShortcutRegistrationState[]) => void) {
    const listener = (_event: unknown, states: GlobalShortcutRegistrationState[]): void => callback(states)
    ipcRenderer.on('shortcuts:registration-changed', listener)
    return () => ipcRenderer.removeListener('shortcuts:registration-changed', listener)
  },
  /**
   * 订阅设置变化。
   * @param callback 设置变化回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onSettingsChanged(callback: (settings: Settings) => void) {
    const listener = (_event: unknown, settings: Settings): void => callback(settings)
    ipcRenderer.on('settings:changed', listener)
    return () => ipcRenderer.removeListener('settings:changed', listener)
  },
  /**
   * 标记快捷动作引导已查看。
   * @returns 保存后的完整设置。
   * @author zhenghq
   */
  dismissShortcutGuide: (): Promise<Settings> => ipcRenderer.invoke('shortcut-guide:dismiss'),
  /**
   * 订阅托盘或菜单发起的快捷动作引导展示请求。
   * @param callback 引导展示回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onShortcutGuideOpen(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('shortcut-guide:open', listener)
    return () => ipcRenderer.removeListener('shortcut-guide:open', listener)
  },
  /**
   * 获取内存缓冲中的近期主进程日志。
   * @returns 按时间升序排列的结构化日志条目。
   * @author zhenghq
   */
  getLogHistory: (): Promise<LogEntry[]> => ipcRenderer.invoke('logs:get-history'),
  /**
   * 订阅主进程日志增量推送。
   * @param callback 日志条目批次回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onLogEntry(callback: (entries: LogEntry[]) => void) {
    const listener = (_event: unknown, entries: LogEntry[]): void => callback(entries)
    ipcRenderer.on('logs:entry', listener)
    return () => ipcRenderer.removeListener('logs:entry', listener)
  },
  /**
   * 弹出保存对话框导出当日日志文件。
   * @returns 保存路径；用户取消时返回 null。
   * @author zhenghq
   */
  exportLogs: (): Promise<string | null> => ipcRenderer.invoke('logs:export'),
  /**
   * 获取近两天取词诊断聚合摘要。
   * @returns 两天聚合摘要。
   * @author zhenghq
   */
  getCaptureDiagnosticsSummary: (): Promise<CaptureDiagnosticsSummary> =>
    ipcRenderer.invoke('capture-diagnostics:get-summary'),
  /**
   * 弹出保存对话框导出取词诊断 JSON。
   * @returns 保存路径；用户取消时返回 null。
   * @author zhenghq
   */
  exportCaptureDiagnostics: (): Promise<string | null> =>
    ipcRenderer.invoke('capture-diagnostics:export'),
  /**
   * 获取 OCR 引擎与模型资产状态。
   * @returns OCR 状态。
   * @author zhenghq
   */
  getOcrStatus: (): Promise<OcrStatus> => ipcRenderer.invoke('ocr:get-status'),
  /** 获取可选组件状态，无参数，返回状态列表。@author zhenghq */
  getOptionalComponents: () => ipcRenderer.invoke('components:list'),
  /** 请求安装固定组件，参数为 ID，返回是否可用。@author zhenghq */
  installOptionalComponent: id => ipcRenderer.invoke('components:install', id),
  /** 取消固定组件，参数为 ID，无返回值。@author zhenghq */
  cancelOptionalComponent: id => ipcRenderer.invoke('components:cancel', id),
  /** 订阅组件进度，参数为回调，返回取消订阅函数。@author zhenghq */
  onOptionalComponentProgress: cb => {
    const listener = (_event: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]): void => cb(progress)
    ipcRenderer.on('components:progress', listener)
    return () => ipcRenderer.removeListener('components:progress', listener)
  },
  /**
   * 保存 DeepLX 多地址。
   * @param patch DeepLX 配置补丁。
   * @returns 保存后的设置。
   * @author zhenghq
   */
  setDeepLxConfig: (patch: DeepLxConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('deeplx:configure', patch),
  /**
   * 检测当前保存的 DeepLX 服务。
   * @returns 多地址汇总状态。
   * @author zhenghq
   */
  checkDeepLx: (): Promise<DeepLxStatus> => ipcRenderer.invoke('deeplx:check'),
  /**
   * 保存钉钉公开配置和可选 ClientSecret。
   * @param patch 钉钉配置补丁。
   * @returns 保存后的脱敏设置。
   * @author zhenghq
   */
  setDingTalkConfig: (patch: DingTalkConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('dingtalk:configure', patch),
  /**
   * 显式清除钉钉 ClientSecret。
   * @returns 清除后的脱敏设置。
   * @author zhenghq
   */
  clearDingTalkSecret: (): Promise<Settings> => ipcRenderer.invoke('dingtalk:clear-secret'),
  /**
   * 保存 Deepgram ASR 配置及可选新 API Key。
   * @param patch Deepgram 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setDeepgramConfig: (patch: DeepgramConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('deepgram:configure', patch),
  /**
   * 显式清除已保存的 Deepgram API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearDeepgramApiKey: (): Promise<Settings> => ipcRenderer.invoke('deepgram:clear-key'),
  /**
   * 保存 Whisper OpenAI 兼容服务配置及可选新 API Key。
   * @param patch Whisper 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setWhisperConfig: (patch: WhisperConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('whisper:configure', patch),
  /**
   * 显式清除已保存的 Whisper API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearWhisperApiKey: (): Promise<Settings> => ipcRenderer.invoke('whisper:clear-key'),
  /**
   * 保存 DashScope 实时 ASR 配置及可选新 API Key。
   * @param patch DashScope 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setDashScopeConfig: (patch: DashScopeConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('dashscope:configure', patch),
  /**
   * 显式清除已保存的 DashScope API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearDashScopeApiKey: (): Promise<Settings> =>
    ipcRenderer.invoke('dashscope:clear-key'),
  /**
   * 保存 OpenAI Realtime 转写配置及可选新 API Key。
   * @param patch OpenAI Realtime 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setOpenAIRealtimeConfig: (patch: OpenAIRealtimeConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('openai-realtime:configure', patch),
  /**
   * 显式清除已保存的 OpenAI Realtime API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearOpenAIRealtimeApiKey: (): Promise<Settings> =>
    ipcRenderer.invoke('openai-realtime:clear-key'),
  /**
   * 保存 Gemini Live 原生翻译配置及可选新 API Key。
   * @param patch Gemini Live 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setGeminiLiveConfig: (patch: GeminiLiveConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('gemini-live:configure', patch),
  /**
   * 显式清除已保存的 Gemini API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearGeminiLiveApiKey: (): Promise<Settings> =>
    ipcRenderer.invoke('gemini-live:clear-key'),
  /**
   * 检测钉钉 Token 和文本翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkDingTalk: () => ipcRenderer.invoke('dingtalk:check'),
  /**
   * 检测 Bilibili Index-Translate 在线翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkBiliIndexTranslate: () => ipcRenderer.invoke('bili-index:check'),
  /**
   * 检测免订阅微软 Bing 在线翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkMicrosoft: () => ipcRenderer.invoke('microsoft:check'),
  /**
   * 保存 AI 公共配置及可选新 API Key。
   * @param patch AI 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setAiConfig: (patch: AiConfigPatch): Promise<Settings> => ipcRenderer.invoke('ai:configure', patch),
  /**
   * 显式清除已保存的 AI API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearAiApiKey: (): Promise<Settings> => ipcRenderer.invoke('ai:clear-key'),
  /**
   * 根据当前 AI 配置加载模型列表。
   * @returns 结构化脱敏模型列表结果。
   * @author zhenghq
   */
  listAiModels: (): Promise<AiModelListResult> => ipcRenderer.invoke('ai:list-models'),
  /**
   * 检测 AI 配置能否完成一次最小翻译请求。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkAi: (): Promise<AiCheckStatus> => ipcRenderer.invoke('ai:check'),
  /**
   * 生成 DeepLX Docker 命令。
   * @param port 本机映射端口。
   * @returns Docker 命令。
   * @author zhenghq
   */
  getDockerCommand: (port: number): Promise<string> =>
    ipcRenderer.invoke('deeplx:docker-command', port),
  /**
   * 打开 DeepLX 部署文档。
   * @returns 无返回值。
   * @author zhenghq
   */
  openDeployDoc: () => ipcRenderer.send('deeplx:open-doc'),
  /**
   * 获取当前自动更新状态。
   * @returns 当前自动更新状态。
   * @author zhenghq
   */
  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('updater:get-status'),
  /**
   * 主动检查 GitHub Release 最新版本。
   * @returns 检查请求发出后的自动更新状态。
   * @author zhenghq
   */
  checkForUpdates: (): Promise<UpdateStatus> => ipcRenderer.invoke('updater:check'),
  /**
   * 下载新版本；手动 macOS 模式下保存并打开 DMG。
   * @returns 操作完成后的自动更新状态。
   * @author zhenghq
   */
  downloadUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('updater:download'),
  /**
   * 取消正在进行的更新下载，回到可重新下载状态。
   * @returns 取消操作完成后的自动更新状态。
   * @author zhenghq
   */
  cancelUpdateDownload: (): Promise<UpdateStatus> =>
    ipcRenderer.invoke('updater:cancel-download'),
  /**
   * 安装已下载更新并重新启动应用。
   * @returns 无返回值。
   * @author zhenghq
   */
  installUpdate: () => ipcRenderer.send('updater:install'),
  /**
   * 打开 GitHub Release 页面。
   * @returns 页面打开完成后的 Promise。
   * @author zhenghq
   */
  openUpdatePage: (): Promise<void> => ipcRenderer.invoke('updater:open-release'),
  /**
   * 请求主进程在用户确认后解除固定 macOS 应用的隔离属性。
   * @returns 解除操作的结构化结果。
   * @author zhenghq
   */
  removeMacOSQuarantine: (): Promise<MacOSQuarantineResult> =>
    ipcRenderer.invoke('updater:remove-quarantine'),
  /**
   * 订阅自动更新状态变化。
   * @param callback 自动更新状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onUpdateStatusChanged(callback: (status: UpdateStatus) => void) {
    const listener = (_event: unknown, status: UpdateStatus): void => callback(status)
    ipcRenderer.on('updater:status', listener)
    return () => ipcRenderer.removeListener('updater:status', listener)
  }
}

contextBridge.exposeInMainWorld('api', api)
