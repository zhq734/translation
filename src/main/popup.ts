import { BrowserWindow, screen, type WebContents } from 'electron'
import { join } from 'node:path'
import type {
  PopupAutoSizeRequest,
  PopupLanguageInteractionScope,
  TranslateDeltaPayload,
  TranslatePayload
} from '../shared/types'
import {
  resolvePopupAutoSize,
  resolvePopupManualSize,
  resolvePopupResizeBounds
} from '../shared/popupAutoSize'
import { shouldDismissPopupOnBlur } from '../shared/popupBehavior'
import { isPointInPopupDragRegion } from '../shared/popupDragBehavior'
import {
  resolvePronunciationInteractionTransition,
  shouldSchedulePopupHide
} from './popupAutoHideState'
import { handBackFrontmostThen } from './macForeground'
import { createWindowsForegroundTracker } from './windowsForeground'
import { ALL_WORKSPACES_VISIBILITY_OPTIONS } from './windowWorkspaceVisibility'
import { logCandidateProbe } from '../shared/activateDiagnostics'
import { isWindows7CompatibilityRuntime } from './platformCompatibility'
import { PopupLanguageInteractionGuard } from './popupLanguageInteractionGuard'
import { getSettings } from './settings'

const WINDOW_EDGE_GAP = 8
const CURSOR_GAP = 16
/**
 * 点击“译”按钮后忽略迟到外部按下的最长毫秒数。
 *
 * macOS 全局鼠标钩子可能重放或延迟派发同一次按钮按下的 mousedown：第一次事件
 * 已隐藏按钮并显示读取弹窗，迟到事件分类时按钮不可见，就会被当成外部点击关闭
 * 刚显示的弹窗。复制兜底超时为 800ms，抑制窗口必须覆盖该时长并留出余量，
 * 否则取词结果返回前到达的尾随按下仍会误关弹窗。抑制只对按钮原位置附近的
 * 按下生效，用户在其它位置的真实点击不受影响，仍会立即关闭弹窗。
 */
const EXTERNAL_POINTER_DISMISS_SUPPRESS_MS = 1000

/** 判定迟到按下是否仍属于同一次按钮点击的坐标容差（屏幕像素）。 */
const EXTERNAL_POINTER_DISMISS_SUPPRESS_RADIUS = 48

/**
 * 翻译弹窗关闭原因。
 *
 * 只允许固定枚举进入日志，避免把窗口标题、选区文本或其它用户数据带进诊断。
 * `unknown` 仅保留给尚未接入显式原因的兼容调用，实际入口应尽量全部显式传因。
 */
export type PopupHideReason =
  | 'external-pointer'
  | 'blur'
  | 'auto-hide'
  | 'capture-null'
  | 'renderer-ipc'
  | 'internal-window-switch'
  | 'stale-token'
  | 'unknown'

let win: BrowserWindow | null = null
let popupOptions: CreatePopupOptions | null = null
let hideTimer: ReturnType<typeof setTimeout> | null = null
let closeVersion = 0
/**
 * 弹窗显示/关闭生命周期 token。
 *
 * 上一轮关闭可能仍在异步交还，而下一轮结果已经重新显示同一个 BrowserWindow。
 * 每次显示或关闭调用都递增该 token；所有异步收尾都必须先校验
 * 自己仍是当前轮次，否则旧回调会把新弹窗隐藏掉或释放新轮次的状态。
 */
let popupLifecycleToken = 0
/** 当前尚未完成全部异步收尾的关闭轮次；新显示会取消并释放该轮次。 */
let activePopupCloseToken: number | null = null
/**
 * 弹窗关闭是否正在进行中。
 *
 * macOS 外部点击与随后到达的 blur 可能在同一轮交互内连续触发关闭；前台交还是
 * 异步的，若两次关闭都启动交还，会并发恢复同一源窗口并放大设置页置前风险。
 * 该状态从 hidePopup 入口一直保持到真实 win.hide() 完成，只对关闭流程去重，
 * 不参与可见性判断，也不得跨到下一轮弹窗显示。
 */
let popupCloseInFlight = false
let pinned = false
/** 用户改变过尺寸后，内容自适应不得再覆盖；重新显示窗口也保留此状态。 */
let manuallySized = false
let currentAutoHideMs = 0
/** 音标卡或原文发音交互期间是否暂停自动隐藏；不改变用户固定状态。 */
let pronunciationInteractionActive = false
/** 弹窗真正隐藏时通知主进程清理音标查询与音频下载。 */
let onPopupHiddenCallback: (() => void) | null = null
/**
 * 弹窗关闭开始及真实隐藏完成时通知主进程收尾。
 *
 * 外部点击关闭后，异步前台交还期间设置页可能仍保留临时最高层级；关闭入口与
 * win.hide() 完成后都必须同步回收该状态，避免迟到 activate 把设置页带到最前。
 */
let onPopupCloseStartCallback: ((token: number) => void) | null = null
let onPopupCloseEndCallback: ((token: number) => void) | null = null
let onPopupCloseEndBeforeHideRestoreCallback: ((token: number) => void) | null = null
let onFrontRecheckCompleteCallback: ((token: number, restored: boolean) => void) | null = null
let onPopupCloseCancelledCallback: ((token: number) => void) | null = null
let shownInactive = false
/**
 * 设置窗口打开期间是否保护翻译弹窗不被失焦关闭。
 *
 * 从翻译弹窗点击设置后，设置窗口会调用 show()/focus() 抢走焦点，弹窗因此收到
 * 一次 blur。该失焦来自应用内部窗口切换，不属于用户点击弹窗外部的自动关闭语义，
 * 必须抑制，否则用户会看到「打开设置时翻译弹窗一起关闭」。
 */
