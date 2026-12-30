import type { ComponentId, ComponentProgress, ComponentStatus } from './optionalComponents'
import type { PortableRuntimeInfo } from './portable'
import type { ScreenshotWindowCandidate, ScreenshotWindowPoint } from './screenshotWindowSelection'
import type {
  ExtractedWebTextUnit,
  WebImageCandidate,
  WebImageOverlayPlacement,
  WebImageProgressSummary,
  WebTextExtractionResult,
  WebTranslationMode,
  WebTranslationScope
} from './webPageTranslation'

import type { UiLocale } from './i18n/locale'
import type { DocumentCapabilities, DocumentFormat } from './documentTypes'
import type { DocumentPlatformCapability } from './documentPlatformCapability'
import type { DocumentGlossary } from './documentTranslation'
import type {
  RealtimeSubtitleAudioSource,
  RealtimeSubtitleAsrProvider,
  RealtimeSubtitleDisplayMode,
  RealtimeSubtitleSessionState,
  RealtimeSubtitleSnapshot,
  RealtimeSubtitleViewModel,
  RealtimeSubtitleWindowAppearance,
  RealtimeSubtitleMouseInteractionScope,
  RealtimeSubtitlePointerPoint
} from './subtitleSession'
import type {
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
} from './documentWorkspace'

export type { ExtractedWebTextUnit, WebImageOverlayPlacement, WebTranslationMode, WebTranslationScope } from './webPageTranslation'
export type {
  DocumentCapabilities,
  DocumentFormat
} from './documentTypes'
export type { DocumentPlatformCapability } from './documentPlatformCapability'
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
} from './subtitleSession'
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
} from './documentWorkspace'

/** 文档文件选择成功结果，只向 Renderer 暴露校验后的元数据。 */
export interface DocumentFileSelectionSuccess {
  /** 选择成功。 */
  status: 'selected'
  /** 用户选择的本地文件绝对路径。 */
  path: string
  /** 文件名，用于界面展示。 */
  fileName: string
  /** 文件字节数。 */
  size: number
  /** 已校验的文档格式。 */
  format: DocumentFormat
  /** 完整文件内容的 SHA-256 指纹，用于安全恢复旧译文。 */
  sha256: string
  /** 当前格式可用的解析、OCR 与导出能力。 */
  capabilities: DocumentCapabilities
}

/** 用户取消文件选择。 */
export interface DocumentFileSelectionCancelled {
  /** 用户主动取消。 */
  status: 'cancelled'
}

/** 文件在选择阶段被拒绝的稳定分类。 */
export type DocumentFileSelectionRejectionCode =
  | 'unsupported-format'
  | 'invalid-header'
  | 'empty-file'
  | 'too-large'
  | 'unreadable'

/** 文件在选择阶段被拒绝；不得携带路径、文件对象或任务字段。 */
export interface DocumentFileSelectionRejected {
  /** 文件未通过校验。 */
  status: 'rejected'
  /** 可本地化的稳定错误分类。 */
  code: DocumentFileSelectionRejectionCode
  /** 扩展名可识别时返回的格式。 */
  format?: DocumentFormat
}

/** 文档文件选择结果。 */
export type DocumentFileSelectionResult =
  | DocumentFileSelectionSuccess
  | DocumentFileSelectionCancelled
  | DocumentFileSelectionRejected

/** 划词后的弹窗触发方式。 */
export type TriggerMode = 'auto' | 'button' | 'hotkey'

/** 翻译请求的来源，用于隔离划词与手动输入状态。 */
export type TranslationOrigin = 'selection' | 'manual' | 'ocr'

/** 应用内置的彩色主题预设。 */
export type ThemePreset = 'sakura' | 'emerald' | 'sky' | 'navy' | 'platinum-black'

/** 应用主题的明暗模式。 */
export type ThemeMode = 'system' | 'light' | 'dark'

/** 手动翻译请求负载。 */
export interface ManualTranslateRequest {
  /** 待翻译的原文。 */
  text: string
  /** 源语言偏好。 */
  sourceLang: string
  /** 目标语言偏好。 */
  targetLang: string
}

/** 翻译请求使用的代理方式。 */
export type ProxyMode = 'system' | 'direct' | 'custom'

/** 译文朗读使用的语音引擎。 */
export type SpeechProvider = 'system' | 'edge'

/** 可供用户指定为首选项的翻译 API。 */
export type TranslationProviderId =
  | 'dingtalk'
  | 'microsoft'
  | 'ai'
  | 'bili-index'
  | 'deeplx-self'
  | 'deeplx-public'
  | 'google'
  | 'mymemory'

/** 翻译 API 选择偏好，auto 表示沿用默认降级顺序。 */
export type TranslationProviderPreference = 'auto' | TranslationProviderId | `ai:${string}`

/** 独立的 AI 翻译模型实例。 */
export interface AiTranslationModel {
  /** 稳定模型实例标识。 */
  id: string
  /** 面向用户展示的模型名称。 */
  name: string
  /** 实际请求使用的模型名。 */
  model: string
}

/** AI 翻译支持的协议类型。 */
export type AiProtocol = 'ollama' | 'openai' | 'claude-code'

/** 默认 Ollama 本地服务地址。 */
export const DEFAULT_AI_BASE_URL = 'http://127.0.0.1:11434'

/**
 * 判断未知值是否为支持的 AI 协议。
 * @param value 待校验的协议值。
 * @returns 是否为合法 AI 协议。
 * @author zhenghq
 */
export function isAiProtocol(value: unknown): value is AiProtocol {
  return value === 'ollama' || value === 'openai' || value === 'claude-code'
}

/** AI 配置检测状态分类，与钉钉/微软保持兼容。 */
export type AiCheckCode =
  | 'available'
  | 'incomplete'
  | 'storage-unavailable'
  | 'authentication'
  | 'permission'
  | 'rate-limit'
  | 'not-found'
  | 'network'
  | 'timeout'
  | 'service'

/** AI 配置检测结果。 */
export interface AiCheckStatus {
  /** 检测是否通过。 */
  ok: boolean
  /** 脱敏后的状态分类。 */
  code: AiCheckCode
  /** 面向用户的提示。 */
  message: string
}

/** AI 模型列表加载状态。 */
export type AiModelListState = 'loading' | 'success' | 'error' | 'unsupported'

/** AI 模型列表加载结果。 */
export interface AiModelListResult {
  /** 当前加载状态。 */
  state: AiModelListState
  /** 已发现的模型名称列表。 */
  models: string[]
  /** 失败或不支持时的脱敏提示。 */
  message?: string
}

/** 自动更新当前所处阶段。 */
export type UpdatePhase =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'manual-downloaded'
  | 'error'

/** 新版本采用的安装方式。 */
export type UpdateInstallMode = 'automatic' | 'manual' | 'disabled'

/** 本次更新可用的原因。 */
export type UpdateReason = 'higher-version' | 'same-version-new-build'

