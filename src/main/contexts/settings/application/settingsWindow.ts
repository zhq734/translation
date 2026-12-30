/**
 * 主进程设置窗口与入口打开。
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
import { loadSettings, saveSettings, getSettings } from './settings'
import {
  configurePopup,
  showPopup,
  sendPopupDelta,
  hidePopup,
  hidePopupForInternalWindowSwitch,
  dismissPopupOnExternalPointerDown,
  isPopupVisible,
  isPopupPinned,
  isPopupActivated,
  isPopupHoldingKeyWindow,
  deactivatePopupForCapture,
  beginPopupSettingsOpenGuard,
  endPopupSettingsOpenGuard,
  isPopupSettingsOpenGuardActive,
  setPopupLanguageInteraction,
  isPopupWebContents,
  suppressExternalPointerDismissForButtonClick,
  isPointInsidePopup,
  getPopupCloseVersion,
  setPopupPinned,
  setPronunciationInteraction,
  showManualTranslationPopup,
  resizePopup
} from '../../../popup'
import {
  forgetFrontmostApp,
  handBackFrontmostApp,
  handBackKeyWindowToFrontmostApp,
  handBackFrontmostThen,
  isMacAppActiveByEvents,
  isOwnWindowHoldingKeyWindow,
  readFrontmostAppSnapshot,
  rememberFrontmostApp,
  rememberFrontmostAppIfInactiveAsync,
  rememberFrontmostWindowAtPoint
} from '../../../macForeground'
import {
  resetAutoTriggerPointerState,
  startAutoTrigger,
  stopAutoTrigger,
  setTripleSpaceCallback
} from '../../translation/application/autoTrigger'
import {
  ACTIVATE_DIAGNOSTIC_PREFIX,
  captureSyncStack,
  createActivateSourceRecord,
  formatActivateDiagnosticLog,
  logCandidateProbe
} from '../../../../shared/contexts/core/application/activateDiagnostics'
import {
  handleOcrSelectionWindowClosed,
  handleOcrSelectionWindowHide,
  yieldToEventLoop
} from '../../ocr/application/ocrSelectionWindowEvents'
import {
  getDocumentPlatformCapability,
  getDocumentPlatformUnsupportedMessageKey
} from '../../../../shared/contexts/document/domain/documentPlatformCapability'
import { PRELOAD_PATH, SETTINGS_PANEL_RAISE_LEVEL_TIMEOUT_MS, isMac } from '../../core/application/mainConstants'
import { getDocumentWorkspace, getWebReader, whenApplicationServicesReady } from '../../core/application/mainRuntimeAccessors'
import { applicationServicesGate, selectionInteraction, t } from '../../core/application/mainRuntimeState'
import { refreshMacOSDockVisibility } from '../../platform/application/mainAppLifecycle'
import { loadRendererHtml } from '../../translation/application/globalShortcuts'
import { bringSettingsWindowToFrontSafely, canCompleteSettingsBringToFront, isSelectionWindowRaiseGuardActive, releaseSettingsWindowFocusAfterSettingsBlur, resumeSettingsWindowAfterExternalSelection, suspendSettingsWindowFocusAfterSettingsBlur } from './settingsWindowLifecycle'
import { createWindowWebPreferences } from '../../core/application/windowWebPreferences'



// ---- 设置窗口 ----

/**
 * 等待窗口完成首帧渲染，确保页面已应用持久化主题后再上屏。
 * @param win 待显示的窗口。
 * @returns 窗口可以安全显示时完成的 Promise。
 * @author zhenghq
 */
export function whenWindowReadyToShow(win: BrowserWindow): Promise<void> {
  if (win.isDestroyed()) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const finish = (): void => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      if (!win.isDestroyed()) {
        win.removeListener('ready-to-show', finish)
        win.removeListener('closed', finish)
        win.webContents.removeListener('did-fail-load', finish)
      }
      resolve()
    }
    win.once('ready-to-show', finish)
    win.once('closed', finish)
    win.webContents.once('did-fail-load', finish)
    // 渲染进程异常崩溃时 ready-to-show 与 did-fail-load 都不会触发，兜底超时避免窗口永不显示。
    timer = setTimeout(finish, 2000)
  })
}


