import type { ComponentId, ComponentStatus } from '../../shared/optionalComponents'
import type { PortableRuntimeInfo } from '../../shared/portable'
import { LANGUAGES } from '../../shared/langs'
import { isCopyShortcut } from '../../shared/copyShortcutBehavior'
import { formatKeyboardAccelerator } from '../../shared/keyboardAccelerator'
import { formatUpdateProgressTextForLocale } from '../../shared/updateProgressFormat'
import { nextDiagnosticsExpandedState } from '../../shared/diagnosticsPanelState'
import type {
  AiCheckStatus,
  AiModelListResult,
  AiProtocol,
  AiTranslationModel,
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  MicrosoftCheckStatus,
  OcrEnginePreference,
  OcrStatus,
  Settings,
  SpeechProvider,
  TriggerMode,
  MacOSQuarantineResult,
  GlobalShortcutId,
  GlobalShortcutRegistrationState,
  DocumentPlatformCapability,
  UpdateStatus,
  RealtimeSubtitleAudioSource,
  RealtimeSubtitleDisplayMode,
  RealtimeSubtitleSnapshot
} from '../../shared/types'
import { startThemeRuntime } from './theme'
import { startLocaleRuntime } from './locale'
import { setupSettingsBrandEgg } from './settingsBrandEgg'
import { createSettingsLanguageConstellation } from './settingsLanguageConstellation'
import { localizedLanguages } from '../../shared/langs'
import type { ThemeMode, ThemePreset } from '../../shared/types'
import type { Locale, UiLocale } from '../../shared/i18n/locale'
import type { DocumentGlossary, DocumentGlossaryEntry } from '../../shared/documentTranslation'
import { normalizeAiTranslationModels, normalizeDocumentGlossary } from '../../shared/settingsDefaults'
import { getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel } from '../../shared/translationProviders'

startThemeRuntime(window.api)
const localeRuntime = startLocaleRuntime(window.api)

/**
 * 使用当前界面语言翻译词条。
 * @param key 语义化词条 key。
 * @param params 可选插值参数。
 * @returns 当前语言下的词条文本。
 * @author zhenghq
 */
function t(key: string, params?: Record<string, string | number>): string {
  return localeRuntime.translator.t(key, params)
}

const targetLang = document.getElementById('target-lang') as HTMLSelectElement
const uiLocale = document.getElementById('ui-locale') as HTMLSelectElement
const themeMode = document.getElementById('theme-mode') as HTMLSelectElement
const themePresetCards = [...document.querySelectorAll<HTMLButtonElement>('[data-theme-preset]')]
const sourceLang = document.getElementById('source-lang') as HTMLSelectElement
const triggerMode = document.getElementById('trigger-mode') as HTMLSelectElement
const tripleSpaceTranslationEnabled = document.getElementById('triple-space-translation-enabled') as HTMLSelectElement
const triggerHint = document.getElementById('trigger-hint') as HTMLElement
const autoShowSelectionButton = document.getElementById('auto-show-selection-button') as HTMLInputElement
const doubleClickSelectionButtonEnabled = document.getElementById('double-click-selection-button-enabled') as HTMLInputElement
const hotkey = document.getElementById('hotkey') as HTMLInputElement
const manualTranslationHotkey = document.getElementById('manual-translation-hotkey') as HTMLInputElement
const manualTranslationHotkeyClear = document.getElementById('manual-translation-hotkey-clear') as HTMLButtonElement
const webReaderHotkey = document.getElementById('web-reader-hotkey') as HTMLInputElement
const webReaderHotkeyClear = document.getElementById('web-reader-hotkey-clear') as HTMLButtonElement
const documentTranslationHotkey = document.getElementById('document-translation-hotkey') as HTMLInputElement
const documentTranslationHotkeyClear = document.getElementById('document-translation-hotkey-clear') as HTMLButtonElement
const documentTranslationEnabled = document.getElementById('document-translation-enabled') as HTMLInputElement
const documentTranslationMaxFileMb = document.getElementById('document-translation-max-file-mb') as HTMLInputElement
const documentTranslationMaxPages = document.getElementById('document-translation-max-pages') as HTMLInputElement
const documentTranslationMaxOcrImages = document.getElementById('document-translation-max-ocr-images') as HTMLInputElement
const documentTranslationCacheMaxMb = document.getElementById('document-translation-cache-max-mb') as HTMLInputElement
const documentTranslationCacheMaxAgeDays = document.getElementById('document-translation-cache-max-age-days') as HTMLInputElement
const documentGlossarySourceLang = document.getElementById('document-glossary-source-lang') as HTMLInputElement
const documentGlossaryTargetLang = document.getElementById('document-glossary-target-lang') as HTMLInputElement
const documentGlossaryTextarea = document.getElementById('document-glossary-textarea') as HTMLTextAreaElement
const documentGlossaryImport = document.getElementById('document-glossary-import') as HTMLButtonElement
const documentGlossaryFile = document.getElementById('document-glossary-file') as HTMLInputElement
const documentGlossaryStatus = document.getElementById('document-glossary-status') as HTMLElement
const clearDocumentTranslationCacheButton = document.getElementById('clear-document-translation-cache') as HTMLButtonElement
const realtimeSubtitleAudioSource = document.getElementById('realtime-subtitle-audio-source') as HTMLSelectElement
const realtimeSubtitleAsrProvider = document.getElementById('realtime-subtitle-asr-provider') as HTMLSelectElement
const realtimeSubtitleDeepgramSettings = document.getElementById('realtime-subtitle-deepgram-settings') as HTMLElement
const realtimeSubtitleDeepgramApiKey = document.getElementById('realtime-subtitle-deepgram-api-key') as HTMLInputElement
const realtimeSubtitleDeepgramSave = document.getElementById('realtime-subtitle-deepgram-save') as HTMLButtonElement
const realtimeSubtitleDeepgramClear = document.getElementById('realtime-subtitle-deepgram-clear') as HTMLButtonElement
const realtimeSubtitleDeepgramStatus = document.getElementById('realtime-subtitle-deepgram-status') as HTMLElement
const realtimeSubtitleWhisperSettings = document.getElementById('realtime-subtitle-whisper-settings') as HTMLElement
const realtimeSubtitleWhisperBaseUrl = document.getElementById('realtime-subtitle-whisper-base-url') as HTMLInputElement
const realtimeSubtitleWhisperModel = document.getElementById('realtime-subtitle-whisper-model') as HTMLInputElement
const realtimeSubtitleWhisperApiKey = document.getElementById('realtime-subtitle-whisper-api-key') as HTMLInputElement
const realtimeSubtitleWhisperSave = document.getElementById('realtime-subtitle-whisper-save') as HTMLButtonElement
const realtimeSubtitleWhisperClear = document.getElementById('realtime-subtitle-whisper-clear') as HTMLButtonElement
const realtimeSubtitleWhisperStatus = document.getElementById('realtime-subtitle-whisper-status') as HTMLElement
const realtimeSubtitleWebSocketSettings = document.getElementById('realtime-subtitle-websocket-settings') as HTMLElement
const realtimeSubtitleWebSocketUrl = document.getElementById('realtime-subtitle-websocket-url') as HTMLInputElement
const realtimeSubtitleDashScopeSettings = document.getElementById('realtime-subtitle-dashscope-settings') as HTMLElement
const realtimeSubtitleDashScopeUrl = document.getElementById('realtime-subtitle-dashscope-url') as HTMLInputElement
const realtimeSubtitleDashScopeModel = document.getElementById('realtime-subtitle-dashscope-model') as HTMLInputElement
const realtimeSubtitleDashScopeApiKey = document.getElementById('realtime-subtitle-dashscope-api-key') as HTMLInputElement
const realtimeSubtitleDashScopeSave = document.getElementById('realtime-subtitle-dashscope-save') as HTMLButtonElement
const realtimeSubtitleDashScopeClear = document.getElementById('realtime-subtitle-dashscope-clear') as HTMLButtonElement
const realtimeSubtitleDashScopeStatus = document.getElementById('realtime-subtitle-dashscope-status') as HTMLElement
const realtimeSubtitleOpenAIRealtimeSettings = document.getElementById('realtime-subtitle-openai-realtime-settings') as HTMLElement
const realtimeSubtitleOpenAIRealtimeUrl = document.getElementById('realtime-subtitle-openai-realtime-url') as HTMLInputElement
const realtimeSubtitleOpenAIRealtimeModel = document.getElementById('realtime-subtitle-openai-realtime-model') as HTMLInputElement
const realtimeSubtitleOpenAIRealtimeApiKey = document.getElementById('realtime-subtitle-openai-realtime-api-key') as HTMLInputElement
const realtimeSubtitleOpenAIRealtimeSave = document.getElementById('realtime-subtitle-openai-realtime-save') as HTMLButtonElement
const realtimeSubtitleOpenAIRealtimeClear = document.getElementById('realtime-subtitle-openai-realtime-clear') as HTMLButtonElement
const realtimeSubtitleOpenAIRealtimeStatus = document.getElementById('realtime-subtitle-openai-realtime-status') as HTMLElement
const realtimeSubtitleGeminiSettings = document.getElementById('realtime-subtitle-gemini-settings') as HTMLElement
const realtimeSubtitleGeminiUrl = document.getElementById('realtime-subtitle-gemini-url') as HTMLInputElement
const realtimeSubtitleGeminiModel = document.getElementById('realtime-subtitle-gemini-model') as HTMLInputElement
const realtimeSubtitleGeminiApiKey = document.getElementById('realtime-subtitle-gemini-api-key') as HTMLInputElement
const realtimeSubtitleGeminiSave = document.getElementById('realtime-subtitle-gemini-save') as HTMLButtonElement
const realtimeSubtitleGeminiClear = document.getElementById('realtime-subtitle-gemini-clear') as HTMLButtonElement
const realtimeSubtitleGeminiStatus = document.getElementById('realtime-subtitle-gemini-status') as HTMLElement
const realtimeSubtitleRecognitionLang = document.getElementById('realtime-subtitle-recognition-lang') as HTMLSelectElement
const realtimeSubtitleDisplayMode = document.getElementById('realtime-subtitle-display-mode') as HTMLSelectElement
const realtimeSubtitleFontSize = document.getElementById('realtime-subtitle-font-size') as HTMLInputElement
const realtimeSubtitleHideAfter = document.getElementById('realtime-subtitle-hide-after') as HTMLInputElement
const realtimeSubtitleTextColor = document.getElementById('realtime-subtitle-text-color') as HTMLInputElement
const realtimeSubtitleClickThrough = document.getElementById('realtime-subtitle-click-through') as HTMLInputElement
const realtimeSubtitleHotkey = document.getElementById('realtime-subtitle-hotkey') as HTMLInputElement
const realtimeSubtitleHotkeyClear = document.getElementById('realtime-subtitle-hotkey-clear') as HTMLButtonElement
const realtimeSubtitleStart = document.getElementById('realtime-subtitle-start') as HTMLButtonElement
const realtimeSubtitlePause = document.getElementById('realtime-subtitle-pause') as HTMLButtonElement
const realtimeSubtitleResume = document.getElementById('realtime-subtitle-resume') as HTMLButtonElement
const realtimeSubtitleStop = document.getElementById('realtime-subtitle-stop') as HTMLButtonElement
const realtimeSubtitleStatus = document.getElementById('realtime-subtitle-status') as HTMLElement
const realtimeSubtitleOpenScreenRecording = document.getElementById('realtime-subtitle-open-screen-recording') as HTMLButtonElement
const shortcutRegistrationStatus = document.getElementById('shortcut-registration-status') as HTMLElement
const autohide = document.getElementById('autohide') as HTMLSelectElement
const showDockIcon = document.getElementById('show-dock-icon') as HTMLInputElement
const autoLaunch = document.getElementById('auto-launch') as HTMLInputElement
const portableNotice = document.getElementById('portable-notice') as HTMLElement
const portableDataDirectory = document.getElementById('portable-data-directory') as HTMLElement
let portableInfo: PortableRuntimeInfo | null = null
const speechProvider = document.getElementById('speech-provider') as HTMLSelectElement
const speechProviderHint = document.getElementById('speech-provider-hint') as HTMLElement
const webTranslationEnabled = document.getElementById('web-translation-enabled') as HTMLInputElement
const webTranslationScope = document.getElementById('web-translation-scope') as HTMLSelectElement
const webTranslationMaxBlocks = document.getElementById('web-translation-max-blocks') as HTMLInputElement
const webTranslationMaxChars = document.getElementById('web-translation-max-chars') as HTMLInputElement
const webTranslationConcurrency = document.getElementById('web-translation-concurrency') as HTMLInputElement
const webTranslationDefaultMode = document.getElementById('web-translation-default-mode') as HTMLSelectElement
const webTranslationImageOcrEnabled = document.getElementById('web-translation-image-ocr-enabled') as HTMLInputElement
const webTranslationImageOcrMaxImages = document.getElementById('web-translation-image-ocr-max-images') as HTMLInputElement
const webTranslationImageOcrMinSize = document.getElementById('web-translation-image-ocr-min-size') as HTMLInputElement
const webTranslationImageOcrOverlay = document.getElementById('web-translation-image-ocr-overlay') as HTMLSelectElement
const proxyMode = document.getElementById('proxy-mode') as HTMLSelectElement
const proxyRules = document.getElementById('proxy-rules') as HTMLInputElement
const proxyBypassRules = document.getElementById('proxy-bypass-rules') as HTMLInputElement
const dingTalkEnabled = document.getElementById('dingtalk-enabled') as HTMLInputElement
const dingTalkCorpId = document.getElementById('dingtalk-corp-id') as HTMLInputElement
const dingTalkClientId = document.getElementById('dingtalk-client-id') as HTMLInputElement
const dingTalkClientSecret = document.getElementById('dingtalk-client-secret') as HTMLInputElement
const dingTalkSecretStatus = document.getElementById('dingtalk-secret-status') as HTMLElement
const dingTalkSave = document.getElementById('dingtalk-save') as HTMLButtonElement
const dingTalkClearSecret = document.getElementById('dingtalk-clear-secret') as HTMLButtonElement
const dingTalkCheck = document.getElementById('dingtalk-check') as HTMLButtonElement
const dingTalkStatus = document.getElementById('dingtalk-status') as HTMLElement
const biliIndexEnabled = document.getElementById('bili-index-enabled') as HTMLInputElement
const biliIndexModel = document.getElementById('bili-index-model') as HTMLSelectElement
const biliIndexCheck = document.getElementById('bili-index-check') as HTMLButtonElement
const biliIndexStatus = document.getElementById('bili-index-status') as HTMLElement
// AI 翻译配置控件
const aiFields = document.querySelector<HTMLFieldSetElement>('.ai-fields')!
const aiEnabled = document.getElementById('ai-enabled') as HTMLInputElement
const aiStream = document.getElementById('ai-stream') as HTMLInputElement
const aiProtocol = document.getElementById('ai-protocol') as HTMLSelectElement
const aiBaseUrl = document.getElementById('ai-base-url') as HTMLInputElement
const aiApiKey = document.getElementById('ai-api-key') as HTMLInputElement
const aiApiKeyStatus = document.getElementById('ai-api-key-status') as HTMLElement
const aiModel = document.getElementById('ai-model') as HTMLInputElement
const aiModelToggle = document.getElementById('ai-model-toggle') as HTMLButtonElement
const aiModelOptions = document.getElementById('ai-model-options') as HTMLUListElement
const aiModelAdd = document.querySelector<HTMLButtonElement>('.ai-model-add')!
const aiModelsList = document.querySelector<HTMLUListElement>('.model-settings-list')!
const aiModelsTitle = document.querySelector<HTMLHeadingElement>('.ai-models-title')!
const aiModelsHint = document.querySelector<HTMLParagraphElement>('.ai-models-hint')!
const aiModelsEmpty = document.querySelector<HTMLParagraphElement>('.ai-models-empty')!
const aiModelColumns = document.querySelector<HTMLElement>('.ai-model-columns')!
const aiSave = document.getElementById('ai-save') as HTMLButtonElement
const aiRefreshModels = document.getElementById('ai-refresh-models') as HTMLButtonElement
const aiCheck = document.getElementById('ai-check') as HTMLButtonElement
const aiClearKey = document.getElementById('ai-clear-key') as HTMLButtonElement
const aiModelStatus = document.getElementById('ai-model-status') as HTMLElement
const translationChannelOrderList = document.querySelector<HTMLOListElement>('.channel-order-list')!
const translationServiceNotes = document.querySelector<HTMLElement>('.translation-service-notes')!
const aiStatus = document.getElementById('ai-status') as HTMLElement
const ocrEnginePreference = document.getElementById('ocr-engine-preference') as HTMLSelectElement
const ocrWin7Hint = document.getElementById('ocr-win7-hint') as HTMLElement
const ocrHotkey = document.getElementById('ocr-hotkey') as HTMLInputElement
const ocrQuickHotkey = document.getElementById('ocr-quick-hotkey') as HTMLInputElement
const ocrQuickHotkeyClear = document.getElementById('ocr-quick-hotkey-clear') as HTMLButtonElement
const ocrLang = document.getElementById('ocr-lang') as HTMLSelectElement
const ocrScale = document.getElementById('ocr-scale') as HTMLSelectElement
const ocrTesseractEnabled = document.getElementById('ocr-tesseract-enabled') as HTMLInputElement
const ocrModelName = document.getElementById('ocr-model-name') as HTMLElement
const ocrModelVersion = document.getElementById('ocr-model-version') as HTMLElement
const ocrModelLicense = document.getElementById('ocr-model-license') as HTMLElement
const ocrModelStatus = document.getElementById('ocr-model-status') as HTMLElement
const microsoftEnabled = document.getElementById('microsoft-enabled') as HTMLInputElement
const microsoftCheck = document.getElementById('microsoft-check') as HTMLButtonElement
const microsoftStatus = document.getElementById('microsoft-status') as HTMLElement
const deeplxUrl = document.getElementById('deeplx-url') as HTMLInputElement
const deeplxSave = document.getElementById('deeplx-save') as HTMLButtonElement
const deeplxStatus = document.getElementById('deeplx-status') as HTMLElement
const deeplxCheck = document.getElementById('deeplx-check') as HTMLButtonElement
const dockerCmd = document.getElementById('docker-cmd') as HTMLTextAreaElement
const dockerCopy = document.getElementById('docker-copy') as HTMLButtonElement
const openDoc = document.getElementById('open-doc') as HTMLButtonElement
const openDocumentTranslation = document.getElementById('open-document-translation') as HTMLButtonElement
const documentTranslationUnsupported = document.getElementById('document-translation-unsupported') as HTMLElement
const stopServiceButton = document.getElementById('stop-service') as HTMLButtonElement
const currentVersion = document.getElementById('current-version') as HTMLElement
const languageConstellationHost = document.getElementById('language-constellation') as HTMLElement
const latestVersion = document.getElementById('latest-version') as HTMLElement
const buildIdentityRow = document.getElementById('build-identity-row') as HTMLElement
const buildIdentity = document.getElementById('build-identity') as HTMLElement
const updateProgress = document.getElementById('update-progress') as HTMLElement
const updateProgressBar = document.getElementById('update-progress-bar') as HTMLProgressElement
const updateProgressText = document.getElementById('update-progress-text') as HTMLElement
const updateStatus = document.getElementById('update-status') as HTMLElement
const updateInstallHint = document.getElementById('update-install-hint') as HTMLElement
const checkUpdateButton = document.getElementById('check-update') as HTMLButtonElement
const updateActionButton = document.getElementById('update-action') as HTMLButtonElement
const updateCancelButton = document.getElementById('update-cancel') as HTMLButtonElement
const openReleaseButton = document.getElementById('open-release') as HTMLButtonElement
const removeQuarantineButton = document.getElementById('remove-quarantine') as HTMLButtonElement
const schemaVersion = document.getElementById('schema-version') as HTMLElement
const savedEl = document.getElementById('saved') as HTMLElement
const savedIconEl = document.getElementById('saved-icon') as HTMLElement
const savedMessageEl = document.getElementById('saved-message') as HTMLElement
const settingsTitlebar = document.getElementById('settings-titlebar') as HTMLElement
const settingsBrandMark = document.getElementById('settings-brand-egg') as HTMLButtonElement
const windowMinimizeButton = document.getElementById('window-minimize') as HTMLButtonElement
const windowMaximizeButton = document.getElementById('window-maximize') as HTMLButtonElement
const windowCloseButton = document.getElementById('window-close') as HTMLButtonElement
const shortcutGuideEl = document.getElementById('shortcut-guide') as HTMLElement
const shortcutGuideCloseButton = document.getElementById('shortcut-guide-close') as HTMLButtonElement
const shortcutGuideConfirmButton = document.getElementById('shortcut-guide-confirm') as HTMLButtonElement
const shortcutGuideSelectionKey = document.getElementById('shortcut-guide-selection-key') as HTMLElement
const shortcutGuideQuickOcrKey = document.getElementById('shortcut-guide-quick-ocr-key') as HTMLElement
const shortcutGuideOcrEditorKey = document.getElementById('shortcut-guide-ocr-editor-key') as HTMLElement
const reopenShortcutGuideButton = document.getElementById('reopen-shortcut-guide') as HTMLButtonElement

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