/** 本次更新可执行的交付动作。 */
export type UpdateAction =
  | 'automatic-download'
  | 'verified-manual-download'
  | 'open-release'

export interface UpdateProgress {
  /** 下载完成百分比。 */
  percent: number
  /** 已下载字节数。 */
  transferred: number
  /** 更新包总字节数。 */
  total: number
  /** 当前每秒下载字节数。 */
  bytesPerSecond: number
}

export interface UpdateStatus {
  /** 自动更新当前阶段。 */
  phase: UpdatePhase
  /** 当前安装版本。 */
  currentVersion: string
  /** 检测到的最新版本。 */
  latestVersion?: string
  /** 当前平台采用的安装方式。 */
  installMode: UpdateInstallMode
  /** 面向用户的状态说明。 */
  message: string
  /** 下载进度，仅下载阶段存在。 */
  progress?: UpdateProgress
  /** 手动下载和错误降级使用的 GitHub Release 地址。 */
  releaseUrl: string
  /** 手动安装模式下载到本地的 DMG 路径。 */
  manualDownloadPath?: string
  /** 当前更新是否提供可直接下载的 macOS DMG。 */
  manualDownloadAvailable?: boolean
  /** 当前更新是否可在应用内自动替换固定安装的 macOS 应用并重启。 */
  automaticMacInstallAvailable?: boolean
  /** 最新安装包在 SHA256SUMS 中的校验状态。 */
  checksumStatus?: 'verified' | 'missing' | 'mismatch' | 'unreachable'
  /** 本次更新可用的原因；没有可用更新时不存在。 */
  updateReason?: UpdateReason
  /** 本次更新可执行的交付动作；没有可用更新时不存在。 */
  updateAction?: UpdateAction
  /** 当前安装构建标识的脱敏展示值。 */
  localBuildLabel?: string
  /** 远程构建标识的脱敏展示值。 */
  remoteBuildLabel?: string
  /** 本地与远程构建元数据是否均可用于比较。 */
  buildMetadataAvailable?: boolean
}

/** macOS 应用隔离属性处理结果。 */
export interface MacOSQuarantineResult {
  /** 命令是否执行成功，或应用本来就没有隔离属性。 */
  ok: boolean
  /** 面向用户展示的处理结果。 */
  message: string
}

/** 弹窗根据内容自然尺寸请求的自适应尺寸负载。 */
export interface PopupAutoSizeRequest {
  /** 目标宽度（逻辑像素）。 */
  width: number
  /** 目标高度（逻辑像素）。 */
  height: number
}

/** 翻译弹窗语言交互保护域；下拉控件与异步重译必须彼此独立。 */
export type PopupLanguageInteractionScope = 'selector' | 'retranslation'

export interface TranslatePayload {
  ok: boolean
  /** 本次成功译文精确关联的持久化历史记录 ID；存储失败时省略。 */
  historyId?: string
  /** 本次结果属于划词还是手动翻译。 */
  origin?: TranslationOrigin
  /** 当前请求序号，用于 Renderer 丢弃过期结果。 */
  requestId?: number
  loading?: boolean
  /** loading 状态下展示给用户的阶段提示。 */
  loadingMessage?: string
  original?: string
  translation?: string
  detectedLang?: string
  sourceLang?: string
  targetLang?: string
  /** 用户选择的源语言偏好，用于弹窗控件回显。 */
  sourcePreference?: string
  /** 用户选择的目标语言偏好，auto 表示自动中英互译。 */
  targetPreference?: string
  /** 实际完成本次翻译的 API，用于弹窗展示降级结果。 */
  provider?: TranslationProviderId
  /** 实际使用的稳定翻译通道标识。 */
  channelId?: string
  channel?: string
  /** 是否渐进揭示译文；关闭 AI 流式开关时为 false，弹窗一次性显示完整译文。 */
  progressive?: boolean
  /** 实际产出 OCR 原文的引擎，仅 OCR 翻译结果携带。 */
  ocrEngine?: OcrEngineId
  /** 清洗后的 OCR 原文，仅 OCR 翻译结果携带。 */
  ocrText?: string
  /** OCR 引擎返回的原始文本，仅 OCR 翻译结果携带。 */
  ocrRawText?: string
  /** OCR 识别失败时的细分错误分类，仅 OCR 翻译结果携带。 */
  ocrCode?: OcrErrorCode
  error?: string
}

/** 主进程翻译服务的单次翻译结果契约。 */
export interface TranslateOutput {
  /** 翻译后的文本。 */
  translation: string
  /** 自动检测到的源语言。 */
  detectedLang?: string
  /** 实际完成翻译的服务商。 */
  provider?: TranslationProviderId
  /** 展示用通道名称。 */
  channel?: string
  /** 实际使用的稳定翻译通道标识。 */
  channelId?: string
}

/** 流式翻译增量事件负载，用于划词、手动与 OCR 翻译的渐进展示。 */
export interface TranslateDeltaPayload {
  /** 本次增量属于划词、手动还是 OCR 翻译。 */
  origin: TranslationOrigin
  /** 当前请求序号，用于丢弃迟到片段。 */
  requestId: number
  /** 本次新增的安全译文片段。 */
  delta: string
  /** 片段在本次请求中的序号，从 0 开始。 */
  sequence: number
  /** 是否为最终校正片段。 */
  final: boolean
}

/** 音标变体的口音分类；无法从词典 URL 明确判断时使用 other。 */
export type PronunciationAccent = 'US' | 'UK' | 'other'

/** 可展示且可按需请求音频的音标变体。 */
export interface PronunciationVariant {
  /** 主进程生成并登记的稳定变体标识，不暴露远程音频地址。 */
  id: string
  /** 保守推断出的口音分类。 */
  accent: PronunciationAccent
  /** 词典返回的 IPA 音标文本。 */
  ipa: string
  /** 该变体是否关联可下载音频。 */
  hasAudio: boolean
}

/** 音标卡中展示的一条单词释义。 */
export interface PronunciationDefinition {
  /** 释义正文。 */
  text: string
  /** 通用词典提供的词性，例如 noun、verb。 */
  partOfSpeech?: string
  /** 释义语言；通用词典为英文，本地雅思词表为中文。 */
  language: 'zh' | 'en'
  /** 释义来源；ai 表示本地词典缺失时由用户已配置的 AI 动态生成。 */
  source: 'dictionaryapi' | 'iscorevoc' | 'ai'
}

/** 单个英文单词的音标查询结果。 */
export interface PronunciationResult {
  /** 查询状态；unsupported 表示输入不符合英文单词规则。 */
  status: 'available' | 'unavailable' | 'unsupported'
  /** 用户当前查询或点击的单词。 */
  word: string
  /** 当前能力仅支持英文。 */
  language: 'en'
  /** 去重并排序后的音标变体。 */
  variants: PronunciationVariant[]
  /** 音标与释义数据的合并来源；ai 表示全部由 AI 补全。 */
  source: 'dictionaryapi' | 'iscorevoc' | 'mixed' | 'ai'
  /** 按通用词典优先、雅思词表补充的顺序去重后的释义。 */
  definitions?: PronunciationDefinition[]
  /** 可选的词典许可归属信息。 */
  attribution?: {
    /** 词条来源页面。 */
    sourceUrl?: string
    /** 许可名称。 */
    licenseName?: string
    /** 许可地址。 */
    licenseUrl?: string
  }
}