/**
 * 把自有窗口提升为可交互窗口，只影响目标窗口自身。
 *
 * macOS 上窗口层级单位是应用：调用 app.focus() 会把同应用所有可见窗口一起
 * 提到最前。内部窗口置前一律走本入口，禁止在窗口置前路径调用 app.focus()。
 * 设置页与网页阅读器已回退普通 BrowserWindow，显式置前需要先 show() 让
 * 目标窗口自身成为可交互窗口，再 moveTop()/focus()；翻译弹窗等非激活 panel
 * 才继续使用 showInactive() 保持不激活应用的语义。
 * @param win 待提升的自有窗口。
 * @param options.focus 是否让目标窗口取得键盘焦点；缺省为 true。
 * @param options.restore 是否先恢复最小化窗口；缺省为 true。
 * @param options.moveTop 是否在 macOS 上用 moveTop() 把目标窗口提到 z-order 最前；缺省为 true。
 * @param options.raiseLevel 是否在 macOS 上临时把面板提升到 screen-saver 层级；缺省为 false。
 * @param options.showVisible 是否在菜单栏显式点击后对已可见窗口也调用 show()；缺省为 false。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showOwnWindowForInteraction(
  win: BrowserWindow,
  options: {
    focus?: boolean
    restore?: boolean
    moveTop?: boolean
    raiseLevel?: boolean
    showVisible?: boolean
  } = {}
): void {
  if (win.isDestroyed()) return
  const focus = options.focus ?? true
  const restore = options.restore ?? true
  const moveTop = options.moveTop ?? true
  const raiseLevel = options.raiseLevel ?? false
  if (restore && win.isMinimized()) win.restore()
  // nonactivating panel 的 show() 只让窗口成为 key window，不会激活应用。
  // 若仍保持 normal level，它会排在当前前台应用窗口之后，用户看到 isFocused=true
  // 却看不到窗口。floating 仍可能被当前前台应用的普通窗口压住，显式入口必须临时
  // 提升到 screen-saver，确保不激活应用也能把目标窗口越过当前前台应用。
  if (isMac && raiseLevel) {
    win.setAlwaysOnTop(true, 'screen-saver')
    // 设置页与网页阅读器共用本入口，回收器必须知道本次被提升的是哪个窗口；
    // 否则阅读器提升后无法在定时器或划词入口降回普通层级。
    raisedInteractionWindows.add(win)
    scheduleSettingsPanelRaiseLevelReset()
  }
  // 当前统一入口只服务设置页与网页阅读器，两者都是普通 BrowserWindow。
  // 普通窗口显式置前必须使用 show() 让目标窗口成为可交互窗口；showInactive()
  // 不会取得键盘焦点，窗口会继续留在其它应用后面。翻译弹窗等非激活 panel
  // 仍由各自模块直接 showInactive()，不经过本入口。
  // 菜单栏点击不会先激活应用，已可见的后台设置页也需要 show() 才能取得焦点。
  // 其它路径不重复 show()，避免后台刷新将设置页带到前台。
  if (!win.isVisible() || options.showVisible) win.show()
  // moveTop() 只调整目标窗口自身的 z-order，不激活应用，也不会拉起同应用
  // 其它可见窗口，因此能补齐“显式打开窗口放到最前”的窗口级语义。
  if (isMac && moveTop) win.moveTop()
  if (focus) win.focus()
}


/** 曾通过统一入口临时提升到最高层级的自有窗口；回收后自动清空。 */
export const raisedInteractionWindows = new Set<BrowserWindow>()


/**
 * 输出设置窗口在 macOS panel 置前流程中的状态，供真机排查层级与焦点问题。
 * @param phase 当前置前阶段。
 * @returns 无返回值。
 * @author zhenghq
 */
