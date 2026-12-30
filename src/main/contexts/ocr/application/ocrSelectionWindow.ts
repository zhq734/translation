/**
 * 主进程 OCR 选区窗口与截图提示。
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
import { basename, dirname, isAbsolute, join } from 'node:path'
import {
  captureRegionAsPng,
  ScreenCaptureError,
  type CaptureBounds
} from '../../capture/infrastructure/screenCapture'
import {
  handleOcrSelectionWindowClosed,
  handleOcrSelectionWindowHide,
  yieldToEventLoop
} from './ocrSelectionWindowEvents'
import { isWindows7CompatibilityRuntime } from '../../platform/infrastructure/platformCompatibility'
import type {
  OcrErrorCode,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrStatus,
  RealtimeSubtitleWindowMoveRequest,
  RealtimeSubtitleDragHitArea,
  ScreenshotExportImageRequest,
  ScreenshotOcrActionRequest,
  ScreenshotOcrErrorCode,
  ScreenshotToastKind,
  WebPagePdfExportResult,
  WebTranslationMode,
  WebTranslationRunRequest,
  WebViewBounds
} from '../../../../shared/types'
import { ALL_WORKSPACES_VISIBILITY_OPTIONS } from '../../platform/infrastructure/windowWorkspaceVisibility'
import { PRELOAD_PATH } from '../../core/application/mainConstants'
import { OCR_SELECTION_IDLE_MS, activeScreenshotOcrRequests, ocrSelectionWindowReadyPromises, ocrSelectionWindowShownSessions, ocrSessionResultCache, selectionInteraction } from '../../core/application/mainRuntimeState'
import { releaseSelectionInteraction } from '../../settings/application/settingsWindowLifecycle'



/**
 * 创建或返回 OCR 框选窗口；首开只分配目标显示器的窗口表面。
 * @param bounds 当前显示器的边界。
 * @returns OCR 框选窗口。
 * @author zhenghq
 */