let settingsOpenGuardActive = false
/**
 * 语言选择器交互期间是否保护弹窗不被失焦关闭。
 *
 * 原生 select 在展开与选项确认时可能让 BrowserWindow 短暂失焦；这段失焦属于
 * 弹窗内部控件交互，不是点击弹窗外部。Renderer 在下拉按下、聚焦与重译期间
 * 上报保护状态，避免语言切换把整个翻译页面误关闭。
 */
const languageInteractionGuard = new PopupLanguageInteractionGuard()
/**
 * 选区取词是否处于加载态。
 *
 * 点击“译”后读取弹窗会切换为翻译加载态，此时结果尚未返回；macOS 的前台
 * 交还与输入法切换可能在此阶段派发迟到失焦。加载态期间不能按失焦关闭弹窗，
 * 真实的外部点击由全局按下兜底关闭，不依赖 blur。
 */
let selectionCaptureLoading = false
/**
 * 按钮点击后的外部按下关闭抑制截止时间。
 *
 * 只用于吞掉同一次按钮点击可能产生的迟到 / 重放全局按下，不改变弹窗正常的
 * blur 关闭语义。必须同时匹配按钮原位置附近的坐标：仅按时间窗口抑制会把
 * 用户在这段时间内其它位置的真实点击一并吞掉，重新引入“点空白不消失”。
 */
let suppressExternalPointerDismissUntil = 0
/** 触发抑制的按钮中心坐标；未记录时为 null，表示不做坐标匹配。 */
let suppressExternalPointerDismissOrigin: { x: number; y: number } | null = null
/**
 * 翻译弹窗自身显示 / 聚焦时的内部窗口通知回调。
 *
 * macOS 上弹窗 show() 会让该 panel 成为 key window，系统可能随之派发一次
 * 应用级 activate。该 activate 属于划词内部流程，调用方必须据此续期
 * “非 Dock 激活”抑制窗口，避免异步翻译结果上屏时把设置页误判为 Dock 激活。
 */
let onInternalWindowShown: (() => void) | null = null
/**
 * 源应用前台窗口跟踪器：弹窗激活前记录源窗口，取词前精确交还焦点。
 * Chromium 的 win.blur() 由系统按 Z-order 挑下一个前台窗口，不保证回到源应用。
 */
const foregroundTracker = createWindowsForegroundTracker({ platform: process.platform })
const MAX_PENDING_POPUP_MESSAGES = 16
const pendingPopupMessages = new WeakMap<BrowserWindow, Array<() => void>>()

/** 创建翻译弹窗时注入的生命周期回调。 */
export interface CreatePopupOptions {
  /** 预加载脚本路径。 */
  preloadPath: string
  /** 弹窗自身显示 / 聚焦 / 隐藏时的内部窗口通知回调。 */
  onWindowShown?: () => void
  /** 弹窗隐藏后清理临时请求的回调。 */
  onPopupHidden?: () => void
  /** 弹窗关闭开始、异步前台交还之前的同步收尾回调。 */
  onPopupCloseStart?: (token: number) => void
  /** 弹窗真实隐藏完成后的同步恢复回调。 */
  onPopupCloseEnd?: (token: number) => void
  /** 弹窗真实隐藏后、延迟恢复前台设置窗口前需要同步收尾的回调。 */
  onPopupCloseEndBeforeHideRestore?: (token: number) => void
  /** 弹窗隐藏后的前台复核完成（含失败、异常与无需复核路径）时执行的回调。 */
  onFrontRecheckComplete?: (token: number, restored: boolean) => void
  /** 上一轮关闭尚未完成时弹窗重新显示；回调只释放该 token 的旧租约。 */
  onPopupCloseCancelled?: (token: number) => void
}

/**
 * 创建翻译弹窗。
 * @param options 弹窗创建参数及生命周期回调。
 * @returns 创建后的翻译弹窗。
 * @author zhenghq
 */
export function createPopup(options: CreatePopupOptions): BrowserWindow {
  // 重建实例前先取消旧实例的关闭与租约，不能让旧回调通过模块级 win 隐藏新窗口。
  const cancelledCloseToken = activePopupCloseToken
  popupLifecycleToken += 1
  activePopupCloseToken = null
  if (cancelledCloseToken !== null) onPopupCloseCancelledCallback?.(cancelledCloseToken)
  const { preloadPath } = options
  const win7Compatibility = isWindows7CompatibilityRuntime()
  popupCloseInFlight = false
  shownInactive = false
  settingsOpenGuardActive = false
  resetPopupLanguageInteraction()
  selectionCaptureLoading = false
  manuallySized = false
  suppressExternalPointerDismissUntil = 0
  suppressExternalPointerDismissOrigin = null
  onInternalWindowShown = options.onWindowShown ?? null
  onPopupHiddenCallback = options.onPopupHidden ?? null
  onPopupCloseStartCallback = options.onPopupCloseStart ?? null
  onPopupCloseEndCallback = options.onPopupCloseEnd ?? null
  onPopupCloseEndBeforeHideRestoreCallback = options.onPopupCloseEndBeforeHideRestore ?? null
  onFrontRecheckCompleteCallback = options.onFrontRecheckComplete ?? null
  onPopupCloseCancelledCallback = options.onPopupCloseCancelled ?? null
  win = new BrowserWindow({
    width: 520,
    height: 360,
    minWidth: 520,
    minHeight: 320,
    show: false,
    frame: false,
    transparent: !win7Compatibility,
    backgroundColor: win7Compatibility ? '#f5f5f7' : '#00000000',
    resizable: true,
    movable: true,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    // macOS 上使用 nonactivating panel：show()/focus() 只让弹窗自身成为 key window，
    // 不激活整个应用，从而避免把同应用其它可见窗口一起带到最前。
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      // Edge 音频需要先等待网络合成，播放调用会晚于用户点击，不能依赖已失效的手势授权。
      autoplayPolicy: 'no-user-gesture-required'
    }
  })

  win.setAlwaysOnTop(true, 'floating')
  win.setVisibleOnAllWorkspaces(true, ALL_WORKSPACES_VISIBILITY_OPTIONS)
  win.webContents.setAudioMuted(false)

  const created = win
  const load = process.env['ELECTRON_RENDERER_URL']
    ? created.loadURL(process.env['ELECTRON_RENDERER_URL'])
    : created.loadFile(join(__dirname, '../renderer/index.html'))
  void load?.catch((error) => {
    console.warn('[popup] 页面加载失败', error)
    if (!created.isDestroyed()) created.destroy()
  })
  created.once('closed', () => {
    pendingPopupMessages.delete(created)
    if (win !== created) return
    clearHide()
    win = null
  })

  // 默认点击弹窗外部时关闭；顶部原生拖拽与钉住状态均忽略失焦事件。
  win.on('blur', handlePopupBlur)
  win.on('focus', handlePopupFocus)
  // will-resize 只由原生人工拖拽触发；程序调用 setBounds 不得锁死内容自适应。
  win.on('will-resize', handlePopupResize)
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return win
}

