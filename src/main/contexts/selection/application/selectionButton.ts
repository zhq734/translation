import { BrowserWindow, Menu, screen } from 'electron'
import { join } from 'node:path'
import { ALL_WORKSPACES_VISIBILITY_OPTIONS } from '../../platform/infrastructure/windowWorkspaceVisibility'
import { logCandidateProbe } from '../../../../shared/contexts/core/application/activateDiagnostics'
import { isWindows7CompatibilityRuntime } from '../../platform/infrastructure/platformCompatibility'
import type { InputPickerAnchor } from '../../capture/application/inputCompatibilitySession'
import { LANGUAGES, langLabel } from '../../../../shared/contexts/core/domain/langs'
import { getMainMessageTranslator, translateMain } from '../../core/application/messages'
import type { Settings } from '../../../../shared/types'
import { getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel } from '../../../../shared/contexts/translation/domain/translationProviders'
import { createWindowWebPreferences } from '../../core/application/windowWebPreferences'

const BUTTON_SIZE = 36
const LANGUAGE_PICKER_SIZE = { width: 268, height: 28 }
const EDGE_GAP = 8

let win: BrowserWindow | null = null
let selectionButtonFactory: (() => BrowserWindow) | null = null
let rendererReady = false
let pendingAnchor: { x: number; y: number } | null = null
let languagePickerVisible = false
let languageMenuOpen = false
let pendingLanguagePicker: { anchor: InputPickerAnchor; targetLang: string } | null = null
/**
 * 选区按钮自身隐藏时的内部窗口通知回调。
 *
 * 真机证据表明放行的 activate 并非由空操作 hide 派发（空 hide 与 activate 只是
 * 同一次外部 mousedown 的并发后果），因此这里属于纵深防御：真实隐藏
 * nonactivating panel 后，系统仍可能把同应用内下一个可见窗口提升为 key window
 * 并派发一次应用级 activate。调用方据此续期“非 Dock 激活”抑制窗口，可进一步
 * 降低误判为 Dock 点击的概率。
 */
let onInternalWindowHiddenCallback: (() => void) | null = null

/**
 * 通知调用方选区按钮已真正隐藏，用于续期内部 activate 抑制。
 * @returns 无返回值。
 * @author zhenghq
 */
function notifyInternalWindowHidden(): void {
  onInternalWindowHiddenCallback?.()
}

/**
 * 计算“译”图标位置并显示已经完成渲染的窗口。
 * @param anchor 选区右上角的屏幕坐标。
 * @returns 无返回值。
 * @author zhenghq
 */
function showReadySelectionButton(anchor: { x: number; y: number }): void {
  if (!win || !rendererReady) return
  const display = screen.getDisplayNearestPoint(anchor)
  const workArea = display.workArea
  const preferredX = anchor.x + 6
  const preferredY = anchor.y - BUTTON_SIZE - 4
  const x = Math.max(
    workArea.x + EDGE_GAP,
    Math.min(preferredX, workArea.x + workArea.width - BUTTON_SIZE - EDGE_GAP)
  )
  const y = Math.max(
    workArea.y + EDGE_GAP,
    Math.min(preferredY, workArea.y + workArea.height - BUTTON_SIZE - EDGE_GAP)
  )

  win.setSize(BUTTON_SIZE, BUTTON_SIZE)
  win.setPosition(Math.round(x), Math.round(y))
  win.webContents.send('selection:button:show')
  logCandidateProbe('selection-button-show-inactive', win.isVisible())
  win.showInactive()
  win.setAlwaysOnTop(true, 'pop-up-menu')
  win.moveTop()
}

/**
 * 按最近一次待处理的选区锚点恢复显示“译”图标。
 *
 * macOS 安全让出前台时会调用 app.hide() 隐藏整个应用，按钮窗口随之被隐藏；
 * 若此时划词刚触发 showInactive，显示动作会被整应用隐藏吞掉。待处理锚点保留到
 * 用户真正点击“译”或取消划词为止，应用恢复可见后据此重放显示。
 * @returns 无返回值。
 * @author zhenghq
 */
export function restoreSelectionButtonIfPending(): void {
  if (!pendingAnchor) return
  showReadySelectionButton(pendingAnchor)
}

/**
 * 创建选区旁的“译”图标窗口。
 * @param preloadPath 预加载脚本路径。
 * @param onInternalWindowHidden 图标窗口隐藏时的内部窗口通知回调。
 * @returns 创建后的图标窗口。
 * @author zhenghq
 */