export function getOcrSelectionWindow(bounds: CaptureBounds): BrowserWindow {
  if (ocrSelectionWin && !ocrSelectionWin.isDestroyed()) return ocrSelectionWin
  ocrSelectionWin = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    transparent: true,
    // 透明窗口必须显式声明全透明原生背景色：Windows 上未声明时首帧会按默认
    // 背景色合成，用户看到的就是窗口上屏瞬间整屏闪一下大黑框。与翻译弹窗保持同一约定。
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    // macOS 上普通无边框窗口会被系统钳制在菜单栏下方：setBounds 传入 y = 0 时实际会被抬到
    // workArea.y（本机为 33），窗口永远盖不住菜单栏。开启该选项后才能让覆盖窗口真正对齐
    // display.bounds 的 (0, 0)，这也是替代 setSimpleFullScreen 的关键——简单全屏会切换应用
    // 呈现模式并让系统隐藏菜单栏与 Dock 栏，采集到的快照本身就缺失这两个区域。
    // 该选项仅 macOS 生效，其它平台会被忽略。
    enableLargerThanScreen: true,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  ocrSelectionWin.setAlwaysOnTop(true, 'screen-saver')
  ocrSelectionWin.setVisibleOnAllWorkspaces(true, ALL_WORKSPACES_VISIBILITY_OPTIONS)
  // 覆盖层可能被隐藏、关闭等旁路收尾（含异常路径），这里兜底恢复全局划词监听，
  // 避免钩子停在暂停状态导致划词与双击不再显示“译”按钮；恢复函数自身幂等。
  //
  // 注意 hide 与 closed 的语义差异：hide 只代表窗口暂时不可见，截图会话可能仍在进行
  // （翻译流程正是先隐藏覆盖窗口、再裁剪快照），因此 hide MUST NOT 释放当前会话快照，
  // 否则 Windows 上同步派发的 hide 事件会让紧随其后的裁剪取不到图，报「截图已失效」。
  // 快照的释放只属于 closed、取消、完成、新会话与采集失败等真正的会话终止点。
  const win = ocrSelectionWin
  win.on('hide', () => {
    handleOcrSelectionWindowHide({
      resolveReady: resolveOcrSelectionReady,
      clearActiveRequests: () => activeScreenshotOcrRequests.clear(),
      restoreSelectionListener: restoreSelectionListenerAfterOcr
    }, ocrSelectionWindowShownSessions.get(win), ocrSelectionSessionSeq, win.isVisible())
  })
  ocrSelectionWin.on('closed', () => {
    ocrSelectionWin = null
    handleOcrSelectionWindowClosed({
      resolveReady: resolveOcrSelectionReady,
      clearActiveRequests: () => activeScreenshotOcrRequests.clear(),
      releaseSnapshot: () => {
        latestOcrSnapshot = null
        ocrSessionResultCache.clear()
      },
      restoreSelectionListener: restoreSelectionListenerAfterOcr
    })
  })
  ocrSelectionWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const load = process.env['ELECTRON_RENDERER_URL']
    ? win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/selection.html`)
    : win.loadFile(join(__dirname, '../renderer/selection.html'))
  ocrSelectionWindowReadyPromises.set(win, load)
  // ready 门禁负责把失败交给当前会话；这里防止窗口提前关闭时出现未处理拒绝。
  void load.catch(() => undefined)
  return win
}


/**
 * 等待 Renderer 完成当前截图会话的 UI 清理确认。
 * @param win OCR 框选窗口。
 * @param sessionId 当前截图会话序号。
 * @returns 收到匹配确认且窗口仍可用时返回 true，超时或窗口关闭时返回 false。
 * @author zhenghq
 */
export function waitForOcrSelectionReady(win: BrowserWindow, sessionId: number): Promise<boolean> {
  if (pendingOcrSelectionReady) resolveOcrSelectionReady(false)
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      if (pendingOcrSelectionReady?.sessionId === sessionId) pendingOcrSelectionReady = null
      resolve(false)
    }, 1000)
    pendingOcrSelectionReady = { sessionId, resolve, timer }
    if (win.isDestroyed()) resolveOcrSelectionReady(false)
  })
}


/**
 * 结束当前 Renderer 会话确认等待，避免窗口关闭或新会话开始时悬挂。
 * @param ready 是否已完成会话清理。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resolveOcrSelectionReady(ready: boolean): void {
  const pending = pendingOcrSelectionReady
  if (!pending) return
  pendingOcrSelectionReady = null
  clearTimeout(pending.timer)
  pending.resolve(ready)
}


/**
 * 判断 OCR 框选窗口当前是否可见，用于屏蔽普通划词监听。
 * @returns OCR 框选窗口是否正在显示。
 * @author zhenghq
 */
export function isOcrSelectionVisible(): boolean {
  return Boolean(ocrSelectionWin && !ocrSelectionWin.isDestroyed() && ocrSelectionWin.isVisible())
}


/**
 * 等待 OCR 覆盖窗口完成首屏加载，避免空白透明窗口先显示造成遮罩闪烁。
 * @param win OCR 覆盖窗口。
 * @returns 页面 ready 后完成的 Promise。
 * @author zhenghq
 */
export function whenOcrSelectionWindowReady(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return Promise.reject(new Error('ocr-overlay-destroyed'))
  return ocrSelectionWindowReadyPromises.get(win) ?? Promise.reject(new Error('ocr-overlay-load-not-started'))
}


/**
 * 创建或返回独立的截图动作提示窗口。
 * 提示窗口与截图覆盖层解耦：提示到期后销毁窗口并释放渲染器。
 * @returns 截图提示窗口。
 * @author zhenghq
 */
export function getScreenshotToastWindow(): BrowserWindow {
  if (screenshotToastWin && !screenshotToastWin.isDestroyed()) return screenshotToastWin
  const win7Compatibility = isWindows7CompatibilityRuntime()
  screenshotToastWin = new BrowserWindow({
    show: false,
    frame: false,
    // Win7 的透明窗口合成会在提示胶囊边缘留下黑边，兼容模式改用不透明原生背景。
    transparent: !win7Compatibility,
    backgroundColor: win7Compatibility ? '#f5f5f7' : '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    focusable: false,
    hasShadow: false,
    width: 260,
    height: 56,
    webPreferences: {
      preload: PRELOAD_PATH,
      contextIsolation: true,
      nodeIntegration: false
    }
  })
  screenshotToastWin.setAlwaysOnTop(true, 'screen-saver')
  screenshotToastWin.setVisibleOnAllWorkspaces(true, ALL_WORKSPACES_VISIBILITY_OPTIONS)
  // 纯提示窗口不得拦截鼠标：胶囊贴在屏幕下方，若不透传点击会挡住用户对该区域的操作。
  screenshotToastWin.setIgnoreMouseEvents(true)
  screenshotToastWin.on('closed', () => {
    if (screenshotToastHideTimer) {
      clearTimeout(screenshotToastHideTimer)
      screenshotToastHideTimer = null
    }
    screenshotToastWin = null
    // Toast 窗口异常关闭时也必须释放自己的暂停原因，避免全局划词监听永久停用。
    selectionListenerController.resume('screenshot-toast')
  })
  screenshotToastWin.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const win = screenshotToastWin
  const load = process.env['ELECTRON_RENDERER_URL']
    ? win.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/toast.html`)
    : win.loadFile(join(__dirname, '../renderer/toast.html'))
  void load.catch(() => {
    if (!win.isDestroyed()) win.destroy()
  })
  return win
}