/** 主进程代理下载后的词典音频结果。 */
export type PronunciationAudioResult =
  | {
      /** 音频下载成功。 */
      ok: true
      /** 音频字节，仅在当前 IPC 调用中临时传输。 */
      audio: Uint8Array
      /** 上游返回或安全兜底的音频 MIME 类型。 */
      mimeType: string
      /** 音频字节数。 */
      size: number
    }
  | {
      /** 音频下载失败或被拒绝。 */
      ok: false
      /** 面向界面的脱敏错误提示。 */
      error: string
    }

/** 用户可选择的 OCR 引擎偏好，auto 表示按平台自动调度。 */
export type OcrEnginePreference = 'auto' | 'system' | 'paddle' | 'tesseract'

/** 实际产出 OCR 结果的引擎。 */
export type OcrEngineId = 'system' | 'paddle' | 'tesseract'

/** 可持久化的统一翻译历史记录，仅包含文本与元数据，不包含截图或图片字节。 */
export interface TranslationHistoryEntry {
  /** 稳定记录标识，用于收藏、删除与重新翻译。 */
  id: string
  /** 成功翻译时提交的原文。 */
  sourceText: string
  /** 成功翻译得到的译文。 */
  translatedText: string
  /** 实际或用户选择的源语言。 */
  sourceLang: string
  /** 实际或用户选择的目标语言。 */
  targetLang: string
  /** 成功完成翻译的 API。 */
  provider?: TranslationProviderId
  /** 翻译入口来源。 */
  origin: TranslationOrigin
  /** 记录创建或最近一次重复翻译的时间。 */
  createdAt: number
  /** 是否由用户收藏。 */
  favorite: boolean
  /** OCR 翻译实际使用的识别引擎。 */
  ocrEngine?: OcrEngineId
}

/** OCR 请求的细分错误分类，用于弹窗差异化提示。 */
export type OcrErrorCode =
  | 'permission'
  | 'no-clipboard-image'
  | 'engine-unavailable'
  | 'empty'
  | 'noise'
  | 'timeout'

/** OCR 文本行包围盒（图片像素坐标）。 */
export interface OcrBoundingBox {
  /** 左坐标。 */
  x: number
  /** 上坐标。 */
  y: number
  /** 宽度。 */
  width: number
  /** 高度。 */
  height: number
}

/** OCR 识别出的单行文本。 */
export interface OcrTextLine {
  /** 识别出的行文本。 */
  text: string
  /** 文本包围盒，部分引擎不提供。 */
  box?: OcrBoundingBox
  /** 识别置信度（0-1），部分引擎不提供。 */
  confidence?: number
}

/** 独立 OCR 结果窗口的数据与全局屏幕位置。@author zhenghq */
export interface OcrPanelPinRequest {
  text: string
  translation: string
  status: string
  bounds: { x: number; y: number; width: number; height: number }
  sessionId?: number
}

/** OCR 框选截图区域（全局屏幕坐标）。@author zhenghq */
export interface OcrSelectionBounds {
  /** 左上角 x 坐标。 */
  x: number
  /** 左上角 y 坐标。 */
  y: number
  /** 选区宽度。 */
  width: number
  /** 选区高度。 */
  height: number
}

/** OCR 框选开始负载：覆盖窗口先显示、快照尚未就绪时下发，不含图像。 */
export interface OcrSelectionBeginPayload {
  /** 本次框选会话自增序号，用于 Renderer 丢弃跨会话残留事件。 */
  sessionId: number
  /** 覆盖窗口对应的全局屏幕坐标区域。 */
  bounds: OcrSelectionBounds
  /** 是否在用户完成首次有效框选并松开鼠标后自动识别并翻译。 */
  autoTranslate: boolean
  /** 当前鼠标的本屏局部 DIP 坐标；省略时等待鼠标移动，不影响旧调用。@author zhenghq */
  cursorPoint?: ScreenshotWindowPoint
}

/** OCR 框选 Renderer 完成会话重置后的就绪确认负载。 */
export interface OcrSelectionReadyPayload {
  /** 已完成重置的框选会话序号。 */
  sessionId: number
}

/** Windows GDI 原始像素负载：全分辨率直传，避免预览重编码造成画质损失。 */
export interface OcrSelectionSnapshotPixels {
  /** BGRA 像素缓冲，alpha 已补为不透明。 */
  data: Uint8Array
  /** 物理像素宽度。 */
  width: number
  /** 物理像素高度。 */
  height: number
}

/** OCR 框选快照负载：屏幕采集完成后下发，用于填充覆盖层背景图。 */
export interface OcrSelectionSnapshotPayload {
  /** 本次框选会话自增序号，必须与 begin 一致，不一致时 Renderer 丢弃。 */
  sessionId: number
  /** 快照对应的全局屏幕坐标区域，必须与 begin 一致。 */
  bounds: OcrSelectionBounds
  /** 无损 PNG 字节；原始像素直传或快捷 OCR 就绪事件不携带该字段。 */
  png?: Uint8Array
  /** Windows GDI 原始 BGRA 像素；存在时渲染层直接上屏，不做解码与缩放。 */
  pixels?: OcrSelectionSnapshotPixels
  /** 与本快照同会话的本屏局部 DIP 窗口候选；省略或为空时降级手动框选。@author zhenghq */
  windowCandidates?: ScreenshotWindowCandidate[]
}

/** OCR 框选采集失败负载：覆盖窗口需立即退出框选模式。 */
export interface OcrSelectionFailedPayload {
  /** 失败所属的框选会话序号，避免旧会话通知关闭新窗口。 */
  sessionId: number
  /** 面向用户的失败原因。 */
  message: string
  /** OCR 细分错误码。 */
  ocrCode: OcrErrorCode
}

/** 截图动作类型：文字识别、翻译、复制图片或保存到本地。
 * @author zhenghq
 */
/** 截图动作提示的语义状态，供提示窗口选择图标与配色，避免依赖文案关键词判断。 */
export type ScreenshotToastKind = 'success' | 'warning' | 'error'

export type ScreenshotOcrAction = 'recognize' | 'translate' | 'copy-image' | 'save-image'

/** 截图动作细分错误码：在 OCR 错误码基础上扩展剪贴板与文件写入失败。
 * @author zhenghq
 */
export type ScreenshotOcrErrorCode =
  | OcrErrorCode
  | 'invalid-selection'
  | 'snapshot-expired'
  | 'clipboard-write-failed'
  | 'save-failed'
  | 'invalid-export-payload'

