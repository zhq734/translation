/**
 * 主进程共享运行时状态。
 * @author zhenghq
 */
import {
  app,
  Tray,
  Menu,
  nativeImage,
  net,
  globalShortcut,
  ipcMain,
  clipboard,
  shell,
  BrowserWindow,
  desktopCapturer,
  safeStorage,
  screen,
  dialog,
  utilityProcess,
  type NativeImage,
  type SourcesOptions,
  type BrowserView
} from 'electron'
import type { DocumentWorkspaceTaskServiceLike } from '../../document/application/documentWorkspaceTaskServiceLike'
import { loadSettings, saveSettings, getSettings } from '../../settings/application/settings'
import { createTranslationHistoryController } from '../../translation/application/translationHistoryController'
import { createTranslationRequestLifecycle } from '../../translation/application/translationRequestLifecycle'
import { createAppLogger, type LogEntry } from '../infrastructure/logging'
import { createMainI18nRuntime, type MainI18nRuntime } from './i18n'
import { createTranslator } from '../../../../shared/i18n'
import {
  createDeferredServicesGate,
  markDeferredServicesFailed,
  markDeferredServicesReady
} from './deferredServicesGate'
import { applyTranslationProxy, createTranslationWebSocket, translationFetch } from '../infrastructure/network'
import { createEdgeSpeechClient } from '../../pronunciation/infrastructure/edgeSpeech'
import { PronunciationService } from '../../pronunciation/application/pronunciationService'
import { iscorevocDictionary } from '../../pronunciation/infrastructure/iscorevocDictionary'
import { PronunciationRequestRegistry } from '../../pronunciation/application/pronunciationRequests'
import { AiPronunciationLookup } from '../../pronunciation/application/aiPronunciation'
import { SelectionListenerController } from '../../selection/application/selectionListenerController'
import { createExternalInputTranslation } from '../../translation/application/externalInputTranslation'
import {
  collectShortcutRegistrationStates,
  findShortcutConflict,
  type GlobalShortcutId,
  type GlobalShortcutRegistrationState
} from '../../platform/application/globalShortcutRegistry'
import {
  canTreatActivateAsDockLaunch,
  classifySelectionPointerDown,
  SelectionInteractionController,
  type DockActivationContext,
  type PointerDownResult
} from '../../../../shared/contexts/selection/domain/selectionInteraction'
import {
  SelectionCaptureCoordinator,
  type SelectionCaptureContext,
  type SelectionCaptureResult
} from '../../../../shared/contexts/selection/domain/selectionCaptureCoordinator'
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  MicrosoftCheckStatus,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  DeepLxConfigPatch,
  Settings,
  DeepLxStatus,
  MacOSQuarantineResult,
  OcrEnginePreference,
  UpdateStatus,
  ManualTranslateRequest,
  TranslationOrigin,
  TranslationProviderId,
  TranslatePayload,
  TranslateDeltaPayload,
  DocumentFileSelectionResult,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch
} from '../../../../shared/types'
import { DingTalkConfigurationService } from '../../ai/infrastructure/dingtalkConfig'
import { AiConfigurationService } from '../../ai/infrastructure/aiConfig'
import { DeepgramConfigurationService } from '../../ai/infrastructure/deepgramConfig'
import { WhisperConfigurationService } from '../../ai/infrastructure/whisperConfig'
import { DashScopeConfigurationService } from '../../ai/infrastructure/dashScopeConfig'
import { OpenAIRealtimeConfigurationService } from '../../ai/infrastructure/openAIRealtimeConfig'
import { GeminiLiveConfigurationService } from '../../ai/infrastructure/geminiLiveConfig'
import { AiModelDiscoveryService } from '../../ai/application/aiModelDiscovery'
import { AiCheckService } from '../../ai/application/aiCheck'
import { DeepLxConfigurationService } from '../../ai/infrastructure/deepLxConfig'
import { DeepLxCheckService } from '../../ai/infrastructure/deepLxCheck'
import type { UpdateManager } from '../../../updateManager'
import type { OcrDispatcher, OcrEnginePreferenceState } from '../../ocr/application/ocrDispatcher'
import {
  buildOcrSessionResultKey,
  OcrSessionResultCache
} from '../../ocr/infrastructure/ocrSessionResultCache'
import { WebReaderManager } from '../../../webReaderWindow'
import { DocumentWorkspaceManager } from '../../document/application/documentWorkspaceWindow'
import { collectOwnedWindowCandidates, DeferredDockWindowActivation, OwnedWindowFocusRecency, resolveOwnedWindowKind } from '../../platform/application/dockWindowActivation'
import { createDocumentRuntimeController, type DocumentMainRuntime } from '../../document/application/documentRuntime'
import {
  createScreenshotPinWindowManager,
  type ScreenshotPinWindowManager
} from '../../capture/application/screenshotPinWindow'
import { resolveMacOSDockPresentation, type MacOSDockPresentation } from '../../platform/application/dockVisibility'
import { RealtimeSubtitleController } from '../../../realtimeSubtitleController'
import { createSubtitleWindow, type SubtitleWindowController } from '../../subtitle/application/subtitleWindow'
import {
  createRealtimeSubtitleViewModel,
  type RealtimeSubtitleSnapshot
} from '../../../../shared/contexts/subtitle/domain/subtitleSession'
import {
  createMacosScreenCaptureClient,
  type MacosScreenCaptureClient
} from '../../capture/infrastructure/macosScreenCapture'
import type { OcrSnapshot } from '../../ocr/application/ocrPreviewCapture'