/**
 * 展示独立的截图动作提示窗口：转发消息给提示窗口渲染进程，
 * 由渲染进程完成尺寸测量后再通过 `screenshot-toast:show-window` 居中显示。
 * @param message 提示文本。
 * @param displayTimeMs 停留时长（毫秒）。
 * @param kind 语义状态，供提示窗口选择图标与配色。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showScreenshotToast(
  message: string,
  displayTimeMs = 1500,
  kind: ScreenshotToastKind = 'success'
): void {
  // 在异步 Toast 渲染和尺寸测量前立即暂停，避免截图窗口关闭时“译”图标闪现。
  selectionListenerController.pause('screenshot-toast')
  let win: BrowserWindow
  try {
    win = getScreenshotToastWindow()
  } catch (error) {
    selectionListenerController.resume('screenshot-toast')
    console.warn('[ocr] 截图提示创建失败', error)
    return
  }
  if (screenshotToastHideTimer) clearTimeout(screenshotToastHideTimer)
  const pendingTimer = setTimeout(() => {
    if (!win.isDestroyed()) win.destroy()
  }, 5000)
  screenshotToastHideTimer = pendingTimer
  const show = (): void => {
    if (win.isDestroyed() || screenshotToastHideTimer !== pendingTimer) return
    win.webContents.send('screenshot-toast:show', { message, kind, displayTimeMs })
  }
  if (win.webContents.isLoading()) {
    win.webContents.once('did-finish-load', show)
  } else {
    show()
  }
}


/**
 * 处理提示窗口回传的尺寸测量结果：调整窗口大小、居中到当前屏幕并显示，
 * 同时安排到时间后自动隐藏。
 * @param value 提示窗口渲染进程回传的尺寸与停留时长。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleScreenshotToastShowWindow(value: unknown): void {
  const win = screenshotToastWin
  if (!win || win.isDestroyed()) return
  // 新提示到达时先取消旧的隐藏任务，避免旧定时器抢先把本次提示隐藏。
  if (screenshotToastHideTimer) {
    clearTimeout(screenshotToastHideTimer)
    screenshotToastHideTimer = null
  }
  const raw = value as { width?: number; height?: number; displayTimeMs?: number }
  // 渲染进程回传的是胶囊本体尺寸；这里补上提示页四周各 4px 留白，保证圆角与入场位移不被裁切。
  const width = Math.min(Math.max(Math.ceil(raw.width ?? 0) + 8, 120), 480)
  const height = Math.min(Math.max(Math.ceil(raw.height ?? 0) + 8, 36), 120)
  const displayTimeMs = Math.max(raw.displayTimeMs ?? 1500, 500)
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  // 微信风格：轻量胶囊贴在屏幕下方居中。以 workArea 为基准，避免压住 Dock 栏。
  const area = display.workArea
  const x = Math.round(area.x + (area.width - width) / 2)
  const y = Math.round(area.y + area.height * 0.9 - height)
  win.setBounds({ x, y, width, height })
  win.showInactive()
  screenshotToastHideTimer = setTimeout(() => {
    if (!win.isDestroyed()) win.destroy()
  }, displayTimeMs)
}


/**
 * 暂停普通划词监听，供 OCR 框选期间独占鼠标事件。
 * 与 restoreSelectionListenerAfterOcr 配对记账，确保任何收尾路径都能恢复。
 * @returns 无返回值。
 * @author zhenghq
 */
export function suspendSelectionListenerForOcr(): void {
  selectionListenerController.pause('ocr')
}


/**
 * OCR 框选结束后恢复普通划词监听。
 * 只要曾因 OCR 暂停就必须恢复：早期实现以“覆盖窗口曾可见”为前提，
 * 一旦窗口已提前隐藏，全局钩子会被永久停用，导致划词与双击彻底失效。
 * @param interactionToken 可选的 OCR 交互 token，用于拒绝旧流程清理新流程。
 * @returns 无返回值。
 * @author zhenghq
 */
