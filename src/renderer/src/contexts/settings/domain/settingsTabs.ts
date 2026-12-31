/**
 * 设置页标签页领域模型职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */


type SettingsTabId = 'general' | 'ai' | 'ocr' | 'translation-services' | 'subtitle' | 'advanced' | 'logs' | 'about'

type SettingsTabHistoryMode = 'none' | 'replace' | 'push'

const SETTINGS_TAB_IDS: SettingsTabId[] = [
  'general',
  'ai',
  'ocr',
  'translation-services',
  'subtitle',
  'advanced',
  'logs',
  'about'
]

const LEGACY_SETTINGS_TAB_MAP: Record<string, SettingsTabId> = {
  'bili-index': 'translation-services',
  dingtalk: 'translation-services',
  microsoft: 'translation-services',
  deeplx: 'translation-services'
}

const SETTINGS_TAB_STORAGE_KEY = 'selection-translator.settings.active-tab'

const settingsGroupScrollPositions = new Map<SettingsTabId, number>()

const settingsTabButtons = [
  ...document.querySelectorAll<HTMLButtonElement>('[role="tab"]')
]

const settingsTabPanels = [
  ...document.querySelectorAll<HTMLElement>('[role="tabpanel"]')
]

/**
 * 判断字符串是否为受支持的设置页 Tab 标识。
 * @param value 待校验的 Tab 标识。
 * @returns 是合法 Tab 标识时返回 true。
 * @author zhenghq
 */
function isSettingsTabId(value: string | null): value is SettingsTabId {
  return value !== null && SETTINGS_TAB_IDS.some((tabId) => tabId === value)
}

/**
 * 从当前 URL 查询参数读取设置页 Tab。
 * @returns 查询参数中的合法 Tab；不存在或不合法时返回 null。
 * @author zhenghq
 */
function readSettingsTabFromHash(): SettingsTabId | null {
  const rawTabId = window.location.hash.replace(/^#/u, '').trim().toLowerCase()
  const tabId = LEGACY_SETTINGS_TAB_MAP[rawTabId] ?? rawTabId
  return isSettingsTabId(tabId) ? tabId : null
}

/**
 * 从本地缓存读取上次打开的设置页 Tab。
 * @returns 缓存中的合法 Tab；缓存不可用或内容不合法时返回 null。
 * @author zhenghq
 */
function readStoredSettingsTab(): SettingsTabId | null {
  try {
    const tabId = window.localStorage.getItem(SETTINGS_TAB_STORAGE_KEY)
    return isSettingsTabId(tabId) ? tabId : null
  } catch {
    return null
  }
}

/**
 * 将当前设置页 Tab 写入本地缓存。
 * @param tabId 当前激活的 Tab 标识。
 * @returns 无返回值。
 * @author zhenghq
 */
function storeSettingsTab(tabId: SettingsTabId): void {
  try {
    window.localStorage.setItem(SETTINGS_TAB_STORAGE_KEY, tabId)
  } catch {
    // 本地缓存不可用时仍允许用户正常切换 Tab。
  }
}

/**
 * 将当前设置页 Tab 同步到 URL hash，以支持前进后退恢复页面状态。
 * @param tabId 当前激活的 Tab 标识。
 * @param historyMode 历史记录更新方式。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncSettingsTabToHistory(
  tabId: SettingsTabId,
  historyMode: SettingsTabHistoryMode
): void {
  if (historyMode === 'none') return

  try {
    const url = new URL(window.location.href)
    url.hash = tabId
    if (historyMode === 'push') {
      window.history.pushState({ settingsTab: tabId }, '', url)
      return
    }
    window.history.replaceState({ settingsTab: tabId }, '', url)
  } catch {
    // 某些文件协议环境不支持 History API 时保持 Tab 切换可用。
  }
}

export { SETTINGS_TAB_IDS, LEGACY_SETTINGS_TAB_MAP, SETTINGS_TAB_STORAGE_KEY, settingsGroupScrollPositions, settingsTabButtons, settingsTabPanels, isSettingsTabId, readSettingsTabFromHash, readStoredSettingsTab, storeSettingsTab, syncSettingsTabToHistory }
export type { SettingsTabId, SettingsTabHistoryMode }