let tray: Tray | null = null

let settingsWin: BrowserWindow | null = null

let ocrSelectionWin: BrowserWindow | null = null

export const ocrSelectionWindowReadyPromises = new WeakMap<BrowserWindow, Promise<void>>()

export const ocrSelectionWindowShownSessions = new WeakMap<BrowserWindow, number>()

let pendingOcrSelectionReady: {
  sessionId: number
  resolve: (ready: boolean) => void
  timer: NodeJS.Timeout
} | null = null

let screenshotToastWin: BrowserWindow | null = null

let screenshotToastHideTimer: NodeJS.Timeout | null = null

let dockIconEnabled = false

/**
 * 最近一次成功应用的 macOS 激活策略与 Dock 可见性。用于跳过重复切换：关闭网页翻译
 * 等场景会重复刷新状态，而重复调用 `setActivationPolicy` / `dock.hide()` 会再次隐藏，
 * 迫使下面的保留逻辑重新 `show()+focus()` 设置页，表现为设置页无缘无故弹到最前。
 */
let appliedMacOSDockPresentation: MacOSDockPresentation | null = null

let webReaderWindowOpen = false

let documentWorkspaceOpen = false
 // 文档工作台是否打开。
let dingTalkConfiguration: DingTalkConfigurationService | null = null

let aiConfiguration: AiConfigurationService | null = null

let deepgramConfiguration: DeepgramConfigurationService | null = null

let whisperConfiguration: WhisperConfigurationService | null = null

let dashScopeConfiguration: DashScopeConfigurationService | null = null

let openAIRealtimeConfiguration: OpenAIRealtimeConfigurationService | null = null

let geminiLiveConfiguration: GeminiLiveConfigurationService | null = null

let deepLxConfiguration: DeepLxConfigurationService | null = null

let deepLxCheckService: DeepLxCheckService | null = null

let aiModelDiscovery: AiModelDiscoveryService | null = null

let aiCheckService: AiCheckService | null = null

let updateManager: UpdateManager | null = null

let webReader: WebReaderManager | null = null

let documentWorkspace: DocumentWorkspaceManager | null = null

export const ownedWindowFocusRecency = new OwnedWindowFocusRecency()
 // 最近焦点。
/** 实时字幕控制器；仅 macOS 13+ 初始化。 */
let realtimeSubtitleController: RealtimeSubtitleController | null = null

/** 透明置顶字幕窗口控制器；仅 macOS 13+ 初始化。 */
let subtitleWindow: SubtitleWindowController | null = null

/** 不支持平台时最后一次实时字幕错误，供设置页读取。 */
let unsupportedRealtimeSubtitleSnapshot: RealtimeSubtitleSnapshot | null = null

/** 贴图窗口管理器；负责置顶窗口、缩放、透明度与数量上限。 */
let screenshotPinManager: ScreenshotPinWindowManager | null = null

/** 重后台服务初始化完成前，依赖这些服务的 IPC 统一等待该 Promise。 */
let deferredStartupServices: Promise<void> | null = null

/** 显式用户入口在重后台服务未就绪时统一排队，避免首屏阶段提前读取未初始化服务。 */
export const applicationServicesGate = createDeferredServicesGate()

/** 更新管理器初始化完成前，更新操作统一等待该 Promise。 */
let updateManagerInitialization: Promise<void> | null = null

let resolveUpdateManagerInitialization: (() => void) | null = null

let rejectUpdateManagerInitialization: ((error: unknown) => void) | null = null

/** 当前文档窗口已批准、可交给任务服务读取的本地文件路径。 */
export const approvedDocumentPaths = new Set<string>()

/** 当前文档窗口按 jobId 隔离的解析、OCR、翻译与导出任务服务。 */
export const documentWorkspaceTaskServices = new Map<string, DocumentWorkspaceTaskServiceLike>()

/** 主进程当前界面语言运行时；应用设置加载后初始化。 */
let mainI18n: MainI18nRuntime | null = null