export function logSettingsPanelBringToFront(phase: string): void {
  if (!isMac || !settingsWin || settingsWin.isDestroyed()) return
  console.log(
    '[main] 设置页置前阶段:',
    phase,
    JSON.stringify({
      isVisible: settingsWin.isVisible(),
      isFocused: settingsWin.isFocused(),
      isMinimized: settingsWin.isMinimized(),
      isAlwaysOnTop: settingsWin.isAlwaysOnTop(),
      bounds: settingsWin.getBounds(),
      appActive: isMacAppActiveByEvents()
    })
  )
}


/**
 * 立即把设置页从临时置顶层级降回普通窗口语义。
 *
 * 显式置前会临时把设置页提升到 screen-saver，以保证 nonactivating panel
 * 能越过当前前台应用；该层级只服务于一次显式置前，不能在划词等内部流程中残留。
 * 本函数可被有界定时器、设置页失焦和划词入口共同调用，重复调用是幂等的。
 * @returns 无返回值。
 * @author zhenghq
 */
export function lowerSettingsPanelRaiseLevel(): void {
  if (!isMac) return
  if (settingsPanelRaiseLevelTimer) {
    clearTimeout(settingsPanelRaiseLevelTimer)
    settingsPanelRaiseLevelTimer = null
  }
  // 应用失活或划词保护期内，任何 setAlwaysOnTop() 调用都会让 macOS 重新
  // 计算窗口层级并可能选中后台设置页。这里只清理内部登记，待后续显式入口
  // 或已结束保护的正常收尾再处理真实窗口层级。
  if (!isMacAppActiveByEvents() || isSelectionWindowRaiseGuardActive()) {
    raisedInteractionWindows.clear()
    return
  }
  forceLowerRaisedInteractionWindows()
}


/**
 * 强制撤销统一入口登记的全部临时最高层级。
 *
 * 与普通回收不同，本函数不受应用激活状态或划词保护期限制，只用于应用已经
 * 失活的收尾：此时必须真正把窗口降回普通层级，否则 screen-saver 层级会残留
 * 在后台设置页上，用户切到其它应用后仍会被它遮挡。函数只修改窗口层级，不显示、
 * 不聚焦窗口，也不会主动激活应用。
 * @returns 无返回值。
 * @author zhenghq
 */
export function forceLowerRaisedInteractionWindows(): void {
  if (!isMac) return
  if (settingsPanelRaiseLevelTimer) {
    clearTimeout(settingsPanelRaiseLevelTimer)
    settingsPanelRaiseLevelTimer = null
  }
  // 设置页 blur 可能先于 did-resign-active 清理登记集合。仅遍历集合会漏掉仍
  // 保持 screen-saver 层级的窗口，因此同时纳入当前设置页、阅读器和文档工作台兜底。
  // 用 Set 去重，避免已登记窗口被重复写入层级。
  const targetWindows = new Set<BrowserWindow>(raisedInteractionWindows)
  if (settingsWin && !settingsWin.isDestroyed()) targetWindows.add(settingsWin)
  const readerWindow = webReader?.getWindow()
  if (readerWindow && !readerWindow.isDestroyed()) targetWindows.add(readerWindow)
  const workspaceWindow = documentWorkspace?.getWindow()
  if (workspaceWindow && !workspaceWindow.isDestroyed()) targetWindows.add(workspaceWindow)
  for (const win of targetWindows) {
    if (win.isDestroyed()) {
      raisedInteractionWindows.delete(win)
      continue
    }
    if (win.isAlwaysOnTop()) win.setAlwaysOnTop(false)
  }
  raisedInteractionWindows.clear()
}


