/**
 * 全局共享类型聚合入口。
 * 原 types.ts 中的类型按领域拆分到 contexts 各上下文，本文件继续保留原有全部导出。
 * @author zhenghq
 */

export type { ExtractedWebTextUnit, WebImageOverlayPlacement, WebTranslationMode, WebTranslationScope } from './contexts/webReader/domain/webPageTranslation'
export type {
  DocumentCapabilities,
  DocumentFormat
} from './contexts/document/domain/documentTypes'
export type { DocumentPlatformCapability } from './contexts/document/domain/documentPlatformCapability'
export type {
  RealtimeSubtitleAudioSource,
  RealtimeSubtitleAsrProvider,
  RealtimeSubtitleDisplayMode,
  RealtimeSubtitleSessionState,
  RealtimeSubtitleSnapshot,
  RealtimeSubtitleViewModel,
  RealtimeSubtitleWindowAppearance,
  RealtimeSubtitleMouseInteractionScope,
  RealtimeSubtitlePointerPoint
} from './contexts/subtitle/domain/subtitleSession'
export type {
  DocumentAssetResult,
  DocumentApprovedExportRequest,
  DocumentApprovedAssetRequest,
  DocumentApprovedSourceRequest,
  DocumentExportProgress,
  DocumentExportRequest,
  DocumentExportResult,
  DocumentHistoryEntry,
  DocumentRunRequest,
  DocumentRunResult,
  DocumentSwitchModeRequest,
  DocumentSourceResult,
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from './contexts/document/domain/documentWorkspace'

export type {
  DocumentFileSelectionCancelled,
  DocumentFileSelectionRejected,
  DocumentFileSelectionRejectionCode,
  DocumentFileSelectionResult,
  DocumentFileSelectionSuccess
} from './contexts/document/domain/documentFileSelectionTypes.ts'

export { DEFAULT_AI_BASE_URL, isAiProtocol } from './contexts/translation/domain/translationTypes.ts'
export type {
  AiCheckCode,
  AiCheckStatus,
  AiModelListResult,
  AiModelListState,
  AiProtocol,
  AiTranslationModel,
  EdgeSpeechChunkContext,
  EdgeSpeechResult,
  ManualTranslateRequest,
  ProxyMode,
  SpeechProvider,
  ThemeMode,
  ThemePreset,
  TranslationHistoryEntry,
  TranslationOrigin,
  TranslationProviderId,
  TranslationProviderPreference,
  TriggerMode
} from './contexts/translation/domain/translationTypes.ts'

export type {
  MacOSQuarantineResult,
  UpdateAction,
  UpdateInstallMode,
  UpdatePhase,
  UpdateProgress,
  UpdateReason,
  UpdateStatus
} from './contexts/update/domain/updateTypes.ts'

export type {
  PopupAutoSizeRequest,
  PopupLanguageInteractionScope,
  TranslateDeltaPayload,
  TranslateOutput,
  TranslatePayload
} from './contexts/popup/domain/popupTypes.ts'

export type {
  PronunciationAccent,
  PronunciationAudioResult,
  PronunciationDefinition,
  PronunciationResult,
  PronunciationVariant
} from './contexts/pronunciation/domain/pronunciationTypes.ts'

export { DEFAULT_OCR_SCALE, isOcrEnginePreference, normalizeOcrScale } from './contexts/ocr/domain/ocrTypes.ts'
export type {
  OcrBoundingBox,
  OcrEngineId,
  OcrEnginePreference,
  OcrErrorCode,
  OcrPanelPinRequest,
  OcrSelectionBeginPayload,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrSelectionReadyPayload,
  OcrSelectionSnapshotPayload,
  OcrSelectionSnapshotPixels,
  OcrStatus,
  OcrTextLine
} from './contexts/ocr/domain/ocrTypes.ts'

export type {
  ScreenshotAnnotatedExportAction,
  ScreenshotAnnotatedExportRequest,
  ScreenshotAnnotation,
  ScreenshotAnnotationPoint,
  ScreenshotAnnotationRect,
  ScreenshotAnnotationStyle,
  ScreenshotAnnotationTool,
  ScreenshotArrowAnnotation,
  ScreenshotBlurAnnotation,
  ScreenshotBrushAnnotation,
  ScreenshotExportImageRequest,
  ScreenshotExportImageResult,
  ScreenshotHighlightAnnotation,
  ScreenshotMosaicAnnotation,
  ScreenshotOcrAction,
  ScreenshotOcrActionResult,
  ScreenshotOcrActionRequest,
  ScreenshotOcrErrorCode,
  ScreenshotOcrRecognizeResult,
  ScreenshotPinContextMenuRequest,
  ScreenshotPinCreateRequest,
  ScreenshotPinCreateResult,
  ScreenshotPinDragRequest,
  ScreenshotPinInitPayload,
  ScreenshotPinWheelRequest,
  ScreenshotShapeAnnotation,
  ScreenshotSpotlightAnnotation,
  ScreenshotTextAnnotation,
  ScreenshotToastKind
} from './contexts/screenshot/domain/screenshotTypes.ts'

export type {
  RealtimeSubtitleDragHitArea,
  RealtimeSubtitleWindowMoveRequest
} from './contexts/subtitle/domain/subtitleTypes.ts'

export type {
  WebPagePdfExportResult,
  WebReaderState,
  WebTranslationApplyPayload,
  WebTranslationExtractionPayload,
  WebTranslationProgressPayload,
  WebTranslationRunPayload,
  WebTranslationRunRequest,
  WebTranslationSegmentResult,
  WebTranslationUnitResult,
  WebViewBounds
} from './contexts/webReader/domain/webReaderTypes.ts'

export type {
  AiConfigPatch,
  BilibiliIndexCheckStatus,
  CaptureDiagnosticsSummary,
  DashScopeConfigPatch,
  DeepLxConfigPatch,
  DeepLxStatus,
  DeepgramConfigPatch,
  DingTalkCheckCode,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  GeminiLiveConfigPatch,
  GlobalShortcutId,
  GlobalShortcutRegistrationState,
  GlobalShortcutRegistrationStatus,
  LogEntry,
  MicrosoftCheckCode,
  MicrosoftCheckStatus,
  OpenAIRealtimeConfigPatch,
  Settings,
  WhisperConfigPatch
} from './contexts/settings/domain/settingsTypes.ts'

export type { Api } from './contexts/platform/domain/apiTypes.ts'