/**
 * 注册首屏语言同步 IPC，供 preload 在页面脚本执行前取得当前语言。
 * @returns 无返回值。
 * @author zhenghq
 */
/**
 * 注册首屏 Windows 7 兼容外观同步 IPC，供 preload 在主题样式应用前读取。
 * @returns 无返回值。
 * @author zhenghq
 */
/**
 * 使用当前界面语言翻译主进程用户可见文案。
 * 初始化完成前回退到英文目录，保证启动早期对话框不会出现中文硬编码。
 * @param key 语义化词条 key。
 * @param params 可选插值参数。
 * @returns 当前语言下的词条文本。
 * @author zhenghq
 */
export function t(key: string, params?: Record<string, string | number>): string {
  if (mainI18n) return mainI18n.translator.t(key, params)
  return createTranslator('en-US').t(key, params)
}


/** 文档解析、导出、翻译缓存与任务历史的按需运行时控制器。 */
export const documentRuntime = createDocumentRuntimeController({
  isApprovedPath: (path) => approvedDocumentPaths.has(path),
  getWorkspaceWindow: () => documentWorkspace?.getWindow() ?? null,
  translate: (messageKey) => t(messageKey),
  getSettings
})


export const edgeSpeechClient = createEdgeSpeechClient({ socketFactory: createTranslationWebSocket })

export const edgeSpeechRequests = new Map<string, AbortController>()

/** 主进程音标查询与受信任音频代理；网络请求复用现有翻译代理配置。 */
export const aiPronunciationLookup = new AiPronunciationLookup({
  fetch: translationFetch,
  getSettings,
  getApiKey: () => aiConfiguration?.getApiKey() ?? null
})

export const pronunciationService = new PronunciationService({
  fetch: translationFetch,
  ieltsDictionary: iscorevocDictionary,
  aiLookup: (word, signal) => aiPronunciationLookup.lookup(word, signal)
})

/** 当前 Renderer 发起且尚未完成的音标查询与音频请求。 */
export const pronunciationRequests = new PronunciationRequestRegistry()

let latestTranslationRequest = 0

/** 当前弹窗翻译运行时请求的取消控制器。 */
export const translationRequestLifecycle = createTranslationRequestLifecycle()

/** 最近一次翻译请求的展示来源，清空选区时避免误伤 OCR 或手动翻译。 */
let latestTranslationOrigin: TranslationOrigin = 'selection'

let latestSelectionGesture = 0

/** 最近一次全局快捷键注册结果，供设置页查询和展示。 */
let shortcutRegistrationStates: GlobalShortcutRegistrationState[] = []

/** 最近一次划词相关内部动作的状态空档抑制截止时间戳；0 表示无抑制。 */
let selectionActivationSuppressUntil = 0

/**
 * 设置页显式置前代际。
 *
 * 启动首开、Dock、托盘与弹窗内打开设置都属于显式置前，但新建/复用分支需要
 * 等待页面就绪、Dock 策略刷新与事件循环让出，最终 moveTop()/focus() 往往在
 * 数十到数百毫秒之后才执行。若用户在这段窗口期内已经开始下一次划词，延迟到达
 * 的置前会把设置页（以及 app.dock.show() 激活的整个应用）顶到划词应用之上。
 * 每次划词内部动作开始时递增本代际，使尚未收尾的置前动作自动失效。
 */
let settingsBringToFrontEpoch = 0

/**
 * Dock activate 请求代际。
 *
 * 同一次点击 Dock 可能派发多次 activate，每次请求又包含多个异步边界。只保留
 * 最新请求的补置前任务，避免旧任务在用户切换应用后又重新把设置页拉回最前。
 */
let settingsDockActivationEpoch = 0

/** 划词保护结束后待恢复窗口的单次 Dock 请求，与 Dock 图标定时器无关。 */
export const deferredDockWindowActivation = new DeferredDockWindowActivation()

/** 保护期内被延后的 macOS Dock 显示定时器；重复请求时重置。 */
let pendingMacOSDockShowTimer: ReturnType<typeof setTimeout> | null = null

/** 保护期内被延后的 macOS Dock 呈现重放定时器；与仅显示 Dock 的定时器分开，避免互相取消。 */
let pendingMacOSDockVisibilityTimer: ReturnType<typeof setTimeout> | null = null

let latestOcrSnapshot: OcrSnapshot | null = null

/** 旧抓帧在系统 API 中未结束时，不允许再次分配整屏缓冲区。 */
let ocrPreviewCaptureInFlight = false

let ocrSelectionIdleTimer: NodeJS.Timeout | null = null

let stopElectronMemoryMonitor: (() => void) | null = null