export function createSelectionButton(
  preloadPath: string,
  onInternalWindowHidden?: () => void
): BrowserWindow {
  const win7Compatibility = isWindows7CompatibilityRuntime()
  rendererReady = false
  pendingAnchor = null
  onInternalWindowHiddenCallback = onInternalWindowHidden ?? null
  win = new BrowserWindow({
    width: BUTTON_SIZE,
    height: BUTTON_SIZE,
    show: false,
    frame: false,
    transparent: !win7Compatibility,
    backgroundColor: win7Compatibility ? '#ffffff' : '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    focusable: false,
    acceptFirstMouse: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    // macOS 上使用 nonactivating panel：点击“译”按钮不应激活整个应用，
    // 否则系统会把同应用内可聚焦的可见设置页提升为 key window 带到最前。
    // 按钮本就 focusable:false + showInactive()，panel 只补齐“不激活应用”语义。
    ...(process.platform === 'darwin' ? { type: 'panel' } : {}),
    webPreferences: createWindowWebPreferences(preloadPath)
  })

  win.setAlwaysOnTop(true, 'pop-up-menu')
  win.setVisibleOnAllWorkspaces(true, ALL_WORKSPACES_VISIBILITY_OPTIONS)
  win.webContents.once('did-finish-load', () => {
    rendererReady = true
    if (pendingLanguagePicker) showSelectionLanguagePicker(pendingLanguagePicker.anchor, pendingLanguagePicker.targetLang)
    else if (pendingAnchor) showReadySelectionButton(pendingAnchor)
  })
  win.on('closed', () => {
    win = null
    rendererReady = false
    pendingAnchor = null
  })

  const created = win
  const load = process.env['ELECTRON_RENDERER_URL']
    ? created.loadURL(`${process.env['ELECTRON_RENDERER_URL']}/selection.html`)
    : created.loadFile(join(__dirname, '../renderer/selection.html'))
  void load?.catch((error) => {
    console.warn('[selection-button] 页面加载失败', error)
    if (!created.isDestroyed()) created.destroy()
  })

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  return win
}

/**
 * 在选中文字右上角附近显示“译”图标，并保证图标处于当前屏幕工作区内。
 * @param anchor 选区右上角的屏幕坐标。
 * @returns 无返回值。
 * @author zhenghq
 */
export function showSelectionButton(anchor: { x: number; y: number }): void {
  if (!win) selectionButtonFactory?.()
  if (!win) return
  pendingAnchor = anchor
  pendingLanguagePicker = null
  languagePickerVisible = false
  showReadySelectionButton(anchor)
}

/** 沿输入区边缘显示胶囊，未知边界时在整窗外降级；参数为锚点和语言，无返回值。@author zhenghq */
export function showSelectionLanguagePicker(anchor: InputPickerAnchor, targetLang: string): void {
  if (pendingLanguagePicker?.anchor !== anchor || pendingLanguagePicker.targetLang !== targetLang) {
    pendingLanguagePicker = { anchor, targetLang }
  }
  pendingAnchor = null
  if (!win) selectionButtonFactory?.()
  if (!win || !rendererReady) return
  pendingAnchor = null
  languagePickerVisible = true
  const display = screen.getDisplayNearestPoint(anchor)
  const area = display.workArea
  const preferredX = anchor.x
  const aboveY = anchor.y - LANGUAGE_PICKER_SIZE.height - EDGE_GAP
  const belowY = anchor.y + anchor.height + EDGE_GAP
  const belowFits = belowY + LANGUAGE_PICKER_SIZE.height <= area.y + area.height - EDGE_GAP
  const preferredY = anchor.placement === 'below'
    ? belowFits ? belowY : aboveY
    : aboveY >= area.y + EDGE_GAP ? aboveY : belowY
  const x = Math.max(area.x + EDGE_GAP, Math.min(preferredX, area.x + area.width - LANGUAGE_PICKER_SIZE.width - EDGE_GAP))
  const y = Math.max(area.y + EDGE_GAP, Math.min(preferredY, area.y + area.height - LANGUAGE_PICKER_SIZE.height - EDGE_GAP))
  win.setBounds({ x: Math.round(x), y: Math.round(y), ...LANGUAGE_PICKER_SIZE })
  win.webContents.send('selection:language-picker:show', targetLang)
  win.showInactive()
  win.setAlwaysOnTop(true, 'pop-up-menu')
  win.moveTop()
}

/** 更新目标语言浮层的状态；参数为轻量状态负载，无返回值。@author zhenghq */
export function updateSelectionLanguagePicker(payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }): void {
  if (!rendererReady && win) {
    const pending = pendingLanguagePicker
    win.webContents.once('did-finish-load', () => {
      if (pending && pending === pendingLanguagePicker) updateSelectionLanguagePicker(payload)
    })
    return
  }
  if (win && !win.isDestroyed()) win.webContents.send('selection:language-picker:update', payload)
}