/**
 * 保存弹窗配置，直到收到第一次显示请求才创建窗口。
 * @param options 弹窗创建参数及生命周期回调。
 * @returns 无返回值。
 * @author zhenghq
 */
export function configurePopup(options: CreatePopupOptions): void {
  popupOptions = options
}

/**
 * 按需获取翻译弹窗。
 * @returns 可用窗口；未配置时返回 null。
 * @author zhenghq
 */
function ensurePopupWindow(): BrowserWindow | null {
  if (win && !win.isDestroyed()) return win
  return popupOptions ? createPopup(popupOptions) : null
}

/**
 * 通知调用方翻译弹窗刚完成一次自身显示或聚焦。
 *
 * 只用于内部 activate 抑制续期，不触发任何窗口置前、聚焦或应用级激活动作，
 * 因此不会把同应用其它窗口一起带到最前。
 * @returns 无返回值。
 * @author zhenghq
 */
function notifyInternalWindowShown(): void {
  onInternalWindowShown?.()
}

/**
 * 处理弹窗重新获得焦点。
 *
 * 弹窗重新拿到焦点后，取词读取阶段的「非激活显示」标记同步失效，
 * 否则用户点击弹窗后再点击外部时不会触发自动关闭。
 * @returns 无返回值。
 * @author zhenghq
 */
function handlePopupFocus(): void {
  shownInactive = false
  notifyInternalWindowShown()
}

/**
 * 处理弹窗失焦；未固定弹窗在顶部原生拖拽期间不会被误关闭。
 * @returns 无返回值。
 * @author zhenghq
 */
function handlePopupBlur(): void {
  if (!win?.isVisible()) return
  // 设置窗口抢焦点属于应用内部窗口切换，不能按“点击弹窗外部”关闭翻译弹窗。
  if (settingsOpenGuardActive) return
  // 原生语言下拉展开时可能让窗口短暂失焦；这是控件交互而非外部点击，
  // 必须保留弹窗让用户完成语言切换。真实外部点击由全局按下兜底关闭。
  if (languageInteractionGuard.isActive()) return
  const cursorInsideDragRegion = isPointInPopupDragRegion(
    screen.getCursorScreenPoint(),
    win.getBounds()
  )
  if (cursorInsideDragRegion) return
  // 取词读取阶段弹窗以 showInactive 显示，本就不持有 key window；此时任何
  // blur 都属于内部动作（结果切换、窗口显隐），不能误判为点击外部。
  if (shownInactive) return
  // 选区取词加载期间翻译结果尚未返回，输入法切换等可能派发迟到失焦；
  // 若据此关闭，用户表现为弹窗一闪即关。真实外部点击由全局按下兜底关闭。
  if (selectionCaptureLoading) return
  // 走到这里说明弹窗此前持有前台且失焦来自真实的外部焦点转移（用户切换到
  // 其它应用或页面）。必须刷新待交还前台窗口记录，否则钉住弹窗后再关闭时
  // 会把前台交还给划词阶段记录的旧源应用，把用户从当前应用拽回划词页面。
  // Windows 专用：macOS 的 foregroundTracker 是空操作，交还语义由应用级链路处理。
  if (!popupCloseInFlight) foregroundTracker.remember()
  // panel 下窗口切换不再激活应用，blur 只可能是用户真的点了弹窗外或弹窗内
  // 的其它控件；拖拽区域与固定状态仍由 shouldDismissPopupOnBlur 过滤。
  if (shouldDismissPopupOnBlur(pinned, false)) {
    hidePopup(true, 'blur')
  }
}

/**
 * 开启设置窗口打开期间的弹窗失焦保护。
 *
 * 必须在调用设置窗口 show()/focus() 之前开启，以覆盖 blur 事件早于 focus 事件
 * 到达的平台事件顺序；保护期间设置窗口导致的内部失焦不会关闭翻译弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
export function beginPopupSettingsOpenGuard(): void {
  settingsOpenGuardActive = true
}

/**
 * 解除设置窗口打开期间的弹窗失焦保护。
 *
 * 设置窗口失焦、隐藏、销毁或打开失败时必须解除，恢复正常的点击弹窗外部
 * 自动关闭语义。
 * @returns 无返回值。
 * @author zhenghq
 */
export function endPopupSettingsOpenGuard(): void {
  settingsOpenGuardActive = false
}