let flashTimer: ReturnType<typeof setTimeout> | null = null
let latestUpdateStatus: UpdateStatus | null = null
const languageConstellation = createSettingsLanguageConstellation({
  target: currentVersion,
  host: languageConstellationHost,
  document,
  window,
  isAvailable: () => Boolean(latestUpdateStatus?.currentVersion?.trim()) &&
    !document.hidden && !(document.getElementById('settings-panel-about') as HTMLElement).hidden,
  getMessage: t
})
let latestOcrStatus: OcrStatus | null = null
let latestSettings: Settings | null = null
let documentTranslationCapability: DocumentPlatformCapability | null = null
let latestRealtimeSubtitleStatus: RealtimeSubtitleSnapshot | null = null
/** 最近一次快捷键注册结果，用于语言切换后重新渲染提示。 */
let latestShortcutRegistrationStates: GlobalShortcutRegistrationState[] = []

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

/**
 * 短暂显示设置操作反馈气泡。
 * @param message 提示内容。
 * @param state 反馈级别，默认为成功；用于避免依赖文案内容判断样式。
 * @returns 无返回值。
 * @author zhenghq
 */
function flash(message: string, state: 'success' | 'warning' | 'error' = 'success'): void {
  const isError = state === 'error'
  const isWarning = state === 'warning'
  savedEl.dataset.state = isError ? 'error' : isWarning ? 'warning' : 'success'
  savedIconEl.textContent = isError || isWarning ? '!' : '✓'
  savedMessageEl.textContent = message
  savedEl.classList.add('visible')
  if (flashTimer) clearTimeout(flashTimer)
  flashTimer = setTimeout(() => {
    savedEl.classList.remove('visible')
  }, 1800)
}

/**
 * 保存设置补丁并显示结果。
 * @param patch 设置补丁。
 * @returns 保存成功返回 true，失败返回 false。
 * @author zhenghq
 */