/**
 * 保存选区按钮的创建参数；首次检测到有效选区时才启动渲染进程。
 * @param preloadPath 预加载脚本路径。
 * @param onInternalWindowHidden 图标隐藏后通知主进程的回调。
 * @returns 无返回值。
 * @author zhenghq
 */
export function configureSelectionButton(preloadPath: string, onInternalWindowHidden: () => void): void {
  selectionButtonFactory = () => createSelectionButton(preloadPath, onInternalWindowHidden)
}

/**
 * 隐藏选区旁的“译”图标。
 * @returns 无返回值。
 * @author zhenghq
 */
export function hideSelectionButton(): void {
  pendingAnchor = null
  pendingLanguagePicker = null
  languagePickerVisible = false
  const wasVisible = Boolean(win?.isVisible())
  logCandidateProbe('selection-button-hide', wasVisible)
  win?.hide()
  // 只有真实隐藏 panel 才续期：hideSelectionButton() 会在每次外部 mousedown
  // 被调用，按钮本就不可见时 win.hide() 是空操作，若也无条件续期，用户点击
  // Dock 的那次 mousedown 会把真实 Dock 激活一起吞掉。真实隐藏后系统可能把
  // 同应用内下一个可见窗口提升为 key window 并派发应用级 activate，续期必须
  // 紧随这次 hide()，才能覆盖该迟到 activate。
  if (wasVisible) notifyInternalWindowHidden()
}

/**
 * 返回选区旁“译”图标窗口当前是否可见。
 * @returns 图标窗口是否可见。
 * @author zhenghq
 */
export function isSelectionButtonVisible(): boolean {
  return Boolean(win?.isVisible())
}

/** 判断 IPC 是否来自选区按钮窗口；参数为发送方，返回是否可信。@author zhenghq */
export function isSelectionButtonWebContents(sender: Electron.WebContents): boolean {
  return Boolean(win && !win.isDestroyed() && win.webContents === sender)
}

/**
 * 判断指定屏幕坐标是否位于“译”图标窗口内部。
 * @param point 待判断的屏幕坐标。
 * @returns 坐标是否位于图标窗口内部。
 * @author zhenghq
 */
export function isPointInsideSelectionButton(point: { x: number; y: number }): boolean {
  if (!win?.isVisible()) return false
  const bounds = win.getBounds()
  return point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
}

/** 判断坐标是否位于目标语言选择器内；参数为屏幕坐标，返回命中状态。@author zhenghq */
export function isPointInsideSelectionLanguagePicker(point: { x: number; y: number }): boolean {
  if (!languagePickerVisible || !win?.isVisible()) return false
  const bounds = win.getBounds()
  return point.x >= bounds.x && point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y && point.y <= bounds.y + bounds.height
}

/** 返回目标语言选择器是否可见；无参数，返回可见状态。@author zhenghq */
export function isSelectionLanguagePickerVisible(): boolean {
  return languagePickerVisible && Boolean(win?.isVisible())
}

/** 打开原生语言或模型菜单，不要求窗口抢焦点；参数为选择回调及可选模型配置，无返回值。@author zhenghq */
export function openSelectionLanguageMenu(changeTarget: (targetLang: string) => void, settings?: Settings): void {
  if (!win || !languagePickerVisible || languageMenuOpen) return
  languageMenuOpen = true
  let selected: string | undefined
  let closed = false
  const items = settings ? [
    { code: 'auto', label: translateMain('popup.autoSelect'), enabled: true },
    ...getTranslationChannels(settings).map(({ id }) => ({ code: id,
      label: translationChannelLabel(id, settings, getMainMessageTranslator()), enabled: isTranslationChannelAvailable(id, settings) }))
  ] : [{ code: 'auto', label: translateMain('popup.autoBilingual'), enabled: true }, ...LANGUAGES.map(({ code }) => ({
    code, label: langLabel(code, getMainMessageTranslator()), enabled: true
  }))]
  Menu.buildFromTemplate(items.map(({ code, label, enabled }) => ({ label, enabled, click: () => {
    // 原生平台回调顺序不同；恢复输入焦点必须在关闭通知之后。
    if (closed) { if (languagePickerVisible) changeTarget(code) }
    else selected = code
  } })))
    .popup({ window: win, callback: () => {
      closed = true
      languageMenuOpen = false
      if (selected !== undefined && languagePickerVisible) changeTarget(selected)
    } })
}

/** 判断原生菜单是否正在消费点击；无参数，返回打开状态。@author zhenghq */
export function isSelectionLanguageMenuOpen(): boolean {
  return languageMenuOpen
}