/**
 * 返回设置窗口打开期间的弹窗失焦保护是否处于激活状态。
 *
 * 主进程的全局鼠标按下判定需要复用同一份保护状态：设置窗口的 focus 事件
 * 可能晚于全局 mousedown 到达，仅依赖窗口焦点会把点击设置页误判为点击
 * 弹窗外部，从而错误关闭翻译弹窗。
 * @returns 处于设置打开保护期时返回 true。
 * @author zhenghq
 */
export function isPopupSettingsOpenGuardActive(): boolean {
  return settingsOpenGuardActive
}

/**
 * 设置语言选择器交互保护状态。
 *
 * 只由翻译弹窗自己的 Renderer 通过受信任 IPC 调用。保护期间弹窗内的失焦
 * 与按下不会触发自动关闭；弹窗外的真实点击仍由全局按下路径正常关闭。
 * @param active 语言选择器是否正在交互。
 * @param scope 语言交互保护域，默认由下拉控件发起。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setPopupLanguageInteraction(
  active: boolean,
  scope: PopupLanguageInteractionScope = 'selector'
): void {
  languageInteractionGuard.set(active, scope)
}

/**
 * 返回语言选择器交互保护是否处于激活状态。
 * @returns 处于语言选择器交互保护期时返回 true。
 * @author zhenghq
 */
export function isPopupLanguageInteractionActive(): boolean {
  return languageInteractionGuard.isActive()
}

/**
 * 重置语言选择器交互保护。
 *
 * 创建弹窗和真实关闭弹窗时都必须清理，避免上一轮下拉交互的保护状态粘滞到
 * 下一轮弹窗，导致正常的失焦关闭被持续抑制。
 * @returns 无返回值。
 * @author zhenghq
 */
function resetPopupLanguageInteraction(): void {
  languageInteractionGuard.reset()
}

/**
 * 开启点击“译”按钮后的迟到外部按下抑制。
 *
 * 点击按钮会立即隐藏按钮并显示读取弹窗；全局钩子若随后再次派发同一次按下的
 * mousedown，按钮已经不可见，会被误分类为外部点击并关闭刚显示的弹窗。这里用
 * 一个很短的截止时间吞掉这类迟到事件，保证弹窗至少存活到取词流程接管。
 * @returns 无返回值。
 * @author zhenghq
 */
export function suppressExternalPointerDismissForButtonClick(origin?: { x: number; y: number }): void {
  suppressExternalPointerDismissUntil = Date.now() + EXTERNAL_POINTER_DISMISS_SUPPRESS_MS
  suppressExternalPointerDismissOrigin = origin ?? null
}

/**
 * 将翻译弹窗放置在指定锚点附近，并限制在当前屏幕工作区内。
 * @param anchor 优先使用的选区屏幕坐标，未提供时使用当前鼠标坐标。
 * @returns 无返回值。
 * @author zhenghq
 */
function positionNearAnchor(anchor?: { x: number; y: number }): void {
  if (!win) return
  const point = anchor ?? screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(point)
  const workArea = display.workArea
  const [width, height] = win.getSize()

  let x = point.x + CURSOR_GAP
  let y = point.y + CURSOR_GAP
  if (x + width > workArea.x + workArea.width) x = point.x - width - CURSOR_GAP
  if (y + height > workArea.y + workArea.height) y = point.y - height - CURSOR_GAP
  x = Math.max(
    workArea.x + WINDOW_EDGE_GAP,
    Math.min(x, workArea.x + workArea.width - width - WINDOW_EDGE_GAP)
  )
  y = Math.max(
    workArea.y + WINDOW_EDGE_GAP,
    Math.min(y, workArea.y + workArea.height - height - WINDOW_EDGE_GAP)
  )

  win.setPosition(Math.round(x), Math.round(y))
}

/**
 * 按内容自适应或人工拖拽请求调整弹窗，人工调整后禁止内容再次覆盖尺寸。
 * @param size 目标窗口尺寸。
 * @param source 请求来源；auto 为内容自适应，manual 为用户调整。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resizePopup(size: PopupAutoSizeRequest, source: 'auto' | 'manual' = 'auto'): void {
  if (!win || win.isDestroyed()) return
  if (source === 'auto' && manuallySized) return
  const bounds = win.getBounds()
  const display = screen.getDisplayMatching(bounds)
  const resolved = source === 'manual'
    ? resolvePopupManualSize(size, display.workArea, { edgeGap: WINDOW_EDGE_GAP })
    : resolvePopupAutoSize(size, display.workArea, { edgeGap: WINDOW_EDGE_GAP })
  const next = resolvePopupResizeBounds(bounds, resolved, display.workArea)
  if (next.width === bounds.width && next.height === bounds.height &&
      next.x === bounds.x && next.y === bounds.y) {
    return
  }
  if (source === 'manual') manuallySized = true
  win.setBounds(next)
  if (source === 'manual') win.webContents.send('popup:size-locked')
}

/**
 * 原生人工拖拽缩放窗口时锁定尺寸；程序设置尺寸不会触发此事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handlePopupResize(): void {
  manuallySized = true
  win?.webContents.send('popup:size-locked')
}

/**
 * 按顺序投递弹窗的状态和模式，首屏加载期间为当前实例保留有限队列。
 * @param send 页面就绪后执行的发送动作。
 * @returns 无返回值。
 * @author zhenghq
 */