/** 截图动作请求负载：只携带选区矩形与请求元数据，不包含原始图片字节。
 * @author zhenghq
 */
export interface ScreenshotOcrActionRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 本次动作类型。 */
  action: ScreenshotOcrAction
  /** Renderer 生成的请求 ID，用于隔离旧回调。 */
  requestId: string
  /** 用户当前调整后的选区矩形（截图窗口内逻辑坐标）。 */
  bounds: OcrSelectionBounds
}

/** 截图文字识别结果事件负载：只包含文本、引擎与错误状态，不包含原始 PNG。
 * @author zhenghq
 */
export interface ScreenshotOcrRecognizeResult {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 对应请求的 ID。 */
  requestId: string
  /** 识别是否成功且返回了可用文本。 */
  ok: boolean
  /** 清洗后的 OCR 原文（成功时携带）。 */
  text?: string
  /** 实际产出 OCR 原文的引擎（成功时携带）。 */
  engine?: OcrEngineId
  /** 失败或空结果时的细分错误码。 */
  code?: ScreenshotOcrErrorCode
  /** 用户可读的错误描述（失败时携带）。 */
  error?: string
}

/** 截图图片复制/保存动作反馈事件负载。
 * @author zhenghq
 */
export interface ScreenshotOcrActionResult {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 对应请求的 ID。 */
  requestId: string
  /** 本次动作类型，仅复制图片或保存到本地。 */
  action: 'copy-image' | 'save-image'
  /** 动作是否成功；用户取消保存对话框时亦为 true。 */
  ok: boolean
  /** 用户是否取消了保存对话框（仅保存动作）。 */
  canceled?: boolean
  /** 实际写入的本地路径（保存成功时携带）。 */
  filePath?: string
  /** 失败时的细分错误码。 */
  code?: ScreenshotOcrErrorCode
  /** 用户可读的错误描述（失败时携带）。 */
  error?: string
}

/** 截图标注工具类型：基础图形、画笔、文字、马赛克、高亮、模糊与聚光灯。
 * @author zhenghq
 */
export type ScreenshotAnnotationTool =
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'brush'
  | 'text'
  | 'mosaic'
  | 'highlight'
  | 'blur'
  | 'spotlight'

/** 标注坐标点，以当前选区左上角为原点的逻辑坐标。
 * @author zhenghq
 */
export interface ScreenshotAnnotationPoint {
  /** 相对选区左上角的 x 坐标。 */
  x: number
  /** 相对选区左上角的 y 坐标。 */
  y: number
}

/** 标注矩形区域，以当前选区左上角为原点的逻辑坐标。
 * @author zhenghq
 */
export interface ScreenshotAnnotationRect extends ScreenshotAnnotationPoint {
  /** 区域宽度。 */
  width: number
  /** 区域高度。 */
  height: number
}

/** 标注样式状态：新建标注时复制这些值，之后修改不影响历史标注。
 * @author zhenghq
 */
export interface ScreenshotAnnotationStyle {
  /** 当前绘制颜色（小写十六进制，形如 #ff3b30）。 */
  color: string
  /** 形状与画笔线条粗细（像素）。 */
  strokeWidth: number
  /** 文字标注字号（像素）。 */
  fontSize: number
  /** 文字标注是否加粗。 */
  bold: boolean
  /** 马赛克笔刷直径（像素）。 */
  mosaicBrushSize: number
  /** 马赛克像素块边长（像素）。 */
  mosaicBlockSize: number
  /** 高斯模糊半径（像素）。 */
  blurRadius: number
  /** 矩形是否填充。 */
  filled: boolean
  /** 矩形填充透明度，范围 0-1。 */
  fillOpacity: number
  /** 矩形圆角半径（像素）。 */
  cornerRadius: number
}

/** 矩形或椭圆标注。
 * @author zhenghq
 */
export interface ScreenshotShapeAnnotation {
  /** 标注类型。 */
  type: 'rect' | 'ellipse'
  /** 规范化后的图形边界。 */
  bounds: ScreenshotAnnotationRect
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的线宽。 */
  strokeWidth: number
  /** 创建时冻结的填充开关。 */
  filled: boolean
  /** 创建时冻结的填充透明度。 */
  fillOpacity: number
  /** 创建时冻结的圆角半径。 */
  cornerRadius: number
}

/** 箭头标注。
 * @author zhenghq
 */
export interface ScreenshotArrowAnnotation {
  /** 标注类型。 */
  type: 'arrow'
  /** 箭头起点。 */
  start: ScreenshotAnnotationPoint
  /** 箭头终点（箭头头部所在位置）。 */
  end: ScreenshotAnnotationPoint
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的线宽。 */
  strokeWidth: number
}

/** 画笔自由笔迹标注。
 * @author zhenghq
 */
export interface ScreenshotBrushAnnotation {
  /** 标注类型。 */
  type: 'brush'
  /** 抽稀后的笔迹点集合。 */
  points: ScreenshotAnnotationPoint[]
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的笔刷粗细。 */
  strokeWidth: number
}

/** 文字标注。
 * @author zhenghq
 */
export interface ScreenshotTextAnnotation {
  /** 标注类型。 */
  type: 'text'
  /** 文字左上角位置。 */
  position: ScreenshotAnnotationPoint
  /** 归一化后的文字内容（非空且受最大长度限制）。 */
  text: string
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的字号。 */
  fontSize: number
  /** 创建时冻结的加粗状态。 */
  bold: boolean
}

/** 马赛克标注：按笔刷经过的点对原图区域做像素化。
 * @author zhenghq
 */
export interface ScreenshotMosaicAnnotation {
  /** 标注类型。 */
  type: 'mosaic'
  /** 抽稀后的笔刷轨迹点集合。 */
  points: ScreenshotAnnotationPoint[]
  /** 创建时冻结的笔刷直径。 */
  brushSize: number
  /** 创建时冻结的像素块边长。 */
  blockSize: number
}

/** 高亮标注：以半透明正片叠底覆盖指定区域，不遮挡底层文字。 */
export interface ScreenshotHighlightAnnotation {
  /** 标注类型。 */
  type: 'highlight'
  /** 高亮区域边界。 */
  bounds: ScreenshotAnnotationRect
  /** 创建时冻结的高亮颜色。 */
  color: string
  /** 创建时冻结的透明度。 */
  opacity: number
}

/** 高斯模糊标注：对指定区域重新采样并做模糊处理。 */
export interface ScreenshotBlurAnnotation {
  /** 标注类型。 */
  type: 'blur'
  /** 模糊区域边界。 */
  bounds: ScreenshotAnnotationRect
  /** 创建时冻结的模糊半径。 */
  radius: number
}

/** 聚光灯标注：压暗区域外内容，仅保留指定区域原有亮度。 */
export interface ScreenshotSpotlightAnnotation {
  /** 标注类型。 */
  type: 'spotlight'
  /** 需要保持明亮的区域边界。 */
  bounds: ScreenshotAnnotationRect
  /** 区域外遮罩透明度。 */
  opacity: number
}

