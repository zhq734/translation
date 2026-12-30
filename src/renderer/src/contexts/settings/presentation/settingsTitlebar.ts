/**
 * 设置页窗口标题栏职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { setupSettingsBrandEgg } from './settingsBrandEgg'
import { settingsBrandMark, settingsTitlebar, windowCloseButton, windowMaximizeButton, windowMinimizeButton } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'

/**
 * 根据窗口最大化状态更新标题栏图标、ARIA 名称和状态标记。
 * @param maximized 当前窗口是否已最大化。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderWindowMaximizedState(maximized: boolean): void {
  const ariaLabel = maximized ? t('common.restore') : t('common.maximize')
  windowMaximizeButton.ariaLabel = ariaLabel
  windowMaximizeButton.title = ariaLabel
  windowMaximizeButton.dataset.maximized = String(maximized)
  document.documentElement.dataset.maximized = String(maximized)
  windowMaximizeButton.innerHTML = maximized
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5h7v7H5z" /><path d="M3 11V3h8" /></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" /></svg>'
}

/**
 * 初始化设置窗口自绘标题栏按钮、拖动区域双击和最大化状态订阅。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeWindowTitlebar(): Promise<void> {
  setupSettingsBrandEgg(settingsBrandMark)
  windowMinimizeButton.addEventListener('click', () => window.api.windowMinimize())
  windowMaximizeButton.addEventListener('click', () => window.api.windowToggleMaximize())
  windowCloseButton.addEventListener('click', () => window.api.windowClose())
  settingsTitlebar.addEventListener('dblclick', (event) => {
    if ((event.target as HTMLElement).closest('.window-controls, #settings-brand-egg')) return
    window.api.windowToggleMaximize()
  })
  window.api.onWindowMaximizedChanged(renderWindowMaximizedState)
  renderWindowMaximizedState(await window.api.windowIsMaximized())
}

export { renderWindowMaximizedState, initializeWindowTitlebar }
