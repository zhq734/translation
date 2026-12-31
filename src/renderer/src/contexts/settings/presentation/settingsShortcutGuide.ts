/**
 * 设置页快捷动作引导职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { Settings } from '../../../../../shared/types'
import { renderSettings } from '../application/settingsLifecycle'
import { isSettingsTabId } from '../domain/settingsTabs'
import { hotkey, shortcutGuideConfirmButton, shortcutGuideEl, shortcutGuideOcrEditorKey, shortcutGuideQuickOcrKey, shortcutGuideSelectionKey } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'
import { activateSettingsTab } from './settingsTabsView'

/**
 * 将快捷键配置转换为快捷动作指南中显示的文本。
 * @param accelerator 用户配置的 Electron 快捷键。
 * @returns 去除首尾空白的快捷键；未配置时返回当前语言的“未设置”文案。
 * @author zhenghq
 */
function formatShortcutGuideHotkey(accelerator: string): string {
  return accelerator.trim() || t('settings.shortcutGuide.notSet')
}

/**
 * 按当前设置和界面语言同步快捷动作指南的快捷键及说明文案。
 * @param settings 当前完整设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderShortcutGuideHotkeys(settings: Settings): void {
  const selectionHotkey = formatShortcutGuideHotkey(settings.hotkey)
  const quickOcrHotkey = formatShortcutGuideHotkey(settings.ocrQuickHotkey)
  const ocrEditorHotkey = formatShortcutGuideHotkey(settings.ocrHotkey)

  shortcutGuideSelectionKey.textContent = selectionHotkey
  shortcutGuideQuickOcrKey.textContent = quickOcrHotkey
  shortcutGuideOcrEditorKey.textContent = ocrEditorHotkey

  const guideCopy: Array<[string, string, string]> = [
    ['settings.shortcutGuide.selection', 'shortcutGuideSelection', selectionHotkey],
    ['settings.shortcutGuide.quickOcr', 'shortcutGuideQuickOcr', quickOcrHotkey],
    ['settings.shortcutGuide.ocrEditor', 'shortcutGuideOcrEditor', ocrEditorHotkey]
  ]
  for (const [key, id, hotkey] of guideCopy) {
    const element = document.getElementById(id)
    if (element) element.textContent = t(key, { hotkey })
  }
}

/**
 * 展示快捷动作引导弹层。
 * @returns 无返回值。
 * @author zhenghq
 */
function showShortcutGuide(): void {
  shortcutGuideEl.hidden = false
  shortcutGuideConfirmButton.focus()
}

/**
 * 将快捷动作引导标记为已查看并关闭弹层。
 * @returns 关闭完成后的 Promise。
 * @author zhenghq
 */
async function dismissShortcutGuide(): Promise<void> {
  shortcutGuideEl.hidden = true
  try {
    renderSettings(await window.api.dismissShortcutGuide())
  } catch {
    // 保存失败时仍关闭本次弹层，避免阻断设置页操作；下次启动会再次展示。
  }
}

/**
 * 处理快捷动作引导弹层内的 Escape 关闭。
 * @param event 当前键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleShortcutGuideKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && !shortcutGuideEl.hidden) {
    event.preventDefault()
    void dismissShortcutGuide()
  }
}

/**
 * 从快捷动作指南跳转到对应功能的快捷键设置并聚焦录入框。
 * @param button 携带目标页签和输入框标识的指南按钮。
 * @returns 无返回值。
 * @author zhenghq
 */
function openShortcutGuideTarget(button: HTMLButtonElement): void {
  const tabId = button.dataset.settingsTab ?? null
  const focusId = button.dataset.settingsFocus ?? null
  if (!isSettingsTabId(tabId) || !focusId) return

  shortcutGuideEl.hidden = true
  activateSettingsTab(tabId, false, 'push')
  requestAnimationFrame(() => {
    const target = document.getElementById(focusId)
    if (!(target instanceof HTMLInputElement)) return
    target.scrollIntoView({ block: 'center', behavior: 'smooth' })
    target.focus({ preventScroll: true })
  })
}

export { formatShortcutGuideHotkey, renderShortcutGuideHotkeys, showShortcutGuide, dismissShortcutGuide, handleShortcutGuideKeydown, openShortcutGuideTarget }
