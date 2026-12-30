/** 标题栏窗口控制公共选项。 */
export interface WindowTitlebarOptions {
  /** 可拖动标题栏区域。 */
  titlebar: HTMLElement
  /** 最小化按钮。 */
  minimizeButton: HTMLButtonElement
  /** 最大化/还原按钮。 */
  maximizeButton: HTMLButtonElement
  /** 关闭按钮。 */
  closeButton: HTMLButtonElement
  /** 获取还原按钮文案，每次渲染时求值以响应界面语言切换。 */
  restoreLabel(): string
  /** 获取最大化按钮文案，每次渲染时求值以响应界面语言切换。 */
  maximizeLabel(): string
  /** 双击标题栏时忽略的控件选择器，默认只忽略窗口控制按钮。 */
  doubleClickIgnoreSelector?: string
  /** 是否同步 html 根元素的 data-maximized 状态。 */
  syncDocumentRoot?: boolean
}

/** 标题栏窗口控制句柄。 */
export interface WindowTitlebarController {
  /**
   * 根据窗口最大化状态更新按钮图标、无障碍文案和状态标记。
   * @param maximized 当前窗口是否已最大化。
   * @returns 无返回值。
   * @author zhenghq
   */
  renderMaximizedState(maximized: boolean): void
}

/**
 * 初始化自绘标题栏的窗口控制按钮、双击最大化和最大化状态订阅。
 * @param options 标题栏元素、按钮、文案与行为选项。
 * @returns 标题栏控制句柄，可在界面语言切换时重新渲染最大化状态。
 * @author zhenghq
 */
export async function initializeWindowTitlebarControls(
  options: WindowTitlebarOptions
): Promise<WindowTitlebarController> {
  /** 根据窗口最大化状态更新按钮图标、无障碍文案和状态标记。 */
  const renderMaximizedState = (maximized: boolean): void => {
    const ariaLabel = maximized ? options.restoreLabel() : options.maximizeLabel()
    options.maximizeButton.ariaLabel = ariaLabel
    options.maximizeButton.title = ariaLabel
    options.maximizeButton.dataset.maximized = String(maximized)
    if (options.syncDocumentRoot) document.documentElement.dataset.maximized = String(maximized)
    options.maximizeButton.innerHTML = maximized
      ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5h7v7H5z" /><path d="M3 11V3h8" /></svg>'
      : '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" /></svg>'
  }
  options.minimizeButton.addEventListener('click', () => window.api.windowMinimize())
  options.maximizeButton.addEventListener('click', () => window.api.windowToggleMaximize())
  options.closeButton.addEventListener('click', () => window.api.windowClose())
  options.titlebar.addEventListener('dblclick', (event) => {
    const ignoreSelector = options.doubleClickIgnoreSelector ?? '.window-controls'
    if ((event.target as HTMLElement).closest(ignoreSelector)) return
    window.api.windowToggleMaximize()
  })
  window.api.onWindowMaximizedChanged(renderMaximizedState)
  renderMaximizedState(await window.api.windowIsMaximized())
  return { renderMaximizedState }
}