// OCR 框选会话自增序号：begin 与 snapshot 共用，Renderer 据此丢弃跨会话残留事件。
let ocrSelectionSessionSeq = 0

/** macOS ScreenCaptureKit 常驻客户端；复用 helper 进程并避免 screencapture 退出卡住。 */
let macosScreenCapture: MacosScreenCaptureClient | null = null

/** 下一次 OCR 框选是否在首次有效框选松开后自动识别并翻译。 */
let nextOcrSelectionAutoTranslate = false

// 记录截图窗口进行中的识别/复制/保存请求，用于取消、关闭和新会话时丢弃旧回调。
export const activeScreenshotOcrRequests = new Map<string, number>()

// 会话级 OCR 识别结果缓存：只保留最近一次识别结果，供同一会话、同一选区、
// 同一 OCR 设置下的翻译动作复用，避免「先识别再翻译」把同一张图识别两遍。
export const ocrSessionResultCache = new OcrSessionResultCache()

// 统一记录普通选区、翻译与 OCR 的交互状态，避免窗口显隐和异步流程之间出现竞态。
export const selectionInteraction = new SelectionInteractionController()

let ocrInteractionToken: number | null = null

/**
 * 本轮截图开始前应用是否已是 macOS 前台应用。
 * 覆盖窗口显示时会把应用激活到最前，隐藏时系统又把应用内下一个窗口（通常是设置页）
 * 提升为 key window 顶到所有应用之上；因此截图前应用不在最前时，收尾必须把前台交还回去，
 * 否则用户会看到「截屏复制后设置页自动弹出」。
 */
let ocrSessionAppWasFrontmost = true

/**
 * 退化方案里恢复应用内窗口的延迟（毫秒）。
 * app.hide() 由 macOS 异步生效，同一 tick（含 setTimeout 0）内 app.show() 会被随后的隐藏动作覆盖，
 * 窗口会一直不可见（真机采样验证过），因此必须留出足够间隔。
 */
export const FRONT_RESTORE_DELAY_MS = 60

/** 退化方案的校验延迟（毫秒）：隐藏生效较慢时补一次 app.show()，避免窗口一直不可见。 */
export const FRONT_RESTORE_VERIFY_DELAY_MS = 180

/** OCR 预览采集超时阈值：覆盖窗口已显示但迟迟拿不到快照时按采集失败收尾。 */
export const OCR_PREVIEW_CAPTURE_TIMEOUT_MS = 5000

/** 截图原生能力预热延迟，避开首屏关键路径。 */
export const SCREENSHOT_PREWARM_DELAY_MS = 1500

/** 在连续截图时保留短暂复用机会，之后释放全屏窗口和渲染器。 */
export const OCR_SELECTION_IDLE_MS = 10_000

/** 辅助功能授权完成恢复的超时时间（毫秒）；超时后停止轮询，避免永久占用定时器。 */
export const ACCESSIBILITY_AUTHORIZATION_RECOVERY_TIMEOUT_MS = 5 * 60_000

/** 辅助功能授权状态的轮询间隔（毫秒）。 */
export const ACCESSIBILITY_AUTHORIZATION_RECOVERY_POLL_INTERVAL_MS = 500

/** 一次辅助功能授权完成恢复流程的运行状态。 */
export interface AccessibilityAuthorizationRecovery {
  /** 本轮恢复开始时间，用于判断是否超时。 */
  startedAt: number
  /** 下一次权限检查定时器；尚未安排时为 null。 */
  timer: ReturnType<typeof setTimeout> | null
  /** 当前是否已有权限检查在途，防止慢检查叠加轮询。 */
  checking: boolean
}

/** 当前正在等待辅助功能授权完成的恢复流程；同一时间只允许一个。 */
let accessibilityAuthorizationRecovery: AccessibilityAuthorizationRecovery | null = null

let lastSelectedText = ''

let lastSelectionAnchor: { x: number; y: number } | undefined

/** 最近一次划词或快捷键记录的源窗口上下文，供按钮与自动路径复用。 */
let lastSelectionWindowContext: SelectionCaptureContext | undefined

/** 最近一次源窗口快照任务；按钮与自动入口在取词前做有界等待。 */
let selectionWindowSnapshotTask: Promise<unknown> | undefined

/** 源窗口快照任务对应的划词手势序号，防止旧任务覆盖新一轮上下文。 */
let selectionWindowSnapshotGestureId = 0

let lastOcrText = ''

let lastOcrAnchor: { x: number; y: number } | undefined

let lastOcrEngine: TranslatePayload['ocrEngine'] | undefined


/** 自动 OCR 最近一次成功引擎，在应用生命周期内沿用，失败时再按顺序降级。 */
export const ocrEnginePreferenceState: OcrEnginePreferenceState = {}