/**
 * 为设置页的临时置顶层级安排有界回收。
 *
 * 不能只依赖 blur：nonactivating panel 获得键盘焦点后，系统可能不会在切到
 * 其它应用时派发 blur，导致设置页长期保持 screen-saver 层级，划词时浮到最前。
 * 定时器到期后无条件降级，保证层级只服务于本次显式置前。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleSettingsPanelRaiseLevelReset(): void {
  if (!isMac) return
  if (settingsPanelRaiseLevelTimer) clearTimeout(settingsPanelRaiseLevelTimer)
  settingsPanelRaiseLevelTimer = setTimeout(() => {
    settingsPanelRaiseLevelTimer = null
    // 定时回收也必须复用统一入口：保护期或应用失活时不得写窗口层级。
    lowerSettingsPanelRaiseLevel()
  }, SETTINGS_PANEL_RAISE_LEVEL_TIMEOUT_MS)
}


/**
 * 创建或复用设置窗口。
 * @param bringToFront 是否把设置窗口置前并聚焦；仅后台建窗等非用户入口传 false。
 * @param source 打开来源：弹窗 `popup`、启动首开 `initial-launch`、Dock `dock` 或菜单栏 `tray`。
 * @param dockActivationEpoch Dock 激活请求代际；仅 Dock 来源需要传入。
 * @returns 设置窗口实例。
 * @author zhenghq
 */
