/**
 * 设置页标签页交互职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { SettingsTabHistoryMode, SettingsTabId } from '../domain/settingsTabs'
import { SETTINGS_TAB_IDS, isSettingsTabId, readSettingsTabFromHash, readStoredSettingsTab, settingsGroupScrollPositions, settingsTabButtons, settingsTabPanels, storeSettingsTab, syncSettingsTabToHistory } from '../domain/settingsTabs'
import { languageConstellation } from './settingsUpdate'

/**
 * 激活指定设置页 Tab，并同步按钮、面板、缓存及 URL 状态。
 * @param tabId 需要激活的 Tab 标识。
 * @param focusTab 是否将键盘焦点移动到激活的 Tab。
 * @param historyMode 历史记录更新方式。
 * @returns 无返回值。
 * @author zhenghq
 */
function activateSettingsTab(
  tabId: SettingsTabId,
  focusTab: boolean,
  historyMode: SettingsTabHistoryMode
): void {
  if (tabId !== 'about') languageConstellation.cancel()
  const activePanel = settingsTabPanels.find((panel) => !panel.hidden)
  const activeTabId = activePanel?.dataset.tabPanel as SettingsTabId | undefined
  if (activeTabId && activePanel) settingsGroupScrollPositions.set(activeTabId, activePanel.scrollTop)

  let activeButton: HTMLButtonElement | undefined
  for (const button of settingsTabButtons) {
    const active = button.dataset.tab === tabId
    button.ariaSelected = String(active)
    button.tabIndex = active ? 0 : -1
    if (active) activeButton = button
  }

  for (const panel of settingsTabPanels) {
    panel.hidden = panel.dataset.tabPanel !== tabId
  }

  storeSettingsTab(tabId)
  syncSettingsTabToHistory(tabId, historyMode)
  const nextPanel = settingsTabPanels.find((panel) => panel.dataset.tabPanel === tabId)
  if (nextPanel) {
    requestAnimationFrame(() => {
      nextPanel.scrollTop = settingsGroupScrollPositions.get(tabId) ?? 0
    })
  }
  if (focusTab) activeButton?.focus()
}

/**
 * 处理设置页 Tab 点击切换。
 * @param event 鼠标点击事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleSettingsTabClick(event: MouseEvent): void {
  const tabId = (event.currentTarget as HTMLButtonElement).dataset.tab ?? null
  if (!isSettingsTabId(tabId)) return
  activateSettingsTab(tabId, false, 'push')
}

/**
 * 处理设置页 Tab 的方向键、Home 和 End 键盘导航。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleSettingsTabKeydown(event: KeyboardEvent): void {
  const currentTabId = (event.currentTarget as HTMLButtonElement).dataset.tab ?? null
  if (!isSettingsTabId(currentTabId)) return

  const currentIndex = SETTINGS_TAB_IDS.indexOf(currentTabId)
  let nextIndex: number | null = null
  if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') {
    nextIndex = (currentIndex - 1 + SETTINGS_TAB_IDS.length) % SETTINGS_TAB_IDS.length
  } else if (event.key === 'ArrowDown' || event.key === 'ArrowRight') {
    nextIndex = (currentIndex + 1) % SETTINGS_TAB_IDS.length
  } else if (event.key === 'Home') {
    nextIndex = 0
  } else if (event.key === 'End') {
    nextIndex = SETTINGS_TAB_IDS.length - 1
  }

  if (nextIndex === null) return
  event.preventDefault()
  activateSettingsTab(SETTINGS_TAB_IDS[nextIndex], true, 'push')
}

/**
 * 初始化设置页 Tab、状态恢复和浏览器历史导航监听。
 * @returns 无返回值。
 * @author zhenghq
 */
function initializeSettingsTabs(): void {
  const initialTab = readSettingsTabFromHash() ?? readStoredSettingsTab() ?? 'general'
  activateSettingsTab(initialTab, false, 'replace')

  for (const button of settingsTabButtons) {
    button.addEventListener('click', handleSettingsTabClick)
    button.addEventListener('keydown', handleSettingsTabKeydown)
  }

  window.addEventListener('hashchange', () => {
    activateSettingsTab(readSettingsTabFromHash() ?? 'general', false, 'none')
  })
  window.addEventListener('popstate', () => {
    activateSettingsTab(readSettingsTabFromHash() ?? 'general', false, 'none')
  })
}

export { activateSettingsTab, handleSettingsTabClick, handleSettingsTabKeydown, initializeSettingsTabs }