/** 当前翻译弹窗隐藏期间持有的设置页焦点租约释放函数；未启用保护时为 null。 */
let restoreSettingsWindowFocusAfterPopupHide: (() => void) | null = null

/** 翻译弹窗隐藏后尚未释放的设置页焦点租约；避免延迟复核路径丢失。 */
let restoreSettingsWindowFocusAfterPopupFrontRecheck: {
  /** 该恢复函数所属的弹窗关闭轮次。 */
  token: number
  /** 真正释放该轮次设置页焦点租约的函数。 */
  restore: () => void
} | null = null

/** 当前划词生命周期持有的设置页焦点租约释放函数；同一轮流程只取得一次。 */
let restoreSelectionFocusLease: (() => void) | null = null

/** 设置页进入后台后持有的长期焦点租约；只有显式入口可以恢复其可聚焦性。 */
let restoreSettingsWindowFocusAfterSettingsBlur: (() => void) | null = null

/**
 * 设置页是否因外部划词被暂时隐藏。
 *
 * macOS 的普通 BrowserWindow 即使已失焦，仍可能在翻译弹窗显隐、复制前交还
 * key window 或迟到 activate 时被系统重新选为 key window。隐藏窗口可以从源头
 * 移除这个候选，但必须记住状态，等用户通过托盘、菜单、Dock 或弹窗内按钮等
 * 显式入口打开设置页时再恢复，避免设置页被永久隐藏。
 */
let settingsWindowHiddenForSelection = false


/** hiservices 修复流程是否正在执行，避免连续超时重复重启服务。 */
let hiServicesRepairRunning = false


/** 设置页临时置顶层级的自动回收定时器；重复显式置前时重置。 */
let settingsPanelRaiseLevelTimer: ReturnType<typeof setTimeout> | null = null

// 共享运行期状态通过全局访问器读写，保持跨模块同步访问语义，不改变原有初始化顺序。
declare global {
  var tray: Tray | null
  var settingsWin: BrowserWindow | null
  var ocrSelectionWin: BrowserWindow | null
  var pendingOcrSelectionReady: {
    sessionId: number
    resolve: (ready: boolean) => void
    timer: NodeJS.Timeout
  } | null
  var screenshotToastWin: BrowserWindow | null
  var screenshotToastHideTimer: NodeJS.Timeout | null
  var dockIconEnabled: boolean
  var appliedMacOSDockPresentation: MacOSDockPresentation | null
  var webReaderWindowOpen: boolean
  var documentWorkspaceOpen: boolean
  var dingTalkConfiguration: DingTalkConfigurationService | null
  var aiConfiguration: AiConfigurationService | null
  var deepgramConfiguration: DeepgramConfigurationService | null
  var whisperConfiguration: WhisperConfigurationService | null
  var dashScopeConfiguration: DashScopeConfigurationService | null
  var openAIRealtimeConfiguration: OpenAIRealtimeConfigurationService | null
  var geminiLiveConfiguration: GeminiLiveConfigurationService | null
  var deepLxConfiguration: DeepLxConfigurationService | null
  var deepLxCheckService: DeepLxCheckService | null
  var aiModelDiscovery: AiModelDiscoveryService | null
  var aiCheckService: AiCheckService | null
  var updateManager: UpdateManager | null
  var webReader: WebReaderManager | null
  var documentWorkspace: DocumentWorkspaceManager | null
  var realtimeSubtitleController: RealtimeSubtitleController | null
  var subtitleWindow: SubtitleWindowController | null
  var unsupportedRealtimeSubtitleSnapshot: RealtimeSubtitleSnapshot | null
  var screenshotPinManager: ScreenshotPinWindowManager | null
  var deferredStartupServices: Promise<void> | null
  var updateManagerInitialization: Promise<void> | null
  var resolveUpdateManagerInitialization: (() => void) | null
  var rejectUpdateManagerInitialization: ((error: unknown) => void) | null
  var mainI18n: MainI18nRuntime | null
  var latestTranslationRequest: number
  var latestTranslationOrigin: TranslationOrigin
  var latestSelectionGesture: number
  var shortcutRegistrationStates: GlobalShortcutRegistrationState[]
  var selectionActivationSuppressUntil: number
  var settingsBringToFrontEpoch: number
  var settingsDockActivationEpoch: number
  var pendingMacOSDockShowTimer: ReturnType<typeof setTimeout> | null
  var pendingMacOSDockVisibilityTimer: ReturnType<typeof setTimeout> | null
  var latestOcrSnapshot: OcrSnapshot | null
  var ocrPreviewCaptureInFlight: boolean
  var ocrSelectionIdleTimer: NodeJS.Timeout | null
  var stopElectronMemoryMonitor: (() => void) | null
  var ocrSelectionSessionSeq: number
  var macosScreenCapture: MacosScreenCaptureClient | null
  var nextOcrSelectionAutoTranslate: boolean
  var ocrInteractionToken: number | null
  var ocrSessionAppWasFrontmost: boolean
  var accessibilityAuthorizationRecovery: AccessibilityAuthorizationRecovery | null
  var lastSelectedText: string
  var lastSelectionAnchor: { x: number; y: number } | undefined
  var lastSelectionWindowContext: SelectionCaptureContext | undefined
  var selectionWindowSnapshotTask: Promise<unknown> | undefined
  var selectionWindowSnapshotGestureId: number
  var lastOcrText: string
  var lastOcrAnchor: { x: number; y: number } | undefined
  var lastOcrEngine: TranslatePayload['ocrEngine'] | undefined
  var restoreSettingsWindowFocusAfterPopupHide: (() => void) | null
  var restoreSettingsWindowFocusAfterPopupFrontRecheck: {
    /** 该恢复函数所属的弹窗关闭轮次。 */
    token: number
    /** 真正释放该轮次设置页焦点租约的函数。 */
    restore: () => void
  } | null
  var restoreSelectionFocusLease: (() => void) | null
  var restoreSettingsWindowFocusAfterSettingsBlur: (() => void) | null
  var settingsWindowHiddenForSelection: boolean
  var hiServicesRepairRunning: boolean
  var settingsPanelRaiseLevelTimer: ReturnType<typeof setTimeout> | null
  var selectionCapture: SelectionCaptureCoordinator
  var selectionListenerController: SelectionListenerController
  var externalInputTranslation: ReturnType<typeof createExternalInputTranslation>
  var appLogger: ReturnType<typeof createAppLogger>
  var translationHistory: ReturnType<typeof createTranslationHistoryController>
}