export async function createSettingsWindow(
  bringToFront: boolean,
  source?: 'popup' | 'initial-launch' | 'dock' | 'tray',
  dockActivationEpoch?: number
): Promise<BrowserWindow> {
  // 弹窗内点击设置入口是显式用户操作。hidePopupForInternalWindowSwitch() 会续期
  // 划词 activate 抑制，但该抑制只用于拦截划词流程的自动 activate；用户此刻主动
  // 点击设置页必须豁免，否则设置窗口会保持后台层级，看起来“没有拉到最前”。
  const explicitPopupSource = source === 'popup'
  // 启动首开是用户启动应用的直接结果，需要豁免启动阶段的生命周期噪声；它不能
  // 复用弹窗来源，否则会绕过划词保护期等安全门禁。
  const initialLaunchSource = source === 'initial-launch'
  const traySource = isMac && source === 'tray'
  // Dock 来源携带点击时登记的代际；只有仍是最新 Dock 请求时，才能豁免
  // did-become-active 晚到造成的短暂失活误判。
  const dockActivationEpochAtStart = source === 'dock' ? dockActivationEpoch : undefined
  // 记录本次显式置前的代际：划词动作会在 suppressSelectionActivationWindowGap()
  // 中递增代际，使已经进入 await 等待的旧置前动作在收尾时自动失效。
  const bringToFrontEpochAtStart = settingsBringToFrontEpoch
  const frontOptions = {
    raiseLevel: true,
    bringToFrontEpoch: bringToFrontEpochAtStart,
    explicitPopupSource,
    initialLaunchSource,
    traySource,
    dockActivationEpoch: dockActivationEpochAtStart
  }
  if (settingsWin && !settingsWin.isDestroyed()) {
    const existingWindow = settingsWin
    // Dock 刷新是异步边界，进入前先让已经失效的显式置前意图直接退出；
    // 刷新返回后还要再次复核，覆盖等待期间用户开始划词的情况。
    if (
      bringToFront &&
      !explicitPopupSource &&
      !canCompleteSettingsBringToFront(
        bringToFrontEpochAtStart,
        explicitPopupSource,
        initialLaunchSource,
        dockActivationEpochAtStart,
        traySource
      )
    ) {
      return existingWindow
    }
    await refreshMacOSDockVisibility()
    if (settingsWin !== existingWindow || existingWindow.isDestroyed()) return existingWindow
    if (!bringToFront) return settingsWin
    // 最小化窗口也可能报告可见；已上屏时仅弹窗点击需要临时提升层级。
    const visible = settingsWin.isVisible() && !settingsWin.isMinimized()
    if (visible) logCandidateProbe('settings-reuse-raise', visible)
    bringSettingsWindowToFrontSafely(settingsWin, {
      ...frontOptions,
      raiseLevel: !visible || explicitPopupSource
    })
    return settingsWin
  }

  const createdWindow = new BrowserWindow({
    width: 900,
    height: 820,
    minWidth: 640,
    minHeight: 600,
    title: t('settings.windowTitle'),
    frame: false,
    resizable: true,
    minimizable: true,
    maximizable: true,
    fullscreenable: false,
    show: false,
    backgroundColor: '#f5f7fa',
    webPreferences: createWindowWebPreferences(PRELOAD_PATH)
  })
  settingsWin = createdWindow
  // 必须在 loadRendererHtml 之前挂载监听，否则页面加载过快会漏掉 ready-to-show。
  const readyToShow = whenWindowReadyToShow(createdWindow)

  if (process.platform === 'win32') settingsWin.removeMenu()
  loadRendererHtml(settingsWin, 'settings.html')
  // 设置页切换 Tab、拖拽滚动条或输入控件时，macOS 可能在窗口边界切换处漏发 mouseup。
  // 焦点事件可能晚于外部应用的 mousedown 到达，清理必须限定为起始于设置窗口内部的手势。
  settingsWin.on('focus', () => {
    // 从翻译弹窗打开设置时，必须保证设置窗口取得焦点后仍处于保护期：
    // 复用已可见窗口可能不再派发 focus，因此 IPC 入口已提前开启保护，
    // 这里再次开启用于重置状态，确保随后到达的弹窗 blur 一定被吸收。
    // 后台设置页也可能因系统窗口重排收到 focus；翻译弹窗不可见时开启 guard
    // 会让后续全局按下把整块设置页矩形误认为应用内点击，必须加可见性门禁。
    if (isPopupVisible()) beginPopupSettingsOpenGuard()
    const settingsBounds = settingsWin && !settingsWin.isDestroyed()
      ? settingsWin.getBounds()
      : undefined
    resetAutoTriggerPointerState(settingsBounds)
  })
  settingsWin.on('blur', () => {
    // 设置页刚失焦时应用通常仍在激活状态，这是撤销其 key window 候选资格的
    // 唯一可靠时机；等到划词开始再申请时应用已经失活，保护会被安全门禁跳过。
    // 必须先完成能力撤销再回收层级，避免写层级时触发系统重排并选中设置页。
    suspendSettingsWindowFocusAfterSettingsBlur()
    // 显式置前时临时提升的 screen-saver 层级必须在失焦后归还普通窗口语义，
    // 否则设置页会长期悬浮在其它应用之上。
    if (isMac && !createdWindow.isDestroyed()) {
      lowerSettingsPanelRaiseLevel()
    }
    // 设置窗口失焦说明焦点已经离开应用内部窗口切换阶段，恢复弹窗正常的外部点击语义。
    endPopupSettingsOpenGuard()
    const settingsBounds = settingsWin && !settingsWin.isDestroyed()
      ? settingsWin.getBounds()
      : undefined
    resetAutoTriggerPointerState(settingsBounds)
  })
  settingsWin.on('show', () => {
    // app.hide() → app.show()、迟到 activate 或内部窗口恢复都可能重新显示
    // 已经被划词流程隐藏的设置页。只在入口调用一次 hide() 无法覆盖这些后续
    // 路径，因此必须在 show 生命周期内再次撤销，直到用户通过托盘、菜单、Dock、
    // 第二实例或弹窗内按钮等显式入口解除暂停。
    if (!settingsWindowHiddenForSelection || createdWindow.isDestroyed()) return
    createdWindow.hide()
    logCandidateProbe('settings-show-suppressed-for-selection', false)
  })
  settingsWin.on('hide', () => {
    // 隐藏只结束后台失焦租约引用，不得恢复可聚焦性；窗口仍可能被再次复用。
    releaseSettingsWindowFocusAfterSettingsBlur()
    // 隐藏后设置窗口不再接收点击，必须解除保护，避免弹窗永久忽略失焦。
    endPopupSettingsOpenGuard()
    const settingsBounds = settingsWin && !settingsWin.isDestroyed()
      ? settingsWin.getBounds()
      : undefined
    resetAutoTriggerPointerState(settingsBounds)
  })
  settingsWin.on('closed', () => {
    // 窗口销毁后不会再有失焦/隐藏事件，必须在此清理窗口级状态。
    // 划词隐藏标记属于当前窗口实例；若不复位，后续新建窗口会被旧标记误隐藏。
    if (settingsWin === createdWindow) settingsWindowHiddenForSelection = false
    releaseSettingsWindowFocusAfterSettingsBlur()
    lowerSettingsPanelRaiseLevel()
    endPopupSettingsOpenGuard()
    resetAutoTriggerPointerState()
    if (settingsWin === createdWindow) {
      settingsWin = null
    }
    void refreshMacOSDockVisibility()
  })
  // 主题运行时需异步读取主进程设置，若在首帧渲染前 show()，用户会先看到默认主题
  // 再切回已保存主题。等待首帧就绪让页面带着持久化主题一次性上屏。
  await readyToShow
  if (settingsWin !== createdWindow || createdWindow.isDestroyed()) return createdWindow
  // 首帧就绪等待期间用户可能已经开始划词。此时禁止走显式置前：普通 BrowserWindow
  // 的 show()/showInactive()/moveTop()/focus() 都可能把设置页排到当前前台应用之上，
  // 进而把同应用的阅读器一起带上来。这里必须完全延迟显示，等托盘、菜单、Dock 或
  // 设置页内点击等显式入口再展示。
  if (
    !explicitPopupSource &&
    ((bringToFrontEpochAtStart !== settingsBringToFrontEpoch && !initialLaunchSource) ||
      (!traySource && isSelectionWindowRaiseGuardActive()) ||
      selectionInteraction.snapshot().state !== 'idle')
  ) {
    logCandidateProbe('settings-reveal-deferred', false)
    return createdWindow
  }
  // panel 的 show()/focus() 只让设置窗口自身成为 key window，不激活应用。
  // 非显式后台建窗时 bringToFront 为 false：只让窗口存在，不抢焦点、
  // 不用 moveTop 越过用户当前正在使用的应用；启动首开等显式入口才置前。
  if (bringToFront) {
    bringSettingsWindowToFrontSafely(settingsWin, frontOptions)
  } else {
    showOwnWindowForInteraction(settingsWin, { focus: false, moveTop: false, raiseLevel: false })
  }
  // 必须等设置窗口真正显示后再刷新 Dock 呈现：新建分支的 settingsWin 在首帧前
  // 已非空但窗口不可见，若提前切到 accessory 并 dock.hide()，窗口会被系统吞掉，
  // 启动时的设置页会因此一直不出现。显示后再刷新可让保留逻辑兜住可见窗口。
  await refreshMacOSDockVisibility()
  if (settingsWin !== createdWindow || createdWindow.isDestroyed()) return createdWindow
  // Dock 策略切换会重排窗口层级；刷新后必须再走一次统一置前入口，保证启动首开
  // 的设置页最终位于 z-order 最前，而不是只恢复可见性。
  if (bringToFront) {
    // app.setActivationPolicy()/dock.hide() 对窗口层级的重排可能在当前 tick 之后
    // 才完全生效。让出一轮事件循环后做最终置前，避免紧随其后的 moveTop 被系统覆盖。
    await yieldToEventLoop()
    if (settingsWin !== createdWindow || createdWindow.isDestroyed()) return createdWindow
    if (bringSettingsWindowToFrontSafely(settingsWin, frontOptions)) {
      logSettingsPanelBringToFront('initial-launch-final')
    }
  }
  return settingsWin
}