export function restoreSelectionListenerAfterOcr(interactionToken?: number): void {
  // 旧 OCR 请求的异常或关闭信号不能清理新 OCR 请求持有的 token。
  if (interactionToken !== undefined && ocrInteractionToken !== interactionToken) return
  selectionListenerController.resume('ocr')
  const token = ocrInteractionToken
  ocrInteractionToken = null
  if (token !== null) releaseSelectionInteraction(token)
  scheduleOcrSelectionRelease()
}


/**
 * 确认截图窗口不再承载抓帧、选区、裁剪或复制保存流程。
 * @returns 窗口可安全销毁时为 true。
 * @author zhenghq
 */
export function canReleaseOcrSelectionWindow(): boolean {
  return ocrInteractionToken === null && latestOcrSnapshot === null && !ocrPreviewCaptureInFlight &&
    activeScreenshotOcrRequests.size === 0 && !isOcrSelectionVisible()
}


/**
 * 回收闲置覆盖窗口，不影响尚未消费的整屏快照。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseIdleOcrSelectionWindow(): void {
  if (canReleaseOcrSelectionWindow() && ocrSelectionWin && !ocrSelectionWin.isDestroyed()) {
    ocrSelectionWin.destroy()
  }
}


/**
 * 为连续截图预留短暂复用期，然后回收隐藏的覆盖窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleOcrSelectionRelease(): void {
  if (ocrSelectionIdleTimer) clearTimeout(ocrSelectionIdleTimer)
  ocrSelectionIdleTimer = null
  if (!ocrSelectionWin || !canReleaseOcrSelectionWindow()) return
  ocrSelectionIdleTimer = setTimeout(() => {
    ocrSelectionIdleTimer = null
    releaseIdleOcrSelectionWindow()
  }, OCR_SELECTION_IDLE_MS)
  ocrSelectionIdleTimer.unref()
}


/**
 * 隐藏 OCR 框选窗口，并返回隐藏前是否可见。
 * @returns 隐藏前 OCR 框选窗口是否可见。
 * @author zhenghq
 */
export function hideOcrSelectionWindow(): boolean {
  const wasVisible = isOcrSelectionVisible()
  // 兜底清理：正常路径下 openOcrSelection 已不再进入简单全屏，但一旦窗口处于简单全屏状态，
  // 隐藏后系统仍把它视为全屏窗口，后续打开设置页或翻译页会导致 macOS 自动隐藏 Dock 栏，
  // 同时菜单栏也不会恢复。这里显式退出，避免任何遗留状态污染后续窗口。
  if (process.platform === 'darwin' && ocrSelectionWin && !ocrSelectionWin.isDestroyed() && ocrSelectionWin.isSimpleFullScreen()) {
    ocrSelectionWin.setSimpleFullScreen(false)
  }
  ocrSelectionWin?.hide()
  scheduleOcrSelectionRelease()
  return wasVisible
}


/**
 * 判断指定 token 是否仍拥有当前这次 OCR 采集。
 * 用户取消、新会话开始或采集失败收尾都会清空 `ocrInteractionToken`，
 * 因此不能只看 selectionInteraction 的 token 自增，否则旧采集超时会污染新会话。
 * @param token 待校验的 OCR 交互 token。
 * @returns token 仍是当前采集时返回 true。
 * @author zhenghq
 */
export function isCurrentOcrCapture(token: number): boolean {
  return ocrInteractionToken === token && selectionInteraction.isCurrent(token)
}


/**
 * 向当前 OCR 会话发送事件；开始事件由调用方等待导航，显示与快照由 Renderer 回执放行。
 * @param win 覆盖窗口。
 * @param channel IPC 频道名。
 * @param payload 事件负载。
 * @returns 无返回值。
 * @author zhenghq
 */
export function sendToOcrSelectionWindow(win: BrowserWindow, channel: string, payload: unknown): void {
  if (win.isDestroyed()) return
  const sessionId = (payload as { sessionId?: unknown })?.sessionId
  // loadURL/loadFile 完成后加载标志仍可能为 true，不能因此丢弃首个 begin。
  if (typeof sessionId === 'number' && sessionId !== ocrSelectionSessionSeq) return
  win.webContents.send(channel, payload)
}
