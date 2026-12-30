/**
 * 设置页窗口标题栏职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { initializeWindowTitlebarControls, type WindowTitlebarController } from '../../core/infrastructure/windowTitlebar'
import { setupSettingsBrandEgg } from './settingsBrandEgg'
import { settingsBrandMark, settingsTitlebar, windowCloseButton, windowMaximizeButton, windowMinimizeButton } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'

let titlebarController: WindowTitlebarController | null = null

/**
 * 根据窗口最大化状态更新标题栏图标、ARIA 名称和状态标记。
 * @param maximized 当前窗口是否已最大化。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderWindowMaximizedState(maximized: boolean): void {
  titlebarController?.renderMaximizedState(maximized)
}

/**
 * 初始化设置窗口自绘标题栏按钮、拖动区域双击和最大化状态订阅。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeWindowTitlebar(): Promise<void> {
  setupSettingsBrandEgg(settingsBrandMark)
  titlebarController = await initializeWindowTitlebarControls({
    titlebar: settingsTitlebar,
    minimizeButton: windowMinimizeButton,
    maximizeButton: windowMaximizeButton,
    closeButton: windowCloseButton,
    restoreLabel: () => t('common.restore'),
    maximizeLabel: () => t('common.maximize'),
    doubleClickIgnoreSelector: '.window-controls, #settings-brand-egg',
    syncDocumentRoot: true
  })
}

export { renderWindowMaximizedState, initializeWindowTitlebar }