/**
 * 打开设置窗口。
 * @param options 打开选项；`bringToFront` 为 false 时复用已可见窗口不会强制置顶。
 * @param options.source 打开来源：弹窗 `popup`、启动首开 `initial-launch`、Dock `dock` 或菜单栏 `tray`。
 * @param options.dockActivationEpoch Dock 激活请求代际；仅 Dock 来源需要传入。
 * @param options.explicitEntry 是否来自托盘、菜单、Dock、第二实例或弹窗按钮等
 * 用户可见入口；只有显式入口可以解除外部划词对设置页的临时隐藏。
 * @returns 本次创建或复用的设置窗口。
 * @author zhenghq
 */
export async function openSettings(
  options: {
    bringToFront?: boolean
    source?: 'popup' | 'initial-launch' | 'dock' | 'tray'
    dockActivationEpoch?: number
    explicitEntry?: boolean
  } = {}
): Promise<BrowserWindow> {
  // openSettings() 是所有设置页显式入口的统一汇聚点：托盘、菜单、Dock、
  // 第二实例和弹窗内按钮都会经过这里。外部划词可能暂时隐藏后台设置页，
  // 显式入口必须在这里解除暂停；activate 自动路径没有该证明，必须保持隐藏。
  if (options.explicitEntry) resumeSettingsWindowAfterExternalSelection()
  // 这里只登记打开意图，不能提前恢复设置页可聚焦性。创建窗口可能等待首帧、
  // 刷新 Dock 并让出事件循环；若用户在此期间切换应用并划词，提前恢复会让
  // macOS 立即把后台设置页选为 key window，造成首次划词设置页闪现。
  // 真正的恢复与置前由 createSettingsWindow() 在确认意图仍有效后统一执行。
  return createSettingsWindow(
    options.bringToFront ?? true,
    options.source,
    options.dockActivationEpoch
  )
}