/** 截图标注联合类型。
 * @author zhenghq
 */
export type ScreenshotAnnotation =
  | ScreenshotShapeAnnotation
  | ScreenshotArrowAnnotation
  | ScreenshotBrushAnnotation
  | ScreenshotTextAnnotation
  | ScreenshotMosaicAnnotation
  | ScreenshotHighlightAnnotation
  | ScreenshotBlurAnnotation
  | ScreenshotSpotlightAnnotation

/** 带标注图片导出动作：仅复制图片与保存到本地。
 * @author zhenghq
 */
export type ScreenshotAnnotatedExportAction = 'copy-image' | 'save-image'

/** 带标注图片导出请求负载：Renderer 已在本地合成 PNG，主进程只负责校验与写入。
 * @author zhenghq
 */
export interface ScreenshotAnnotatedExportRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 导出动作类型。 */
  action: ScreenshotAnnotatedExportAction
  /** Renderer 生成的请求 ID，用于隔离旧回调。 */
  requestId: string
  /** 导出对应的选区矩形（截图窗口内逻辑坐标）。 */
  bounds: OcrSelectionBounds
  /** 合成图片像素宽度。 */
  width: number
  /** 合成图片像素高度。 */
  height: number
  /** 合成后的 PNG 字节。 */
  png: Uint8Array
}

/** 原始分辨率原图导出请求：只携带会话与当前选区，不包含任何图片字节。 */
export interface ScreenshotExportImageRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 用户当前调整后的选区矩形（截图窗口内逻辑坐标）。 */
  bounds: OcrSelectionBounds
}

/** 原始分辨率原图导出结果。 */
export interface ScreenshotExportImageResult {
  /** 原始分辨率选区 PNG 字节。 */
  png: Uint8Array
}

/** 创建贴图请求：接收 Renderer 已合成的带标注 PNG。 */
export interface ScreenshotPinCreateRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** Renderer 生成的请求 ID。 */
  requestId: string
  /** 合成图片像素宽度。 */
  width: number
  /** 合成图片像素高度。 */
  height: number
  /** 截图选区逻辑宽度；用于在 Retina 等高 DPI 屏幕上保持原始显示大小。 */
  displayWidth: number
  /** 截图选区逻辑高度；用于在 Retina 等高 DPI 屏幕上保持原始显示大小。 */
  displayHeight: number
  /** 合成后的 PNG 字节。 */
  png: Uint8Array
}

/** 贴图创建结果：只回传状态与数量，不暴露窗口对象。 */
export interface ScreenshotPinCreateResult {
  /** 是否成功创建。 */
  ok: boolean
  /** 当前贴图数量。 */
  count: number
  /** 失败时的用户可读描述。 */
  error?: string
}

/** 贴图窗口初始化负载。 */
export interface ScreenshotPinInitPayload {
  /** 贴图实例标识。 */
  pinId: number
  /** 图片 data URL。 */
  dataUrl: string
  /** 初始窗口宽度（逻辑像素）。 */
  width: number
  /** 初始窗口高度（逻辑像素）。 */
  height: number
  /** 初始缩放倍率。 */
  scale: number
  /** 初始透明度。 */
  opacity: number
  /** 是否显示边框。 */
  bordered: boolean
}

/** 贴图拖动请求：Renderer 使用 screenX/screenY 发送全局屏幕坐标。 */
export interface ScreenshotPinDragRequest {
  /** 贴图实例标识。 */
  pinId: number
  /** 指针当前全局 x 坐标。 */
  screenX: number
  /** 指针当前全局 y 坐标。 */
  screenY: number
  /** 指针相对贴图窗口左上角的 x 偏移。 */
  pointerOffsetX?: number
  /** 指针相对贴图窗口左上角的 y 偏移。 */
  pointerOffsetY?: number
}

/** 实时字幕窗口拖动请求：Renderer 使用全局屏幕坐标驱动窗口移动。 */
export interface RealtimeSubtitleWindowMoveRequest {
  /** 指针当前全局 x 坐标。 */
  screenX: number
  /** 指针当前全局 y 坐标。 */
  screenY: number
  /** 指针相对字幕窗口左上角的 x 偏移。 */
  pointerOffsetX: number
  /** 指针相对字幕窗口左上角的 y 偏移。 */
  pointerOffsetY: number
}

/** 实时字幕拖拽按钮相对字幕窗口内容区的矩形。 */
export interface RealtimeSubtitleDragHitArea {
  /** 相对窗口内容区左侧的 x 坐标。 */
  x: number
  /** 相对窗口内容区顶部的 y 坐标。 */
  y: number
  /** 可命中区域宽度。 */
  width: number
  /** 可命中区域高度。 */
  height: number
}

/** 贴图滚轮请求。 */
export interface ScreenshotPinWheelRequest {
  /** 贴图实例标识。 */
  pinId: number
  /** 垂直滚动量。 */
  deltaY: number
  /** 是否按住 Ctrl/Cmd，用于调整透明度。 */
  modifier: boolean
}

/** 贴图右键菜单请求。 */
export interface ScreenshotPinContextMenuRequest {
  /** 贴图实例标识。 */
  pinId: number
}

/** OCR 引擎与模型资产状态，用于设置页展示版本、许可和就绪状态。 */
export interface OcrStatus {
  /** 当前是否为 Windows 7 兼容运行时；Win7 固定使用 Tesseract.js。 */
  win7Compatibility?: boolean
  /** 系统 OCR 是否可在当前平台使用。 */
  systemAvailable: boolean
  /** PaddleOCR 主链路是否已安装可用。 */
  paddleAvailable: boolean
  /** Tesseract 兜底层是否可加载。 */
  tesseractAvailable: boolean
  /** Paddle 模型名称。 */
  modelName: string
  /** Paddle 模型版本。 */
  modelVersion: string
  /** 模型许可。 */
  license: string
  /** 当前分发方式。 */
  distribution: 'bundled' | 'on-demand' | 'unavailable'
  /** 面向用户展示的状态说明。 */
  message: string
}

/** 默认 OCR 图像放大倍率。 */
export const DEFAULT_OCR_SCALE = 1

/**
 * 判断未知值是否为支持的 OCR 引擎偏好。
 * @param value 待校验的值。
 * @returns 是否为合法 OCR 引擎偏好。
 * @author zhenghq
 */
export function isOcrEnginePreference(value: unknown): value is OcrEnginePreference {
  return value === 'auto' || value === 'system' || value === 'paddle' || value === 'tesseract'
}

/**
 * 规范化 OCR 放大倍率：非法值回退默认倍率，合法值限制在 1~3 之间。
 * @param value 待规范化的倍率。
 * @returns 规范化后的倍率。
 * @author zhenghq
 */
export function normalizeOcrScale(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_OCR_SCALE
  return Math.min(3, Math.max(1, numeric))
}