async function save(patch: Partial<Settings>): Promise<boolean> {
  try {
    await window.api.setSettings(patch)
    flash(t('settings.saved'))
    return true
  } catch (error) {
    flash(t('settings.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
    return false
  }
}

/**
 * 保存实时字幕的音频来源、识别语言、显示模式与外观设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveRealtimeSubtitleSettings(): void {
  void save({
    realtimeSubtitleAudioSource: realtimeSubtitleAudioSource.value as RealtimeSubtitleAudioSource,
    realtimeSubtitleAsrProvider: realtimeSubtitleAsrProvider.value as Settings['realtimeSubtitleAsrProvider'],
    realtimeSubtitleWebSocketUrl: realtimeSubtitleWebSocketUrl.value.trim(),
    realtimeSubtitleRecognitionLang: realtimeSubtitleRecognitionLang.value,
    realtimeSubtitleDisplayMode: realtimeSubtitleDisplayMode.value as RealtimeSubtitleDisplayMode,
    realtimeSubtitleFontSize: Number(realtimeSubtitleFontSize.value),
    realtimeSubtitleHideAfterMs: Number(realtimeSubtitleHideAfter.value) * 1000,
    realtimeSubtitleTextColor: realtimeSubtitleTextColor.value,
    realtimeSubtitleClickThrough: realtimeSubtitleClickThrough.checked
  })
}

/**
 * 保存实时字幕全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveRealtimeSubtitleHotkey(): void {
  void save({ realtimeSubtitleHotkey: realtimeSubtitleHotkey.value.trim() })
}

/**
 * 保存 Deepgram ASR 的新 API Key，成功后清空密码输入框。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleDeepgramConfig(): Promise<void> {
  const apiKey = realtimeSubtitleDeepgramApiKey.value.trim()
  if (!apiKey) return
  try {
    const settings = await window.api.setDeepgramConfig({ apiKey })
    realtimeSubtitleDeepgramApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 Deepgram ASR API Key，并刷新脱敏状态。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleDeepgramConfig(): Promise<void> {
  try {
    const settings = await window.api.clearDeepgramApiKey()
    realtimeSubtitleDeepgramApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 根据当前 provider 切换实时字幕各识别服务的配置区显示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderRealtimeSubtitleProviderSettings(): void {
  const deepgramSelected = realtimeSubtitleAsrProvider.value === 'deepgram'
  const whisperSelected = realtimeSubtitleAsrProvider.value === 'whisper'
  const websocketSelected = realtimeSubtitleAsrProvider.value === 'websocket'
  const dashScopeSelected = realtimeSubtitleAsrProvider.value === 'alibaba'
    || realtimeSubtitleAsrProvider.value === 'custom-dashscope'
  const openAIRealtimeSelected = realtimeSubtitleAsrProvider.value === 'custom-openai'
  const geminiSelected = realtimeSubtitleAsrProvider.value === 'gemini'
  realtimeSubtitleDeepgramSettings.hidden = !deepgramSelected
  realtimeSubtitleWhisperSettings.hidden = !whisperSelected
  realtimeSubtitleWebSocketSettings.hidden = !websocketSelected
  realtimeSubtitleDashScopeSettings.hidden = !dashScopeSelected
  realtimeSubtitleOpenAIRealtimeSettings.hidden = !openAIRealtimeSelected
  realtimeSubtitleGeminiSettings.hidden = !geminiSelected
}

/**
 * 保存 Whisper Base URL、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleWhisperConfig(): Promise<void> {
  try {
    const settings = await window.api.setWhisperConfig({
      baseUrl: realtimeSubtitleWhisperBaseUrl.value.trim(),
      model: realtimeSubtitleWhisperModel.value.trim(),
      ...(realtimeSubtitleWhisperApiKey.value.trim()
        ? { apiKey: realtimeSubtitleWhisperApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleWhisperApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 Whisper API Key，并保留本地服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleWhisperConfig(): Promise<void> {
  try {
    const settings = await window.api.clearWhisperApiKey()
    realtimeSubtitleWhisperApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 DashScope 实时 ASR 地址、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleDashScopeConfig(): Promise<void> {
  try {
    const settings = await window.api.setDashScopeConfig({
      url: realtimeSubtitleDashScopeUrl.value.trim(),
      model: realtimeSubtitleDashScopeModel.value.trim(),
      ...(realtimeSubtitleDashScopeApiKey.value.trim()
        ? { apiKey: realtimeSubtitleDashScopeApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleDashScopeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 DashScope API Key，并保留服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleDashScopeConfig(): Promise<void> {
  try {
    const settings = await window.api.clearDashScopeApiKey()
    realtimeSubtitleDashScopeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 OpenAI Realtime 转写地址、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleOpenAIRealtimeConfig(): Promise<void> {
  try {
    const settings = await window.api.setOpenAIRealtimeConfig({
      url: realtimeSubtitleOpenAIRealtimeUrl.value.trim(),
      model: realtimeSubtitleOpenAIRealtimeModel.value.trim(),
      ...(realtimeSubtitleOpenAIRealtimeApiKey.value.trim()
        ? { apiKey: realtimeSubtitleOpenAIRealtimeApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleOpenAIRealtimeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 OpenAI Realtime API Key，并保留服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleOpenAIRealtimeConfig(): Promise<void> {
  try {
    const settings = await window.api.clearOpenAIRealtimeApiKey()
    realtimeSubtitleOpenAIRealtimeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 Gemini Live 地址、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleGeminiConfig(): Promise<void> {
  try {
    const settings = await window.api.setGeminiLiveConfig({
      url: realtimeSubtitleGeminiUrl.value.trim(),
      model: realtimeSubtitleGeminiModel.value.trim(),
      ...(realtimeSubtitleGeminiApiKey.value.trim()
        ? { apiKey: realtimeSubtitleGeminiApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleGeminiApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 Gemini API Key，并保留服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleGeminiConfig(): Promise<void> {
  try {
    const settings = await window.api.clearGeminiLiveApiKey()
    realtimeSubtitleGeminiApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 将键盘事件录入为实时字幕快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleRealtimeSubtitleHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  realtimeSubtitleHotkey.value = accelerator
  saveRealtimeSubtitleHotkey()
}

/**
 * 清空实时字幕全局快捷键并立即保存。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearRealtimeSubtitleHotkey(): void {
  realtimeSubtitleHotkey.value = ''
  saveRealtimeSubtitleHotkey()
}

/**
 * 将实时字幕快照渲染为状态文字与按钮可用性。
 * @param snapshot 主进程返回的实时字幕快照。
 * @param force 是否强制重渲染，用于界面语言切换等需要刷新文案的场景。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderRealtimeSubtitleStatus(snapshot: RealtimeSubtitleSnapshot, force = false): void {
  const previous = latestRealtimeSubtitleStatus
  latestRealtimeSubtitleStatus = snapshot
  if (
    !force &&
    previous &&
    previous.state === snapshot.state &&
    previous.error === snapshot.error &&
    previous.errorCode === snapshot.errorCode &&
    previous.audioActivity === snapshot.audioActivity
  ) {
    return
  }
  const statusKeys: Record<RealtimeSubtitleSnapshot['state'], string> = {
    idle: 'settings.realtimeSubtitle.status.idle',
    starting: 'settings.realtimeSubtitle.status.starting',
    running: 'settings.realtimeSubtitle.status.running',
    paused: 'settings.realtimeSubtitle.status.paused',
    stopping: 'settings.realtimeSubtitle.status.stopping'
  }
  const errorKeys: Record<string, string> = {
    'permission-denied': 'settings.realtimeSubtitle.error.permissionDenied',
    'device-unavailable': 'settings.realtimeSubtitle.error.deviceUnavailable',
    'unsupported-platform': 'settings.realtimeSubtitle.error.unsupportedPlatform',
    network: 'settings.realtimeSubtitle.error.network',
    auth: 'settings.realtimeSubtitle.error.auth',
    'invalid-request': 'settings.realtimeSubtitle.error.invalidRequest',
    'sidecar-unavailable': 'settings.realtimeSubtitle.error.sidecarUnavailable',
    unknown: 'settings.realtimeSubtitle.error.unknown'
  }
  const errorText = snapshot.error
    ? t(errorKeys[snapshot.errorCode ?? 'unknown'] ?? 'settings.realtimeSubtitle.error.unknown')
    : ''
  realtimeSubtitleStatus.textContent = snapshot.error
    ? snapshot.errorCode === 'sidecar-unavailable' && snapshot.error !== errorText
      ? `${errorText}（${snapshot.error}）`
      : errorText
    : snapshot.state === 'running' && snapshot.audioActivity === 'speech-pending'
      ? t('settings.realtimeSubtitle.waitingForSpeech')
      : t(statusKeys[snapshot.state])
  realtimeSubtitleStatus.className = snapshot.error
    ? 'status realtime-subtitle-status error'
    : 'status realtime-subtitle-status'
  realtimeSubtitleStatus.dataset.state = snapshot.state
  realtimeSubtitleStart.disabled = snapshot.state !== 'idle'
  realtimeSubtitlePause.disabled = snapshot.state !== 'running'
  realtimeSubtitleResume.disabled = snapshot.state !== 'paused'
  realtimeSubtitleStop.disabled = snapshot.state === 'idle'
}

/**
 * 调用主进程启动实时字幕并刷新界面状态。
 * @returns 启动完成后的 Promise。
 * @author zhenghq
 */
async function startRealtimeSubtitle(): Promise<void> {
  try {
    renderRealtimeSubtitleStatus(await window.api.startRealtimeSubtitle())
  } catch (error) {
    flash((error as Error).message || t('common.unknownError'), 'error')
  }
}

/**
 * 调用主进程暂停实时字幕并刷新界面状态。
 * @returns 暂停完成后的 Promise。
 * @author zhenghq
 */
async function pauseRealtimeSubtitle(): Promise<void> {
  renderRealtimeSubtitleStatus(await window.api.pauseRealtimeSubtitle())
}

/**
 * 调用主进程恢复实时字幕并刷新界面状态。
 * @returns 恢复完成后的 Promise。
 * @author zhenghq
 */
async function resumeRealtimeSubtitle(): Promise<void> {
  renderRealtimeSubtitleStatus(await window.api.resumeRealtimeSubtitle())
}

/**
 * 调用主进程停止实时字幕并刷新界面状态。
 * @returns 停止完成后的 Promise。
 * @author zhenghq
 */
async function stopRealtimeSubtitle(): Promise<void> {
  renderRealtimeSubtitleStatus(await window.api.stopRealtimeSubtitle())
}

/**
 * 打开 macOS 屏幕录制权限设置页，授权后需重启应用才会生效。
 * @returns 打开完成后的 Promise。
 * @author zhenghq
 */
async function openRealtimeSubtitleScreenRecordingSettings(): Promise<void> {
  try {
    await window.api.openRealtimeSubtitleScreenRecordingSettings()
  } catch (error) {
    flash((error as Error).message || t('common.unknownError'), 'error')
  }
}

/** 保存界面语言，失败时回滚到保存前选项。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveUiLocale(): Promise<void> {
  const nextLocale = uiLocale.value as UiLocale
  const previousLocale = uiLocale.dataset.currentLocale as UiLocale | undefined
  if (await save({ uiLocale: uiLocale.value as UiLocale })) {
    uiLocale.dataset.currentLocale = nextLocale
    return
  }
  uiLocale.value = previousLocale ?? 'auto'
}

/**
 * 根据触发方式显示对应的交互说明。
 * @param mode 当前触发方式。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateTriggerHint(mode: TriggerMode): void {
  const hintKeys: Record<TriggerMode, string> = {
    auto: 'settings.trigger.hint.auto',
    button: 'settings.trigger.hint.button',
    hotkey: 'settings.trigger.hint.hotkey'
  }
  triggerHint.textContent = t(hintKeys[mode])
}

/**
 * 根据代理模式启用或禁用自定义代理输入框。
 * @param mode 当前代理模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateProxyFields(mode: string): void {
  const custom = mode === 'custom'
  proxyRules.disabled = !custom
  proxyBypassRules.disabled = !custom
}

/**
 * 根据语音引擎更新离线能力、隐私和失败回退说明。
 * @param provider 当前语音引擎。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateSpeechProviderHint(provider: SpeechProvider): void {
  speechProviderHint.textContent = t(
    provider === 'edge' ? 'settings.speech.hint.edge' : 'settings.speech.hint.system'
  )
}

/**
 * AI 配置表单是否存在尚未保存成功的用户输入。
 *
 * 设置页会因语言、主题或其它配置广播触发整体重绘。若在用户输入期间无条件回填
 * 主进程旧值，连接信息和模型列表会被还原、API Key 会被清空。
 * @author zhenghq
 */
let aiFormDirty = false
let aiBusy = false
let aiModelsDraft: AiTranslationModel[] = []
let translationChannelOrderBusy = false
const translationChannelDragType = 'application/x-selection-translator-channel'
let translationChannelDragSource: HTMLLIElement | null = null
let translationChannelDropTarget: HTMLLIElement | null = null

/**
 * 把 AI 配置表单标记为未保存草稿，阻止后续设置广播覆盖当前输入。
 * @returns 无返回值。
 * @author zhenghq
 */
function markAiFormDirty(): void {
  aiFormDirty = true
}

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
 * 同步便携限制与目录提示；状态未知时禁止自启动，不等待其他设置请求。
 * 无参数，使用当前便携状态及最近设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderPortableInfo(): void {
  autoLaunch.disabled = portableInfo?.enabled !== false
  if (autoLaunch.disabled) autoLaunch.checked = false
  else if (latestSettings) autoLaunch.checked = latestSettings.autoLaunch
  portableNotice.hidden = !portableInfo?.enabled
  portableDataDirectory.textContent = portableInfo?.dataDirectory ?? ''
}

/**
 * 将完整设置同步到页面控件。
 * @param settings 当前完整设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderSettings(settings: Settings): void {
  latestSettings = settings
  uiLocale.value = settings.uiLocale
  uiLocale.dataset.currentLocale = settings.uiLocale
  themeMode.value = settings.themeMode
  for (const card of themePresetCards) {
    card.setAttribute('aria-pressed', String(card.dataset.themePreset === settings.themePreset))
  }
  targetLang.value = settings.targetLang
  sourceLang.value = settings.sourceLang
  triggerMode.value = settings.triggerMode
  tripleSpaceTranslationEnabled.value = String(settings.tripleSpaceTranslationEnabled)
  autoShowSelectionButton.checked = settings.triggerMode === 'button'
  doubleClickSelectionButtonEnabled.checked = settings.doubleClickSelectionButtonEnabled
  hotkey.value = settings.hotkey
  manualTranslationHotkey.value = settings.manualTranslationHotkey
  webReaderHotkey.value = settings.webReaderHotkey
  documentTranslationHotkey.value = settings.documentTranslationHotkey
  documentTranslationEnabled.checked = settings.documentTranslationEnabled
  documentTranslationMaxFileMb.value = String(Math.round(settings.documentTranslationMaxFileBytes / (1024 * 1024)))
  documentTranslationMaxPages.value = String(settings.documentTranslationMaxPages)
  documentTranslationMaxOcrImages.value = String(settings.documentTranslationMaxOcrImages)
  documentTranslationCacheMaxMb.value = String(Math.round(settings.documentTranslationCacheMaxBytes / (1024 * 1024)))
  documentTranslationCacheMaxAgeDays.value = String(settings.documentTranslationCacheMaxAgeDays)
  // 设置广播可能由其它控件触发；术语输入框有焦点时不得覆盖用户正在编辑的草稿。
  if (document.activeElement !== documentGlossaryTextarea) {
    documentGlossaryTextarea.value = formatDocumentGlossaryEntries(settings.documentGlossary.entries)
  }
  if (document.activeElement !== documentGlossarySourceLang) {
    documentGlossarySourceLang.value = settings.documentGlossary.entries[0]?.sourceLang ?? ''
  }
  if (document.activeElement !== documentGlossaryTargetLang) {
    documentGlossaryTargetLang.value = settings.documentGlossary.entries[0]?.targetLang ?? ''
  }
  renderDocumentGlossaryStatus(settings.documentGlossary)
  realtimeSubtitleAudioSource.value = settings.realtimeSubtitleAudioSource
  realtimeSubtitleAsrProvider.value = settings.realtimeSubtitleAsrProvider
  renderRealtimeSubtitleProviderSettings()
  // API Key 永远不回填；页面只展示主进程提供的“已配置/未配置”脱敏状态。
  realtimeSubtitleDeepgramApiKey.value = ''
  realtimeSubtitleDeepgramStatus.textContent = settings.realtimeSubtitleDeepgramApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleDeepgramClear.disabled = !settings.realtimeSubtitleDeepgramApiKeyConfigured
  realtimeSubtitleWhisperBaseUrl.value = settings.realtimeSubtitleWhisperBaseUrl
  realtimeSubtitleWhisperModel.value = settings.realtimeSubtitleWhisperModel
  realtimeSubtitleWhisperApiKey.value = ''
  realtimeSubtitleWhisperStatus.textContent = settings.realtimeSubtitleWhisperApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleWhisperClear.disabled = !settings.realtimeSubtitleWhisperApiKeyConfigured
  realtimeSubtitleWebSocketUrl.value = settings.realtimeSubtitleWebSocketUrl
  realtimeSubtitleDashScopeUrl.value = settings.realtimeSubtitleDashScopeUrl
  realtimeSubtitleDashScopeModel.value = settings.realtimeSubtitleDashScopeModel
  realtimeSubtitleDashScopeApiKey.value = ''
  realtimeSubtitleDashScopeStatus.textContent = settings.realtimeSubtitleDashScopeApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleDashScopeClear.disabled = !settings.realtimeSubtitleDashScopeApiKeyConfigured
  realtimeSubtitleOpenAIRealtimeUrl.value = settings.realtimeSubtitleOpenAIRealtimeUrl
  realtimeSubtitleOpenAIRealtimeModel.value = settings.realtimeSubtitleOpenAIRealtimeModel
  realtimeSubtitleOpenAIRealtimeApiKey.value = ''
  realtimeSubtitleOpenAIRealtimeStatus.textContent = settings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleOpenAIRealtimeClear.disabled = !settings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured
  realtimeSubtitleGeminiUrl.value = settings.realtimeSubtitleGeminiUrl
  realtimeSubtitleGeminiModel.value = settings.realtimeSubtitleGeminiModel
  realtimeSubtitleGeminiApiKey.value = ''
  realtimeSubtitleGeminiStatus.textContent = settings.realtimeSubtitleGeminiApiKeyConfigured
    ? t('settings.realtimeSubtitle.credentials.configured')
    : t('settings.realtimeSubtitle.credentials.notConfigured')
  realtimeSubtitleGeminiClear.disabled = !settings.realtimeSubtitleGeminiApiKeyConfigured
  realtimeSubtitleRecognitionLang.value = settings.realtimeSubtitleRecognitionLang
  realtimeSubtitleDisplayMode.value = settings.realtimeSubtitleDisplayMode
  realtimeSubtitleFontSize.value = String(settings.realtimeSubtitleFontSize)
  realtimeSubtitleHideAfter.value = String(settings.realtimeSubtitleHideAfterMs / 1000)
  realtimeSubtitleTextColor.value = settings.realtimeSubtitleTextColor
  realtimeSubtitleClickThrough.checked = settings.realtimeSubtitleClickThrough
  realtimeSubtitleHotkey.value = settings.realtimeSubtitleHotkey
  showDockIcon.checked = settings.showDockIcon
  autoLaunch.checked = settings.autoLaunch
  renderPortableInfo()
  speechProvider.value = settings.speechProvider
  webTranslationEnabled.checked = settings.webTranslationEnabled
  webTranslationScope.value = settings.webTranslationScope
  webTranslationMaxBlocks.value = String(settings.webTranslationMaxBlocks)
  webTranslationMaxChars.value = String(settings.webTranslationMaxChars)
  webTranslationConcurrency.value = String(settings.webTranslationConcurrency)
  webTranslationDefaultMode.value = settings.webTranslationDefaultMode
  webTranslationImageOcrEnabled.checked = settings.webTranslationImageOcrEnabled
  webTranslationImageOcrMaxImages.value = String(settings.webTranslationImageOcrMaxImages)
  webTranslationImageOcrMinSize.value = String(settings.webTranslationImageOcrMinSize)
  webTranslationImageOcrOverlay.value = settings.webTranslationImageOcrOverlay
  deeplxUrl.value = settings.deepLxUrl
  proxyMode.value = settings.proxyMode
  proxyRules.value = settings.proxyRules
  proxyBypassRules.value = settings.proxyBypassRules
  dingTalkEnabled.checked = settings.dingTalkEnabled
  dingTalkCorpId.value = settings.dingTalkCorpId
  dingTalkClientId.value = settings.dingTalkClientId
  dingTalkClientSecret.value = ''
  dingTalkSecretStatus.textContent = settings.dingTalkSecretConfigured
    ? t('settings.dingTalk.secretConfigured')
    : t('settings.dingTalk.secretMissing')
  dingTalkSecretStatus.className = settings.dingTalkSecretConfigured
    ? 'field-hint dingtalk-secret-status configured'
    : 'field-hint dingtalk-secret-status'
  dingTalkClearSecret.disabled = !settings.dingTalkSecretConfigured
  biliIndexEnabled.checked = settings.biliIndexTranslateEnabled
  biliIndexModel.value = settings.biliIndexTranslateModel
  renderAiSettings(settings)
  renderTranslationChannelOrder(settings)
  microsoftEnabled.checked = settings.microsoftEnabled
  ocrEnginePreference.value = settings.ocrEnginePreference
  ocrHotkey.value = settings.ocrHotkey
  ocrQuickHotkey.value = settings.ocrQuickHotkey
  ocrLang.value = settings.ocrLang
  if (![...ocrScale.options].some((option) => option.value === String(settings.ocrScale))) {
    ocrScale.add(new Option(`${settings.ocrScale}×`, String(settings.ocrScale)))
  }
  ocrScale.value = String(settings.ocrScale)
  ocrTesseractEnabled.checked = settings.ocrTesseractEnabled
  schemaVersion.textContent = `${t('settings.schemaVersion')} v${settings.schemaVersion}`

  if (![...autohide.options].some((option) => option.value === String(settings.autoHideMs))) {
    autohide.add(new Option(t('settings.autoHide.custom', { ms: settings.autoHideMs }), String(settings.autoHideMs)))
  }
  autohide.value = String(settings.autoHideMs)
  updateTriggerHint(settings.triggerMode)
  updateSpeechProviderHint(settings.speechProvider)
  updateProxyFields(settings.proxyMode)
  renderShortcutGuideHotkeys(settings)
}

/** 保存用户选择的主题模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveThemeMode(): void {
  void save({ themeMode: themeMode.value as ThemeMode })
}

/** 保存用户选择的主题预设。
 * @param card 被激活的主题卡片。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveThemePreset(card: HTMLButtonElement): void {
  const preset = card.dataset.themePreset
  if (!preset) return
  void save({ themePreset: preset as ThemePreset })
}

/**
 * 按当前界面语言重建源语言、目标语言与 OCR 语言下拉选项。
 * 重建前记录已选值，重建后恢复，避免语言切换丢失用户选择。
 * @returns 无返回值。
 * @author zhenghq
 */
function populateLanguageSelects(): void {
  const previousTarget = targetLang.value
  const previousSource = sourceLang.value
  const previousOcr = ocrLang.value
  const languages = localizedLanguages(localeRuntime.locale)

  targetLang.textContent = ''
  targetLang.add(new Option(t('settings.targetLang.auto'), 'auto'))
  for (const language of languages) targetLang.add(new Option(language.label, language.code))
  if (previousTarget) targetLang.value = previousTarget

  sourceLang.textContent = ''
  sourceLang.add(new Option(t('settings.sourceLang.auto'), 'auto'))
  for (const language of languages) sourceLang.add(new Option(language.label, language.code))
  if (previousSource) sourceLang.value = previousSource

  ocrLang.textContent = ''
  for (const language of languages) ocrLang.add(new Option(language.label, language.code))
  if (previousOcr) ocrLang.value = previousOcr
}

/**
 * 初始化设置页语言选项、当前设置和 Docker 命令。
 * @returns 初始化完成后的 Promise。
 * @author zhenghq
 */
async function initialize(): Promise<void> {
  populateLanguageSelects()

  const portableInfoReady = window.api.getPortableInfo().then((runtimeInfo) => {
    portableInfo = runtimeInfo
    renderPortableInfo()
  })
  const [
    settings,
    shortcutStates,
    ocrStatus,
    dockerCommand,
    updateStatus
  ] = await Promise.all([
    window.api.getSettings(),
    window.api.getShortcutRegistrationStates(),
    window.api.getOcrStatus(),
    window.api.getDockerCommand(1189),
    window.api.getUpdateStatus(),
    portableInfoReady
  ])
  renderSettings(settings)
  renderShortcutRegistrationStates(shortcutStates)
  renderOcrStatus(ocrStatus)
  dockerCmd.value = dockerCommand
  renderUpdateStatus(updateStatus)
  if (!settings.shortcutGuideSeen) showShortcutGuide()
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

/**
 * 将全局快捷键注册结果渲染为设置页状态提示。
 * @param states 主进程返回的注册状态列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderShortcutRegistrationStates(states: GlobalShortcutRegistrationState[]): void {
  latestShortcutRegistrationStates = states
  const failed = states.find((state) => state.status === 'occupied' || state.status === 'invalid' || state.status === 'failed')
  if (!failed) {
    shortcutRegistrationStatus.textContent = ''
    shortcutRegistrationStatus.className = 'field-hint'
    return
  }
  const labels: Record<GlobalShortcutId, string> = {
    hotkey: t('settings.trigger.globalHotkey'),
    ocrHotkey: t('settings.ocr.hotkey'),
    ocrQuickHotkey: t('settings.ocr.quickHotkey'),
    manualTranslationHotkey: t('settings.trigger.manualHotkey'),
    webReaderHotkey: t('settings.trigger.webReaderHotkey'),
    documentTranslationHotkey: t('settings.trigger.documentHotkey'),
    realtimeSubtitleHotkey: t('settings.realtimeSubtitle.hotkey')
  }
  const reason = failed.status === 'occupied'
    ? t('error.shortcutOccupied')
    : failed.status === 'invalid'
      ? t('error.shortcutInvalid')
      : (failed.message || t('common.unknownError'))
  shortcutRegistrationStatus.textContent = t('settings.trigger.hotkeyRegistrationFailed', {
    message: `${labels[failed.id]}（${failed.accelerator}）：${reason}`
  })
  shortcutRegistrationStatus.className = 'field-hint error'
}

/**
 * 将 OCR 引擎与模型资产状态渲染到设置页。
 * @param status 主进程返回的 OCR 状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderOcrStatus(status: OcrStatus): void {
  latestOcrStatus = status
  const win7 = status.win7Compatibility === true
  ocrWin7Hint.hidden = !win7
  ocrEnginePreference.disabled = win7
  ocrTesseractEnabled.disabled = win7
  if (win7) {
    ocrEnginePreference.value = 'tesseract'
    ocrTesseractEnabled.checked = true
  }
  ocrModelName.textContent = status.modelName
  ocrModelVersion.textContent = status.modelVersion
  ocrModelLicense.textContent = status.license
  const enabledEngines = [
    status.systemAvailable ? t('settings.ocr.engineSystemShort') : '',
    status.paddleAvailable ? 'PaddleOCR' : '',
    status.tesseractAvailable ? 'Tesseract' : ''
  ].filter(Boolean)
  ocrModelStatus.textContent = t('settings.ocr.availableEngines', {
    message: status.message,
    engines: enabledEngines.join(localeRuntime.locale === 'zh-CN' ? '、' : ', ') || t('settings.ocr.noEngines')
  })
  ocrModelStatus.className = status.paddleAvailable || status.systemAvailable || status.tesseractAvailable
    ? 'status ocr-model-status online'
    : 'status ocr-model-status offline'
}

/**
 * 将主进程自动更新状态渲染为版本、进度和可执行操作。
 * @param status 当前自动更新状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderUpdateStatus(status: UpdateStatus): void {
  latestUpdateStatus = status
  currentVersion.removeAttribute('data-i18n')
  currentVersion.textContent = `v${status.currentVersion}`
  currentVersion.setAttribute('aria-disabled', String(!status.currentVersion?.trim()))
  latestVersion.textContent = status.latestVersion ? `v${status.latestVersion}` : t('settings.update.notChecked')
  updateStatus.textContent = status.message
  updateStatus.className = status.phase === 'error'
    ? 'status update-status offline'
    : status.phase === 'not-available' ||
      status.phase === 'downloaded' ||
      status.phase === 'manual-downloaded'
      ? 'status update-status online'
      : 'status update-status'

  const sameVersionNewBuild = status.updateReason === 'same-version-new-build'
  const openReleaseOnly = status.updateAction === 'open-release'
  const buildLabels = [
    status.localBuildLabel ? `${t('settings.update.currentVersion')} ${status.localBuildLabel}` : '',
    status.remoteBuildLabel && status.remoteBuildLabel !== status.localBuildLabel
      ? `${t('settings.update.latestVersion')} ${status.remoteBuildLabel}`
      : ''
  ].filter(Boolean)
  buildIdentityRow.hidden = buildLabels.length === 0
  buildIdentity.textContent = buildLabels.join(' → ') || t('settings.update.notChecked')

  const installing = status.phase === 'installing'
  const busy = status.phase === 'checking' || status.phase === 'downloading' || installing
  const hasManualDownload = status.manualDownloadAvailable === true && (
    status.installMode === 'manual' ||
    status.updateAction === 'verified-manual-download'
  )
  const manualDownloadReady = hasManualDownload &&
    status.phase === 'manual-downloaded'
  const sameVersionAutomaticInstall = sameVersionNewBuild &&
    status.automaticMacInstallAvailable === true
  const manualDownloadActionAvailable = hasManualDownload && (
    status.phase === 'available' ||
    status.phase === 'error' ||
    manualDownloadReady
  )
  checkUpdateButton.disabled = busy || status.phase === 'disabled'
  updateActionButton.disabled = busy
  removeQuarantineButton.disabled = busy
  updateActionButton.hidden = installing || (
    status.phase !== 'available' &&
    status.phase !== 'downloaded' &&
    !manualDownloadActionAvailable
  )
  // 仅下载中展示取消按钮，方便用户中断后重新点击升级。
  updateCancelButton.hidden = status.phase !== 'downloading' || installing
  removeQuarantineButton.hidden = !manualDownloadReady || installing
  if (status.phase === 'downloaded' && !sameVersionNewBuild) {
    updateActionButton.textContent = t('settings.update.restartToInstall')
  } else if (openReleaseOnly) {
    updateActionButton.textContent = t('settings.update.openReleaseManual')
  } else if (hasManualDownload) {
    updateActionButton.textContent = manualDownloadReady
      ? t('settings.update.redownloadDmg')
      : t('settings.update.downloadAndOpenDmg')
  } else {
    updateActionButton.textContent = t('settings.update.downloadAndInstall')
  }

  const progress = status.progress
  updateProgress.hidden = !progress || (
    status.phase !== 'downloading' &&
    status.phase !== 'downloaded' &&
    status.phase !== 'installing' &&
    status.phase !== 'manual-downloaded'
  )
  if (progress) {
    const percent = Math.max(0, Math.min(100, progress.percent))
    updateProgressBar.value = percent
    updateProgressText.textContent = formatUpdateProgressTextForLocale(progress, localeRuntime.translator)
  }

  if (status.phase === 'disabled') {
    updateInstallHint.textContent = t('settings.update.hint.dev')
  } else if (sameVersionNewBuild && openReleaseOnly) {
    updateInstallHint.textContent = t('settings.update.hint.sameVersionOpenRelease')
  } else if (sameVersionAutomaticInstall) {
    updateInstallHint.textContent = t('settings.update.hint.sameVersionAutomatic')
  } else if (sameVersionNewBuild) {
    updateInstallHint.textContent = t('settings.update.hint.sameVersionManualDmg')
  } else if (openReleaseOnly) {
    updateInstallHint.textContent = t('settings.update.hint.openReleaseOnly')
  } else if (installing) {
    updateInstallHint.textContent = t('settings.update.hint.installing')
  } else if (hasManualDownload) {
    updateInstallHint.textContent = manualDownloadReady
      ? t('settings.update.hint.manualDownloaded')
      : t('settings.update.hint.manualDownload')
  } else {
    updateInstallHint.textContent = t('settings.update.hint.automatic')
  }
}

/**
 * 主动检查 GitHub Release 最新版本并刷新页面状态。
 * @returns 检查完成后的 Promise。
 * @author zhenghq
 */
async function checkApplicationUpdate(): Promise<void> {
  try {
    renderUpdateStatus(await window.api.checkForUpdates())
  } catch (error) {
    updateStatus.textContent = t('settings.update.checkFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 根据当前状态下载更新、打开手动 DMG 或重启安装。
 * @returns 操作完成后的 Promise。
 * @author zhenghq
 */
async function runUpdateAction(): Promise<void> {
  if (latestUpdateStatus?.phase === 'downloaded' &&
      latestUpdateStatus.updateReason !== 'same-version-new-build' &&
      latestUpdateStatus.installMode === 'automatic') {
    window.api.installUpdate()
    return
  }
  try {
    const status = await window.api.downloadUpdate()
    renderUpdateStatus(status)
  } catch (error) {
    updateStatus.textContent = t('settings.update.actionFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 取消正在进行的更新下载，恢复到可重新点击升级的状态。
 * @returns 操作完成后的 Promise。
 * @author zhenghq
 */
async function cancelUpdateDownload(): Promise<void> {
  try {
    renderUpdateStatus(await window.api.cancelUpdateDownload())
  } catch (error) {
    updateStatus.textContent = t('settings.update.cancelFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 请求主进程在用户确认后解除 macOS 应用隔离属性并展示结果。
 * @returns 解除操作完成后的 Promise。
 * @author zhenghq
 */
async function removeMacOSQuarantine(): Promise<void> {
  removeQuarantineButton.disabled = true
  try {
    const result: MacOSQuarantineResult = await window.api.removeMacOSQuarantine()
    updateStatus.textContent = result.message
    updateStatus.className = result.ok
      ? 'status update-status online'
      : 'status update-status offline'
  } catch (error) {
    updateStatus.textContent = t('settings.update.quarantineFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  } finally {
    const status = latestUpdateStatus
    removeQuarantineButton.disabled = !status ||
      status.installMode !== 'manual' ||
      status.phase === 'checking' ||
      status.phase === 'downloading' ||
      status.phase === 'installing'
  }
}

/**
 * 在系统默认浏览器中打开项目 GitHub Release 页面。
 * @returns 页面打开完成后的 Promise。
 * @author zhenghq
 */
async function openApplicationRelease(): Promise<void> {
  try {
    await window.api.openUpdatePage()
  } catch (error) {
    updateStatus.textContent = t('settings.update.openReleaseFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 保存目标语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveTargetLanguage(): void {
  void save({ targetLang: targetLang.value })
}

/**
 * 保存源语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveSourceLanguage(): void {
  void save({ sourceLang: sourceLang.value })
}

/**
 * 保存划词触发方式并更新说明。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveTriggerMode(): void {
  const value = triggerMode.value as TriggerMode
  autoShowSelectionButton.checked = value === 'button'
  updateTriggerHint(value)
  void save({ triggerMode: value })
}

/** 保存三击空格翻译开关；参数为无，返回值为无。@author zhenghq */
function saveTripleSpaceTranslationEnabled(): void {
  void save({ tripleSpaceTranslationEnabled: tripleSpaceTranslationEnabled.value === 'true' })
}

/**
 * 保存划词后是否自动显示“译”按钮，并与触发方式保持一致。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveAutoShowSelectionButton(): void {
  const value: TriggerMode = autoShowSelectionButton.checked ? 'button' : 'hotkey'
  triggerMode.value = value
  updateTriggerHint(value)
  void save({ triggerMode: autoShowSelectionButton.checked ? 'button' : 'hotkey' })
}

/**
 * 保存双击选词后是否显示“译”按钮。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDoubleClickSelectionButtonEnabled(): void {
  void save({
    doubleClickSelectionButtonEnabled: doubleClickSelectionButtonEnabled.checked
  })
}

/**
 * 保存全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveHotkey(): void {
  const accelerator = hotkey.value.trim()
  if (isCopyShortcut(accelerator)) {
    flash(t('error.copyShortcutAsTranslationHotkey'), 'warning')
    hotkey.focus()
    hotkey.select()
    return
  }
  void save({ hotkey: accelerator })
}

/**
 * 记录翻译快捷键的键盘按下事件并立即保存。
 * @param event 用户按下快捷键产生的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleTranslationHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  hotkey.value = accelerator
  saveHotkey()
}

/**
 * 保存手动翻译全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveManualTranslationHotkey(): void {
  void save({ manualTranslationHotkey: manualTranslationHotkey.value.trim() })
}

/**
 * 保存网页阅读器全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveWebReaderHotkey(): void {
  void save({ webReaderHotkey: webReaderHotkey.value.trim() })
}

/**
 * 保存文档翻译全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDocumentTranslationHotkey(): void {
  void save({ documentTranslationHotkey: documentTranslationHotkey.value.trim() })
}

/**
 * 保存文档翻译开关、资源上限与持久化缓存策略。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDocumentTranslationSettings(): void {
  const glossary = parseDocumentGlossaryTextarea(
    documentGlossaryTextarea.value,
    documentGlossarySourceLang.value,
    documentGlossaryTargetLang.value
  )
  const saved = save({
    documentTranslationEnabled: documentTranslationEnabled.checked,
    documentTranslationMaxFileBytes: Number(documentTranslationMaxFileMb.value) * 1024 * 1024,
    documentTranslationMaxPages: Number(documentTranslationMaxPages.value),
    documentTranslationMaxOcrImages: Number(documentTranslationMaxOcrImages.value),
    documentTranslationCacheMaxBytes: Number(documentTranslationCacheMaxMb.value) * 1024 * 1024,
    documentTranslationCacheMaxAgeDays: Number(documentTranslationCacheMaxAgeDays.value),
    documentGlossary: glossary
  })
  void saved.then((ok) => {
    if (ok) renderDocumentGlossaryStatus(glossary)
  })
}

/**
 * 将术语条目格式化为设置页可编辑的逐行文本。
 * @param entries 当前术语条目。
 * @returns 每行一条的术语文本。
 * @author zhenghq
 */
function formatDocumentGlossaryEntries(entries: readonly DocumentGlossaryEntry[]): string {
  return entries.map((entry) => {
    const columns = [entry.source, entry.target, entry.sourceLang ?? '', entry.targetLang ?? '']
    while (columns.length > 2 && !columns[columns.length - 1]) columns.pop()
    return columns.join(' => ')
  }).join('\n')
}

/**
 * 解析设置页术语文本，支持 =>、制表符、逗号与 JSON 数组导入内容。
 * @param text 逐行术语文本。
 * @param defaultSourceLang 未在条目中声明时使用的源语言。
 * @param defaultTargetLang 未在条目中声明时使用的目标语言。
 * @returns 规范化后的术语表；条目为空时保留稳定空版本。
 * @author zhenghq
 */
function parseDocumentGlossaryTextarea(
  text: string,
  defaultSourceLang: string,
  defaultTargetLang: string
): DocumentGlossary {
  const entries: unknown[] = []
  let parsedJson: unknown
  const trimmed = text.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      parsedJson = JSON.parse(trimmed)
    } catch {
      parsedJson = undefined
    }
  }
  const rawEntries = Array.isArray(parsedJson)
    ? parsedJson
    : parsedJson && typeof parsedJson === 'object' && Array.isArray((parsedJson as { entries?: unknown }).entries)
      ? (parsedJson as { entries: unknown[] }).entries
      : trimmed.split(/\r?\n/gu)
  for (const rawEntry of rawEntries) {
    if (entries.length >= 500) break
    const candidate = typeof rawEntry === 'string'
      ? parseDocumentGlossaryLine(rawEntry)
      : parseDocumentGlossaryObject(rawEntry)
    if (!candidate) continue
    entries.push({
      source: candidate.source,
      target: candidate.target,
      sourceLang: candidate.sourceLang || defaultSourceLang,
      targetLang: candidate.targetLang || defaultTargetLang
    })
  }
  return normalizeDocumentGlossary({ entries })
}

/**
 * 将单行术语文本解析为条目；支持箭头、制表符和逗号分隔，支持可选语言列。
 * @param line 术语文本行。
 * @returns 原始术语条目或 null。
 * @author zhenghq
 */
function parseDocumentGlossaryLine(line: string): DocumentGlossaryEntry | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  const arrow = trimmed.split(/\s*=>\s*/u)
  if (arrow.length >= 2 && arrow[0]?.trim() && arrow[1]?.trim()) {
    return {
      source: arrow[0].trim(),
      target: arrow[1].trim(),
      ...(arrow[2]?.trim() ? { sourceLang: arrow[2].trim() } : {}),
      ...(arrow[3]?.trim() ? { targetLang: arrow[3].trim() } : {})
    }
  }
  const columns = trimmed.split(/\t+|,\s*/u).map((part) => part.trim())
  if (columns.length >= 2 && columns[0] && columns[1]) {
    return {
      source: columns[0],
      target: columns[1],
      ...(columns[2] ? { sourceLang: columns[2] } : {}),
      ...(columns[3] ? { targetLang: columns[3] } : {})
    }
  }
  return null
}

/**
 * 将 JSON 术语对象解析为条目。
 * @param value 未知 JSON 值。
 * @returns 原始术语条目或 null。
 * @author zhenghq
 */
function parseDocumentGlossaryObject(value: unknown): DocumentGlossaryEntry | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const source = typeof record.source === 'string' ? record.source.trim() : ''
  const target = typeof record.target === 'string' ? record.target.trim() : ''
  if (!source || !target) return null
  return {
    source,
    target,
    ...(typeof record.sourceLang === 'string' && record.sourceLang.trim()
      ? { sourceLang: record.sourceLang.trim() }
      : {}),
    ...(typeof record.targetLang === 'string' && record.targetLang.trim()
      ? { targetLang: record.targetLang.trim() }
      : {})
  }
}

/**
 * 更新术语表状态提示，避免把状态写入用户输入。
 * @param glossary 当前术语表。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDocumentGlossaryStatus(glossary: DocumentGlossary): void {
  documentGlossaryStatus.textContent = t('settings.document.glossaryStatus', {
    count: glossary.entries.length,
    version: glossary.version
  })
}

/**
 * 从本地文本、CSV、TSV 或 JSON 文件导入术语表并保存。
 * @param file 用户选择的文件。
 * @returns 导入完成后的 Promise。
 * @author zhenghq
 */
async function importDocumentGlossary(file: File): Promise<void> {
  try {
    const text = await file.text()
    documentGlossaryTextarea.value = text
    const glossary = parseDocumentGlossaryTextarea(
      text,
      documentGlossarySourceLang.value,
      documentGlossaryTargetLang.value
    )
    renderDocumentGlossaryStatus(glossary)
    await save({ documentGlossary: glossary })
    renderDocumentGlossaryStatus(glossary)
  } catch (error) {
    flash(t('settings.document.glossaryImportFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  } finally {
    documentGlossaryFile.value = ''
  }
}

/**
 * 确认后仅清空文档翻译缓存。
 * @returns 清空完成后的 Promise。
 * @author zhenghq
 */
async function clearDocumentTranslationCache(): Promise<void> {
  if (!window.confirm(t('settings.document.cacheClearConfirm'))) return
  try {
    await window.api.clearDocumentTranslationCache()
    flash(t('settings.document.cacheCleared'))
  } catch (error) {
    flash(t('settings.document.cacheClearFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 将键盘事件录入为手动翻译快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleManualTranslationHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  manualTranslationHotkey.value = accelerator
  saveManualTranslationHotkey()
}

/**
 * 将键盘事件录入为网页阅读器快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleWebReaderHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  webReaderHotkey.value = accelerator
  saveWebReaderHotkey()
}

/**
 * 将键盘事件录入为文档翻译快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleDocumentTranslationHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  documentTranslationHotkey.value = accelerator
  saveDocumentTranslationHotkey()
}

/**
 * 清空手动翻译快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearManualTranslationHotkey(): void {
  manualTranslationHotkey.value = ''
  saveManualTranslationHotkey()
}

/**
 * 清空网页阅读器快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearWebReaderHotkey(): void {
  webReaderHotkey.value = ''
  saveWebReaderHotkey()
}

/**
 * 清空文档翻译快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearDocumentTranslationHotkey(): void {
  documentTranslationHotkey.value = ''
  saveDocumentTranslationHotkey()
}

/**
 * 保存弹窗自动隐藏时长。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveAutoHide(): void {
  void save({ autoHideMs: Number(autohide.value) })
}

/**
 * 保存 macOS Dock 栏图标显示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveDockIconVisibility(): void {
  void save({ showDockIcon: showDockIcon.checked })
}

/**
 * 保存开机自启动开关。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveAutoLaunch(): void {
  if (portableInfo?.enabled !== false) return
  void save({ autoLaunch: autoLaunch.checked })
}

/**
 * 保存译文朗读使用的语音引擎并更新隐私说明。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveSpeechProvider(): void {
  const provider = speechProvider.value as SpeechProvider
  updateSpeechProviderHint(provider)
  void save({ speechProvider: provider })
}

/**
 * 保存网页全文翻译开关、范围、上限和默认显示模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveWebTranslationSettings(): void {
  void save({
    webTranslationEnabled: webTranslationEnabled.checked,
    webTranslationScope: webTranslationScope.value as Settings['webTranslationScope'],
    webTranslationMaxBlocks: Number(webTranslationMaxBlocks.value),
    webTranslationMaxChars: Number(webTranslationMaxChars.value),
    webTranslationConcurrency: Number(webTranslationConcurrency.value),
    webTranslationDefaultMode: webTranslationDefaultMode.value as Settings['webTranslationDefaultMode'],
    webTranslationImageOcrEnabled: webTranslationImageOcrEnabled.checked,
    webTranslationImageOcrMaxImages: Number(webTranslationImageOcrMaxImages.value),
    webTranslationImageOcrMinSize: Number(webTranslationImageOcrMinSize.value),
    webTranslationImageOcrOverlay: webTranslationImageOcrOverlay.value as Settings['webTranslationImageOcrOverlay']
  })
}

/**
 * 保存 OCR 引擎偏好、快捷键、语言、放大倍率和兜底开关。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveOcrSettings(): void {
  const accelerator = ocrHotkey.value.trim()
  const quickAccelerator = ocrQuickHotkey.value.trim()
  if (isCopyShortcut(accelerator)) {
    flash(t('error.copyShortcutAsOcrHotkey'), 'warning')
    ocrHotkey.focus()
    ocrHotkey.select()
    return
  }
  if (isCopyShortcut(quickAccelerator)) {
    flash(t('error.copyShortcutAsOcrHotkey'), 'warning')
    ocrQuickHotkey.focus()
    ocrQuickHotkey.select()
    return
  }
  const win7 = latestOcrStatus?.win7Compatibility === true
  void save({
    ocrEnginePreference: win7 ? 'tesseract' : ocrEnginePreference.value as OcrEnginePreference,
    ocrHotkey: accelerator,
    ocrQuickHotkey: quickAccelerator,
    ocrLang: ocrLang.value,
    ocrScale: Number(ocrScale.value),
    ocrTesseractEnabled: win7 ? true : ocrTesseractEnabled.checked
  })
}

/**
 * 记录 OCR 快捷键的键盘按下事件并立即保存。
 * @param event 用户按下快捷键产生的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  ocrHotkey.value = accelerator
  saveOcrSettings()
}

/**
 * 记录快捷 OCR 快捷键的键盘按下事件并立即保存。
 * @param event 用户按下快捷键产生的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleOcrQuickHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  ocrQuickHotkey.value = accelerator
  saveOcrSettings()
}

/**
 * 清空快捷 OCR 快捷键并立即保存空值。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearOcrQuickHotkey(): void {
  ocrQuickHotkey.value = ''
  saveOcrSettings()
}

/**
 * 保存代理模式并更新自定义输入框状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveProxyMode(): void {
  updateProxyFields(proxyMode.value)
  void save({ proxyMode: proxyMode.value as Settings['proxyMode'] })
}

/**
 * 保存自定义代理规则。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveProxyRules(): void {
  void save({ proxyRules: proxyRules.value.trim() })
}

/**
 * 保存代理绕过规则。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveProxyBypassRules(): void {
  void save({ proxyBypassRules: proxyBypassRules.value.trim() })
}

/**
 * 切换 AI 表单忙碌状态，防止请求期间产生新草稿或重复提交。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setAiBusy(busy: boolean): void {
  aiBusy = busy
  aiFields.disabled = busy
  if (busy) closeAiModelOptions()
}

/**
 * 仅在没有草稿时回填 AI 配置；密钥状态总是反映已保存设置。
 * @param settings 主进程公开设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiSettings(settings: Settings): void {
  if (!aiFormDirty) {
    aiEnabled.checked = settings.aiEnabled
    aiStream.checked = settings.aiStreamEnabled
    aiProtocol.value = settings.aiProtocol
    aiBaseUrl.value = settings.aiBaseUrl
    aiModel.value = ''
    aiApiKey.value = ''
    aiModelsDraft = settings.aiTranslationModels.map((model) => ({ ...model }))
    renderAiModels()
  }
  aiFields.setAttribute('aria-label', t('settings.ai.title'))
  aiModelsTitle.textContent = t('settings.multiAi.title')
  aiModelsHint.textContent = t('settings.multiAi.hint')
  aiModelsEmpty.textContent = t('settings.multiAi.empty')
  aiModelsList.setAttribute('aria-label', aiModelsTitle.textContent)
  aiModelAdd.textContent = t('settings.multiAi.add')
  aiFields.disabled = aiBusy
  aiApiKeyStatus.textContent = settings.aiApiKeyConfigured
    ? t('settings.ai.apiKeyConfigured')
    : t('settings.ai.apiKeyMissing')
  aiApiKeyStatus.className = settings.aiApiKeyConfigured
    ? 'ai-api-key-status configured'
    : 'ai-api-key-status'
  aiClearKey.disabled = !settings.aiApiKeyConfigured
  aiClearKey.hidden = !settings.aiApiKeyConfigured
  if (isAiModelOpen()) renderAiModelOptions()
}

/**
 * 渲染共享表头和模型草稿行。编辑字段仅更新数据，不重建正在输入的节点，也不修改稳定 ID。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiModels(): void {
  aiModelsEmpty.hidden = aiModelsDraft.length > 0
  aiModelColumns.hidden = aiModelsDraft.length === 0
  aiModelsList.replaceChildren(...aiModelsDraft.map((model, index) => {
    const row = document.createElement('li')
    row.className = 'model-settings-row'
    for (const [field, key] of [['name', 'settings.multiAi.displayName'], ['model', 'settings.ai.model']] as const) {
      const label = document.createElement('label')
      const caption = document.createElement('span')
      caption.className = 'ai-model-caption'
      caption.dataset.i18n = key
      caption.textContent = t(key)
      const input = document.createElement('input')
      input.type = 'text'
      input.value = model[field]
      input.autocomplete = 'off'
      input.addEventListener('input', () => {
        model[field] = input.value
        markAiFormDirty()
      })
      label.append(caption, input)
      row.append(label)
    }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'ai-model-remove'
    remove.dataset.i18nAttr = 'aria-label:settings.multiAi.remove;title:settings.multiAi.remove'
    remove.setAttribute('aria-label', t('settings.multiAi.remove'))
    remove.title = t('settings.multiAi.remove')
    remove.textContent = '×'
    remove.addEventListener('click', () => {
      aiModelsDraft = aiModelsDraft.filter((entry) => entry.id !== model.id)
      markAiFormDirty()
      renderAiModels()
      const next = aiModelsList.children[Math.min(index, aiModelsDraft.length - 1)]
      const focusTarget = next?.lastElementChild as HTMLButtonElement | undefined
      if (focusTarget) focusTarget.focus()
      else aiModelAdd.focus()
    })
    row.append(remove)
    return row
  }))
}

/**
 * 将手输或发现的模型加入草稿，为新行分配与名称无关的稳定 ID。
 * @param value 模型标识原始值。
 * @returns 添加成功返回 true；为空或重复返回 false。
 * @author zhenghq
 */
function addAiModel(value: string): boolean {
  const model = value.trim()
  if (!model) return false
  if (aiModelsDraft.some((entry) => entry.model.trim().toLocaleLowerCase() === model.toLocaleLowerCase())) {
    flash(t('settings.multiAi.duplicate'), 'warning')
    return false
  }
  aiModelsDraft.push({ id: crypto.randomUUID(), name: model, model })
  aiModel.value = ''
  markAiFormDirty()
  renderAiModels()
  closeAiModelOptions()
  return true
}

// 模型组合框状态：候选模型全量列表、当前展示列表与键盘高亮下标
let aiModelCandidates: string[] = []
let aiModelVisibleOptions: string[] = []
let aiModelActiveIndex = -1

/**
 * 更新模型组合框的候选列表，并同步已展开的下拉内容。
 * @param models 主进程返回的可用模型名称列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function setAiModelCandidates(models: string[]): void {
  aiModelCandidates = models
  if (!aiModelOptions.hidden) renderAiModelOptions()
}

/**
 * 判断模型下拉是否处于展开状态。
 * @returns 展开返回 true，收起返回 false。
 * @author zhenghq
 */
function isAiModelOpen(): boolean {
  return !aiModelOptions.hidden
}

/**
 * 按当前输入值过滤尚未添加的候选模型，并渲染可滚动下拉选项。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiModelOptions(): void {
  const keyword = aiModel.value.trim().toLowerCase()
  const added = new Set(aiModelsDraft.map(({ model }) => model.trim().toLocaleLowerCase()))
  aiModelVisibleOptions = aiModelCandidates.filter((model) =>
    !added.has(model.trim().toLocaleLowerCase()) && model.toLowerCase().includes(keyword))

  aiModelOptions.replaceChildren()
  if (aiModelVisibleOptions.length === 0) {
    const empty = document.createElement('li')
    empty.className = 'model-combobox-empty'
    empty.textContent = aiModelCandidates.length === 0
      ? t('settings.ai.modelsEmpty')
      : t('settings.ai.modelsNoMatch')
    aiModelOptions.append(empty)
    setAiModelActiveIndex(-1)
    return
  }

  const currentModel = aiModel.value.trim()
  aiModelVisibleOptions.forEach((model, index) => {
    const option = document.createElement('li')
    option.className = 'model-combobox-option'
    option.id = `ai-model-option-${index}`
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', model === currentModel ? 'true' : 'false')
    option.textContent = model
    // 鼠标选择保留输入焦点；触屏仍可滚动列表，不在按下瞬间提交。
    option.addEventListener('mousedown', (event) => event.preventDefault())
    option.addEventListener('click', () => commitAiModelOption(index))
    aiModelOptions.append(option)
  })

  const selectedIndex = aiModelVisibleOptions.indexOf(currentModel)
  setAiModelActiveIndex(selectedIndex)
}

/**
 * 设置键盘高亮项，并滚动到可见区域。
 * @param index 高亮项在当前展示列表中的下标，-1 表示不高亮。
 * @returns 无返回值。
 * @author zhenghq
 */
function setAiModelActiveIndex(index: number): void {
  aiModelActiveIndex = index
  const options = Array.from(aiModelOptions.querySelectorAll<HTMLLIElement>('.model-combobox-option'))
  options.forEach((option, optionIndex) => {
    option.classList.toggle('active', optionIndex === index)
  })
  if (index < 0 || index >= options.length) {
    aiModel.removeAttribute('aria-activedescendant')
    return
  }
  aiModel.setAttribute('aria-activedescendant', options[index].id)
  options[index].scrollIntoView({ block: 'nearest' })
}

/**
 * 根据输入框在可视区域内的位置调整下拉方向与最大高度。
 * 下方剩余空间不足时向上展开，保证列表始终可见且可滚动。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateAiModelOptionsPlacement(): void {
  const anchor = aiModel.getBoundingClientRect()
  const spaceBelow = window.innerHeight - anchor.bottom - 12
  const spaceAbove = anchor.top - 12
  const openAbove = spaceBelow < 140 && spaceAbove > spaceBelow
  aiModelOptions.classList.toggle('above', openAbove)
  const available = Math.max(96, Math.floor(openAbove ? spaceAbove : spaceBelow))
  aiModelOptions.style.maxHeight = `${Math.min(220, available)}px`
}

/**
 * 展开模型下拉列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function openAiModelOptions(): void {
  renderAiModelOptions()
  aiModelOptions.hidden = false
  updateAiModelOptionsPlacement()
  aiModel.setAttribute('aria-expanded', 'true')
  aiModelToggle.setAttribute('aria-expanded', 'true')
}

/**
 * 收起模型下拉列表并清理高亮状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function closeAiModelOptions(): void {
  aiModelOptions.hidden = true
  aiModel.setAttribute('aria-expanded', 'false')
  aiModelToggle.setAttribute('aria-expanded', 'false')
  aiModel.removeAttribute('aria-activedescendant')
  aiModelActiveIndex = -1
}

/**
 * 将选中的候选模型加入草稿列表。
 * @param index 候选模型在当前展示列表中的下标。
 * @returns 无返回值。
 * @author zhenghq
 */
function commitAiModelOption(index: number): void {
  const model = aiModelVisibleOptions[index]
  if (!model) return
  if (addAiModel(model)) {
    aiModel.focus()
    closeAiModelOptions()
  }
}

/**
 * 处理模型输入框的键盘导航：上下移动高亮、回车确认、Esc 收起。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAiModelKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!isAiModelOpen()) {
      openAiModelOptions()
      if (aiModelVisibleOptions.length > 0 && aiModelActiveIndex < 0) {
        setAiModelActiveIndex(event.key === 'ArrowDown' ? 0 : aiModelVisibleOptions.length - 1)
      }
      return
    }
    if (aiModelVisibleOptions.length === 0) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    const total = aiModelVisibleOptions.length
    const nextIndex = aiModelActiveIndex < 0
      ? (step === 1 ? 0 : total - 1)
      : (aiModelActiveIndex + step + total) % total
    setAiModelActiveIndex(nextIndex)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (isAiModelOpen() && aiModelActiveIndex >= 0) commitAiModelOption(aiModelActiveIndex)
    else addAiModel(aiModel.value)
    return
  }
  if (event.key === 'Escape' && isAiModelOpen()) {
    event.preventDefault()
    closeAiModelOptions()
  }
}

/**
 * 切换模型下拉的展开与收起状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function toggleAiModelOptions(): void {
  if (isAiModelOpen()) {
    closeAiModelOptions()
    return
  }
  openAiModelOptions()
  aiModel.focus()
}

/**
 * 将 AI 检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiStatus(status: AiCheckStatus): void {
  aiStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  aiStatus.className = status.ok
    ? 'status ai-status online'
    : 'status ai-status offline'
  aiStatus.dataset.code = status.code
}

/**
 * 将模型列表加载结果展示为结构化状态提示。
 * @param result 主进程返回的模型列表结果。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiModelListResult(result: AiModelListResult): void {
  setAiModelCandidates(result.models)
  if (result.state === 'success') {
    aiModelStatus.textContent = result.models.length > 0
      ? t('settings.ai.modelsLoaded', { count: result.models.length })
      : t('settings.ai.modelsEmpty')
    aiModelStatus.className = 'status ai-model-status online'
  } else if (result.state === 'unsupported') {
    aiModelStatus.textContent = result.message || t('settings.ai.modelsUnsupported')
    aiModelStatus.className = 'status ai-model-status'
  } else {
    aiModelStatus.textContent = result.message || t('settings.ai.modelsLoadFailed')
    aiModelStatus.className = 'status ai-model-status offline'
  }
  aiModelStatus.dataset.state = result.state
}

/**
 * 按操作需要保存共享连接，或一并保存模型草稿；只有写入成功才清除已提交的输入。
 * @param includeModels 是否同时提交模型列表和 AI 通道选项。
 * @returns 写入成功返回 true；校验或保存失败返回 false。
 * @author zhenghq
 */
async function persistAiConfig(includeModels: boolean): Promise<boolean> {
  const pending = includeModels ? aiModel.value.trim() : ''
  // 未点击添加的手输项只进入提交快照，写入失败时保留原输入和模型列表。
  const draft = pending ? [...aiModelsDraft, { id: crypto.randomUUID(), name: pending, model: pending }] : aiModelsDraft
  const models = includeModels ? normalizeAiTranslationModels(draft) : undefined
  if (models && models.length !== draft.length) {
    const missing = draft.some(({ model }) => !model.trim())
    flash(t(missing ? 'settings.multiAi.missingModel' : 'settings.multiAi.duplicate'), 'warning')
    return false
  }
  try {
    const settings = await window.api.setAiConfig({
      protocol: aiProtocol.value as AiProtocol,
      baseUrl: aiBaseUrl.value.trim(),
      apiKey: aiApiKey.value,
      ...(models ? { enabled: aiEnabled.checked, stream: aiStream.checked, models } : {})
    })
    if (includeModels) aiFormDirty = false
    aiApiKey.value = ''
    renderSettings(settings)
    return true
  } catch (error) {
    flash(t('settings.ai.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
    return false
  }
}

/**
 * 保存 AI 表单和模型草稿，确认成功后更新发现列表。
 * @returns 保存及发现完成后的 Promise。
 * @author zhenghq
 */
async function saveAiConfig(): Promise<void> {
  if (aiBusy) return
  setAiBusy(true)
  try {
    if (!await persistAiConfig(true)) return
    flash(t('settings.ai.saved'))
    await listAiModels()
  } finally {
    setAiBusy(false)
  }
}

/**
 * 确认后显式清除主进程安全保存的 AI API Key。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearAiApiKey(): Promise<void> {
  if (aiBusy || !window.confirm(t('settings.ai.clearConfirm'))) return

  setAiBusy(true)
  try {
    const settings = await window.api.clearAiApiKey()
    renderSettings(settings)
    aiStatus.textContent = t('settings.ai.clearedHint')
    aiStatus.className = 'status ai-status'
    delete aiStatus.dataset.code
    flash(t('settings.ai.clearedFlash'))
  } catch (error) {
    flash(t('settings.ai.clearFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setAiBusy(false)
  }
}

/**
 * 刷新模型列表前保存共享连接，避免把尚未确认的模型草稿一并保存。
 * @returns 刷新完成后的 Promise。
 * @author zhenghq
 */
async function refreshAiModels(): Promise<void> {
  if (aiBusy) return
  setAiBusy(true)
  try {
    if (await persistAiConfig(false)) await listAiModels()
  } finally {
    setAiBusy(false)
  }
}

/**
 * 根据当前 AI 配置加载可用模型列表。
 * @returns 加载完成后的 Promise。
 * @author zhenghq
 */
async function listAiModels(): Promise<void> {
  aiModelStatus.textContent = t('settings.ai.modelsLoading')
  aiModelStatus.className = 'status ai-model-status'
  delete aiModelStatus.dataset.state
  try {
    renderAiModelListResult(await window.api.listAiModels())
  } catch (error) {
    renderAiModelListResult({
      state: 'error',
      models: [],
      message: (error as Error).message || t('settings.ai.modelsLoadFailedManual')
    })
  }
}

/**
 * 确认当前 AI 配置和模型已保存，再检测首个模型，避免把旧配置的检测误报成成功。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkAi(): Promise<void> {
  if (aiBusy) return
  setAiBusy(true)
  try {
    aiStatus.textContent = ''
    aiStatus.className = 'status ai-status'
    delete aiStatus.dataset.code
    if (!await persistAiConfig(true)) return
    aiStatus.textContent = t('settings.ai.checking')
    renderAiStatus(await window.api.checkAi())
  } catch (error) {
    renderAiStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.ai.checkFailed')
    })
  } finally {
    setAiBusy(false)
  }
}

/**
 * 显示通道优先级，标出第一个可用通道；所有通道均可拖动或使用箭头排序。
 * @param settings 当前已保存设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationChannelOrder(settings: Settings): void {
  finishTranslationChannelDrag()
  translationServiceNotes.textContent = t('settings.channelOrder.serviceNotes')
  translationChannelOrderList.setAttribute('aria-label', t('settings.channels.title'))
  translationChannelOrderList.setAttribute('aria-busy', String(translationChannelOrderBusy))
  const channels = getTranslationChannels(settings)
  let hasAvailableChannel = false
  translationChannelOrderList.replaceChildren(...channels.map(({ id, model }, index) => {
    const row = document.createElement('li')
    row.dataset.channelId = id
    const available = isTranslationChannelAvailable(id, settings)
    if (available && !hasAvailableChannel) {
      row.dataset.priority = 'first-available'
      hasAvailableChannel = true
    }
    const content = document.createElement('div')
    content.className = 'channel-order-row'
    const label = document.createElement('span')
    label.className = 'channel-order-label'
    const name = translationChannelLabel(id, settings, localeRuntime.translator)
    const channel = model ? t('settings.channelOrder.aiModel', { name }) : name
    const title = document.createElement('span')
    title.className = 'channel-order-name'
    title.textContent = name
    label.append(title)
    if (model) {
      const type = document.createElement('span')
      type.className = 'channel-order-ai'
      type.textContent = 'AI'
      label.append(type)
    }
    if (!available) {
      const unavailable = document.createElement('span')
      unavailable.className = 'channel-order-unavailable'
      unavailable.textContent = t('settings.channelOrder.unavailable')
      label.append(unavailable)
    }
    const handle = document.createElement('span')
    handle.className = 'channel-order-handle'
    handle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01"/></svg>'
    handle.title = t('settings.channelOrder.drag', { channel })
    handle.setAttribute('aria-hidden', 'true')
    handle.draggable = !translationChannelOrderBusy
    bindTranslationChannelDrag(row, handle, id)
    const rank = document.createElement('span')
    rank.className = 'channel-order-rank'
    rank.textContent = String(index + 1).padStart(2, '0')
    rank.setAttribute('aria-hidden', 'true')
    const identity = document.createElement('div')
    identity.className = 'channel-order-identity'
    identity.append(handle, rank, label)
    const actions = document.createElement('div')
    actions.className = 'channel-order-actions'
    for (const direction of [-1, 1] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'channel-order-move'
      button.innerHTML = direction < 0
        ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12V4m-3 3 3-3 3 3"/></svg>'
        : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4v8m-3-3 3 3 3-3"/></svg>'
      const description = t(direction < 0 ? 'settings.channelOrder.up' : 'settings.channelOrder.down', { channel })
      button.setAttribute('aria-label', description)
      button.title = description
      button.disabled = translationChannelOrderBusy || index + direction < 0 || index + direction >= channels.length
      button.addEventListener('click', () => void moveTranslationChannel(id, direction))
      actions.append(button)
    }
    content.append(identity, actions)
    row.append(content)
    return row
  }))
}

/**
 * 清除退离、取消或放置时的目标位置反馈。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearTranslationChannelDropTarget(): void {
  if (translationChannelDropTarget) delete translationChannelDropTarget.dataset.dropPosition
  translationChannelDropTarget = null
}

/**
 * 结束当前列表拖动；设置广播重绘时也取消旧行上的拖动。
 * @returns 无返回值。
 * @author zhenghq
 */
function finishTranslationChannelDrag(): void {
  clearTranslationChannelDropTarget()
  if (translationChannelDragSource) delete translationChannelDragSource.dataset.dragging
  translationChannelDragSource = null
}

/**
 * 校验拖动确实来自本列表当前行；悬停时只检查 MIME 类型，放置时再校验载荷。
 * @param event 原生拖放事件。
 * @param target 放置目标行。
 * @returns 合法的源行，否则为空。
 * @author zhenghq
 */
function getTranslationChannelDragSource(event: DragEvent, target: HTMLLIElement): HTMLLIElement | null {
  const source = translationChannelDragSource
  if (translationChannelOrderBusy || !source || source === target
    || source.parentElement !== translationChannelOrderList || target.parentElement !== translationChannelOrderList
    || !event.dataTransfer?.types.includes(translationChannelDragType)) return null
  if (event.type === 'drop' && event.dataTransfer.getData(translationChannelDragType) !== source.dataset.channelId) return null
  return source
}

/**
 * 判断指针是否在目标行的上半部，用于决定插入方向。
 * @param event 原生拖放事件。
 * @param row 目标行。
 * @returns 是否应插入到目标之前。
 * @author zhenghq
 */
function isTranslationChannelDropBefore(event: DragEvent, row: HTMLLIElement): boolean {
  const { top, height } = row.getBoundingClientRect()
  return event.clientY < top + height / 2
}

/**
 * 将手柄连接到本列表的原生拖放事件，并显示行前或行后的插入位置。
 * @param row 当前通道行。
 * @param handle 拖动手柄。
 * @param id 当前行的稳定通道 ID。
 * @returns 无返回值。
 * @author zhenghq
 */
function bindTranslationChannelDrag(row: HTMLLIElement, handle: HTMLElement, id: string): void {
  handle.addEventListener('dragstart', (event) => {
    if (translationChannelOrderBusy || row.parentElement !== translationChannelOrderList || !event.dataTransfer) {
      event.preventDefault()
      return
    }
    finishTranslationChannelDrag()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(translationChannelDragType, id)
    translationChannelDragSource = row
    row.dataset.dragging = 'true'
  })
  handle.addEventListener('dragend', () => {
    if (translationChannelDragSource === row) finishTranslationChannelDrag()
  })
  row.addEventListener('dragover', (event) => {
    if (!getTranslationChannelDragSource(event, row) || !event.dataTransfer) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (translationChannelDropTarget !== row) clearTranslationChannelDropTarget()
    translationChannelDropTarget = row
    row.dataset.dropPosition = isTranslationChannelDropBefore(event, row) ? 'before' : 'after'
  })
  row.addEventListener('dragleave', (event) => {
    if (translationChannelDropTarget !== row || (event.relatedTarget instanceof Node && row.contains(event.relatedTarget))) return
    clearTranslationChannelDropTarget()
  })
  row.addEventListener('drop', (event) => {
    const source = getTranslationChannelDragSource(event, row)
    if (!source) return
    event.preventDefault()
    finishTranslationChannelDrag()
    void dropTranslationChannel(source.dataset.channelId ?? '', id, isTranslationChannelDropBefore(event, row))
  })
}

/**
 * 将源通道抽出并插入目标的前后，保留其他通道的相对顺序。
 * @param id 源通道 ID。
 * @param targetId 目标通道 ID。
 * @param before 是否插入到目标之前。
 * @returns 保存完成后的 Promise；无效或不改变顺序时不写入。
 * @author zhenghq
 */
async function dropTranslationChannel(id: string, targetId: string, before: boolean): Promise<void> {
  if (!latestSettings || translationChannelOrderBusy || id === targetId) return
  const order = getTranslationChannels(latestSettings).map((channel) => channel.id)
  const index = order.indexOf(id)
  if (index < 0) return
  order.splice(index, 1)
  const target = order.indexOf(targetId)
  if (target < 0) return
  const destination = before ? target : target + 1
  if (destination === index) return
  order.splice(destination, 0, id)
  await saveTranslationChannelOrder(order, id)
}

/**
 * 通过键盘可操作的按钮将通道与相邻项交换。
 * @param id 要移动的稳定通道 ID。
 * @param direction 移动方向：-1 上移，1 下移。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function moveTranslationChannel(id: string, direction: -1 | 1): Promise<void> {
  if (!latestSettings || translationChannelOrderBusy) return
  const order = getTranslationChannels(latestSettings).map((channel) => channel.id)
  const index = order.indexOf(id)
  const destination = index + direction
  if (index < 0 || destination < 0 || destination >= order.length) return
  order[index] = order[destination]
  order[destination] = id
  await saveTranslationChannelOrder(order, id, direction)
}

/**
 * 串行保存排序，仅回显确认顺序；失败时保留最新已确认的列表。
 * @param order 待保存的完整通道顺序。
 * @param id 移动的通道 ID，用于恢复键盘焦点。
 * @param direction 键盘移动方向；拖放时不传入。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveTranslationChannelOrder(order: string[], id: string, direction?: -1 | 1): Promise<void> {
  if (!latestSettings || translationChannelOrderBusy) return
  const restoreFocus = direction !== undefined && translationChannelOrderList.contains(document.activeElement)
  translationChannelOrderBusy = true
  renderTranslationChannelOrder(latestSettings)
  try {
    renderSettings(await window.api.setSettings({ translationChannelOrder: order }))
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    translationChannelOrderBusy = false
    renderTranslationChannelOrder(latestSettings)
    if (restoreFocus && direction !== undefined && document.activeElement === document.body) {
      const row = Array.from(translationChannelOrderList.children).find((item) => (item as HTMLElement).dataset.channelId === id)
      const buttons = row?.querySelectorAll<HTMLButtonElement>('button')
      const preferred = buttons?.[direction < 0 ? 0 : 1]
      const focusTarget = preferred?.disabled ? row?.querySelector<HTMLButtonElement>('button:not(:disabled)') : preferred
      focusTarget?.focus()
    }
  }
}

/**
 * 设置钉钉操作按钮的忙碌状态，避免用户重复提交请求。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setDingTalkBusy(busy: boolean): void {
  dingTalkSave.disabled = busy
  dingTalkCheck.disabled = busy
  dingTalkClearSecret.disabled = busy || !dingTalkSecretStatus.classList.contains('configured')
}

/**
 * 设置 Bilibili Index-Translate 控件的忙碌状态，避免重复保存或检测。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setBiliIndexBusy(busy: boolean): void {
  biliIndexEnabled.disabled = busy
  biliIndexModel.disabled = busy
  biliIndexCheck.disabled = busy
}

/**
 * 将 Bilibili Index-Translate 检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderBiliIndexStatus(status: BilibiliIndexCheckStatus): void {
  biliIndexStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  biliIndexStatus.className = status.ok
    ? 'status bili-index-status online'
    : 'status bili-index-status offline'
  biliIndexStatus.dataset.code = status.code
}

/**
 * 保存 Bilibili Index-Translate 启用状态和模型选择。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveBiliIndexConfig(): Promise<void> {
  setBiliIndexBusy(true)
  try {
    const settings = await window.api.setSettings({
      biliIndexTranslateEnabled: biliIndexEnabled.checked,
      biliIndexTranslateModel: biliIndexModel.value as Settings['biliIndexTranslateModel']
    })
    renderSettings(settings)
    biliIndexStatus.textContent = settings.biliIndexTranslateEnabled
      ? t('settings.biliIndex.enabledHint')
      : t('settings.biliIndex.disabled')
    biliIndexStatus.className = 'status bili-index-status'
    delete biliIndexStatus.dataset.code
    flash(t('settings.biliIndex.saved'))
  } catch (error) {
    renderSettings(await window.api.getSettings())
    flash(t('settings.biliIndex.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  } finally {
    setBiliIndexBusy(false)
  }
}

/**
 * 检测 Bilibili Index-Translate 在线翻译链路。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkBiliIndexConfig(): Promise<void> {
  setBiliIndexBusy(true)
  biliIndexStatus.textContent = t('settings.biliIndex.checking')
  biliIndexStatus.className = 'status bili-index-status'
  delete biliIndexStatus.dataset.code
  try {
    renderBiliIndexStatus(await window.api.checkBiliIndexTranslate())
  } catch (error) {
    renderBiliIndexStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.biliIndex.checkFailed')
    })
  } finally {
    setBiliIndexBusy(false)
  }
}

/**
 * 将钉钉检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDingTalkStatus(status: DingTalkCheckStatus): void {
  dingTalkStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  dingTalkStatus.className = status.ok
    ? 'status dingtalk-status online'
    : 'status dingtalk-status offline'
  dingTalkStatus.dataset.code = status.code
}

/**
 * 保存钉钉启用状态、应用标识和可选的新 ClientSecret。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveDingTalkConfig(): Promise<void> {
  setDingTalkBusy(true)
  try {
    const settings = await window.api.setDingTalkConfig({
      enabled: dingTalkEnabled.checked,
      corpId: dingTalkCorpId.value,
      clientId: dingTalkClientId.value,
      clientSecret: dingTalkClientSecret.value
    })
    renderSettings(settings)
    flash(t('settings.dingTalk.saved'))
  } catch (error) {
    flash(t('settings.dingTalk.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setDingTalkBusy(false)
  }
}

/**
 * 确认后显式清除主进程安全保存的钉钉 ClientSecret。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearDingTalkClientSecret(): Promise<void> {
  if (!window.confirm(t('settings.dingTalk.clearConfirm'))) return

  setDingTalkBusy(true)
  try {
    const settings = await window.api.clearDingTalkSecret()
    renderSettings(settings)
    dingTalkStatus.textContent = t('settings.dingTalk.secretCleared')
    dingTalkStatus.className = 'status dingtalk-status'
    delete dingTalkStatus.dataset.code
    flash(t('settings.dingTalk.clearedFlash'))
  } catch (error) {
    flash(t('settings.dingTalk.clearFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setDingTalkBusy(false)
  }
}

/**
 * 检测已保存的钉钉凭证、鉴权和文本翻译链路。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkDingTalkConfig(): Promise<void> {
  setDingTalkBusy(true)
  dingTalkStatus.textContent = t('settings.dingTalk.checking')
  dingTalkStatus.className = 'status dingtalk-status'
  delete dingTalkStatus.dataset.code
  try {
    renderDingTalkStatus(await window.api.checkDingTalk())
  } catch (error) {
    renderDingTalkStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.dingTalk.checkFailed')
    })
  } finally {
    setDingTalkBusy(false)
  }
}

/**
 * 设置微软翻译控件的忙碌状态，避免重复保存或检测。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setMicrosoftBusy(busy: boolean): void {
  microsoftEnabled.disabled = busy
  microsoftCheck.disabled = busy
}

/**
 * 将微软翻译检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderMicrosoftStatus(status: MicrosoftCheckStatus): void {
  microsoftStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  microsoftStatus.className = status.ok
    ? 'status microsoft-status online'
    : 'status microsoft-status offline'
  microsoftStatus.dataset.code = status.code
}

/**
 * 通过普通设置接口保存免订阅微软翻译启用状态。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveMicrosoftEnabled(): Promise<void> {
  setMicrosoftBusy(true)
  try {
    const settings = await window.api.setSettings({ microsoftEnabled: microsoftEnabled.checked })
    renderSettings(settings)
    microsoftStatus.textContent = settings.microsoftEnabled
      ? t('settings.microsoft.enabledHint')
      : t('settings.microsoft.disabled')
    microsoftStatus.className = 'status microsoft-status'
    delete microsoftStatus.dataset.code
    flash(t('settings.microsoft.saved'))
  } catch (error) {
    renderSettings(await window.api.getSettings())
    flash(t('settings.microsoft.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setMicrosoftBusy(false)
  }
}

/**
 * 检测免订阅微软 Bing 网页鉴权和文本翻译链路。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkMicrosoftConfig(): Promise<void> {
  setMicrosoftBusy(true)
  microsoftStatus.textContent = t('settings.microsoft.checking')
  microsoftStatus.className = 'status microsoft-status'
  delete microsoftStatus.dataset.code
  try {
    renderMicrosoftStatus(await window.api.checkMicrosoft())
  } catch (error) {
    renderMicrosoftStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.microsoft.checkFailed')
    })
  } finally {
    setMicrosoftBusy(false)
  }
}

/**
 * 切换 DeepLX 配置区域的忙碌状态。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setDeepLxBusy(busy: boolean): void {
  deeplxSave.disabled = busy
  deeplxCheck.disabled = busy
}

/**
 * 保存自建 DeepLX 多地址。
 * @param showFeedback 是否显示全局保存结果提示。
 * @returns 配置是否保存成功。
 * @author zhenghq
 */
async function saveDeepLxConfig(showFeedback = true): Promise<boolean> {
  setDeepLxBusy(true)
  try {
    const settings = await window.api.setDeepLxConfig({
      url: deeplxUrl.value.trim()
    })
    renderSettings(settings)
    if (showFeedback) flash(t('settings.deepLx.saved'))
    return true
  } catch (error) {
    const message = (error as Error).message || t('common.unknownError')
    if (showFeedback) {
      flash(t('settings.deepLx.saveFailed', { message }), 'error')
    } else {
      deeplxStatus.textContent = t('settings.deepLx.statusSaveFailed', { message })
      deeplxStatus.className = 'status offline'
    }
    return false
  } finally {
    setDeepLxBusy(false)
  }
}

/**
 * 检测自建 DeepLX 服务在线状态。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkDeepLxStatus(): Promise<void> {
  setDeepLxBusy(true)
  deeplxStatus.textContent = t('settings.deepLx.checking')
  deeplxStatus.className = 'status'
  try {
    const saved = await saveDeepLxConfig(false)
    if (!saved) return
    setDeepLxBusy(true)
    const status = await window.api.checkDeepLx()
    if (status.online) {
      deeplxStatus.textContent = `✓ ${status.message || t('settings.deepLx.online')}`
      deeplxStatus.className = 'status online'
    } else {
      deeplxStatus.textContent = `✗ ${status.message || t('settings.deepLx.offline')}`
      deeplxStatus.className = 'status offline'
    }
  } catch (error) {
    deeplxStatus.textContent = t('settings.deepLx.checkFailed', { message: (error as Error).message || t('common.unknownError') })
    deeplxStatus.className = 'status offline'
  } finally {
    setDeepLxBusy(false)
  }
}

/**
 * 复制 DeepLX Docker 部署命令。
 * @returns 复制完成后的 Promise。
 * @author zhenghq
 */
async function copyDockerCommand(): Promise<void> {
  try {
    await window.api.copy(dockerCmd.value)
    flash(t('settings.deepLx.copied'))
  } catch {
    flash(t('popup.copyFailed'))
  }
}

/**
 * 打开 DeepLX 部署文档。
 * @returns 无返回值。
 * @author zhenghq
 */
function openDeployDocument(): void {
  window.api.openDeployDoc()
}

/**
 * 根据平台能力刷新设置页文档翻译入口的禁用状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDocumentTranslationCapability(): void {
  const supported = documentTranslationCapability?.supported ?? false
  openDocumentTranslation.disabled = !supported
  documentTranslationUnsupported.hidden = supported
  if (supported) return
  const reason = documentTranslationCapability?.reason === 'windows-7-unsupported'
    ? t('document.error.windows7Unsupported')
    : t('settings.document.unsupported')
  documentTranslationUnsupported.textContent = reason
  openDocumentTranslation.title = reason
}

/**
 * 打开独立文档翻译工作台。
 * @returns 无返回值。
 * @author zhenghq
 */
function openDocumentTranslationWorkspace(): void {
  if (!documentTranslationCapability?.supported) return
  window.api.openDocumentWorkspace()
}

/**
 * 查询文档翻译平台能力并初始化入口状态。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeDocumentTranslationEntry(): Promise<void> {
  try {
    documentTranslationCapability = await window.api.getDocumentPlatformCapability()
  } catch {
    documentTranslationCapability = { supported: false, reason: 'unsupported-platform' }
  }
  renderDocumentTranslationCapability()
}

/**
 * 确认后关闭设置窗口并停止后台翻译服务。
 * @returns 无返回值。
 * @author zhenghq
 */
function requestStopService(): void {
  const confirmed = window.confirm(t('settings.service.stopConfirm'))
  if (!confirmed) return
  window.api.stopService()
}

void initializeWindowTitlebar()
initializeSettingsTabs()

themeMode.addEventListener('change', saveThemeMode)
uiLocale.addEventListener('change', () => void saveUiLocale())
window.api.onSettingsChanged((settings) => {
  uiLocale.value = settings.uiLocale
  uiLocale.dataset.currentLocale = settings.uiLocale
})
window.api.onShortcutRegistrationChanged((states) => renderShortcutRegistrationStates(states))
for (const card of themePresetCards) card.addEventListener('click', () => saveThemePreset(card))
targetLang.addEventListener('change', saveTargetLanguage)
sourceLang.addEventListener('change', saveSourceLanguage)
triggerMode.addEventListener('change', saveTriggerMode)
tripleSpaceTranslationEnabled.addEventListener('change', saveTripleSpaceTranslationEnabled)
autoShowSelectionButton.addEventListener('change', saveAutoShowSelectionButton)
doubleClickSelectionButtonEnabled.addEventListener('change', saveDoubleClickSelectionButtonEnabled)
hotkey.addEventListener('change', saveHotkey)
hotkey.addEventListener('keydown', handleTranslationHotkeyKeydown)
manualTranslationHotkey.addEventListener('change', saveManualTranslationHotkey)
manualTranslationHotkey.addEventListener('keydown', handleManualTranslationHotkeyKeydown)
manualTranslationHotkeyClear.addEventListener('click', clearManualTranslationHotkey)
webReaderHotkey.addEventListener('change', saveWebReaderHotkey)
webReaderHotkey.addEventListener('keydown', handleWebReaderHotkeyKeydown)
webReaderHotkeyClear.addEventListener('click', clearWebReaderHotkey)
documentTranslationHotkey.addEventListener('change', saveDocumentTranslationHotkey)
documentTranslationHotkey.addEventListener('keydown', handleDocumentTranslationHotkeyKeydown)
documentTranslationHotkeyClear.addEventListener('click', clearDocumentTranslationHotkey)
documentTranslationEnabled.addEventListener('change', saveDocumentTranslationSettings)
documentTranslationMaxFileMb.addEventListener('change', saveDocumentTranslationSettings)
documentTranslationMaxPages.addEventListener('change', saveDocumentTranslationSettings)
documentTranslationMaxOcrImages.addEventListener('change', saveDocumentTranslationSettings)
documentTranslationCacheMaxMb.addEventListener('change', saveDocumentTranslationSettings)
documentTranslationCacheMaxAgeDays.addEventListener('change', saveDocumentTranslationSettings)
documentGlossaryTextarea.addEventListener('change', saveDocumentTranslationSettings)
documentGlossarySourceLang.addEventListener('change', saveDocumentTranslationSettings)
documentGlossaryTargetLang.addEventListener('change', saveDocumentTranslationSettings)
documentGlossaryImport.addEventListener('click', () => documentGlossaryFile.click())
documentGlossaryFile.addEventListener('change', () => {
  const [file] = documentGlossaryFile.files ?? []
  if (file) void importDocumentGlossary(file)
})
clearDocumentTranslationCacheButton.addEventListener('click', () => {
  void clearDocumentTranslationCache()
})
realtimeSubtitleAudioSource.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleAsrProvider.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleAsrProvider.addEventListener('change', renderRealtimeSubtitleProviderSettings)
realtimeSubtitleDeepgramSave.addEventListener('click', () => void saveRealtimeSubtitleDeepgramConfig())
realtimeSubtitleDeepgramClear.addEventListener('click', () => void clearRealtimeSubtitleDeepgramConfig())
realtimeSubtitleWhisperSave.addEventListener('click', () => void saveRealtimeSubtitleWhisperConfig())
realtimeSubtitleWhisperClear.addEventListener('click', () => void clearRealtimeSubtitleWhisperConfig())
realtimeSubtitleWebSocketUrl.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleDashScopeSave.addEventListener('click', () => void saveRealtimeSubtitleDashScopeConfig())
realtimeSubtitleDashScopeClear.addEventListener('click', () => void clearRealtimeSubtitleDashScopeConfig())
realtimeSubtitleOpenAIRealtimeSave.addEventListener('click', () => void saveRealtimeSubtitleOpenAIRealtimeConfig())
realtimeSubtitleOpenAIRealtimeClear.addEventListener('click', () => void clearRealtimeSubtitleOpenAIRealtimeConfig())
realtimeSubtitleGeminiSave.addEventListener('click', () => void saveRealtimeSubtitleGeminiConfig())
realtimeSubtitleGeminiClear.addEventListener('click', () => void clearRealtimeSubtitleGeminiConfig())
realtimeSubtitleRecognitionLang.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleDisplayMode.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleFontSize.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleHideAfter.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleTextColor.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleClickThrough.addEventListener('change', saveRealtimeSubtitleSettings)
realtimeSubtitleHotkey.addEventListener('change', saveRealtimeSubtitleHotkey)
realtimeSubtitleHotkey.addEventListener('keydown', handleRealtimeSubtitleHotkeyKeydown)
realtimeSubtitleHotkeyClear.addEventListener('click', clearRealtimeSubtitleHotkey)
realtimeSubtitleStart.addEventListener('click', () => void startRealtimeSubtitle())
realtimeSubtitlePause.addEventListener('click', () => void pauseRealtimeSubtitle())
realtimeSubtitleResume.addEventListener('click', () => void resumeRealtimeSubtitle())
realtimeSubtitleStop.addEventListener('click', () => void stopRealtimeSubtitle())
realtimeSubtitleOpenScreenRecording.addEventListener('click', () => void openRealtimeSubtitleScreenRecordingSettings())
autohide.addEventListener('change', saveAutoHide)
showDockIcon.addEventListener('change', saveDockIconVisibility)
autoLaunch.addEventListener('change', saveAutoLaunch)
speechProvider.addEventListener('change', saveSpeechProvider)
webTranslationEnabled.addEventListener('change', saveWebTranslationSettings)
webTranslationScope.addEventListener('change', saveWebTranslationSettings)
webTranslationMaxBlocks.addEventListener('change', saveWebTranslationSettings)
webTranslationMaxChars.addEventListener('change', saveWebTranslationSettings)
webTranslationConcurrency.addEventListener('change', saveWebTranslationSettings)
webTranslationDefaultMode.addEventListener('change', saveWebTranslationSettings)
webTranslationImageOcrEnabled.addEventListener('change', saveWebTranslationSettings)
webTranslationImageOcrMaxImages.addEventListener('change', saveWebTranslationSettings)
webTranslationImageOcrMinSize.addEventListener('change', saveWebTranslationSettings)
webTranslationImageOcrOverlay.addEventListener('change', saveWebTranslationSettings)
ocrEnginePreference.addEventListener('change', saveOcrSettings)
ocrHotkey.addEventListener('change', saveOcrSettings)
ocrHotkey.addEventListener('keydown', handleOcrHotkeyKeydown)
ocrQuickHotkey.addEventListener('change', saveOcrSettings)
ocrQuickHotkey.addEventListener('keydown', handleOcrQuickHotkeyKeydown)
ocrQuickHotkeyClear.addEventListener('click', clearOcrQuickHotkey)
ocrLang.addEventListener('change', saveOcrSettings)
ocrScale.addEventListener('change', saveOcrSettings)
ocrTesseractEnabled.addEventListener('change', saveOcrSettings)
proxyMode.addEventListener('change', saveProxyMode)
proxyRules.addEventListener('change', saveProxyRules)
proxyBypassRules.addEventListener('change', saveProxyBypassRules)
dingTalkSave.addEventListener('click', () => void saveDingTalkConfig())
dingTalkClearSecret.addEventListener('click', () => void clearDingTalkClientSecret())
dingTalkCheck.addEventListener('click', () => void checkDingTalkConfig())
biliIndexEnabled.addEventListener('change', () => void saveBiliIndexConfig())
biliIndexModel.addEventListener('change', () => void saveBiliIndexConfig())
biliIndexCheck.addEventListener('click', () => void checkBiliIndexConfig())
aiSave.addEventListener('click', () => void saveAiConfig())
aiRefreshModels.addEventListener('click', () => void refreshAiModels())
aiCheck.addEventListener('click', () => void checkAi())
aiClearKey.addEventListener('click', () => void clearAiApiKey())
aiModelAdd.addEventListener('click', () => {
  if (!aiModel.value.trim()) {
    aiModel.focus()
    return
  }
  if (addAiModel(aiModel.value)) {
    aiModel.focus()
    closeAiModelOptions()
  }
})
// 任一可编辑 AI 字段变化后都视为未保存草稿；在保存成功前，设置广播不得回填旧值。
aiEnabled.addEventListener('change', markAiFormDirty)
aiStream.addEventListener('change', markAiFormDirty)
aiProtocol.addEventListener('change', markAiFormDirty)
aiBaseUrl.addEventListener('input', markAiFormDirty)
aiApiKey.addEventListener('input', markAiFormDirty)
// 模型组合框交互：点击箭头展开、输入实时过滤、键盘导航、点击外部收起
aiModelToggle.addEventListener('mousedown', (event) => event.preventDefault())
aiModelToggle.addEventListener('click', toggleAiModelOptions)
aiModel.addEventListener('input', () => {
  markAiFormDirty()
  if (!isAiModelOpen()) return
  renderAiModelOptions()
  updateAiModelOptionsPlacement()
})
aiModel.addEventListener('focus', () => openAiModelOptions())
aiModel.addEventListener('click', () => {
  // Esc 收起后再次点击输入框应能重新展开
  if (!isAiModelOpen()) openAiModelOptions()
})
aiModel.addEventListener('keydown', handleAiModelKeydown)
aiModel.addEventListener('blur', closeAiModelOptions)
document.addEventListener('pointerdown', (event) => {
  // 设置窗口可能是后台可见窗口，且其矩形与其它应用划词区域重叠。主进程
  // 全局钩子无法区分真实点击与矩形重叠；只有事件送达本页面才能安全恢复
  // 设置页的键盘输入能力。
  window.api.notifySettingsWindowPointerDown()
  const target = event.target as Node | null
  if (target && aiModel.parentElement?.contains(target)) return
  closeAiModelOptions()
})
// 面板滚动或窗口尺寸变化时重新计算下拉方向与高度
document.addEventListener(
  'scroll',
  () => {
    if (isAiModelOpen()) updateAiModelOptionsPlacement()
  },
  true
)
window.addEventListener('resize', () => {
  if (isAiModelOpen()) updateAiModelOptionsPlacement()
})
microsoftEnabled.addEventListener('change', () => void saveMicrosoftEnabled())
microsoftCheck.addEventListener('click', () => void checkMicrosoftConfig())
deeplxSave.addEventListener('click', () => void saveDeepLxConfig())
deeplxCheck.addEventListener('click', () => void checkDeepLxStatus())
dockerCopy.addEventListener('click', () => void copyDockerCommand())
openDoc.addEventListener('click', openDeployDocument)
openDocumentTranslation.addEventListener('click', openDocumentTranslationWorkspace)
stopServiceButton.addEventListener('click', requestStopService)
checkUpdateButton.addEventListener('click', () => void checkApplicationUpdate())
updateActionButton.addEventListener('click', () => void runUpdateAction())
updateCancelButton.addEventListener('click', () => void cancelUpdateDownload())
openReleaseButton.addEventListener('click', () => void openApplicationRelease())
removeQuarantineButton.addEventListener('click', () => void removeMacOSQuarantine())
window.api.onSettingsChanged((settings) => {
  renderSettings(settings)
  if (latestUpdateStatus) renderUpdateStatus(latestUpdateStatus)
})
window.api.onRealtimeSubtitleUpdate(renderRealtimeSubtitleStatus)
window.api.onUpdateStatusChanged(renderUpdateStatus)
window.api.onShortcutGuideOpen(showShortcutGuide)
reopenShortcutGuideButton.addEventListener('click', showShortcutGuide)
shortcutGuideCloseButton.addEventListener('click', () => void dismissShortcutGuide())
shortcutGuideConfirmButton.addEventListener('click', () => void dismissShortcutGuide())
for (const button of document.querySelectorAll<HTMLButtonElement>('[data-settings-tab][data-settings-focus]')) {
  button.addEventListener('click', () => openShortcutGuideTarget(button))
}
document.addEventListener('keydown', handleShortcutGuideKeydown)

void initialize()
void window.api.getRealtimeSubtitleStatus().then(renderRealtimeSubtitleStatus)

// ---- 日志查看面板 ----

import type { LogEntry } from '../../shared/types'

const logsList = document.getElementById('logs-list') as HTMLElement
const logsStatus = document.getElementById('logs-status') as HTMLElement
const logsSearch = document.getElementById('logs-search') as HTMLInputElement
const logsFilterInfo = document.getElementById('logs-filter-info') as HTMLInputElement
const logsFilterWarn = document.getElementById('logs-filter-warn') as HTMLInputElement
const logsFilterError = document.getElementById('logs-filter-error') as HTMLInputElement
const logsTogglePauseButton = document.getElementById('logs-toggle-pause') as HTMLButtonElement
const logsClearButton = document.getElementById('logs-clear') as HTMLButtonElement
const logsExportButton = document.getElementById('logs-export') as HTMLButtonElement

/** 日志列表 DOM 渲染上限，超出时移除最旧节点，保持界面流畅。 */
const LOGS_RENDER_LIMIT = 500

/** 日志面板的全部条目（含被过滤的），清空视图前与缓冲同步。 */
let logsViewEntries: LogEntry[] = []
/** 暂停期间暂存的增量日志，恢复后统一补显。 */
let logsPendingEntries: LogEntry[] = []
let logsPaused = false
let logsFollowTail = true
let logsInitialized = false

/**
 * 将日志级别映射到过滤复选框状态，console.log 归入信息级别展示。
 * @param entry 日志条目。
 * @returns 该级别当前是否允许展示。
 * @author zhenghq
 */
function isLogLevelVisible(entry: LogEntry): boolean {
  if (entry.level === 'error') return logsFilterError.checked
  if (entry.level === 'warn') return logsFilterWarn.checked
  return logsFilterInfo.checked
}

/**
 * 判断日志条目是否通过当前级别过滤与关键字搜索。
 * @param entry 日志条目。
 * @returns 通过过滤时返回 true。
 * @author zhenghq
 */
function isLogEntryVisible(entry: LogEntry): boolean {
  if (!isLogLevelVisible(entry)) return false
  const keyword = logsSearch.value.trim().toLowerCase()
  if (!keyword) return true
  return entry.message.toLowerCase().includes(keyword) || entry.scope.toLowerCase().includes(keyword)
}

/**
 * 创建单条日志的 DOM 节点。
 * @param entry 日志条目。
 * @returns 日志行元素。
 * @author zhenghq
 */
function createLogRow(entry: LogEntry): HTMLElement {
  const row = document.createElement('div')
  row.className = `log-row log-level-${entry.level}`
  const time = document.createElement('span')
  time.className = 'log-time'
  time.textContent = entry.ts.slice(11, 19)
  const level = document.createElement('span')
  level.className = 'log-level'
  level.textContent = entry.level.toUpperCase()
  const scope = document.createElement('span')
  scope.className = 'log-scope'
  scope.textContent = `[${entry.scope}]`
  const message = document.createElement('span')
  message.className = 'log-message'
  message.textContent = entry.message
  row.append(time, level, scope, message)
  return row
}

/**
 * 裁剪日志列表至渲染上限，丢弃最旧的 DOM 节点。
 * @returns 无返回值。
 * @author zhenghq
 */
function trimLogsList(): void {
  while (logsList.childElementCount > LOGS_RENDER_LIMIT) {
    logsList.firstElementChild?.remove()
  }
}

/**
 * 将日志条目追加渲染到列表（应用过滤），并保持尾部跟随或裁剪。
 * @param entries 待追加的日志条目。
 * @returns 无返回值。
 * @author zhenghq
 */
function appendLogRows(entries: LogEntry[]): void {
  const fragment = document.createDocumentFragment()
  for (const entry of entries) {
    if (isLogEntryVisible(entry)) fragment.append(createLogRow(entry))
  }
  logsList.append(fragment)
  trimLogsList()
  if (logsFollowTail) logsList.scrollTop = logsList.scrollHeight
}

/**
 * 按当前过滤条件全量重建日志列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function rerenderLogsList(): void {
  logsList.textContent = ''
  appendLogRows(logsViewEntries)
}

/**
 * 接收主进程增量日志：暂停时暂存，否则直接展示。
 * @param entries 增量日志条目批次。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleIncomingLogEntries(entries: LogEntry[]): void {
  if (logsPaused) {
    logsPendingEntries.push(...entries)
    return
  }
  logsViewEntries.push(...entries)
  appendLogRows(entries)
}

/**
 * 初始化日志面板：拉取历史、订阅增量、绑定工具栏事件（幂等）。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeLogsPanel(): Promise<void> {
  if (logsInitialized) return
  logsInitialized = true
  logsViewEntries = await window.api.getLogHistory()
  appendLogRows(logsViewEntries)
  window.api.onLogEntry(handleIncomingLogEntries)

  for (const filter of [logsFilterInfo, logsFilterWarn, logsFilterError]) {
    filter.addEventListener('change', rerenderLogsList)
  }
  logsSearch.addEventListener('input', rerenderLogsList)
  logsList.addEventListener('scroll', () => {
    // 用户上滚时暂停自动跟随，回到底部附近时恢复
    const distanceToBottom = logsList.scrollHeight - logsList.scrollTop - logsList.clientHeight
    logsFollowTail = distanceToBottom < 24
  })
  logsTogglePauseButton.addEventListener('click', () => {
    logsPaused = !logsPaused
    logsTogglePauseButton.textContent = logsPaused ? t('settings.logs.resume') : t('settings.logs.pause')
    if (!logsPaused && logsPendingEntries.length > 0) {
      const pending = logsPendingEntries
      logsPendingEntries = []
      logsViewEntries.push(...pending)
      appendLogRows(pending)
    }
  })
  logsClearButton.addEventListener('click', () => {
    // 仅清空界面视图，不影响主进程内存缓冲与日志文件
    logsViewEntries = []
    logsPendingEntries = []
    logsList.textContent = ''
  })
  logsExportButton.addEventListener('click', () => {
    void (async () => {
      const savedPath = await window.api.exportLogs()
      if (savedPath === null) return
      logsStatus.textContent = t('settings.logs.exportedTo', { path: savedPath })
      setTimeout(() => { logsStatus.textContent = '' }, 4000)
    })()
  })
}

// 切换到日志 Tab 时懒初始化：打开瞬间补历史，之后接增量推送
for (const button of settingsTabButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.tab === 'logs') void initializeLogsPanel()
  })
}
// 通过 URL 查询参数直达日志 Tab 时同样需要初始化
if (readSettingsTabFromHash() === 'logs') void initializeLogsPanel()

// ---- 取词诊断面板 ----

const diagnosticsSummary = document.getElementById('diagnostics-summary') as HTMLElement
const diagnosticsExportButton = document.getElementById('diagnostics-export') as HTMLButtonElement
const diagnosticsStatus = document.getElementById('diagnostics-status') as HTMLElement
const diagnosticsSection = document.getElementById('diagnostics-section') as HTMLElement
const diagnosticsBody = document.getElementById('diagnostics-body') as HTMLElement
const diagnosticsToggle = document.getElementById('diagnostics-toggle') as HTMLButtonElement
/** 取词诊断面板收起状态持久化使用的本地缓存键。 */
const DIAGNOSTICS_COLLAPSED_STORAGE_KEY = 'selection-translator.settings.diagnostics-collapsed'
let diagnosticsInitialized = false

/** 入口展示名对应的词条 key。 */
const DIAGNOSTIC_ENTRY_KEYS: Record<string, string> = {
  button: 'settings.diagnostics.entry.button',
  hotkey: 'settings.diagnostics.entry.hotkey',
  auto: 'settings.diagnostics.entry.auto'
}

/** 命中级别展示名对应的词条 key。 */
const DIAGNOSTIC_LEVEL_KEYS: Record<string, string> = {
  'native-read': 'settings.diagnostics.level.nativeRead',
  'copy-polled': 'settings.diagnostics.level.copyPolled',
  'copy-late': 'settings.diagnostics.level.copyLate',
  failed: 'settings.diagnostics.level.failed'
}

/** 失败原因展示名对应的词条 key。 */
const DIAGNOSTIC_REASON_KEYS: Record<string, string> = {
  empty: 'settings.diagnostics.reason.empty',
  timeout: 'settings.diagnostics.reason.timeout',
  unsupported: 'settings.diagnostics.reason.unsupported',
  permission: 'settings.diagnostics.reason.permission',
  unknown: 'settings.diagnostics.reason.unknown'
}

/**
 * 渲染单日诊断摘要为 DOM 节点。
 * @param date 日期字符串。
 * @param summary 当日聚合摘要。
 * @returns 单日诊断卡片元素。
 * @author zhenghq
 */
function renderDiagnosticDay(date: string, summary: {
  total: number
  byEntry: Record<string, number>
  byLevel: Record<string, number>
  byReason: Record<string, number>
  topApps: { app: string; count: number }[]
}): HTMLElement {
  const day = document.createElement('div')
  day.className = 'diagnostics-day'

  const title = document.createElement('div')
  title.className = 'diagnostics-day-title'
  title.textContent = t('settings.diagnostics.dayTitle', { date, count: summary.total })
  day.appendChild(title)

  // 入口 × 级别矩阵
  const matrix = document.createElement('div')
  matrix.className = 'diagnostics-matrix'
  for (const [entry, count] of Object.entries(summary.byEntry)) {
    const item = document.createElement('div')
    item.className = 'diagnostics-matrix-item'
    const label = document.createElement('span')
    label.className = 'diagnostics-matrix-label'
    label.textContent = DIAGNOSTIC_ENTRY_KEYS[entry] ? t(DIAGNOSTIC_ENTRY_KEYS[entry]!) : entry
    const value = document.createElement('span')
    value.className = 'diagnostics-matrix-value'
    value.textContent = String(count)
    item.appendChild(label)
    item.appendChild(value)
    matrix.appendChild(item)
  }
  day.appendChild(matrix)

  // 级别分布
  const levelRow = document.createElement('div')
  levelRow.className = 'diagnostics-matrix'
  for (const [level, count] of Object.entries(summary.byLevel)) {
    const item = document.createElement('div')
    item.className = 'diagnostics-matrix-item'
    const label = document.createElement('span')
    label.className = 'diagnostics-matrix-label'
    label.textContent = DIAGNOSTIC_LEVEL_KEYS[level] ? t(DIAGNOSTIC_LEVEL_KEYS[level]!) : level
    const value = document.createElement('span')
    value.className = 'diagnostics-matrix-value'
    value.textContent = String(count)
    item.appendChild(label)
    item.appendChild(value)
    levelRow.appendChild(item)
  }
  day.appendChild(levelRow)

  // 失败原因
  const reasonKeys = Object.keys(summary.byReason)
  if (reasonKeys.length > 0) {
    const reasons = document.createElement('div')
    reasons.className = 'diagnostics-reasons'
    const subtitle = document.createElement('div')
    subtitle.className = 'diagnostics-subtitle'
    subtitle.textContent = t('settings.diagnostics.failureReasons')
    reasons.appendChild(subtitle)
    for (const reason of reasonKeys) {
      const tag = document.createElement('span')
      tag.className = 'diagnostics-tag'
      const reasonLabel = DIAGNOSTIC_REASON_KEYS[reason] ? t(DIAGNOSTIC_REASON_KEYS[reason]!) : reason
      tag.textContent = `${reasonLabel} ${summary.byReason[reason]}`
      reasons.appendChild(tag)
    }
    day.appendChild(reasons)
  }

  // 失败应用 Top 5
  if (summary.topApps.length > 0) {
    const apps = document.createElement('div')
    apps.className = 'diagnostics-apps'
    const subtitle = document.createElement('div')
    subtitle.className = 'diagnostics-subtitle'
    subtitle.textContent = t('settings.diagnostics.topApps')
    apps.appendChild(subtitle)
    for (const item of summary.topApps) {
      const tag = document.createElement('span')
      tag.className = 'diagnostics-tag'
      tag.textContent = `${item.app} ${item.count}`
      apps.appendChild(tag)
    }
    day.appendChild(apps)
  }

  return day
}

/**
 * 恢复取词诊断面板的收起状态并同步按钮文案。
 * @returns 无返回值。
 * @author zhenghq
 */
function restoreDiagnosticsCollapsedState(): void {
  let collapsed = false
  try {
    collapsed = window.localStorage.getItem(DIAGNOSTICS_COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    // 本地缓存不可用时保持展开状态。
  }
  diagnosticsSection.classList.toggle('diagnostics-collapsed', collapsed)
  diagnosticsBody.hidden = collapsed
  diagnosticsToggle.ariaExpanded = String(!collapsed)
  diagnosticsToggle.textContent = collapsed ? t('settings.diagnostics.expand') : t('settings.diagnostics.collapse')
}

/**
 * 切换取词诊断面板的收起与展开状态，并持久化到本地缓存。
 * @returns 无返回值。
 * @author zhenghq
 */
function toggleDiagnosticsCollapsed(): void {
  const expanded = nextDiagnosticsExpandedState(diagnosticsToggle.ariaExpanded === 'true')
  diagnosticsSection.classList.toggle('diagnostics-collapsed', !expanded)
  diagnosticsBody.hidden = !expanded
  diagnosticsToggle.ariaExpanded = String(expanded)
  diagnosticsToggle.textContent = expanded ? t('settings.diagnostics.collapse') : t('settings.diagnostics.expand')
  try {
    window.localStorage.setItem(DIAGNOSTICS_COLLAPSED_STORAGE_KEY, expanded ? '0' : '1')
  } catch {
    // 本地缓存不可用时仍允许用户手动切换。
  }
}

/**
 * 按当前界面语言重新拉取并渲染取词诊断摘要。
 * @returns 刷新完成后的 Promise。
 * @author zhenghq
 */
async function refreshDiagnosticsSummary(): Promise<void> {
  const summary = await window.api.getCaptureDiagnosticsSummary()
  diagnosticsSummary.textContent = ''

  const dates = Object.keys(summary.days).sort()
  if (dates.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'diagnostics-empty'
    empty.textContent = t('settings.diagnostics.empty')
    diagnosticsSummary.appendChild(empty)
  } else {
    for (const date of dates) {
      diagnosticsSummary.appendChild(renderDiagnosticDay(date, summary.days[date]!))
    }
  }
}

/**
 * 初始化取词诊断面板：拉取摘要、绑定导出与收起切换按钮（幂等）。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeDiagnosticsPanel(): Promise<void> {
  if (diagnosticsInitialized) return
  diagnosticsInitialized = true
  restoreDiagnosticsCollapsedState()
  await refreshDiagnosticsSummary()

  diagnosticsExportButton.addEventListener('click', () => {
    void (async () => {
      const savedPath = await window.api.exportCaptureDiagnostics()
      if (savedPath === null) return
      diagnosticsStatus.textContent = t('settings.diagnostics.exportedTo', { path: savedPath })
      setTimeout(() => { diagnosticsStatus.textContent = '' }, 4000)
    })()
  })
  diagnosticsToggle.addEventListener('click', toggleDiagnosticsCollapsed)
}

// 切换到日志 Tab 时懒初始化诊断面板
for (const button of settingsTabButtons) {
  button.addEventListener('click', () => {
    if (button.dataset.tab === 'logs') void initializeDiagnosticsPanel()
  })
}
if (readSettingsTabFromHash() === 'logs') void initializeDiagnosticsPanel()

/**
 * 界面语言切换后刷新所有动态文案，同时保留表单值、当前 Tab、滚动位置与面板展开状态。
 * @param locale 切换后的界面语言。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleLocaleChanged(locale: Locale): void {
  // 语言名称与提示属于词条内容，按新语言重渲染并恢复当前表单值。
  if (latestSettings) {
    renderSettings(latestSettings)
  } else {
    populateLanguageSelects()
  }
  updateTriggerHint(triggerMode.value as TriggerMode)
  updateSpeechProviderHint(speechProvider.value as SpeechProvider)
  renderDocumentTranslationCapability()
  renderOptionalComponents()

  // 更新区与 OCR 状态由主进程消息驱动，使用缓存状态按新语言重渲染。
  if (latestUpdateStatus) renderUpdateStatus(latestUpdateStatus)
  if (latestOcrStatus) renderOcrStatus(latestOcrStatus)
  renderShortcutRegistrationStates(latestShortcutRegistrationStates)
  if (latestRealtimeSubtitleStatus) renderRealtimeSubtitleStatus(latestRealtimeSubtitleStatus, true)

  if (logsInitialized) {
    logsTogglePauseButton.textContent = logsPaused ? t('settings.logs.resume') : t('settings.logs.pause')
  }
  if (diagnosticsInitialized) {
    restoreDiagnosticsCollapsedState()
    void refreshDiagnosticsSummary()
  }

  // 保存反馈与状态提示属于动态文本，切换后清空，避免残留旧语言。
  savedEl.classList.remove('visible')
}

localeRuntime.onLocaleChanged(handleLocaleChanged)
void initializeDocumentTranslationEntry()

const componentStates = new Map<ComponentId, ComponentStatus>()
const componentActions = new Set<ComponentId>()
const componentsContainer = document.getElementById('optional-components')!

/** 渲染固定资源状态，复用设置页主题和自适应布局；无参数、无返回值。@author zhenghq */
function renderOptionalComponents(): void {
  const rows = [...componentStates.values()].map(status => {
    const row = document.createElement('div')
    row.className = 'field'
    const label = document.createElement('p')
    const name = status.id === 'pdf-runtime' ? t('components.pdfRuntimeName') : status.id === 'tesseract-runtime' ? t('components.tesseractRuntimeName') : status.id === 'paddle-runtime' ? t('components.runtimeName') : status.id === 'paddle-models' ? t('components.text23') : t('components.text24')
    const state = status.state === 'unavailable' ? status.message ?? t('components.runtimeUnpublished') : status.state === 'ready' ? t('components.text25') : status.state === 'downloading'
      ? t('components.downloading', { percent: Math.floor(status.transferred / status.total * 100) }) : status.state === 'failed' ? t('components.text26') : t('components.text27')
    label.textContent = t('components.row', { name, mib: (status.total / 1024 / 1024).toFixed(2), bytes: status.total.toLocaleString(), license: status.license, state })
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'btn'
    button.textContent = status.state === 'downloading' ? t('components.text28') : status.state === 'ready' ? t('components.text29') : t('components.text30')
    button.disabled = status.state === 'unavailable' || status.state === 'ready' || (componentActions.has(status.id) && status.state !== 'downloading')
    button.addEventListener('click', () => { void changeOptionalComponent(status) })
    row.append(label, button)
    if (status.message) {
      const message = document.createElement('p')
      message.className = 'field-hint'
      message.textContent = status.message
      row.append(message)
    }
    return row
  })
  componentsContainer.replaceChildren(...rows)
}

/** 读取离线组件状态并保留主进程下载进度；无参数、无返回值。@author zhenghq */
async function refreshOptionalComponents(): Promise<void> {
  try {
    for (const status of await window.api.getOptionalComponents()) componentStates.set(status.id, status)
    renderOptionalComponents()
  } catch (error) { componentsContainer.textContent = t('components.readFailed', { error: String(error) }) }
}

/** 安装、取消及重试均仅传固定 ID；参数为当前状态，无返回值。@author zhenghq */
async function changeOptionalComponent(status: ComponentStatus): Promise<void> {
  if (status.state !== 'downloading' && componentActions.has(status.id)) return
  componentActions.add(status.id)
  renderOptionalComponents()
  try {
    if (status.state === 'downloading') await window.api.cancelOptionalComponent(status.id)
    else await window.api.installOptionalComponent(status.id)
  } catch (error) {
    componentStates.set(status.id, { ...status, state: 'failed', message: t('components.actionFailed', { error: String(error) }) })
    renderOptionalComponents()
  } finally {
    componentActions.delete(status.id)
    await refreshOptionalComponents()
    void window.api.getOcrStatus().then(renderOcrStatus).catch(() => {})
  }
}

const unsubscribeComponentProgress = window.api.onOptionalComponentProgress(progress => {
  const status = componentStates.get(progress.id)
  if (status) { componentStates.set(progress.id, { ...status, ...progress }); renderOptionalComponents() }
  else void refreshOptionalComponents()
})
window.addEventListener('beforeunload', unsubscribeComponentProgress, { once: true })

void refreshOptionalComponents()
