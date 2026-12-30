/**
 * 设置页表单元素引用职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */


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

export { targetLang, uiLocale, themeMode, themePresetCards, sourceLang, triggerMode, tripleSpaceTranslationEnabled, triggerHint, autoShowSelectionButton, doubleClickSelectionButtonEnabled, hotkey, manualTranslationHotkey, manualTranslationHotkeyClear, webReaderHotkey, webReaderHotkeyClear, documentTranslationHotkey, documentTranslationHotkeyClear, documentTranslationEnabled, documentTranslationMaxFileMb, documentTranslationMaxPages, documentTranslationMaxOcrImages, documentTranslationCacheMaxMb, documentTranslationCacheMaxAgeDays, documentGlossarySourceLang, documentGlossaryTargetLang, documentGlossaryTextarea, documentGlossaryImport, documentGlossaryFile, documentGlossaryStatus, clearDocumentTranslationCacheButton, realtimeSubtitleAudioSource, realtimeSubtitleAsrProvider, realtimeSubtitleDeepgramSettings, realtimeSubtitleDeepgramApiKey, realtimeSubtitleDeepgramSave, realtimeSubtitleDeepgramClear, realtimeSubtitleDeepgramStatus, realtimeSubtitleWhisperSettings, realtimeSubtitleWhisperBaseUrl, realtimeSubtitleWhisperModel, realtimeSubtitleWhisperApiKey, realtimeSubtitleWhisperSave, realtimeSubtitleWhisperClear, realtimeSubtitleWhisperStatus, realtimeSubtitleWebSocketSettings, realtimeSubtitleWebSocketUrl, realtimeSubtitleDashScopeSettings, realtimeSubtitleDashScopeUrl, realtimeSubtitleDashScopeModel, realtimeSubtitleDashScopeApiKey, realtimeSubtitleDashScopeSave, realtimeSubtitleDashScopeClear, realtimeSubtitleDashScopeStatus, realtimeSubtitleOpenAIRealtimeSettings, realtimeSubtitleOpenAIRealtimeUrl, realtimeSubtitleOpenAIRealtimeModel, realtimeSubtitleOpenAIRealtimeApiKey, realtimeSubtitleOpenAIRealtimeSave, realtimeSubtitleOpenAIRealtimeClear, realtimeSubtitleOpenAIRealtimeStatus, realtimeSubtitleGeminiSettings, realtimeSubtitleGeminiUrl, realtimeSubtitleGeminiModel, realtimeSubtitleGeminiApiKey, realtimeSubtitleGeminiSave, realtimeSubtitleGeminiClear, realtimeSubtitleGeminiStatus, realtimeSubtitleRecognitionLang, realtimeSubtitleDisplayMode, realtimeSubtitleFontSize, realtimeSubtitleHideAfter, realtimeSubtitleTextColor, realtimeSubtitleClickThrough, realtimeSubtitleHotkey, realtimeSubtitleHotkeyClear, realtimeSubtitleStart, realtimeSubtitlePause, realtimeSubtitleResume, realtimeSubtitleStop, realtimeSubtitleStatus, realtimeSubtitleOpenScreenRecording, shortcutRegistrationStatus, autohide, showDockIcon, autoLaunch, portableNotice, portableDataDirectory, speechProvider, speechProviderHint, webTranslationEnabled, webTranslationScope, webTranslationMaxBlocks, webTranslationMaxChars, webTranslationConcurrency, webTranslationDefaultMode, webTranslationImageOcrEnabled, webTranslationImageOcrMaxImages, webTranslationImageOcrMinSize, webTranslationImageOcrOverlay, proxyMode, proxyRules, proxyBypassRules, dingTalkEnabled, dingTalkCorpId, dingTalkClientId, dingTalkClientSecret, dingTalkSecretStatus, dingTalkSave, dingTalkClearSecret, dingTalkCheck, dingTalkStatus, biliIndexEnabled, biliIndexModel, biliIndexCheck, biliIndexStatus, aiFields, aiEnabled, aiStream, aiProtocol, aiBaseUrl, aiApiKey, aiApiKeyStatus, aiModel, aiModelToggle, aiModelOptions, aiModelAdd, aiModelsList, aiModelsTitle, aiModelsHint, aiModelsEmpty, aiModelColumns, aiSave, aiRefreshModels, aiCheck, aiClearKey, aiModelStatus, translationChannelOrderList, translationServiceNotes, aiStatus, ocrEnginePreference, ocrWin7Hint, ocrHotkey, ocrQuickHotkey, ocrQuickHotkeyClear, ocrLang, ocrScale, ocrTesseractEnabled, ocrModelName, ocrModelVersion, ocrModelLicense, ocrModelStatus, microsoftEnabled, microsoftCheck, microsoftStatus, deeplxUrl, deeplxSave, deeplxStatus, deeplxCheck, dockerCmd, dockerCopy, openDoc, openDocumentTranslation, documentTranslationUnsupported, stopServiceButton, currentVersion, languageConstellationHost, latestVersion, buildIdentityRow, buildIdentity, updateProgress, updateProgressBar, updateProgressText, updateStatus, updateInstallHint, checkUpdateButton, updateActionButton, updateCancelButton, openReleaseButton, removeQuarantineButton, schemaVersion, savedEl, savedIconEl, savedMessageEl, settingsTitlebar, settingsBrandMark, windowMinimizeButton, windowMaximizeButton, windowCloseButton, shortcutGuideEl, shortcutGuideCloseButton, shortcutGuideConfirmButton, shortcutGuideSelectionKey, shortcutGuideQuickOcrKey, shortcutGuideOcrEditorKey, reopenShortcutGuideButton }