function sendPopupWhenReady(send: (target: BrowserWindow) => void): void {
  if (!win || win.isDestroyed()) return
  const target = win
  if (!win.webContents.isLoadingMainFrame()) {
    send(target)
    return
  }
  let pending = pendingPopupMessages.get(target)
  if (!pending) {
    const queue: Array<() => void> = []
    pendingPopupMessages.set(target, queue)
    pending = queue
    win.webContents.once('did-finish-load', () => {
      pendingPopupMessages.delete(target)
      if (win !== target || target.isDestroyed()) return
      for (const deliver of queue) deliver()
    })
  }
  if (pending.length >= MAX_PENDING_POPUP_MESSAGES) pending.shift()
  pending.push(() => send(target))
}

/**
 * 投递翻译结果及对应视图状态，首次打开时也不丢失模式切换。
 * @param payload 翻译状态或结果。
 * @returns 无返回值。
 * @author zhenghq
 */
function deliverPopupPayload(payload: TranslatePayload): void {
  sendPopupWhenReady((target) => {
    target.webContents.send('translate:result', payload)
    target.webContents.send('popup:pinned', pinned)
    if (payload.origin !== 'manual') target.webContents.send('popup:selection-mode')
  })
}

/**
 * 向弹窗 Renderer 投递流式增量；窗口尚未创建或正在加载时直接丢弃。
 * 增量只是展示提示，最终结果仍由完整负载校正，因此无需排队。
 * @param payload 流式增量负载。
 * @returns 无返回值。
 * @author zhenghq
 */
export function sendPopupDelta(payload: TranslateDeltaPayload): void {
  if (!win || win.isDestroyed() || win.webContents.isLoadingMainFrame()) return
  win.webContents.send('translate:delta', payload)
}

/**
 * 显示或更新翻译弹窗；弹窗已打开时保持原位置不跳动。
 * @param payload 翻译状态或结果。
 * @param autoHideMs 自动隐藏毫秒数，0 表示不自动关闭。
 * @param anchor 首次打开时使用的选区锚点。
 * @param activate 首次显示时是否激活窗口；取词前传 false 可避免抢走源应用焦点。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showPopup(
  payload: TranslatePayload,
  autoHideMs: number,
  anchor?: { x: number; y: number },
  activate = true
): void {
  win = ensurePopupWindow()
  if (!win) return
  // 关闭 AI 流式开关时标记一次性展示，Renderer 据此跳过逐字揭示动画。
  payload.progressive = getSettings().aiStreamEnabled !== false
  // 新一轮显示必须让上一轮所有异步收尾失效。不能只重置 popupCloseInFlight：
  // 旧轮次已经启动的 handBackFrontmostThen/延迟复核仍可能晚到，若没有 token
  // 校验，它们会隐藏刚显示的新弹窗并释放新轮次的焦点租约。
  const cancelledCloseToken = activePopupCloseToken
  popupLifecycleToken += 1
  popupCloseInFlight = false
  activePopupCloseToken = null
  if (cancelledCloseToken !== null) {
    onPopupCloseCancelledCallback?.(cancelledCloseToken)
  }
  currentAutoHideMs = Math.max(0, autoHideMs)
  selectionCaptureLoading = payload.origin === 'selection' && payload.loading === true
  const alreadyVisible = win.isVisible()
  deliverPopupPayload(payload)
  // 异步翻译结果到达时若弹窗已经显示，仅更新内容，避免重复显示操作打断拖拽与焦点。
  if (!alreadyVisible) {
    positionNearAnchor(anchor)
    // Windows 复制取词前使用非激活显示，避免弹窗抢走源应用焦点；取词完成后再激活。
    // 激活会让弹窗顶掉源应用的前台状态，激活前先记录源窗口以便取词时精确交还。
    if (activate) foregroundTracker.remember()
    // macOS panel 的 show()/focus() 只让弹窗自身成为 key window，不激活整个应用，
    // 因此不再需要记录/交还应用级前台；Windows 仍按原有 show/showInactive 语义处理。
    logCandidateProbe(activate ? 'popup-show' : 'popup-show-inactive', alreadyVisible)
    activate ? win.show() : win.showInactive()
    shownInactive = !activate
  } else if (activate && shownInactive) {
    foregroundTracker.remember()
    logCandidateProbe('popup-show', alreadyVisible)
    win.show()
    shownInactive = false
  } else if (!activate && !shownInactive && alreadyVisible) {
    // 弹窗已可见且已被激活，需要降级为非激活以归还前台焦点给源应用。
    logCandidateProbe('popup-show-inactive', alreadyVisible)
    win.showInactive()
    shownInactive = true
  }
  // 弹窗每次自身显隐 / 聚焦都可能让 macOS 派发一次应用级 activate；
  // 无条件续期抑制，确保该内部 activate 不会被误判为 Dock 点击。
  notifyInternalWindowShown()
  scheduleHide(autoHideMs)
}

/**
 * 显示手动翻译界面，并在页面就绪后通知 Renderer 切换模式和聚焦输入框。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showManualTranslationPopup(): void {
  win = ensurePopupWindow()
  if (!win) return
  // 手动页面同样复用弹窗实例，显式打开必须取消旧划词关闭轮次，避免晚到的
  // 交还结果隐藏用户刚打开的翻译页面；取消回调仅释放旧轮次的保护租约。
  const cancelledCloseToken = activePopupCloseToken
  popupLifecycleToken += 1
  popupCloseInFlight = false
  activePopupCloseToken = null
  if (cancelledCloseToken !== null) onPopupCloseCancelledCallback?.(cancelledCloseToken)
  selectionCaptureLoading = false
  currentAutoHideMs = 0
  clearHide()
  const alreadyVisible = win.isVisible()
  if (!alreadyVisible) {
    positionNearAnchor()
    win.show()
  } else {
    win.focus()
  }
  shownInactive = false
  notifyInternalWindowShown()
  sendPopupWhenReady((target) => {
    target.webContents.send('popup:pinned', pinned)
    target.webContents.send('manual-translate:open')
  })
}

/**
 * 处理全局鼠标按下判定的外部点击：主动关闭可见且未固定的弹窗。
 *
 * 只依赖窗口 blur 存在漏触发场景：读取状态与失败提示以 showInactive 显示，
 * 本就不持有 key window，此后用户点击外部不会再产生 blur，弹窗会一直留在屏上、
 * 前台也一直不归还，后续划词显示的“译”按钮会被应用级状态吞掉
 * （点弹窗关闭按钮才能恢复）。这里在全局按下阶段兜底关闭，保证归还流程一定执行。
 * 固定弹窗与取词主动交还前台的短窗口内不受影响。
 * @returns 本次是否已发起弹窗关闭。
 * @author zhenghq
 */