export interface Settings {
  /** 设置结构版本，用于自动升级旧配置。 */
  schemaVersion: number
  /** 界面语言偏好，auto 表示跟随系统语言。 */
  uiLocale: UiLocale
  /** 应用彩色主题预设。 */
  themePreset: ThemePreset
  /** 应用主题明暗模式。 */
  themeMode: ThemeMode
  targetLang: string
  sourceLang: string
  hotkey: string
  /** 全局手动翻译快捷键，空字符串表示不注册。 */
  manualTranslationHotkey: string
  /** 全局网页阅读器快捷键，空字符串表示不注册。 */
  webReaderHotkey: string
  /** 全局文档翻译快捷键，空字符串表示不注册。 */
  documentTranslationHotkey: string
  /** 实时字幕采集的音频来源。 */
  realtimeSubtitleAudioSource: RealtimeSubtitleAudioSource
  /** 实时字幕语音识别语言；auto 表示跟随系统。 */
  realtimeSubtitleRecognitionLang: string
  /** 实时字幕 ASR 提供商。 */
  realtimeSubtitleAsrProvider: RealtimeSubtitleAsrProvider
  /** 是否已安全保存 Deepgram API Key。 */
  realtimeSubtitleDeepgramApiKeyConfigured: boolean
  /** Whisper 兼容 OpenAI 转写接口的 Base URL。 */
  realtimeSubtitleWhisperBaseUrl: string
  /** Whisper 转写模型名称。 */
  realtimeSubtitleWhisperModel: string
  /** 是否已安全保存 Whisper API Key；本地无鉴权服务可保持未配置。 */
  realtimeSubtitleWhisperApiKeyConfigured: boolean
  /** WebSocket ASR 服务地址，用于本机 faster-whisper-stream 等流式服务。 */
  realtimeSubtitleWebSocketUrl: string
  /** DashScope 实时语音识别 WebSocket 地址。 */
  realtimeSubtitleDashScopeUrl: string
  /** DashScope 实时语音识别模型。 */
  realtimeSubtitleDashScopeModel: string
  /** 是否已安全保存 DashScope API Key。 */
  realtimeSubtitleDashScopeApiKeyConfigured: boolean
  /** OpenAI Realtime 转写 WebSocket 地址。 */
  realtimeSubtitleOpenAIRealtimeUrl: string
  /** OpenAI Realtime 转写模型。 */
  realtimeSubtitleOpenAIRealtimeModel: string
  /** 是否已安全保存 OpenAI Realtime API Key。 */
  realtimeSubtitleOpenAIRealtimeApiKeyConfigured: boolean
  /** Gemini Live WebSocket 地址；原生翻译渠道使用。 */
  realtimeSubtitleGeminiUrl: string
  /** Gemini Live 模型名称；原生翻译渠道使用。 */
  realtimeSubtitleGeminiModel: string
  /** 是否已安全保存 Gemini API Key。 */
  realtimeSubtitleGeminiApiKeyConfigured: boolean
  /** 实时字幕悬浮窗显示模式。 */
  realtimeSubtitleDisplayMode: RealtimeSubtitleDisplayMode
  /** 实时字幕字号（像素）。 */
  realtimeSubtitleFontSize: number
  /** 无新识别文本时自动隐藏字幕的时长；0 表示不自动隐藏。 */
  realtimeSubtitleHideAfterMs: number
  /** 实时字幕文字颜色。 */
  realtimeSubtitleTextColor: string
  /** 实时字幕窗口是否默认点击穿透。 */
  realtimeSubtitleClickThrough: boolean
  /** 开始或停止实时字幕的全局快捷键，空字符串表示不注册。 */
  realtimeSubtitleHotkey: string
  /** 是否启用文档翻译入口与任务执行。 */
  documentTranslationEnabled: boolean
  /** 单个文档允许的最大字节数。 */
  documentTranslationMaxFileBytes: number
  /** 单个文档允许解析的最大页数。 */
  documentTranslationMaxPages: number
  /** 单个文档最多进入 OCR 的不同图片数量。 */
  documentTranslationMaxOcrImages: number
  /** 文档翻译持久化缓存允许占用的最大字节数。 */
  documentTranslationCacheMaxBytes: number
  /** 文档翻译缓存保留天数。 */
  documentTranslationCacheMaxAgeDays: number
  /** 用户维护的文档翻译术语表；版本随规范化内容确定性变化。 */
  documentGlossary: DocumentGlossary
  autoHideMs: number
  /** 自建 DeepLX 端点列表，支持使用中英文逗号分隔。 */
  deepLxUrl: string
  /** 划词后的触发方式。 */
  triggerMode: TriggerMode
  /** 双击选词后是否显示“译”按钮。 */
  doubleClickSelectionButtonEnabled: boolean
  /** 是否启用三击空格翻译。 */
  tripleSpaceTranslationEnabled: boolean
  /** 是否在 macOS Dock 栏显示应用图标。 */
  showDockIcon: boolean
  /** 是否随系统开机自动启动应用。 */
  autoLaunch: boolean
  /** 翻译网络代理模式。 */
  proxyMode: ProxyMode
  /** Electron 自定义代理规则，例如 http://127.0.0.1:7890。 */
  proxyRules: string
  /** 不经过代理的地址规则，例如 <local>;localhost。 */
  proxyBypassRules: string
  /** 是否启用钉钉翻译通道。 */
  dingTalkEnabled: boolean
  /** 钉钉企业内部应用 CorpId。 */
  dingTalkCorpId: string
  /** 钉钉企业内部应用 ClientId。 */
  dingTalkClientId: string
  /** 是否已经安全保存 ClientSecret。 */
  dingTalkSecretConfigured: boolean
  /** 是否启用免订阅的微软 Bing 在线翻译通道。 */
  microsoftEnabled: boolean
  /** 是否启用默认内置的 Bilibili Index-Translate 通道。 */
  biliIndexTranslateEnabled: boolean
  /** Bilibili Index-Translate 使用的公开模型。 */
  biliIndexTranslateModel: 'index-mt-2b' | 'index-mt-9b' | 'index-mt-35b'
  /** 是否启用 AI 翻译通道。 */
  aiEnabled: boolean
  /** AI 翻译协议类型。 */
  aiProtocol: AiProtocol
  /** AI 服务 Base URL。 */
  aiBaseUrl: string
  /** AI 模型名称，允许手动输入。 */
  aiModel: string
  /** AI 模型实例列表；空数组表示明确删除全部模型。 */
  aiTranslationModels: AiTranslationModel[]
  /** 划词翻译通道的用户排序。 */
  translationChannelOrder: string[]
  /** AI 翻译是否使用流式输出；关闭时一次性返回完整译文。 */
  aiStreamEnabled: boolean
  /** 是否已安全保存 AI API Key。 */
  aiApiKeyConfigured: boolean
  /** 用户在弹窗底部选择的首选翻译 API。 */
  preferredTranslationProvider: TranslationProviderPreference
  /** 译文朗读使用的语音引擎，默认使用系统内置语音。 */
  speechProvider: SpeechProvider
  /** OCR 引擎偏好，auto 表示按平台自动调度。 */
  ocrEnginePreference: OcrEnginePreference
  /** 截图翻译快捷键。 */
  ocrHotkey: string
  /** 快捷 OCR 翻译快捷键：框选松开后自动识别并翻译。 */
  ocrQuickHotkey: string
  /** 是否已查看首次快捷动作引导。 */
  shortcutGuideSeen: boolean
  /** OCR 语言，auto 表示自动。 */
  ocrLang: string
  /** OCR 前图像放大倍率（1~3）。 */
  ocrScale: number
  /** 是否启用 Tesseract 兜底层。 */
  ocrTesseractEnabled: boolean
  /** 是否启用内置网页全文翻译。 */
  webTranslationEnabled: boolean
  /** 网页翻译范围。 */
  webTranslationScope: WebTranslationScope
  /** 网页翻译最大块数。 */
  webTranslationMaxBlocks: number
  /** 网页翻译最大总字符数。 */
  webTranslationMaxChars: number
  /** 网页翻译并发请求数，范围 1 到 8。 */
  webTranslationConcurrency: number
  /** 网页默认显示模式。 */
  webTranslationDefaultMode: WebTranslationMode
  /** 是否启用网页图片 OCR 翻译。 */
  webTranslationImageOcrEnabled: boolean
  /** 单页最多处理的图片数量。 */
  webTranslationImageOcrMaxImages: number
  /** 参与 OCR 的图片最小边长（像素）。 */
  webTranslationImageOcrMinSize: number
  /** 图片译文渲染位置：below 表示图片下方，overlay 表示覆盖在图片上。 */
  webTranslationImageOcrOverlay: WebImageOverlayPlacement
}

