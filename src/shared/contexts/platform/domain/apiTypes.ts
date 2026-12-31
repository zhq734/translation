/**
 * preload 暴露给 Renderer 的统一 Api 契约类型。
 * @author zhenghq
 */

import type { ComponentId, ComponentProgress, ComponentStatus } from '../../../optionalComponents.ts'
import type { PortableRuntimeInfo } from '../../../portable.ts'
import type { DocumentPlatformCapability } from '../../document/domain/documentPlatformCapability.ts'
import type {
  RealtimeSubtitleMouseInteractionScope,
  RealtimeSubtitlePointerPoint,
  RealtimeSubtitleSnapshot,
  RealtimeSubtitleViewModel,
  RealtimeSubtitleWindowAppearance
} from '../../subtitle/domain/subtitleSession.ts'
import type {
  DocumentAssetResult,
  DocumentApprovedAssetRequest,
  DocumentApprovedExportRequest,
  DocumentApprovedSourceRequest,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResult,
  DocumentHistoryEntry,
  DocumentRunRequest,
  DocumentRunResult,
  DocumentSourceResult,
  DocumentSwitchModeRequest,
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from '../../document/domain/documentWorkspace.ts'
import type { WebTranslationMode } from '../../webReader/domain/webPageTranslation.ts'
import type { DocumentFileSelectionResult } from '../../document/domain/documentFileSelectionTypes.ts'
import type {
  OcrPanelPinRequest,
  OcrSelectionBeginPayload,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrSelectionReadyPayload,
  OcrSelectionSnapshotPayload,
  OcrStatus
} from '../../ocr/domain/ocrTypes.ts'
import type {
  PopupAutoSizeRequest,
  PopupLanguageInteractionScope,
  TranslateDeltaPayload,
  TranslatePayload
} from '../../popup/domain/popupTypes.ts'
import type { PronunciationAudioResult, PronunciationResult } from '../../pronunciation/domain/pronunciationTypes.ts'
import type {
  ScreenshotAnnotatedExportRequest,
  ScreenshotExportImageRequest,
  ScreenshotExportImageResult,
  ScreenshotOcrActionResult,
  ScreenshotOcrActionRequest,
  ScreenshotOcrRecognizeResult,
  ScreenshotPinContextMenuRequest,
  ScreenshotPinCreateRequest,
  ScreenshotPinCreateResult,
  ScreenshotPinDragRequest,
  ScreenshotPinInitPayload,
  ScreenshotPinWheelRequest,
  ScreenshotToastKind
} from '../../screenshot/domain/screenshotTypes.ts'
import type {
  AiConfigPatch,
  BilibiliIndexCheckStatus,
  CaptureDiagnosticsSummary,
  DashScopeConfigPatch,
  DeepLxConfigPatch,
  DeepLxStatus,
  DeepgramConfigPatch,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  GeminiLiveConfigPatch,
  GlobalShortcutRegistrationState,
  LogEntry,
  MicrosoftCheckStatus,
  OpenAIRealtimeConfigPatch,
  Settings,
  WhisperConfigPatch
} from '../../settings/domain/settingsTypes.ts'
import type { RealtimeSubtitleDragHitArea, RealtimeSubtitleWindowMoveRequest } from '../../subtitle/domain/subtitleTypes.ts'
import type {
  AiCheckStatus,
  AiModelListResult,
  EdgeSpeechChunkContext,
  EdgeSpeechResult,
  ManualTranslateRequest,
  TranslationHistoryEntry,
  TranslationOrigin
} from '../../translation/domain/translationTypes.ts'
import type { MacOSQuarantineResult, UpdateStatus } from '../../update/domain/updateTypes.ts'
import type {
  WebPagePdfExportResult,
  WebReaderState,
  WebTranslationApplyPayload,
  WebTranslationExtractionPayload,
  WebTranslationProgressPayload,
  WebTranslationRunPayload,
  WebTranslationRunRequest,
  WebViewBounds
} from '../../webReader/domain/webReaderTypes.ts'

export interface Api {
  /** 最小化当前受信任窗口。 */
  windowMinimize(): void
  /** 切换当前受信任窗口的最大化或恢复状态。 */
  windowToggleMaximize(): void
  /** 关闭当前受信任窗口。 */
  windowClose(): void
  /** 读取当前受信任窗口是否已最大化。 */
  windowIsMaximized(): Promise<boolean>
  /** 订阅当前受信任窗口的最大化状态变化。 */
  onWindowMaximizedChanged(cb: (maximized: boolean) => void): () => void
  // 悬浮窗
  onResult(cb: (p: TranslatePayload) => void): () => void
  /** 订阅流式翻译增量，用于划词、手动与 OCR 翻译的渐进展示。 */
  onTranslateDelta(cb: (p: TranslateDeltaPayload) => void): () => void
  /** 订阅主进程打开手动翻译模式的通知。 */
  onManualTranslateOpen(cb: () => void): () => void
  /** 订阅主进程切回划词翻译模式的通知。 */
  onSelectionMode(cb: () => void): () => void
  /** 请求主进程显示并固定手动翻译模式。 */
  openManualTranslate(): void
  /** 复制文本；参数为原文，返回系统写入确认，失败时拒绝。@author zhenghq */
  copy(text: string): Promise<void>
  /** 读取系统剪贴板中的纯文本，供手动翻译右键快速粘贴。 */
  readClipboardText(): Promise<string>
  hide(): void
  /** 通知主进程语言选择器进入或退出交互保护期。 */
  setPopupLanguageInteraction(active: boolean, scope?: PopupLanguageInteractionScope): void
  /** 请求主进程按内容自然尺寸调整弹窗大小。 */
  resizePopup(size: PopupAutoSizeRequest): void
  /** 用户拖动角标时调整尺寸，之后禁用内容自动缩放。 */
  resizePopupManually(size: PopupAutoSizeRequest): void
  /** 订阅人工尺寸锁定通知。 */
  onPopupSizeLocked(cb: () => void): () => void
  /** 从翻译弹窗打开设置页面。 */
  openSettings(): void
  /** 通知主进程设置窗口收到了真实指针按下。 */
  notifySettingsWindowPointerDown(): void
  /** 打开或聚焦独立文档翻译工作台。 */
  openDocumentWorkspace(): void
  /** 启动实时字幕采集与翻译。 */
  startRealtimeSubtitle(): Promise<RealtimeSubtitleSnapshot>
  /** 停止实时字幕采集并释放音频资源。 */
  stopRealtimeSubtitle(): Promise<RealtimeSubtitleSnapshot>
  /** 暂停实时字幕识别，保留当前窗口与段落。 */
  pauseRealtimeSubtitle(): Promise<RealtimeSubtitleSnapshot>
  /** 恢复已暂停的实时字幕识别。 */
  resumeRealtimeSubtitle(): Promise<RealtimeSubtitleSnapshot>
  /** 读取实时字幕当前快照。 */
  getRealtimeSubtitleStatus(): Promise<RealtimeSubtitleSnapshot>
  /** 打开 macOS 屏幕录制权限设置页。 */
  openRealtimeSubtitleScreenRecordingSettings(): Promise<void>
  /** 订阅实时字幕快照。 */
  onRealtimeSubtitleUpdate(cb: (snapshot: RealtimeSubtitleSnapshot) => void): () => void
  /** 订阅字幕窗专用视图模型。 */
  onRealtimeSubtitleViewModel(cb: (viewModel: RealtimeSubtitleViewModel) => void): () => void
  /** 订阅字幕窗外观设置。 */
  onRealtimeSubtitleAppearance(
    cb: (appearance: RealtimeSubtitleWindowAppearance) => void
  ): () => void
  /** 订阅主进程轮询到的全局指针位置。 */
  onRealtimeSubtitlePointerPoint(cb: (point: RealtimeSubtitlePointerPoint) => void): () => void
  /** 切换字幕窗局部鼠标交互，用于点击穿透时操作右上角工具栏。 */
  setRealtimeSubtitleMouseInteraction(
    active: boolean,
    scope?: RealtimeSubtitleMouseInteractionScope
  ): void
  /** 按屏幕坐标移动字幕窗，供 Renderer 捕获拖拽手柄后拖动窗口。 */
  moveRealtimeSubtitleWindow(request: RealtimeSubtitleWindowMoveRequest): void
  /** 同步拖拽按钮的真实窗口内矩形，供点击穿透时判断鼠标命中。 */
  setRealtimeSubtitleDragHitArea(area: RealtimeSubtitleDragHitArea): void
  /** 同步字幕卡片的真实窗口内矩形，让透明外围始终放行鼠标。 */
  setRealtimeSubtitleCardHitArea(area: RealtimeSubtitleDragHitArea): void
  /** 通过主进程文件选择器一次导入并校验多个本地文档。 */
  selectDocumentFiles(): Promise<DocumentFileSelectionResult[]>
  /** 重新校验拖放得到的本地文档路径并登记为当前窗口可运行文件。 */
  approveDocumentFile(path: string): Promise<DocumentFileSelectionResult>
  /** 重新校验拖放得到的多个本地文档路径并登记为当前窗口可运行文件。 */
  approveDocumentFiles(paths: string[]): Promise<DocumentFileSelectionResult[]>
  /** 查询当前平台是否允许启用文档翻译。 */
  getDocumentPlatformCapability(): Promise<DocumentPlatformCapability>
  /** 启动当前已批准文件的翻译任务。 */
  runDocument(request: DocumentRunRequest): Promise<DocumentRunResult>
  /** 在不重新解析或 OCR 的前提下切换当前文档的运行模式。 */
  switchDocumentMode(request: DocumentSwitchModeRequest): Promise<DocumentRunResult>
  /** 使用新代际重新翻译指定文档任务中的失败项。 */
  retryFailedDocument(jobId: string, generation: number): Promise<DocumentRunResult>
  /** 使用新代际仅重试指定文档任务中的一个可重试目标。 */
  retryFailedDocumentTarget(
    jobId: string,
    generation: number,
    targetId: string
  ): Promise<DocumentRunResult>
  /** 强制重新翻译指定译文目标，绕过缓存并在失败时保留旧译文。 */
  retranslateDocumentTarget(
    jobId: string,
    generation: number,
    targetId: string
  ): Promise<DocumentRunResult>
  /** 取消当前文档翻译任务。 */
  cancelDocument(jobId: string, generation: number): Promise<boolean>
  /** 关闭文档标签后释放对应任务及其资源。 */
  releaseDocumentJob(jobId: string): Promise<boolean>
  /** 校验当前任务并导出完整或已确认的部分 PDF。 */
  exportDocumentPdf(request: DocumentExportRequest): Promise<DocumentExportResult>
  /** 导出已重新授权历史文档中的已保存译文，不恢复旧任务。 */
  exportApprovedDocumentPdf(
    request: DocumentApprovedExportRequest
  ): Promise<DocumentExportResult>
  /** 取消当前正在执行的 PDF 导出，任务终态保持不变。 */
  cancelDocumentExport(jobId: string, generation: number): Promise<boolean>
  /** 在系统文件管理器中定位当前任务或历史任务指定成功导出的 PDF。 */
  openDocumentExportFolder(jobId: string, generation: number, filePath?: string): Promise<boolean>
  /** 订阅不包含路径或正文的 PDF 导出阶段进度。 */
  onDocumentExportProgress(
    callback: (progress: DocumentExportProgress) => void
  ): () => void
  /** 读取按更新时间倒序排列的文档任务安全摘要。 */
  listDocumentHistory(): Promise<DocumentHistoryEntry[]>
  /** 打开指定历史任务的完整只读快照。 */
  openDocumentHistory(jobId: string): Promise<{ snapshot: DocumentWorkspaceSnapshot } | null>
  /** 删除指定任务历史及其源文件对应的翻译缓存。 */
  deleteDocumentHistory(jobId: string): Promise<boolean>
  /** 清空全部文档翻译缓存与任务历史，不修改用户设置。 */
  clearDocumentCache(): Promise<void>
  /** 仅清空文档翻译缓存，不删除任务历史或修改用户设置。 */
  clearDocumentTranslationCache(): Promise<void>
  /** 读取指定任务中的受控图片资源。 */
  getDocumentAsset(jobId: string, assetId: string): Promise<DocumentAssetResult>
  /** 读取指定 PDF 任务的原始字节，供 PDF.js 原生预览。 */
  getDocumentSource(jobId: string): Promise<DocumentSourceResult>
  /** 读取已重新授权历史文件的受控图片资源。 */
  getApprovedDocumentAsset(request: DocumentApprovedAssetRequest): Promise<DocumentAssetResult>
  /** 读取已重新授权历史文件的源预览字节。 */
  getApprovedDocumentSource(request: DocumentApprovedSourceRequest): Promise<DocumentSourceResult>
  /** 订阅文档翻译进度。 */
  onDocumentProgress(callback: (snapshot: DocumentWorkspaceSnapshot) => void): () => void
  /** 订阅单个翻译区块的增量更新。 */
  onDocumentBlockTranslated(
    callback: (update: DocumentWorkspaceTranslationUpdate) => void
  ): () => void
  /** 订阅文档翻译终态。 */
  onDocumentCompleted(callback: (snapshot: DocumentWorkspaceSnapshot) => void): () => void
  /** 从 Electron 拖放 File 对象读取受信任的本地路径。 */
  getDocumentDroppedFilePath(file: File): string
  /** 打开内置网页翻译阅读器。 */
  openWebReader(url?: string): void
  /** 关闭内置网页翻译阅读器。 */
  closeWebReader(): void
  /** 导航到地址栏 URL。 */
  navigateWebReader(url: string): Promise<WebReaderState>
  /** 阅读器后退。 */
  webViewBack(): void
  /** 阅读器前进。 */
  webViewForward(): void
  /** 阅读器刷新。 */
  webViewReload(): void
  /** 同步原生 View 矩形。 */
  webViewSetBounds(bounds: WebViewBounds): void
  /** 显式提取当前网页可见文本。 */
  webTranslateExtract(): Promise<WebTranslationExtractionPayload>
  /** 启动当前网页批量翻译。 */
  webTranslateRun(request?: WebTranslationRunRequest): Promise<WebTranslationRunPayload>
  /** 取消当前网页翻译任务。 */
  webTranslateCancel(): void
  /** 切换远程网页的原文或译文。 */
  webTranslateSetMode(mode: WebTranslationMode): Promise<WebTranslationApplyPayload>
  /** 将当前网页译文导出为带水印 PDF。 */
  exportWebPagePdf(): Promise<WebPagePdfExportResult>
  /** 订阅网页阅读器状态。 */
  onWebReaderState(cb: (state: WebReaderState) => void): () => void
  /** 订阅网页翻译进度。 */
  onWebTranslateProgress(cb: (progress: WebTranslationProgressPayload) => void): () => void
  /** 订阅页面正文更新提示。 */
  onWebTranslatePageUpdated(cb: (updated: boolean) => void): () => void
  /** 停止后台翻译服务并退出应用。 */
  stopService(): void
  /** 设置翻译弹窗是否固定。 */
  setPinned(pinned: boolean): void
  /** 订阅翻译弹窗固定状态变化。 */
  onPinnedChanged(cb: (pinned: boolean) => void): () => void
  /**
   * 订阅翻译弹窗已被主进程隐藏的通知。
   *
   * 失焦、外部点击和自动隐藏不一定经过 Renderer 的关闭按钮；Renderer 必须
   * 通过该事件停止仍在播放的语音并释放词典音频等临时资源。
   * @param cb 弹窗隐藏后的清理回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPopupHidden(cb: () => void): () => void
  /**
   * 查询单个英文单词的音标。
   * @param word 已由界面识别出的英文单词。
   * @returns 脱敏音标结果；失败时返回不可用状态。
   * @author zhenghq
   */
  lookupPronunciation(word: string, requestId?: string): Promise<PronunciationResult>
  /**
   * 下载当前音标卡中已登记变体的音频。
   * @param word 当前查询词。
   * @param variantId 主进程返回的稳定变体标识。
   * @returns 临时音频字节或脱敏错误。
   * @author zhenghq
   */
  fetchPronunciationAudio(
    word: string,
    variantId: string,
    requestId?: string
  ): Promise<PronunciationAudioResult>
  /**
   * 取消当前音标查询或音频下载。
   * @param requestId Renderer 生成的请求 ID。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelPronunciationRequest(requestId: string): void
  /**
   * 通知主进程当前是否正在查看或播放原文发音。
   * @param active 是否暂停弹窗自动隐藏。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPronunciationInteraction(active: boolean): void
  /** 点击选区旁的“译”按钮后请求翻译当前选中文字。 */
  translateSelection(): void
  onSelectionButtonShow(callback: () => void): () => void
  /** 订阅三击空格目标语言选择器打开事件。 */
  onTripleSpaceLanguagePickerShow(callback: (targetLang: string) => void): () => void
  /** 订阅三击空格翻译状态。 */
  onTripleSpaceLanguagePickerUpdate(callback: (payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }) => void): () => void
  /** 请求使用新目标语言重译并替换外部输入框。 */
  changeTripleSpaceTargetLanguage(targetLang: string): void
  /** 打开不抢占源输入框焦点的语言或模型菜单；参数为可选模型类型，无返回值。@author zhenghq */
  openTripleSpaceLanguageMenu(kind?: 'model'): void
  /** 请求主进程打开 OCR 框选窗口。 */
  openOcrSelection(): void
  /** 请求主进程读取剪贴板图片并进行 OCR 翻译。 */
  translateClipboardImage(): void
  /** 订阅主进程打开 OCR 框选模式（快照尚未就绪）的通知。 */
  onOcrSelectionBegin(cb: (payload: OcrSelectionBeginPayload) => void): () => void
  /** 确认 Renderer 已完成 OCR 截图会话重置。 */
  confirmOcrSelectionReady(payload: OcrSelectionReadyPayload): void
  /** 订阅主进程下发的 OCR 屏幕快照，用于填充覆盖层背景图。 */
  onOcrSelectionSnapshot(cb: (payload: OcrSelectionSnapshotPayload) => void): () => void
  /** 订阅主进程下发的 OCR 采集失败通知。 */
  onOcrSelectionFailed(cb: (payload: OcrSelectionFailedPayload) => void): () => void
  /** 提交 OCR 框选区域。 */
  submitOcrSelection(bounds: OcrSelectionBounds): void
  /** 取消 OCR 框选。 */
  cancelOcrSelection(): void
  /** 请求对当前截图选区执行文字识别，不关闭截图窗口。 */
  recognizeOcrSelection(request: ScreenshotOcrActionRequest): void
  /** 请求将当前截图选区送入现有 OCR 翻译流程。 */
  translateOcrSelection(request: ScreenshotOcrActionRequest): void
  /** 将识别结果转为独立置顶窗口；参数为原文、译文和全局位置，返回创建完成状态。@author zhenghq */
  pinOcrPanel(payload: OcrPanelPinRequest): Promise<void>
  /** 获取独立 OCR 窗口初始数据；返回结果或空值。@author zhenghq */
  getPinnedOcrPanel(): Promise<OcrPanelPinRequest | null>
  /** 通知独立 OCR 内容首帧已就绪；无参数和返回值。@author zhenghq */
  notifyPinnedOcrPanelReady(): void
  /** 翻译独立 OCR 原文；参数为原文和增量回调，返回完整译文。@author zhenghq */
  translatePinnedOcrText(text: string, onDelta: (delta: string) => void): Promise<string>
  /** 设置独立 OCR 窗口置顶；参数为置顶状态，无返回值。@author zhenghq */
  setPinnedOcrPanel(pinned: boolean): void
  /** 缩放独立 OCR 窗口并保留当前位置；参数为目标逻辑尺寸，无返回值。@author zhenghq */
  resizePinnedOcrPanel(size: PopupAutoSizeRequest): void
  /** 关闭当前独立 OCR 窗口；无返回值。@author zhenghq */
  closePinnedOcrPanel(): void
  /** 翻译截图 OCR 原文；参数为原文、会话号和增量回调，返回完整译文。@author zhenghq */
  translateOcrPanelText(text: string, sessionId: number, onDelta: (delta: string) => void): Promise<string>
  /** 请求将当前截图选区图片复制到系统剪贴板。 */
  copyOcrSelectionImage(request: ScreenshotOcrActionRequest): void
  /** 请求将当前截图选区图片保存到本地磁盘。 */
  saveOcrSelectionImage(request: ScreenshotOcrActionRequest): void
  /** 请求将 Renderer 合成的带标注 PNG 复制到系统剪贴板。 */
  copyAnnotatedOcrSelectionImage(request: ScreenshotAnnotatedExportRequest): void
  /** 请求将 Renderer 合成的带标注 PNG 保存到本地磁盘。 */
  saveAnnotatedOcrSelectionImage(request: ScreenshotAnnotatedExportRequest): void
  /** 将当前带标注截图创建为独立置顶贴图窗口。 */
  createScreenshotPin(request: ScreenshotPinCreateRequest): Promise<ScreenshotPinCreateResult>
  /** 拖动指定贴图到新的全局位置。 */
  dragScreenshotPin(request: ScreenshotPinDragRequest): void
  /** 调整贴图缩放或透明度。 */
  wheelScreenshotPin(request: ScreenshotPinWheelRequest): void
  /** 关闭指定贴图。 */
  closeScreenshotPin(pinId: number): void
  /** 打开指定贴图的右键菜单。 */
  showScreenshotPinContextMenu(request: ScreenshotPinContextMenuRequest): void
  /** 订阅贴图窗口初始化负载。 */
  onScreenshotPinInit(cb: (payload: ScreenshotPinInitPayload) => void): () => void
  /** 按当前选区请求原始分辨率原图，供带标注导出合成使用。 */
  requestOcrSelectionExportImage(
    request: ScreenshotExportImageRequest
  ): Promise<ScreenshotExportImageResult>
  /** 订阅截图文字识别结果事件，返回取消订阅方法。 */
  onOcrRecognizeResult(cb: (result: ScreenshotOcrRecognizeResult) => void): () => void
  /** 订阅截图图片复制/保存动作反馈事件，返回取消订阅方法。 */
  onOcrActionResult(cb: (result: ScreenshotOcrActionResult) => void): () => void
  /** 请求主进程展示独立的截图动作提示窗口。 */
  showScreenshotToast(payload: { message: string; kind?: ScreenshotToastKind; displayTimeMs?: number }): void
  /** 提示窗口渲染进程回传尺寸测量结果，请求主进程居中显示。 */
  showScreenshotToastWindow(payload: { width: number; height: number; displayTimeMs: number }): void
  /** 订阅主进程转发到提示窗口的展示事件，返回取消订阅方法。 */
  onShowScreenshotToast(cb: (payload: { message: string; kind: ScreenshotToastKind; displayTimeMs: number }) => void): () => void
  /** 使用弹窗中的语言偏好重新翻译当前文本。 */
  retranslate(sourceLang: string, targetLang: string, origin?: TranslationOrigin): Promise<void>
  /**
   * 清空当前划词翻译，不隐藏弹窗或删除历史；无参数。
   * @returns 应忽略的旧划词请求序号屏障。
   * @author zhenghq
   */
  clearSelectionTranslation(): Promise<number>
  /** 提交一条手动翻译请求。 */
  translateManual(request: ManualTranslateRequest): Promise<void>
  /** 读取统一翻译历史，收藏项优先。 */
  listTranslationHistory(): Promise<TranslationHistoryEntry[]>
  /** 设置指定历史记录的收藏状态并返回最新列表。 */
  setTranslationHistoryFavorite(id: string, favorite: boolean): Promise<TranslationHistoryEntry[]>
  /** 删除指定历史记录并返回最新列表。 */
  deleteTranslationHistory(id: string): Promise<TranslationHistoryEntry[]>
  /** 清空非收藏历史并返回剩余收藏项。 */
  clearUnfavoritedTranslationHistory(): Promise<TranslationHistoryEntry[]>
  /** 使用历史记录中的原文与语言重新翻译。 */
  retranslateHistoryEntry(id: string): Promise<void>

  /**
   * 请求主进程使用 Edge 在线服务合成一段临时音频。
   * @param text 待朗读译文。
   * @param language 目标语言代码。
   * @param requestId 可选的请求标识，由 Renderer 生成并用于取消。
   * @param ipa 可选的 IPA 音标；提供时由 Edge 按音素精确合成。
   * @param chunk 可选的播放目标和片段序号，用于诊断。
   * @returns 临时音频或脱敏错误。
   * @author zhenghq
   */
  synthesizeEdgeSpeech(
    text: string,
    language: string,
    requestId?: string,
    ipa?: string,
    chunk?: EdgeSpeechChunkContext
  ): Promise<EdgeSpeechResult>

  /**
   * 取消主进程中指定的 Edge 在线语音请求。
   * @param requestId Renderer 生成的请求标识。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelEdgeSpeech(requestId: string): void

  // 设置
  /**
   * 读取本次进程便携状态，无参数。
   * @returns 便携模式及数据目录，不包含凭证。
   * @author zhenghq
   */
  getPortableInfo(): Promise<PortableRuntimeInfo>
  getSettings(): Promise<Settings>
  setSettings(patch: Partial<Settings>): Promise<Settings>
  onSettingsChanged(cb: (s: Settings) => void): () => void
  /** 标记快捷动作引导已查看。 */
  dismissShortcutGuide(): Promise<Settings>
  /** 订阅从托盘或设置页重新打开快捷动作引导。 */
  onShortcutGuideOpen(cb: () => void): () => void
  /**
   * 查询各全局快捷键最近一次注册结果。
   * @returns 按固定字段顺序排列的注册状态。
   * @author zhenghq
   */
  getShortcutRegistrationStates(): Promise<GlobalShortcutRegistrationState[]>
  /**
   * 订阅全局快捷键注册结果变化。
   * @param cb 注册状态变化回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onShortcutRegistrationChanged(cb: (states: GlobalShortcutRegistrationState[]) => void): () => void
  /** 获取内存缓冲中的近期主进程日志（时间升序）。 */
  getLogHistory(): Promise<LogEntry[]>
  /** 订阅主进程日志增量推送，返回取消订阅方法。 */
  onLogEntry(cb: (entries: LogEntry[]) => void): () => void
  /** 弹出保存对话框导出当日日志文件，返回保存路径；取消时返回 null。 */
  exportLogs(): Promise<string | null>
  /** 获取近两天取词诊断摘要。 */
  getCaptureDiagnosticsSummary(): Promise<CaptureDiagnosticsSummary>
  /** 弹出保存对话框导出取词诊断 JSON，返回保存路径；取消时返回 null。 */
  exportCaptureDiagnostics(): Promise<string | null>
  /** 获取 OCR 引擎与模型资产状态。 */
  getOcrStatus(): Promise<OcrStatus>
  /** 获取固定可选组件状态，无参数，返回状态列表。@author zhenghq */
  getOptionalComponents(): Promise<ComponentStatus[]>
  /** 安装固定组件，参数为组件 ID，返回是否成功。@author zhenghq */
  installOptionalComponent(id: ComponentId): Promise<boolean>
  /** 取消指定组件下载，参数为 ID，无返回值。@author zhenghq */
  cancelOptionalComponent(id: ComponentId): Promise<void>
  /** 订阅受控进度，参数为回调，返回解除订阅函数。@author zhenghq */
  onOptionalComponentProgress(cb: (progress: ComponentProgress) => void): () => void
  /** 保存 DeepLX 多地址。 */
  setDeepLxConfig(patch: DeepLxConfigPatch): Promise<Settings>
  /** 检测当前保存的 DeepLX 服务地址。 */
  checkDeepLx(): Promise<DeepLxStatus>
  /** 保存钉钉公开配置和可选 ClientSecret。 */
  setDingTalkConfig(patch: DingTalkConfigPatch): Promise<Settings>
  /** 显式清除已保存的钉钉 ClientSecret。 */
  clearDingTalkSecret(): Promise<Settings>
  /** 保存 Deepgram ASR 配置和可选新 API Key。 */
  setDeepgramConfig(patch: DeepgramConfigPatch): Promise<Settings>
  /** 显式清除已保存的 Deepgram API Key。 */
  clearDeepgramApiKey(): Promise<Settings>
  /** 保存 Whisper ASR 配置和可选新 API Key。 */
  setWhisperConfig(patch: WhisperConfigPatch): Promise<Settings>
  /** 显式清除已保存的 Whisper API Key。 */
  clearWhisperApiKey(): Promise<Settings>
  /** 保存 DashScope 实时 ASR 配置和可选新 API Key。 */
  setDashScopeConfig(patch: DashScopeConfigPatch): Promise<Settings>
  /** 显式清除已保存的 DashScope API Key。 */
  clearDashScopeApiKey(): Promise<Settings>
  /** 保存 OpenAI Realtime 转写配置和可选新 API Key。 */
  setOpenAIRealtimeConfig(patch: OpenAIRealtimeConfigPatch): Promise<Settings>
  /** 显式清除已保存的 OpenAI Realtime API Key。 */
  clearOpenAIRealtimeApiKey(): Promise<Settings>
  /** 保存 Gemini Live 原生翻译配置和可选新 API Key。 */
  setGeminiLiveConfig(patch: GeminiLiveConfigPatch): Promise<Settings>
  /** 显式清除已保存的 Gemini API Key。 */
  clearGeminiLiveApiKey(): Promise<Settings>
  /** 检测钉钉 Token 和文本翻译链路。 */
  checkDingTalk(): Promise<DingTalkCheckStatus>
  /**
   * 检测 Bilibili Index-Translate 在线翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkBiliIndexTranslate(): Promise<BilibiliIndexCheckStatus>
  /**
   * 检测免订阅微软 Bing 在线翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkMicrosoft(): Promise<MicrosoftCheckStatus>
  /**
   * 保存 AI 公共配置及可选新 API Key。
   * @param patch AI 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setAiConfig(patch: AiConfigPatch): Promise<Settings>
  /**
   * 显式清除已保存的 AI API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearAiApiKey(): Promise<Settings>
  /**
   * 根据当前 AI 配置加载模型列表。
   * @returns 结构化脱敏模型列表结果。
   * @author zhenghq
   */
  listAiModels(): Promise<AiModelListResult>
  /**
   * 检测 AI 配置能否完成一次最小翻译请求。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkAi(): Promise<AiCheckStatus>
  getDockerCommand(port: number): Promise<string>
  openDeployDoc(): void

  // 自动更新
  /**
   * 获取当前自动更新状态。
   * @returns 当前自动更新状态。
   * @author zhenghq
   */
  getUpdateStatus(): Promise<UpdateStatus>
  /**
   * 主动检查 GitHub Release 最新版本。
   * @returns 检查请求发出后的自动更新状态。
   * @author zhenghq
   */
  checkForUpdates(): Promise<UpdateStatus>
  /**
   * 下载更新；手动 macOS 模式下保存并打开 DMG。
   * @returns 操作完成后的自动更新状态。
   * @author zhenghq
   */
  downloadUpdate(): Promise<UpdateStatus>
  /**
   * 取消正在进行的更新下载，回到可重新下载状态。
   * @returns 取消操作完成后的自动更新状态。
   * @author zhenghq
   */
  cancelUpdateDownload(): Promise<UpdateStatus>
  /**
   * 安装已下载更新并重新启动应用。
   * @returns 无返回值。
   * @author zhenghq
   */
  installUpdate(): void
  /**
   * 打开 GitHub Release 页面。
   * @returns 页面打开完成后的 Promise。
   * @author zhenghq
   */
  openUpdatePage(): Promise<void>
  /**
   * 在用户确认后解除固定 macOS 应用的隔离属性。
   * @returns 解除操作的结构化结果。
   * @author zhenghq
   */
  removeMacOSQuarantine(): Promise<MacOSQuarantineResult>
  /**
   * 订阅自动更新状态变化。
   * @param cb 自动更新状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onUpdateStatusChanged(cb: (status: UpdateStatus) => void): () => void
}