export function dismissPopupOnExternalPointerDown(point?: { x: number; y: number }): boolean {
  // 读取状态弹窗与失败提示以 showInactive 显示，不持有 key window，也不会再产生
  // blur；只看 isPopupActivated() 会漏掉这类弹窗，点击外部后它会一直留在屏上。
  if (!isPopupVisible()) return false
  // 原生语言下拉的选项弹层可能超出窗口矩形，且 Renderer 会在选择完成后立即
  // 解除保护；这里不能再用矩形判断，否则选项区域按下仍会被当成外部点击。
  // 保护状态只由翻译弹窗自己的语言控件在有限交互期间开启，正常的外部点击
  // 会在控件结束交互后继续走原有关闭路径。
  if (isPopupLanguageInteractionActive()) return false
  // 按钮点击的迟到按下属于同一次交互，会被误分类为外部点击关闭读取弹窗；
  // 必须同时匹配抑制窗口与按钮原位置附近坐标，只吞掉同一次点击的迟到事件。
  // 仅按时间窗口短路会吞掉用户在这段时间内其它位置的真实点击，重新引入
  // “点空白不消失”；加载态只用于吸收迟到的 blur，不能在全局按下阶段短路。
  if (pinned || isSuppressedExternalPointerDismiss(point)) return false
  console.log('[popup] 外部点击主动关闭弹窗并归还前台')
  hidePopup(true, 'external-pointer')
  return true
}

/**
 * 判断一次全局按下是否属于按钮点击的迟到 / 重放事件。
 *
 * 时间窗口保证只覆盖同一次交互；坐标匹配保证只有按钮原位置附近的按下被吞掉，
 * 用户在弹窗之外其它位置的真实点击不会被误抑制。
 * @param point 本次全局按下的屏幕坐标；省略时退化为仅按时间窗口判定。
 * @returns 属于迟到按钮按下时返回 true。
 * @author zhenghq
 */
function isSuppressedExternalPointerDismiss(point?: { x: number; y: number }): boolean {
  if (Date.now() > suppressExternalPointerDismissUntil) return false
  const origin = suppressExternalPointerDismissOrigin
  if (!point || !origin) return true
  return Math.abs(point.x - origin.x) <= EXTERNAL_POINTER_DISMISS_SUPPRESS_RADIUS &&
    Math.abs(point.y - origin.y) <= EXTERNAL_POINTER_DISMISS_SUPPRESS_RADIUS
}

/**
 * 显式关闭翻译弹窗，并使正在进行的旧翻译结果失效。
 *
 * macOS 上结果弹窗通过 show() 激活后，本应用会成为系统最前应用；此时若只
 * win.hide()，下一次取词注入的 Command+C 仍会打在自家窗口上，源应用不消费
 * 剪贴板哨兵，最终报「取词超时」。因此隐藏前必须复用共享前台交还链路，把前台
 * 交还给划词阶段记录的源应用，并等其确认失活后再隐藏窗口。打开设置页、网页
 * 阅读器等内部窗口切换场景由 hidePopupForInternalWindowSwitch 显式豁免。
 *
 * Windows 仍保留弹窗失活以归还前台焦点，避免下一次取词的复制键落在弹窗上。
 * @param handBackFrontmost 是否在隐藏前交还 macOS 应用级前台；内部窗口切换传 false。
 * @param reason 关闭原因固定枚举，仅用于诊断，不包含任何用户数据。
 * @returns 无返回值。
 * @author zhenghq
 */