/** 可注册的全局快捷键字段标识。 */
export type GlobalShortcutId = 'hotkey' | 'ocrHotkey' | 'ocrQuickHotkey' | 'manualTranslationHotkey' | 'webReaderHotkey' | 'documentTranslationHotkey' | 'realtimeSubtitleHotkey'

/** 单个全局快捷键的注册状态。 */
export type GlobalShortcutRegistrationStatus = 'registered' | 'occupied' | 'invalid' | 'skipped' | 'failed'

/** 单个全局快捷键的注册结果。 */
export interface GlobalShortcutRegistrationState {
  /** 快捷键字段标识。 */
  id: GlobalShortcutId
  /** 本次尝试注册的快捷键。 */
  accelerator: string
  /** 注册结果状态。 */
  status: GlobalShortcutRegistrationStatus
  /** 面向设置页的失败原因；成功和空值通常为空。 */
  message?: string
}

/** Renderer 上报给原生 WebContentsView 的窗口内容区矩形。 */
export interface WebViewBounds {
  /** 横坐标。 */
  x: number
  /** 纵坐标。 */
  y: number
  /** 宽度。 */
  width: number
  /** 高度。 */
  height: number
}

/** 内置网页阅读器导航和加载状态。 */
export interface WebReaderState {
  /** 阅读器实例标识。 */
  readerId: string
  /** 当前页面代次。 */
  pageRevision: number
  /** 当前 URL。 */
  url: string
  /** 当前标题。 */
  title: string
  /** 页面是否正在加载。 */
  loading: boolean
  /** 是否可后退。 */
  canGoBack: boolean
  /** 是否可前进。 */
  canGoForward: boolean
  /** 细分错误提示。 */
  error?: string
  /** 页面正文是否在快照后发生变化。 */
  pageUpdated?: boolean
  /** 初始加载增量翻译窗口是否仍在收集文本。 */
  translationWindowActive?: boolean
  /** 当前任务已发现的翻译分段数量。 */
  translationDiscovered?: number
  /** 当前任务已完成的翻译分段数量。 */
  translationDone?: number
  /** 当前任务页面缓存命中数量。 */
  translationCacheHits?: number
  /** 当前页面图片候选数量。 */
  imageCandidates?: number
  /** 已取得译文的图片数量。 */
  imageProcessed?: number
  /** 被跳过的图片数量。 */
  imageSkipped?: number
  /** OCR 或翻译失败的图片数量。 */
  imageFailed?: number
}

/** 网页翻译导出 PDF 的结果。 */
export interface WebPagePdfExportResult {
  /** 导出结果分类。 */
  status: 'saved' | 'cancelled' | 'rejected'
  /** 失败或拒绝时的稳定错误分类。 */
  code?: string
}

/** 携带任务代次的网页文本提取结果。 */
export interface WebTranslationExtractionPayload extends WebTextExtractionResult {
  /** 阅读器实例标识。 */
  readerId: string
  /** 页面代次。 */
  pageRevision: number
  /** 提取阶段收集到的图片候选，未启用图片 OCR 时为空数组。 */
  imageCandidates: WebImageCandidate[]
}

/** 网页翻译启动参数。 */
export interface WebTranslationRunRequest {
  /** 翻译范围；省略时使用设置。 */
  scope?: WebTranslationScope
  /** 本次任务源语言，auto 表示自动检测。 */
  sourceLang?: string
  /** 本次任务目标语言。 */
  targetLang?: string
}

/** 单个网页分段翻译结果。 */
export interface WebTranslationSegmentResult {
  /** 来源文本块标识。 */
  blockId: string
  /** 来源文本单元标识；按段落聚合时使用该段首个单元标识。 */
  unitId: string
  /** 当前翻译分段覆盖的全部文本单元标识。 */
  unitIds: string[]
  /** 分段标识。 */
  segmentId: string
  /** 当前来源段落拆分出的分段总数。 */
  segmentTotal: number
  /** 分段原文。 */
  text: string
  /** 译文。 */
  translation?: string
  /** 失败原因。 */
  error?: string
  /** 翻译通道。 */
  channel?: string
  /** 翻译服务商。 */
  provider?: string
}

/** 网页批量翻译进度。 */
export interface WebTranslationProgressPayload {
  /** 阅读器实例标识。 */
  readerId: string
  /** 页面代次。 */
  pageRevision: number
  /** 任务标识。 */
  jobId: string
  /** 已完成分段数。 */
  done: number
  /** 当前已经发现并接受的分段数。 */
  discovered: number
  /** 当前仍在队列中等待的分段数。 */
  queued: number
  /** 总分段数。 */
  total: number
  /** 失败分段数。 */
  failed: number
  /** 是否取消。 */
  cancelled: boolean
  /** 是否只完成部分网页。 */
  partial: boolean
  /** 增量输入窗口是否已经关闭。 */
  inputClosed: boolean
  /** 页面级缓存命中的文本单元数量。 */
  cacheHits?: number
  /** 本次任务源语言。 */
  sourceLang?: string
  /** 本次任务目标语言。 */
  targetLang?: string
  /** 图片维度进度汇总。 */
  images?: WebImageProgressSummary
}