Object.defineProperty(globalThis, 'tray', { get: () => tray, set: (value) => { tray = value }, configurable: true })
Object.defineProperty(globalThis, 'settingsWin', { get: () => settingsWin, set: (value) => { settingsWin = value }, configurable: true })
Object.defineProperty(globalThis, 'ocrSelectionWin', { get: () => ocrSelectionWin, set: (value) => { ocrSelectionWin = value }, configurable: true })
Object.defineProperty(globalThis, 'pendingOcrSelectionReady', { get: () => pendingOcrSelectionReady, set: (value) => { pendingOcrSelectionReady = value }, configurable: true })
Object.defineProperty(globalThis, 'screenshotToastWin', { get: () => screenshotToastWin, set: (value) => { screenshotToastWin = value }, configurable: true })
Object.defineProperty(globalThis, 'screenshotToastHideTimer', { get: () => screenshotToastHideTimer, set: (value) => { screenshotToastHideTimer = value }, configurable: true })
Object.defineProperty(globalThis, 'dockIconEnabled', { get: () => dockIconEnabled, set: (value) => { dockIconEnabled = value }, configurable: true })
Object.defineProperty(globalThis, 'appliedMacOSDockPresentation', { get: () => appliedMacOSDockPresentation, set: (value) => { appliedMacOSDockPresentation = value }, configurable: true })
Object.defineProperty(globalThis, 'webReaderWindowOpen', { get: () => webReaderWindowOpen, set: (value) => { webReaderWindowOpen = value }, configurable: true })
Object.defineProperty(globalThis, 'documentWorkspaceOpen', { get: () => documentWorkspaceOpen, set: (value) => { documentWorkspaceOpen = value }, configurable: true })
Object.defineProperty(globalThis, 'dingTalkConfiguration', { get: () => dingTalkConfiguration, set: (value) => { dingTalkConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'aiConfiguration', { get: () => aiConfiguration, set: (value) => { aiConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'deepgramConfiguration', { get: () => deepgramConfiguration, set: (value) => { deepgramConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'whisperConfiguration', { get: () => whisperConfiguration, set: (value) => { whisperConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'dashScopeConfiguration', { get: () => dashScopeConfiguration, set: (value) => { dashScopeConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'openAIRealtimeConfiguration', { get: () => openAIRealtimeConfiguration, set: (value) => { openAIRealtimeConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'geminiLiveConfiguration', { get: () => geminiLiveConfiguration, set: (value) => { geminiLiveConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'deepLxConfiguration', { get: () => deepLxConfiguration, set: (value) => { deepLxConfiguration = value }, configurable: true })
Object.defineProperty(globalThis, 'deepLxCheckService', { get: () => deepLxCheckService, set: (value) => { deepLxCheckService = value }, configurable: true })
Object.defineProperty(globalThis, 'aiModelDiscovery', { get: () => aiModelDiscovery, set: (value) => { aiModelDiscovery = value }, configurable: true })
Object.defineProperty(globalThis, 'aiCheckService', { get: () => aiCheckService, set: (value) => { aiCheckService = value }, configurable: true })
Object.defineProperty(globalThis, 'updateManager', { get: () => updateManager, set: (value) => { updateManager = value }, configurable: true })
Object.defineProperty(globalThis, 'webReader', { get: () => webReader, set: (value) => { webReader = value }, configurable: true })
Object.defineProperty(globalThis, 'documentWorkspace', { get: () => documentWorkspace, set: (value) => { documentWorkspace = value }, configurable: true })
Object.defineProperty(globalThis, 'realtimeSubtitleController', { get: () => realtimeSubtitleController, set: (value) => { realtimeSubtitleController = value }, configurable: true })
Object.defineProperty(globalThis, 'subtitleWindow', { get: () => subtitleWindow, set: (value) => { subtitleWindow = value }, configurable: true })
Object.defineProperty(globalThis, 'unsupportedRealtimeSubtitleSnapshot', { get: () => unsupportedRealtimeSubtitleSnapshot, set: (value) => { unsupportedRealtimeSubtitleSnapshot = value }, configurable: true })
Object.defineProperty(globalThis, 'screenshotPinManager', { get: () => screenshotPinManager, set: (value) => { screenshotPinManager = value }, configurable: true })
Object.defineProperty(globalThis, 'deferredStartupServices', { get: () => deferredStartupServices, set: (value) => { deferredStartupServices = value }, configurable: true })
Object.defineProperty(globalThis, 'updateManagerInitialization', { get: () => updateManagerInitialization, set: (value) => { updateManagerInitialization = value }, configurable: true })
Object.defineProperty(globalThis, 'resolveUpdateManagerInitialization', { get: () => resolveUpdateManagerInitialization, set: (value) => { resolveUpdateManagerInitialization = value }, configurable: true })
Object.defineProperty(globalThis, 'rejectUpdateManagerInitialization', { get: () => rejectUpdateManagerInitialization, set: (value) => { rejectUpdateManagerInitialization = value }, configurable: true })
Object.defineProperty(globalThis, 'mainI18n', { get: () => mainI18n, set: (value) => { mainI18n = value }, configurable: true })
Object.defineProperty(globalThis, 'latestTranslationRequest', { get: () => latestTranslationRequest, set: (value) => { latestTranslationRequest = value }, configurable: true })
Object.defineProperty(globalThis, 'latestTranslationOrigin', { get: () => latestTranslationOrigin, set: (value) => { latestTranslationOrigin = value }, configurable: true })
Object.defineProperty(globalThis, 'latestSelectionGesture', { get: () => latestSelectionGesture, set: (value) => { latestSelectionGesture = value }, configurable: true })
Object.defineProperty(globalThis, 'shortcutRegistrationStates', { get: () => shortcutRegistrationStates, set: (value) => { shortcutRegistrationStates = value }, configurable: true })
Object.defineProperty(globalThis, 'selectionActivationSuppressUntil', { get: () => selectionActivationSuppressUntil, set: (value) => { selectionActivationSuppressUntil = value }, configurable: true })
Object.defineProperty(globalThis, 'settingsBringToFrontEpoch', { get: () => settingsBringToFrontEpoch, set: (value) => { settingsBringToFrontEpoch = value }, configurable: true })
Object.defineProperty(globalThis, 'settingsDockActivationEpoch', { get: () => settingsDockActivationEpoch, set: (value) => { settingsDockActivationEpoch = value }, configurable: true })
Object.defineProperty(globalThis, 'pendingMacOSDockShowTimer', { get: () => pendingMacOSDockShowTimer, set: (value) => { pendingMacOSDockShowTimer = value }, configurable: true })
Object.defineProperty(globalThis, 'pendingMacOSDockVisibilityTimer', { get: () => pendingMacOSDockVisibilityTimer, set: (value) => { pendingMacOSDockVisibilityTimer = value }, configurable: true })
Object.defineProperty(globalThis, 'latestOcrSnapshot', { get: () => latestOcrSnapshot, set: (value) => { latestOcrSnapshot = value }, configurable: true })
Object.defineProperty(globalThis, 'ocrPreviewCaptureInFlight', { get: () => ocrPreviewCaptureInFlight, set: (value) => { ocrPreviewCaptureInFlight = value }, configurable: true })
Object.defineProperty(globalThis, 'ocrSelectionIdleTimer', { get: () => ocrSelectionIdleTimer, set: (value) => { ocrSelectionIdleTimer = value }, configurable: true })
Object.defineProperty(globalThis, 'stopElectronMemoryMonitor', { get: () => stopElectronMemoryMonitor, set: (value) => { stopElectronMemoryMonitor = value }, configurable: true })
Object.defineProperty(globalThis, 'ocrSelectionSessionSeq', { get: () => ocrSelectionSessionSeq, set: (value) => { ocrSelectionSessionSeq = value }, configurable: true })
Object.defineProperty(globalThis, 'macosScreenCapture', { get: () => macosScreenCapture, set: (value) => { macosScreenCapture = value }, configurable: true })
Object.defineProperty(globalThis, 'nextOcrSelectionAutoTranslate', { get: () => nextOcrSelectionAutoTranslate, set: (value) => { nextOcrSelectionAutoTranslate = value }, configurable: true })
Object.defineProperty(globalThis, 'ocrInteractionToken', { get: () => ocrInteractionToken, set: (value) => { ocrInteractionToken = value }, configurable: true })
Object.defineProperty(globalThis, 'ocrSessionAppWasFrontmost', { get: () => ocrSessionAppWasFrontmost, set: (value) => { ocrSessionAppWasFrontmost = value }, configurable: true })
Object.defineProperty(globalThis, 'accessibilityAuthorizationRecovery', { get: () => accessibilityAuthorizationRecovery, set: (value) => { accessibilityAuthorizationRecovery = value }, configurable: true })
Object.defineProperty(globalThis, 'lastSelectedText', { get: () => lastSelectedText, set: (value) => { lastSelectedText = value }, configurable: true })
Object.defineProperty(globalThis, 'lastSelectionAnchor', { get: () => lastSelectionAnchor, set: (value) => { lastSelectionAnchor = value }, configurable: true })
Object.defineProperty(globalThis, 'lastSelectionWindowContext', { get: () => lastSelectionWindowContext, set: (value) => { lastSelectionWindowContext = value }, configurable: true })
Object.defineProperty(globalThis, 'selectionWindowSnapshotTask', { get: () => selectionWindowSnapshotTask, set: (value) => { selectionWindowSnapshotTask = value }, configurable: true })
Object.defineProperty(globalThis, 'selectionWindowSnapshotGestureId', { get: () => selectionWindowSnapshotGestureId, set: (value) => { selectionWindowSnapshotGestureId = value }, configurable: true })
Object.defineProperty(globalThis, 'lastOcrText', { get: () => lastOcrText, set: (value) => { lastOcrText = value }, configurable: true })
Object.defineProperty(globalThis, 'lastOcrAnchor', { get: () => lastOcrAnchor, set: (value) => { lastOcrAnchor = value }, configurable: true })
Object.defineProperty(globalThis, 'lastOcrEngine', { get: () => lastOcrEngine, set: (value) => { lastOcrEngine = value }, configurable: true })
Object.defineProperty(globalThis, 'restoreSettingsWindowFocusAfterPopupHide', { get: () => restoreSettingsWindowFocusAfterPopupHide, set: (value) => { restoreSettingsWindowFocusAfterPopupHide = value }, configurable: true })
Object.defineProperty(globalThis, 'restoreSettingsWindowFocusAfterPopupFrontRecheck', { get: () => restoreSettingsWindowFocusAfterPopupFrontRecheck, set: (value) => { restoreSettingsWindowFocusAfterPopupFrontRecheck = value }, configurable: true })
Object.defineProperty(globalThis, 'restoreSelectionFocusLease', { get: () => restoreSelectionFocusLease, set: (value) => { restoreSelectionFocusLease = value }, configurable: true })
Object.defineProperty(globalThis, 'restoreSettingsWindowFocusAfterSettingsBlur', { get: () => restoreSettingsWindowFocusAfterSettingsBlur, set: (value) => { restoreSettingsWindowFocusAfterSettingsBlur = value }, configurable: true })
Object.defineProperty(globalThis, 'settingsWindowHiddenForSelection', { get: () => settingsWindowHiddenForSelection, set: (value) => { settingsWindowHiddenForSelection = value }, configurable: true })
Object.defineProperty(globalThis, 'hiServicesRepairRunning', { get: () => hiServicesRepairRunning, set: (value) => { hiServicesRepairRunning = value }, configurable: true })
Object.defineProperty(globalThis, 'settingsPanelRaiseLevelTimer', { get: () => settingsPanelRaiseLevelTimer, set: (value) => { settingsPanelRaiseLevelTimer = value }, configurable: true })

/**
 * 将主入口组合根创建的服务实例暴露给拆分模块同步访问。
 * @param name 服务名称。
 * @param value 服务实例。
 * @returns 无返回值。
 * @author zhenghq
 */
export function exposeMainRuntimeValue(
  name: 'selectionCapture' | 'selectionListenerController' | 'externalInputTranslation' | 'appLogger' | 'translationHistory',
  value: unknown
): void {
  Object.defineProperty(globalThis, name, { value, configurable: true })
}