export function hidePopup(
  handBackFrontmost = true,
  reason: PopupHideReason = 'unknown'
): void {
  // 显式内部切换具有更高优先级：即使旧弹窗已隐藏、还在等复核，也必须撤销
  // 那次外部交还意图，否则迟到复核会抢走刚打开的设置页或文档页焦点。
  if (!handBackFrontmost && activePopupCloseToken !== null) {
    const cancelledCloseToken = activePopupCloseToken
    popupLifecycleToken += 1
    activePopupCloseToken = null
    popupCloseInFlight = false
    onPopupCloseCancelledCallback?.(cancelledCloseToken)
  }
  if (popupCloseInFlight) {
    console.log(`[popup] ignore duplicate hide reason=${reason} while-closing`)
    return
  }
  // 已隐藏或销毁时只使在途翻译结果失效，不重复关闭或触碰其它页面的租约。
  if (!win || win.isDestroyed() || !win.isVisible()) {
    closeVersion += 1
    return
  }
  popupCloseInFlight = true
  const closeToken = ++popupLifecycleToken
  activePopupCloseToken = closeToken
  console.log(`[popup] hide reason=${reason}`)
  // 关闭一开始就同步收尾并挂起后台设置页的 key window 候选资格：异步前台交还
  // 可能持续数十毫秒，期间设置页若残留最高层级，仍会被系统带到划词应用之前。
  // 不得在这里 await。
  onPopupCloseStartCallback?.(closeToken)
  clearHide()
  closeVersion += 1
  pinned = false
  pronunciationInteractionActive = false
  resetPopupLanguageInteraction()
  selectionCaptureLoading = false
  suppressExternalPointerDismissUntil = 0
  suppressExternalPointerDismissOrigin = null
  win?.webContents.send('popup:pinned', false)
  // macOS 异步交还路径必须把设置页可聚焦性恢复延迟到隐藏后的前台复核；
  // 同步隐藏路径没有这个系统重新选 key window 的竞态，仍可立即恢复。
  const restoreFocusAfterFrontRecheck =
    process.platform === 'darwin' && handBackFrontmost
  // 收尾动作只负责隐藏窗口自身：真正的前台交还是异步的，隐藏必须等交还完成
  // 后再执行，否则系统会先把同应用下一个可见窗口提升为 key window 顶到最前。
  /**
   * 隐藏当前关闭轮次的弹窗并通知资源清理，不修改其它页面的显隐状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  const run = (): void => {
    // 交还期间用户可能已经触发下一轮取词并重新显示弹窗。旧轮次只能静默退出，
    // 不得隐藏新窗口、清理新轮次状态或发送任何关闭副作用。
    if (closeToken !== popupLifecycleToken) return
    shownInactive = false
    logCandidateProbe('popup-hide', Boolean(win && !win.isDestroyed() && win.isVisible()))
    // Renderer 的关闭按钮会主动清理播放资源，但失焦、外部点击和自动隐藏
    // 不经过 Renderer；统一广播隐藏事件，确保所有关闭路径都会停止语音。
    // 必须在 win.hide() 之前广播：隐藏后窗口不再渲染，IPC 消息可能无法及时
    // 送达 Renderer，导致系统语音或音频在后台继续播放。
    try {
      // 异步交还期间窗口可能已销毁，仍须收尾租约，但不能再发送 IPC 或 hide。
      if (win && !win.isDestroyed()) {
        win.webContents.send('popup:hidden')
        win?.hide()
      }
    } finally {
      try {
        onPopupCloseEndBeforeHideRestoreCallback?.(closeToken)
        if (!restoreFocusAfterFrontRecheck) onPopupCloseEndCallback?.(closeToken)
      } finally {
        if (closeToken === popupLifecycleToken) {
          popupCloseInFlight = false
          if (!restoreFocusAfterFrontRecheck) activePopupCloseToken = null
        }
      }
    }
    // 同步收尾已在 finally 执行一次；延迟路径由前台复核回调完成。
    onPopupHiddenCallback?.()
    // 隐藏 panel 后系统可能把同应用内下一个可见窗口提升为 key window，
    // 并派发一次应用级 activate；该 activate 同样属于内部流程，必须续期抑制。
    notifyInternalWindowShown()
  }
  if (process.platform === 'darwin' && handBackFrontmost) {
    // 结果弹窗可能以 showInactive 显示：它自身不是 key window，但应用仍可能
    // 因点击“译”处于最前，必须让 handBackFrontmostThen 走弹窗专用判定。
    // 复核完成回调负责在延迟交还路径释放设置页焦点保护；缺省时退回通用
    // 关闭收尾，确保未注入该回调的调用方也不会留下不可聚焦窗口。
    handBackFrontmostThen(
      win,
      run,
      undefined,
      true,
      (restored: boolean): void => {
        if (closeToken !== popupLifecycleToken) return
        try {
          if (onFrontRecheckCompleteCallback) {
            onFrontRecheckCompleteCallback(closeToken, restored)
          } else {
            onPopupCloseEndCallback?.(closeToken)
          }
        } finally {
          if (closeToken === popupLifecycleToken) activePopupCloseToken = null
        }
      },
      () => closeToken === popupLifecycleToken
    )
    return
  }
  // Windows 上弹窗处于激活状态时必须先让出前台，否则下一次取词的 WM_COPY
  // 与注入的 Ctrl+C 会打在弹窗上。
  if (process.platform === 'win32' && !shownInactive) {
    foregroundTracker.restore()
  }
  run()
}

/**
 * 只隐藏翻译弹窗自身，不影响应用内其它窗口。
 *
 * 从翻译弹窗打开设置页时，设置窗口会接管焦点；关闭弹窗不能触发任何应用级
 * 前台交还或整应用隐藏，否则用户已打开的设置页会被一起隐藏。因此本入口显式
 * 传 false 豁免前台交还，只隐藏弹窗自身。
 * @returns 无返回值。
 * @author zhenghq
 */
export function hidePopupForInternalWindowSwitch(): void {
  hidePopup(false, 'internal-window-switch')
}

/**
 * 设置翻译弹窗是否固定在桌面上。
 * @param value 是否固定弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setPopupPinned(value: boolean): void {
  pinned = value
  if (pinned) {
    clearHide()
  } else if (win?.isVisible()) {
    scheduleHide(currentAutoHideMs)
  }
  win?.webContents.send('popup:pinned', pinned)
}

/**
 * 返回翻译弹窗当前是否已固定。
 * @returns 弹窗固定状态。
 * @author zhenghq
 */
export function isPopupPinned(): boolean {
  return pinned
}

/**
 * 返回翻译弹窗当前是否可见。
 * @returns 弹窗可见状态。
 * @author zhenghq
 */
export function isPopupVisible(): boolean {
  return Boolean(win?.isVisible())
}

/**
 * 返回翻译弹窗当前是否已激活（可见且非 showInactive 显示）。
 * 用于快捷键取词前判断弹窗是否抢占了前台焦点，需要先隐藏归还焦点。
 * @returns 弹窗可见且已被激活时返回 true。
 * @author zhenghq
 */
export function isPopupActivated(): boolean {
  return Boolean(win?.isVisible()) && !shownInactive
}

/**
 * 返回翻译弹窗当前是否真的持有 macOS key window。
 *
 * `shownInactive` 只记录调用方是否以非激活方式显示过窗口，不能证明 panel 没有
 * 拿到 key window：nonactivating panel 的 showInactive() 仍可能让自身成为 key
 * window。取词前必须读取 BrowserWindow 的真实焦点状态，否则会在
 * `popup-show-inactive` 路径上误判为「已让出焦点」，导致 Cmd+C 打在弹窗上。
 * @returns 弹窗可见且确实持有 key window 时返回 true。
 * @author zhenghq
 */
export function isPopupHoldingKeyWindow(): boolean {
  return Boolean(win && !win.isDestroyed() && win.isVisible() && win.isFocused())
}

/**
 * 取词前让自有弹窗退出 key window，把焦点交还给源应用。
 *
 * Windows 上弹窗被上一次翻译结果的 show() 激活后会成为前台窗口，随后注入的
 * Ctrl+C 会落在弹窗上导致取词超时；必须用 SetForegroundWindow 精确交还给
 * 记录的源窗口，记录缺失或交还失败时退回 blur。
 *
 * macOS 上弹窗是 nonactivating panel：show()/focus() 不会激活整个应用，但会让
 * 弹窗自身成为 key window；此时注入的 Command+C 仍会打在弹窗上，剪贴板哨兵
 * 不变并报「取词超时」。因此取词前必须 blur 让系统把 key window 交还给源应用。
 *
 * Linux 无复制兜底，不做任何焦点干预。
 * @returns 本次是否实际让弹窗退出了 key window / 前台焦点。
 * @author zhenghq
 */
export function deactivatePopupForCapture(): boolean {
  if (process.platform !== 'win32' && process.platform !== 'darwin') return false
  if (!win || win.isDestroyed() || !win.isVisible()) return false
  if (process.platform === 'darwin') {
    // 以真实 key window 状态判定：shownInactive 只代表「曾以非激活方式显示」，
    // 不能代表 panel 已经让出焦点。只有确实持有 key window 时才需要交还。
    if (!win.isFocused()) return false
    // 交还前先登记非激活状态，blur 触发的失焦处理据此短路，避免弹窗被误关。
    shownInactive = true
    win.blur()
    // 个别 panel 在 blur 后仍可能保留 key 状态，再以 showInactive 兜底一次，
    // 确保后续注入的 Command+C 不会继续打在弹窗上。
    if (win.isFocused()) win.showInactive()
    return true
  }
  if (shownInactive) return false
  shownInactive = true
  // 记录缺失或交还失败时退回 blur，让系统挑选下一个前台窗口，
  // 至少弹窗不再持有焦点，避免复制键继续打在弹窗上。
  const restored = foregroundTracker.restore()
  if (!restored) win.blur()
  return true
}

/**
 * 返回弹窗关闭版本号，用于阻止关闭后的异步结果重新打开弹窗。
 * @returns 当前关闭版本号。
 * @author zhenghq
 */
export function getPopupCloseVersion(): number {
  return closeVersion
}

/**
 * 判断指定屏幕坐标是否位于翻译弹窗内部。
 * @param point 待判断的屏幕坐标。
 * @returns 坐标是否位于弹窗内部。
 * @author zhenghq
 */
export function isPointInsidePopup(point: { x: number; y: number }): boolean {
  const target = win
  if (!target || !isPopupVisible()) return false
  const bounds = target.getBounds()
  return point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
}

/**
 * 判断 WebContents 是否属于翻译弹窗自身。
 *
 * 弹窗交互保护类 IPC 只能接受该窗口的消息，防止设置页、网页阅读器等其它
 * Renderer 通过同一通道改变翻译弹窗的关闭行为。
 * @param webContents 待判断的 WebContents。
 * @returns 属于翻译弹窗时返回 true。
 * @author zhenghq
 */
export function isPopupWebContents(webContents: WebContents): boolean {
  return Boolean(win && !win.isDestroyed() && win.webContents === webContents)
}

/**
 * 根据配置安排弹窗自动隐藏；0 表示保持打开。
 * @param milliseconds 自动隐藏毫秒数。
 * @returns 无返回值。
 * @author zhenghq
 */
function scheduleHide(milliseconds: number): void {
  clearHide()
  if (shouldSchedulePopupHide({
    pinned,
    autoHideMs: milliseconds,
    pronunciationInteractionActive
  })) {
    hideTimer = setTimeout(() => hidePopup(true, 'auto-hide'), milliseconds)
  }
}

/**
 * 设置音标交互状态，并暂停或恢复弹窗自动隐藏计时。
 *
 * 该状态与用户固定状态相互独立：打开音标卡只清除当前计时，不会把弹窗标记为
 * 固定；关闭音标卡后仍按原有自动隐藏配置恢复，固定弹窗也不会因此新增计时器。
 * @param active 音标卡或原文发音交互是否处于激活状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setPronunciationInteraction(active: boolean): void {
  const transition = resolvePronunciationInteractionTransition(active, pronunciationInteractionActive)
  if (transition === 'unchanged') return
  pronunciationInteractionActive = active
  if (!win || win.isDestroyed() || !win.isVisible()) {
    if (transition === 'pause') clearHide()
    return
  }
  if (transition === 'pause') {
    clearHide()
    return
  }
  scheduleHide(currentAutoHideMs)
}

/**
 * 清除已有的自动隐藏计时器。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearHide(): void {
  if (hideTimer) {
    clearTimeout(hideTimer)
    hideTimer = null
  }
}
