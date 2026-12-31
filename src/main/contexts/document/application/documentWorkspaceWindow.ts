import { BrowserWindow, screen, session, type Rectangle } from 'electron'
import { handBackFrontmostThen, rememberFrontmostAppIfInactiveAsync } from '../../../macForeground'
import {
  getDocumentPlatformCapability,
  getDocumentPlatformUnsupportedMessageKey,
  type DocumentPlatformCapability
} from '../../../../shared/contexts/document/domain/documentPlatformCapability'
import { translateMain } from '../../core/application/messages'
import {
  resolveRestoredDocumentWindowBounds,
  type DocumentWindowBounds,
  type DocumentWindowDisplay
} from '../../../../shared/contexts/document/domain/documentWindowBounds'
import { createWindowWebPreferences } from '../../core/application/windowWebPreferences'

/** 文档工作台窗口管理器依赖。 */
export interface DocumentWorkspaceManagerOptions {
  /** App preload 文件路径，仅注入本地文档工作台窗口。 */
  preloadPath: string
  /** 加载本地 Renderer 页面的函数。 */
  loadRenderer(window: BrowserWindow, html: string): void
  /** 查询当前平台是否允许启用文档翻译。 */
  getDocumentPlatformCapability?(): DocumentPlatformCapability
  /** 文档窗口打开或关闭时通知主进程刷新 Dock 状态。 */
  onWindowStateChanged?(open: boolean): void
  /** 文档窗口失去焦点、隐藏或关闭时通知主进程解除弹窗保护。 */
  onInternalWindowFocusLost?(): void
  /** 判断当前是否存在可见设置页；存在时关闭文档窗口不得触发应用级隐藏。 */
  hasVisibleSettingsWindow?(): boolean
  /** 通过统一窗口级入口把文档窗口置前。 */
  bringToFrontToOwnWindow?(window: BrowserWindow): void
  /** 读取上次保存的文档窗口边界。 */
  loadBounds?(): Rectangle | null
  /** 保存文档窗口边界；调用方负责持久化到本地配置。 */
  saveBounds?(bounds: Rectangle): void
}

/** 文档工作台默认尺寸，保持与网页阅读器一致的工作区比例。 */
const DOCUMENT_WINDOW_WIDTH = 1180
const DOCUMENT_WINDOW_HEIGHT = 780

/** 文档工作台最小尺寸，低于该尺寸时由 Renderer 切换为上下布局。 */
const DOCUMENT_WINDOW_MIN_WIDTH = 900
const DOCUMENT_WINDOW_MIN_HEIGHT = 620

/** 窗口移动或缩放后延迟持久化的时长，避免拖动过程中频繁写入配置。 */
const DOCUMENT_WINDOW_BOUNDS_SAVE_DELAY_MS = 300

/** HTML 预览 guest 使用的固定隔离分区。 */
const DOCUMENT_HTML_PREVIEW_PARTITION = 'document-html-preview'

/** HTML 预览仅允许加载内存 Blob，不允许文件、HTTP 或其他协议。 */
const DOCUMENT_HTML_PREVIEW_URL = /^blob:/iu

/**
 * 判断 webview 导航目标是否属于受控 HTML 预览。
 * @param url 待检查的导航 URL。
 * @returns 允许加载时返回 true。
 * @author zhenghq
 */
function isAllowedDocumentHtmlPreviewUrl(url: string): boolean {
  return DOCUMENT_HTML_PREVIEW_URL.test(url)
}

/**
 * 管理独立文档翻译工作台窗口的生命周期。
 * 该窗口是普通可交互窗口，显式打开时复用并聚焦，关闭时按 macOS 前台交还约定收尾。
 * @author zhenghq
 */
export class DocumentWorkspaceManager {
  private readonly options: DocumentWorkspaceManagerOptions
  private window: BrowserWindow | null = null
  private closingWindow = false
  private allowWindowClose = false
  private boundsSaveTimer: NodeJS.Timeout | null = null
  /**
   * 文档窗口是否因外部划词被暂时隐藏。
   *
   * macOS 的普通 BrowserWindow 即使失焦，仍可能在翻译弹窗显隐或复制前交还
   * key window 时被重新选为 key window。隐藏窗口可直接移除该候选，但迟到的
   * show() 仍可能把它重新带回屏幕，因此必须保留状态直到显式入口恢复。
   */
  private hiddenForSelection = false