/**
 * 处理从翻译弹窗发起的打开设置请求。
 *
 * 设置窗口 show()/focus() 会抢走翻译弹窗焦点，弹窗因此收到一次 blur。
 * 必须在创建/聚焦设置窗口之前开启失焦保护，覆盖 blur 早于设置窗口 focus
 * 到达的平台事件顺序，避免翻译弹窗把这次应用内部窗口切换误判为点击外部
 * 并自动关闭。保护由设置窗口的 focus/blur/hide/closed 生命周期解除；
 * 打开失败时不会产生这些事件，必须在此显式解除，避免弹窗永久忽略失焦。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openSettingsFromPopup(): void {
  // 未固定时沿用「打开设置页后弹窗自动关闭」的既有行为：弹窗保持可见会让后续
  // 点击设置页落入全局按下关闭兜底，而 hidePopup() 的前台交还退化路径可能把
  // 设置页一起隐藏。固定（图钉）表示用户显式要求弹窗保持可见，内部窗口切换
  // 不得清掉 pinned 并关闭弹窗，只让设置窗口自身置前即可。
  if (!isPopupPinned()) hidePopupForInternalWindowSwitch()
  // 第二次打开时设置页已经可见，复用窗口的 show()/focus() 不保证再次派发
  // focus 事件；必须在隐藏弹窗后重新开启保护，覆盖复用窗口路径上的迟到 blur。
  beginPopupSettingsOpenGuard()
  void openSettings({ bringToFront: true, source: 'popup', explicitEntry: true }).catch((error: unknown) => {
    endPopupSettingsOpenGuard()
    // 打开设置失败时无需打断用户当前翻译：保护已解除，后续失焦恢复既有语义；
    // 记录错误便于排查窗口创建失败（例如渲染进程加载异常）。
    console.error('[settings] 打开设置窗口失败:', error)
  })
}


/**
 * 处理从翻译弹窗发起的打开网页阅读器请求。
 *
 * 网页阅读器 show()/focus() 会抢走翻译弹窗焦点，与打开设置页一样属于应用内部
 * 窗口切换。必须先只隐藏翻译弹窗自身，避免后续点击阅读器落入弹窗的全局按下
 * 关闭兜底，并防止 hidePopup() 的前台交还退化路径把阅读器一起隐藏。
 * @param url 可选的初始网页地址。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openWebReaderFromPopup(url?: string): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => openWebReaderFromPopup(url)).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] web reader action dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  // 与打开设置页一致：固定弹窗在打开阅读器时必须保持可见且保持 pinned，
  // 仅未固定时沿用内部窗口切换自动关闭弹窗的既有行为。
  if (!isPopupPinned()) hidePopupForInternalWindowSwitch()
  // 第二次打开时阅读器已经可见，复用窗口同样不保证再次派发 focus 事件。
  // 必须在隐藏弹窗后开启保护，避免阅读器接管焦点时的迟到 blur 关闭弹窗。
  beginPopupSettingsOpenGuard()
  void getWebReader().open(url, { bringToFront: true }).catch((error: unknown) => {
    endPopupSettingsOpenGuard()
    const message = error instanceof Error ? error.message : t('error.openWebReader')
    dialog.showErrorBox(t('error.webTranslation'), message)
  })
}


/**
 * 处理从翻译弹窗或设置页发起的文档工作台打开请求。
 *
 * 文档窗口接管焦点与设置页、网页阅读器一样属于应用内部窗口切换；
 * 未固定弹窗时只隐藏弹窗自身，并开启失焦保护直到目标窗口完成切换。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openDocumentWorkspaceFromPopup(): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => openDocumentWorkspaceFromPopup()).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] document workspace action dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  if (!ensureDocumentWorkspaceSupported()) return
  if (!isPopupPinned()) hidePopupForInternalWindowSwitch()
  beginPopupSettingsOpenGuard()
  void getDocumentWorkspace().open({ bringToFront: true }).catch((error: unknown) => {
    endPopupSettingsOpenGuard()
    const message = error instanceof Error ? error.message : t('error.openDocumentTranslation')
    dialog.showErrorBox(t('error.openDocumentTranslation'), message)
  })
}


/**
 * 通过全局快捷键打开或聚焦文档翻译工作台。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openDocumentWorkspaceFromShortcut(): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => openDocumentWorkspaceFromShortcut()).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] document shortcut dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  if (!ensureDocumentWorkspaceSupported()) return
  const workspace = getDocumentWorkspace()
  if (workspace.focusOrOpenExistingWindow()) return
  void workspace.open({ bringToFront: true }).catch((error: unknown) => {
    const message = error instanceof Error ? error.message : t('error.openDocumentTranslation')
    dialog.showErrorBox(t('error.openDocumentTranslation'), message)
  })
}


/**
 * 在所有文档工作台显式入口创建或隐藏窗口前校验平台能力。
 * @returns 当前平台支持文档翻译时返回 true；否则显示明确原因并返回 false。
 * @author zhenghq
 */
export function ensureDocumentWorkspaceSupported(): boolean {
  if (!getSettings().documentTranslationEnabled) {
    dialog.showErrorBox(t('error.openDocumentTranslation'), t('document.error.disabled'))
    return false
  }
  const capability = getDocumentPlatformCapability()
  if (capability.supported) return true
  const messageKey = getDocumentPlatformUnsupportedMessageKey(capability)
    ?? 'document.error.unsupportedPlatform'
  dialog.showErrorBox(t('error.openDocumentTranslation'), t(messageKey))
  return false
}


/**
 * 通过全局快捷键打开或聚焦空白网页翻译阅读器，不读取当前浏览器地址。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openWebReaderFromShortcut(): void {
  if (!applicationServicesGate.isReady()) {
    void whenApplicationServicesReady(() => openWebReaderFromShortcut()).catch((error: unknown) => {
      appLogger.append('warn', [
        `[startup] web reader shortcut dropped: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
    return
  }
  const reader = getWebReader()
  if (reader.focusOrOpenExistingWindow()) return
  void reader.open().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : t('error.openWebReader')
    dialog.showErrorBox(t('error.webTranslation'), message)
  })
}