/** 已聚合的文本单元翻译结果。 */
export interface WebTranslationUnitResult extends ExtractedWebTextUnit {
  /** 完整译文。 */
  translation?: string
  /** 单元失败原因。 */
  error?: string
}

/** 原位写回统计。 */
export interface WebTranslationApplyPayload {
  /** 成功处理数量。 */
  applied: number
  /** 锚点失配数量。 */
  mismatched: number
  /** 无译文等跳过数量。 */
  skipped: number
  /** 对照模式下按设计跳过渲染的块数量。 */
  bilingualSkipped?: number
  /** 对照模式下因翻译失败或锚点失配而未对照的块数量。 */
  unrendered?: number
}

/** 网页批量翻译最终结果。 */
export interface WebTranslationRunPayload {
  /** 阅读器实例标识。 */
  readerId: string
  /** 页面代次。 */
  pageRevision: number
  /** 任务标识。 */
  jobId: string
  /** 完成或失败的分段。 */
  results: WebTranslationSegmentResult[]
  /** 最终进度。 */
  progress: WebTranslationProgressPayload
  /** 是否只完成部分网页。 */
  partial: boolean
  /** 聚合后的文本单元结果。 */
  units: WebTranslationUnitResult[]
  /** 原位写回统计。 */
  apply: WebTranslationApplyPayload
  /** 本次任务源语言。 */
  sourceLang: string
  /** 本次任务目标语言。 */
  targetLang: string
  /** 页面级缓存命中的文本单元数量。 */
  cacheHits?: number
  /** 图片维度进度汇总。 */
  images?: WebImageProgressSummary
}

/** Edge 语音分段诊断信息，不包含文本或音标。 */
export interface EdgeSpeechChunkContext {
  /** 原文、译文或单词。 */
  target: 'source' | 'translation' | 'word'
  /** 当前片段序号，从 1 开始。 */
  chunkIndex: number
  /** 本次播放的片段总数。 */
  chunkCount: number
}

/** Edge 在线语音合成结果。 */
export interface EdgeSpeechResult {
  /** 是否成功生成音频。 */
  ok: boolean
  /** 临时音频数据，成功时存在。 */
  audio?: Uint8Array
  /** 音频 MIME 类型。 */
  mimeType?: string
  /** 脱敏后的失败原因。 */
  error?: string
}

export interface DingTalkConfigPatch {
  /** 是否启用钉钉翻译。 */
  enabled?: boolean
  /** 钉钉 CorpId。 */
  corpId?: string
  /** 钉钉 ClientId。 */
  clientId?: string
  /** 新 ClientSecret；空字符串表示保留原值。 */
  clientSecret?: string
}

/** Deepgram ASR 配置补丁，用于通过专用 IPC 保存可选新 API Key。 */
export interface DeepgramConfigPatch {
  /** 新 Deepgram API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** Whisper ASR 配置补丁，用于保存本地或云端 OpenAI 兼容转写服务配置。 */
export interface WhisperConfigPatch {
  /** OpenAI 兼容服务 Base URL。 */
  baseUrl?: string
  /** 转写模型名称。 */
  model?: string
  /** 新 API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** DashScope 实时 ASR 配置补丁；空 API Key 表示保留旧值。 */
export interface DashScopeConfigPatch {
  /** DashScope WebSocket 地址。 */
  url?: string
  /** 实时识别模型名称。 */
  model?: string
  /** 新 DashScope API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** OpenAI Realtime 转写配置补丁；空 API Key 表示保留旧值。 */
export interface OpenAIRealtimeConfigPatch {
  /** OpenAI Realtime WebSocket 地址。 */
  url?: string
  /** 实时转写模型名称。 */
  model?: string
  /** 新 OpenAI API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** Gemini Live 原生翻译配置补丁；空 API Key 表示保留旧值。 */
export interface GeminiLiveConfigPatch {
  /** Gemini Live WebSocket 地址。 */
  url?: string
  /** Gemini Live 模型名称。 */
  model?: string
  /** 新 Gemini API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

/** AI 配置补丁，用于通过专用 IPC 保存公共字段及可选新 API Key。 */
export interface AiConfigPatch {
  /** 是否启用 AI 翻译通道。 */
  enabled?: boolean
  /** AI 翻译协议类型。 */
  protocol?: AiProtocol
  /** AI 服务 Base URL。 */
  baseUrl?: string
  /** AI 模型名称。 */
  model?: string
  /** 多模型配置；空数组表示删除全部模型。 */
  models?: AiTranslationModel[]
  /** 是否使用流式输出。 */
  stream?: boolean
  /** 新 API Key；空字符串表示保留旧值。 */
  apiKey?: string
}

export type DingTalkCheckCode =
  | 'available'
  | 'incomplete'
  | 'storage-unavailable'
  | 'authentication'
  | 'permission'
  | 'rate-limit'
  | 'parameter'
  | 'network'
  | 'service'

export interface DingTalkCheckStatus {
  /** 检测是否通过。 */
  ok: boolean
  /** 脱敏后的状态分类。 */
  code: DingTalkCheckCode
  /** 面向用户的提示。 */
  message: string
}

export type MicrosoftCheckCode = DingTalkCheckCode

export interface MicrosoftCheckStatus {
  /** 检测是否通过。 */
  ok: boolean
  /** 脱敏后的状态分类。 */
  code: MicrosoftCheckCode
  /** 面向用户的提示。 */
  message: string
}

/** Bilibili Index-Translate 可用性检测状态，复用脱敏分类。 */
export type BilibiliIndexCheckStatus = DingTalkCheckStatus

export interface DeepLxStatus {
  url: string
  online: boolean
  message?: string
}

/** 自建 DeepLX 多地址配置补丁。 */
export interface DeepLxConfigPatch {
  /** 中英文逗号分隔的 DeepLX 服务地址。 */
  url?: string
}

/**
 * 主进程结构化日志条目，用于设置窗口日志查看界面展示。
 * @author zhenghq
 */
export interface LogEntry {
  /** 日志产生时间（ISO 字符串）。 */
  ts: string
  /** 日志级别，对应 console 方法名。 */
  level: 'log' | 'info' | 'warn' | 'error'
  /** 日志来源模块标签。 */
  scope: string
  /** 序列化后的日志内容（已截断）。 */
  message: string
}

/** 取词诊断摘要，供设置页展示。 */
export interface CaptureDiagnosticsSummary {
  /** 按日期索引的聚合桶。 */
  days: Record<string, {
    /** 当日总取词次数。 */
    total: number
    /** 按入口分组的计数。 */
    byEntry: Record<string, number>
    /** 按命中级别分组的计数。 */
    byLevel: Record<string, number>
    /** 按失败原因分组的计数。 */
    byReason: Record<string, number>
    /** 失败前台应用 Top 5。 */
    topApps: { app: string; count: number }[]
  }>
}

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