  /**
   * 创建文档工作台窗口管理器。
   * @param options 窗口依赖与生命周期回调。
   * @author zhenghq
   */
  constructor(options: DocumentWorkspaceManagerOptions) {
    this.options = options
  }

  /**
   * 打开或聚焦文档工作台；已有窗口时只复用，不创建重复实例。
   * @param options.bringToFront 是否通过统一窗口级入口置前。
   * @returns 打开完成后的 Promise。
   * @author zhenghq
   */
  async open(options: { bringToFront?: boolean } = {}): Promise<void> {
    const capability = this.getDocumentPlatformCapability()
    if (!capability.supported) {
      const messageKey = getDocumentPlatformUnsupportedMessageKey(capability)
      throw new Error(messageKey ? translateMain(messageKey) : translateMain('document.error.unsupportedPlatform'))
    }
    if (this.closingWindow) return
    // open() 是所有新建、复用与显式置前路径的共同入口。外部划词可能暂时隐藏
    // 已有窗口，任何后续 open() 都代表用户意图重新打开，必须先解除 show 抑制。
    this.resumeAfterExternalSelection()
    await rememberFrontmostAppIfInactiveAsync()
    await this.ensureWindow()
    const window = this.window
    if (!window || window.isDestroyed()) return
    if (options.bringToFront && this.options.bringToFrontToOwnWindow) {
      this.options.bringToFrontToOwnWindow(window)
    } else {
      window.show()
      window.focus()
    }
  }

  /**
   * 判断指定窗口是否为当前有效的文档工作台窗口。
   * @param window 待校验窗口。
   * @returns 属于当前有效文档窗口时返回 true。
   * @author zhenghq
   */
  ownsWindow(window: BrowserWindow): boolean {
    return this.window === window && !window.isDestroyed()
  }

  /**
   * 读取当前文档窗口；窗口尚未创建或已销毁时返回 null。
   * @returns 当前有效的 BrowserWindow 或 null。
   * @author zhenghq
   */
  getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }

  /**
   * 向当前文档窗口发送受控事件；窗口不可用时静默返回 false。
   * @param channel 受控 IPC 通道名称。
   * @param payload 可结构化克隆的事件负载。
   * @returns 是否成功发送。
   * @author zhenghq
   */
  send(channel: string, payload: unknown): boolean {
    const window = this.getWindow()
    if (!window || window.webContents.isDestroyed()) return false
    window.webContents.send(channel, payload)
    return true
  }

  /**
   * 激活仍然存在的文档窗口，供内部 activate 回调复用。
   * @returns 已成功激活时返回 true；窗口不存在或已销毁时返回 false。
   * @author zhenghq
   */
  focusExistingWindow(): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    this.resumeAfterExternalSelection()
    if (this.window.isMinimized()) this.window.restore()
    if (this.window.isVisible() && !this.window.isMinimized()) return true
    this.window.show()
    this.window.focus()
    return true
  }

  /**
   * 通过显式用户入口打开或聚焦文档窗口。
   * @returns 窗口存在并已尝试置前时返回 true；窗口不存在或已销毁时返回 false。
   * @author zhenghq
   */
  focusOrOpenExistingWindow(): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    this.resumeAfterExternalSelection()
    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    this.window.focus()
    return true
  }

  /**
   * 更新文档工作台窗口标题，供界面语言切换时同步系统标题。
   * @param title 新的窗口标题。
   * @returns 无返回值。
   * @author zhenghq
   */
  setTitle(title: string): void {
    if (!this.window || this.window.isDestroyed()) return
    this.window.setTitle(title)
  }

  /**
   * 返回文档窗口当前可见的屏幕区域，供划词监听排除应用内鼠标操作。
   * @returns 窗口可见时返回其屏幕区域，不可见或已销毁时返回 null。
   * @author zhenghq
   */
  getVisibleBounds(): Rectangle | null {
    if (!this.window || this.window.isDestroyed() || !this.window.isVisible()) return null
    return this.window.getBounds()
  }

  /**
   * 返回文档窗口当前是否持有焦点，供划词监听区分前台与后台窗口。
   * @returns 窗口存在且持有焦点时返回 true。
   * @author zhenghq
   */
  isWindowFocused(): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    return this.window.isFocused()
  }

  /**
   * 外部划词开始时暂时隐藏后台文档工作台，移除 macOS 重选 key window 的竞态源。
   *
   * 仅在 macOS 执行，且只隐藏可见、未聚焦、未最小化的后台窗口。用户正在使用
   * 的文档窗口不能被划词流程隐藏；同一窗口重复调用保持幂等。
   * @param platform 当前运行平台。
   * @returns 本次是否实际接管并隐藏了文档窗口。
   * @author zhenghq
   */
  suspendForExternalSelection(platform: NodeJS.Platform): boolean {
    if (platform !== 'darwin') return false
    const window = this.window
    if (!window || window.isDestroyed()) return false
    if (!window.isVisible() || window.isFocused() || window.isMinimized()) return false
    // 先登记再隐藏：窗口 show/closed 生命周期会读取该状态，顺序反转会留下
    // “已经隐藏但仍未标记”的事件时序窗口。
    this.hiddenForSelection = true
    window.hide()
    return true
  }

  /**
   * 解除外部划词对文档工作台的临时隐藏状态。
   *
   * 只由用户显式打开文档工作台的入口调用。这里不主动 show()，具体显示仍由
   * open()/focusOrOpenExistingWindow() 统一完成，避免异步入口重复显示。
   * @returns 无返回值。
   * @author zhenghq
   */
  resumeAfterExternalSelection(): void {
    this.hiddenForSelection = false
  }

  /**
   * 恢复因划词隐藏的窗口，仅显示不抢焦点。
   * @param platform 当前运行平台。
   * @returns 实际恢复时返回 true。
   * @author zhenghq
   */
  restoreAfterExternalSelection(platform: NodeJS.Platform): boolean {
    if (platform !== 'darwin') return false
    const window = this.window
    if (!window || window.isDestroyed() || !this.hiddenForSelection) return false
    this.hiddenForSelection = false
    if (window.isMinimized()) window.restore()
    if (!window.isVisible()) window.show()
    return true
  }

  /**
   * 关闭文档窗口，并在必要时先交还 macOS 前台。
   * @returns 无返回值。
   * @author zhenghq
   */
  close(): void {
    const window = this.window
    if (!window || window.isDestroyed()) return
    this.flushBounds()
    if (this.closingWindow) return
    this.closingWindow = true
    if (this.options.hasVisibleSettingsWindow?.()) {
      this.closingWindow = false
      this.allowWindowClose = true
      window.close()
      return
    }
    handBackFrontmostThen(window, () => {
      this.closingWindow = false
      if (window.isDestroyed()) return
      this.allowWindowClose = true
      window.close()
    })
  }

  /**
   * 应用退出时立即销毁文档窗口，不再交还前台。
   * @returns 无返回值。
   * @author zhenghq
   */
  dispose(): void {
    const window = this.window
    this.flushBounds()
    this.clearBoundsSaveTimer()
    if (!window || window.isDestroyed()) return
    this.allowWindowClose = true
    this.closingWindow = false
    window.destroy()
  }

  /**
   * 查询文档平台能力，缺省时读取当前运行时。
   * @returns 平台能力结果。
   * @author zhenghq
   */
  getDocumentPlatformCapability(): DocumentPlatformCapability {
    return this.options.getDocumentPlatformCapability?.() ?? getDocumentPlatformCapability()
  }

  /**
   * 创建文档工作台窗口并绑定生命周期。
   * @returns 无返回值。
   * @author zhenghq
   */
  private async ensureWindow(): Promise<void> {
    if (this.window && !this.window.isDestroyed()) return
    const bounds = this.resolveInitialBounds()
    const window = new BrowserWindow({
      ...bounds,
      minWidth: DOCUMENT_WINDOW_MIN_WIDTH,
      minHeight: DOCUMENT_WINDOW_MIN_HEIGHT,
      title: translateMain('document.windowTitle'),
      frame: false,
      resizable: true,
      maximizable: true,
      fullscreenable: false,
      webPreferences: createWindowWebPreferences(this.options.preloadPath, {
        sandbox: true,
        extra: { webviewTag: true }
      })
    })
    this.window = window
    this.allowWindowClose = false
    this.closingWindow = false
    this.options.onWindowStateChanged?.(true)
    window.on('close', (event) => {
      if (this.allowWindowClose) return
      event.preventDefault()
      this.close()
    })
    window.on('blur', () => this.options.onInternalWindowFocusLost?.())
    window.on('show', () => {
      // 外部划词期间 app.hide() → app.show() 或迟到 activate 可能让已隐藏的
      // 普通窗口再次显示；入口处只 hide() 一次无法覆盖这些路径，必须持续拦截。
      if (!this.hiddenForSelection || window.isDestroyed()) return
      window.hide()
    })
    window.on('move', () => this.scheduleBoundsSave())
    window.on('resize', () => this.scheduleBoundsSave())
    // HTML 原文只在固定分区的隔离 guest 中加载净化 Blob，并移除任何继承的 preload 与 Node 能力。
    window.webContents.on('will-attach-webview', (event, webPreferences, params) => {
      delete webPreferences.preload
      webPreferences.nodeIntegration = false
      webPreferences.nodeIntegrationInSubFrames = false
      webPreferences.contextIsolation = true
      webPreferences.sandbox = true
      webPreferences.webSecurity = true
      webPreferences.webviewTag = false
      webPreferences.partition = DOCUMENT_HTML_PREVIEW_PARTITION
      if (!isAllowedDocumentHtmlPreviewUrl(params.src ?? '')) event.preventDefault()
    })
    // 净化后的 HTML 仍禁止新窗口、任意导航与权限请求，形成第二道边界。
    window.webContents.on('did-attach-webview', (_event, contents) => {
      contents.setWindowOpenHandler(() => ({ action: 'deny' }))
      contents.on('will-navigate', (event, url) => {
        if (!isAllowedDocumentHtmlPreviewUrl(url)) event.preventDefault()
      })
      contents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
        callback(false)
      })
      contents.session.setPermissionCheckHandler(() => false)
      contents.session.webRequest.onBeforeRequest((details, callback) => {
        const protocol = details.url.split(':', 1)[0]?.toLowerCase()
        if (protocol !== 'blob' && protocol !== 'data') callback({ cancel: true })
        else callback({})
      })
    })
    window.on('closed', () => {
      this.hiddenForSelection = false
      this.options.onInternalWindowFocusLost?.()
      this.clearBoundsSaveTimer()
      if (this.window !== window) return
      this.window = null
      this.allowWindowClose = false
      this.closingWindow = false
      this.options.onWindowStateChanged?.(false)
    })
    this.options.loadRenderer(window, 'document.html')
  }

  /**
   * 解析文档窗口初始边界；无历史值时使用默认尺寸并由系统居中。
   * @returns 可直接传入 BrowserWindow 的边界。
   * @author zhenghq
   */
  private resolveInitialBounds(): Rectangle {
    const fallback = {
      width: DOCUMENT_WINDOW_WIDTH,
      height: DOCUMENT_WINDOW_HEIGHT
    }
    const saved = this.options.loadBounds?.() ?? null
    const displays: DocumentWindowDisplay[] = screen.getAllDisplays().map((display) => ({
      workArea: display.workArea
    }))
    return resolveRestoredDocumentWindowBounds(
      saved,
      displays,
      { width: DOCUMENT_WINDOW_MIN_WIDTH, height: DOCUMENT_WINDOW_MIN_HEIGHT },
      fallback
    ) as DocumentWindowBounds
  }

  /**
   * 安排一次防抖窗口边界保存。
   * @returns 无返回值。
   * @author zhenghq
   */
  private scheduleBoundsSave(): void {
    if (!this.options.saveBounds) return
    this.clearBoundsSaveTimer()
    this.boundsSaveTimer = setTimeout(() => {
      this.boundsSaveTimer = null
      this.flushBounds()
    }, DOCUMENT_WINDOW_BOUNDS_SAVE_DELAY_MS)
  }

  /**
   * 立即保存当前窗口边界；窗口已销毁或未配置保存回调时跳过。
   * @returns 无返回值。
   * @author zhenghq
   */
  private flushBounds(): void {
    const window = this.window
    if (!window || window.isDestroyed() || !this.options.saveBounds) return
    this.options.saveBounds(window.getBounds())
  }

  /**
   * 清理尚未触发的边界保存定时器。
   * @returns 无返回值。
   * @author zhenghq
   */
  private clearBoundsSaveTimer(): void {
    if (!this.boundsSaveTimer) return
    clearTimeout(this.boundsSaveTimer)
    this.boundsSaveTimer = null
  }
}
