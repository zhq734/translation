/**
 * 主进程 IPC 注册与设置广播。
 * @author zhenghq
 */
import { getOptionalComponents, prepareOptionalComponent, registerOptionalComponentIpc } from '../contexts/core/application/optionalComponentService'
import {
  app,
  Tray,
  Menu,
  nativeImage,
  net,
  globalShortcut,
  ipcMain,
  clipboard,
  shell,
  BrowserWindow,
  desktopCapturer,
  safeStorage,
  screen,
  dialog,
  utilityProcess,
  type NativeImage,
  type SourcesOptions,
  type BrowserView
} from 'electron'
import { copyFile, open as openFile, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { loadSettings, saveSettings, getSettings } from '../contexts/settings/application/settings'
import { recordCaptureDiagnostic, queryFrontmostApp, getCaptureDiagnosticsStore } from '../contexts/capture/application/captureDiagnostics'
import {
  checkDingTalk as checkDingTalkTranslation,
  checkBilibiliIndex as checkBilibiliIndexTranslation,
  checkMicrosoft as checkMicrosoftTranslation,
  configureTranslationFetch,
  resetDingTalkTranslationRuntime,
  resetBilibiliIndexTranslationRuntime,
  resetMicrosoftTranslationRuntime,
  resetAiTranslationRuntime,
  resetDeepLxTranslationRuntime,
  legacyTranslationSettings,
  translate,
  translateStream
} from '../translate'
import { applyTranslationProxy, createTranslationWebSocket, translationFetch } from '../contexts/core/infrastructure/network'
import {
  configurePopup,
  showPopup,
  sendPopupDelta,
  hidePopup,
  hidePopupForInternalWindowSwitch,
  dismissPopupOnExternalPointerDown,
  isPopupVisible,
  isPopupPinned,
  isPopupActivated,
  isPopupHoldingKeyWindow,
  deactivatePopupForCapture,
  beginPopupSettingsOpenGuard,
  endPopupSettingsOpenGuard,
  isPopupSettingsOpenGuardActive,
  setPopupLanguageInteraction,
  isPopupWebContents,
  suppressExternalPointerDismissForButtonClick,
  isPointInsidePopup,
  getPopupCloseVersion,
  setPopupPinned,
  setPronunciationInteraction,
  showManualTranslationPopup,
  resizePopup
} from '../popup'
import { registerWindowControls } from '../contexts/platform/infrastructure/windowControls'
import { createDeferredServiceAccess } from './deferredServiceAccess'
import { registerSubtitleIpc } from './subtitleIpc'
import { registerWebReaderIpc } from './webReaderIpc'
import { registerSettingsIpc } from './settingsIpc'
import { registerUpdaterIpc } from './updaterIpc'
import { registerPopupIpc } from './popupIpc'
import { registerDocumentIpc } from './documentIpc'
import { registerOcrIpc } from './ocrIpc'
import { translateOcrPanelText } from '../contexts/ocr/application/ocrPanelTranslation'
import { registerTranslationIpc } from './translationIpc'
import { isCopyShortcut } from '../../shared/contexts/capture/domain/copyShortcutBehavior'
import {
  collectShortcutRegistrationStates,
  findShortcutConflict,
  type GlobalShortcutId,
  type GlobalShortcutRegistrationState
} from '../contexts/platform/application/globalShortcutRegistry'
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  MicrosoftCheckStatus,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  DeepLxConfigPatch,
  Settings,
  DeepLxStatus,
  MacOSQuarantineResult,
  OcrEnginePreference,
  UpdateStatus,
  ManualTranslateRequest,
  TranslationOrigin,
  TranslationProviderId,
  TranslatePayload,
  TranslateDeltaPayload,
  DocumentFileSelectionResult,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch
} from '../../shared/types'
import {
  forceRestoreSettingsWindowFocus,
  suspendSettingsWindowFocusForPopupHide
} from '../contexts/settings/application/settingsWindowPopupHideGuard'
import { isMac } from '../contexts/core/application/mainConstants'
import { cancelEdgeSpeech, createIdleRealtimeSubtitleSnapshot, createUnsupportedRealtimeSubtitleSnapshot, ensureDeferredStartupServicesInitialized, getAiConfiguration, getDashScopeConfiguration, getDeepLxConfiguration, getDeepgramConfiguration, getDingTalkConfiguration, getDocumentWorkspace, getGeminiLiveConfiguration, getOpenAIRealtimeConfiguration, getRealtimeSubtitleCapability, getRealtimeSubtitleController, getScreenshotPinManager, getUpdateStatusSnapshot, getWebReader, getWhisperConfiguration, isDocumentWorkspaceSender, isSettingsWindowSender, isWebReaderSender, runWhenDeferredServicesReady, synthesizeEdgeSpeech, whenApplicationServicesReady } from '../contexts/core/application/mainRuntimeAccessors'
import { activeScreenshotOcrRequests, approvedDocumentPaths, documentRuntime, documentWorkspaceTaskServices, ocrEnginePreferenceState, pronunciationRequests, pronunciationService, t } from '../contexts/core/application/mainRuntimeState'
import { createDocumentWorkspaceTaskService, getDocumentTaskHistoryStore, getDocumentTranslationCacheStore, loadDocumentRuntime, releaseDocumentWorkspaceTask, validateApprovedDocumentPath } from '../contexts/document/application/documentMainService'
import { ScreenshotSelectionError, cancelOcrSelection, finishScreenshotSession } from '../contexts/ocr/application/ocrSelectionSession'
import { handleScreenshotToastShowWindow, resolveOcrSelectionReady, showScreenshotToast } from '../contexts/ocr/application/ocrSelectionWindow'
import { copyAnnotatedOcrSelectionImageAction, copyOcrSelectionImageAction, cropCurrentOcrSelectionPng, isOcrSelectionSender, recognizeOcrSelectionAction, saveAnnotatedOcrSelectionImageAction, saveOcrSelectionImageAction, translateOcrSelectionAction } from '../contexts/ocr/application/ocrSnapshotActions'
import { submitOcrSelection, translateClipboardImage } from '../contexts/ocr/application/ocrTranslationFlow'
import { getOcrStatus } from '../contexts/ocr/application/ocrWebImage'
import { applyAutoLaunch, applyMacOSDockVisibility } from '../contexts/platform/application/mainAppLifecycle'
import { refreshLocalizedApplicationChrome, stopApplicationService } from '../contexts/platform/application/trayService'
import { applySelectionListener, warnIfNoAccessibility } from '../contexts/selection/application/accessibilityRecovery'
import { clearSelectionTranslation, translateSelectionButton } from '../contexts/selection/application/selectionActionFlow'
import { buildDockerCommand, cancelApplicationUpdateDownload, checkAi, checkBilibiliIndex, checkDeepLx, checkDingTalk, checkForApplicationUpdates, checkMicrosoft, downloadApplicationUpdate, installApplicationUpdate, listAiModels, openApplicationReleasePage, openDeployDoc, removeApplicationQuarantine } from '../contexts/settings/application/configChecks'
import { openDocumentWorkspaceFromPopup, openSettingsFromPopup, openWebReaderFromPopup } from '../contexts/settings/application/settingsWindow'
import { releaseSelectionFocusLease, releaseSettingsWindowFocusAfterSettingsBlur } from '../contexts/settings/application/settingsWindowLifecycle'
import { loadRendererHtml, registerGlobalShortcuts, requestOcrSelection } from '../contexts/translation/application/globalShortcuts'
import { openManualTranslation, translateManualRequest, translateText } from '../contexts/translation/application/translationFlow'



// ---- IPC ----

/**
 * 向所有窗口广播设置变化。
 * @param channel IPC 通道名。
 * @param payload 广播数据。
 * @returns 无返回值。
 * @author zhenghq
 */
export function broadcast(channel: string, payload: unknown): void {
  for (const window of BrowserWindow.getAllWindows()) {
    window.webContents.send(channel, payload)
  }
}


/**
 * 校验来自 Renderer 的原生 View 矩形。
 * @param value 未信任的 IPC 负载。
 * @returns 负载合法时返回 true。
 * @author zhenghq
 */
/**
 * 保存设置补丁并同步快捷键、托盘及所有渲染窗口。
 * @param patch 设置补丁。
 * @returns 保存后的完整设置。
 * @author zhenghq
 */
export async function applySettingsPatch(patch: Partial<Settings>): Promise<Settings> {
  if (patch.hotkey !== undefined && isCopyShortcut(String(patch.hotkey))) {
    throw new Error(t('error.copyShortcutAsTranslationHotkey'))
  }
  if (patch.ocrHotkey !== undefined && isCopyShortcut(String(patch.ocrHotkey))) {
    throw new Error(t('error.copyShortcutAsOcrHotkey'))
  }

  const previous = getSettings()
  const shortcutPatch: Partial<Pick<Settings, GlobalShortcutId>> = {}
  for (const id of ['hotkey', 'ocrHotkey', 'ocrQuickHotkey', 'manualTranslationHotkey', 'webReaderHotkey', 'documentTranslationHotkey', 'realtimeSubtitleHotkey'] as GlobalShortcutId[]) {
    if (patch[id] !== undefined) shortcutPatch[id] = String(patch[id]).trim()
  }
  const shortcutCandidate = { ...previous, ...shortcutPatch }
  for (const id of Object.keys(shortcutPatch) as GlobalShortcutId[]) {
    const conflict = findShortcutConflict(id, shortcutCandidate[id], shortcutCandidate)
    if (conflict?.kind === 'copy') {
      throw new Error(t('error.shortcutConflictCopy'))
    }
    if (conflict?.kind === 'duplicate') {
      throw new Error(t('error.shortcutConflictDuplicate'))
    }
  }
  const safePatch = { ...patch }
  delete safePatch.deepLxUrl
  delete safePatch.dingTalkEnabled
  delete safePatch.dingTalkCorpId
  delete safePatch.dingTalkClientId
  delete safePatch.dingTalkSecretConfigured
  // 普通 settings:set 不接受 AI 敏感字段，API Key 与 aiApiKeyConfigured 由专用 IPC 管理。
  delete (safePatch as Record<string, unknown>).aiApiKey
  delete (safePatch as Record<string, unknown>).aiApiKeyConfigured
  // 实时字幕 ASR 的 Key 和配置标记只能经专用 IPC 修改。
  delete (safePatch as Record<string, unknown>).realtimeSubtitleDeepgramApiKey
  delete (safePatch as Record<string, unknown>).realtimeSubtitleDeepgramApiKeyConfigured
  delete (safePatch as Record<string, unknown>).realtimeSubtitleWhisperApiKey
  delete (safePatch as Record<string, unknown>).realtimeSubtitleWhisperApiKeyConfigured
  delete (safePatch as Record<string, unknown>).realtimeSubtitleDashScopeApiKey
  delete (safePatch as Record<string, unknown>).realtimeSubtitleDashScopeApiKeyConfigured
  delete (safePatch as Record<string, unknown>).realtimeSubtitleOpenAIRealtimeApiKey
  delete (safePatch as Record<string, unknown>).realtimeSubtitleOpenAIRealtimeApiKeyConfigured
  delete (safePatch as Record<string, unknown>).realtimeSubtitleGeminiApiKey
  delete (safePatch as Record<string, unknown>).realtimeSubtitleGeminiApiKeyConfigured
  const aiFieldChanged =
    (patch.aiEnabled !== undefined && patch.aiEnabled !== previous.aiEnabled) ||
    (patch.aiProtocol !== undefined && patch.aiProtocol !== previous.aiProtocol) ||
    (patch.aiBaseUrl !== undefined && patch.aiBaseUrl !== previous.aiBaseUrl) ||
    (patch.aiModel !== undefined && patch.aiModel !== previous.aiModel)
  const settings = saveSettings(safePatch)
  if (
    (patch.hotkey !== undefined && settings.hotkey !== previous.hotkey) ||
    (patch.ocrHotkey !== undefined && settings.ocrHotkey !== previous.ocrHotkey) ||
    (patch.ocrQuickHotkey !== undefined && settings.ocrQuickHotkey !== previous.ocrQuickHotkey) ||
    (patch.manualTranslationHotkey !== undefined && settings.manualTranslationHotkey !== previous.manualTranslationHotkey) ||
    (patch.webReaderHotkey !== undefined && settings.webReaderHotkey !== previous.webReaderHotkey) ||
    (patch.documentTranslationHotkey !== undefined && settings.documentTranslationHotkey !== previous.documentTranslationHotkey) ||
    (patch.realtimeSubtitleHotkey !== undefined && settings.realtimeSubtitleHotkey !== previous.realtimeSubtitleHotkey)
  ) {
    registerGlobalShortcuts(settings)
  }
  if (patch.realtimeSubtitleAudioSource !== undefined ||
      patch.realtimeSubtitleRecognitionLang !== undefined ||
      patch.realtimeSubtitleAsrProvider !== undefined ||
      patch.realtimeSubtitleWhisperBaseUrl !== undefined ||
      patch.realtimeSubtitleWhisperModel !== undefined ||
      patch.realtimeSubtitleWebSocketUrl !== undefined ||
      patch.realtimeSubtitleDashScopeUrl !== undefined ||
      patch.realtimeSubtitleDashScopeModel !== undefined ||
      patch.realtimeSubtitleOpenAIRealtimeUrl !== undefined ||
      patch.realtimeSubtitleOpenAIRealtimeModel !== undefined ||
      patch.realtimeSubtitleGeminiUrl !== undefined ||
      patch.realtimeSubtitleGeminiModel !== undefined ||
      patch.realtimeSubtitleDisplayMode !== undefined ||
      patch.realtimeSubtitleFontSize !== undefined ||
      patch.realtimeSubtitleHideAfterMs !== undefined ||
      patch.realtimeSubtitleTextColor !== undefined ||
      patch.realtimeSubtitleClickThrough !== undefined ||
      patch.targetLang !== undefined) {
    realtimeSubtitleController?.applySettings(settings)
  }
  if (patch.triggerMode !== undefined && settings.triggerMode !== previous.triggerMode) {
    applySelectionListener()
    if (settings.triggerMode === 'auto') void warnIfNoAccessibility()
  }
  if (patch.documentTranslationCacheMaxBytes !== undefined ||
      patch.documentTranslationCacheMaxAgeDays !== undefined) {
    // 设置保存必须等缓存完成热更新与淘汰，避免 IPC 已返回但新限制尚未生效。
    await documentRuntime.applyTranslationCacheConfiguration(settings)
  }
  if (patch.showDockIcon !== undefined && settings.showDockIcon !== previous.showDockIcon) {
    await applyMacOSDockVisibility(settings.showDockIcon)
  }
  if (patch.autoLaunch !== undefined && settings.autoLaunch !== previous.autoLaunch) {
    applyAutoLaunch(settings.autoLaunch)
  }
  if (patch.proxyMode !== undefined ||
      patch.proxyRules !== undefined ||
      patch.proxyBypassRules !== undefined) {
    await applyTranslationProxy(settings)
    await webReader?.applyProxy(settings)
  }
  if (patch.microsoftEnabled !== undefined &&
      settings.microsoftEnabled !== previous.microsoftEnabled) {
    resetMicrosoftTranslationRuntime()
  }
  if ((patch.biliIndexTranslateEnabled !== undefined &&
       settings.biliIndexTranslateEnabled !== previous.biliIndexTranslateEnabled) ||
      (patch.biliIndexTranslateModel !== undefined &&
       settings.biliIndexTranslateModel !== previous.biliIndexTranslateModel)) {
    resetBilibiliIndexTranslationRuntime()
  }
  if (patch.ocrEnginePreference !== undefined && settings.ocrEnginePreference !== previous.ocrEnginePreference) {
    delete ocrEnginePreferenceState.preferredEngine
  }
  if (aiFieldChanged) {
    resetAiTranslationRuntime()
    aiModelDiscovery?.clearCache()
  }
  mainI18n?.refresh()
  refreshLocalizedApplicationChrome()
  broadcast('settings:changed', settings)
  return settings
}


/**
 * 注册悬浮窗、设置页和 DeepLX 相关 IPC。
 * @returns 无返回值。
 * @author zhenghq
 */
export function registerIpc(): void {
  const deferredServices = createDeferredServiceAccess({
    ensureReady: ensureDeferredStartupServicesInitialized,
    getDingTalkConfiguration,
    getAiConfiguration,
    getDeepgramConfiguration,
    getWhisperConfiguration,
    getDashScopeConfiguration,
    getOpenAIRealtimeConfiguration,
    getGeminiLiveConfiguration,
    getDeepLxConfiguration,
    getWebReader,
    getDocumentWorkspace,
    getRealtimeSubtitleController,
    getScreenshotPinManager
  })
  registerSubtitleIpc({
    isMac,
    getReadyRealtimeSubtitleController: deferredServices.getReadyRealtimeSubtitleController,
    getRealtimeSubtitleController,
    getUnsupportedRealtimeSubtitleSnapshot: () => unsupportedRealtimeSubtitleSnapshot,
    getRealtimeSubtitleCapability,
    createIdleRealtimeSubtitleSnapshot,
    createUnsupportedRealtimeSubtitleSnapshot,
    getSubtitleWindow: () => subtitleWindow
  })
  registerWindowControls({
    isAllowedWindow: (window) =>
      window === settingsWin ||
      Boolean(webReader?.ownsWindow(window)) ||
      Boolean(documentWorkspace?.ownsWindow(window)),
    closeWindow: (window) => {
      // 文档窗口与其他内部窗口一样由管理器负责前台交还、边界保存与状态收尾。
      if (documentWorkspace?.ownsWindow(window)) {
        documentWorkspace.close()
        return
      }
      // 网页阅读器关闭前必须先把 macOS 前台交还给源应用，
      // 否则最后一个 key window 销毁时系统会把设置页提升到最前。
      if (webReader?.ownsWindow(window)) {
        webReader.close()
        return
      }
      window.close()
    }
  })
  registerPopupIpc({
    hidePopup: () => hidePopup(true, 'renderer-ipc'),
    resizePopup,
    setPopupPinned,
    isPopupWebContents,
    setPopupLanguageInteraction,
    setPronunciationInteraction,
    pronunciationService,
    pronunciationRequests,
    isSettingsWindowSender,
    restoreSettingsWindowFocus: () =>
      forceRestoreSettingsWindowFocus(process.platform, settingsWin),
    releaseSettingsWindowFocus: releaseSettingsWindowFocusAfterSettingsBlur,
    releaseSelectionFocusLease,
    openSettings: openSettingsFromPopup
  })
  registerDocumentIpc({
    approvedPaths: approvedDocumentPaths,
    taskServices: documentWorkspaceTaskServices,
    openWorkspace: openDocumentWorkspaceFromPopup,
    isWorkspaceSender: isDocumentWorkspaceSender,
    isSettingsWindowSender,
    getSettings,
    validateApprovedPath: validateApprovedDocumentPath,
    createTaskService: createDocumentWorkspaceTaskService,
    releaseTask: releaseDocumentWorkspaceTask,
    loadRuntime: loadDocumentRuntime,
    getTaskHistoryStore: getDocumentTaskHistoryStore,
    getTranslationCacheStore: getDocumentTranslationCacheStore,
    translate: t
  })
  registerWebReaderIpc({
    openWebReader: openWebReaderFromPopup,
    runWhenReady: runWhenDeferredServicesReady,
    getReadyWebReader: deferredServices.getReadyWebReader,
    getWebReader,
    isWebReaderSender,
    getInvalidUrlMessage: () => t('error.invalidWebUrl'),
    getInvalidModeMessage: () => t('error.invalidWebMode')
  })
  ipcMain.on('settings:stop-service', () => stopApplicationService())
  registerOcrIpc({
    preloadPath: join(__dirname, '../preload/index.js'),
    loadOcrResultPage: (win) => loadRendererHtml(win, 'ocr-result.html'),
    requestOcrSelection,
    getOcrSelectionSessionId: () => ocrSelectionSessionSeq,
    resolveOcrSelectionReady,
    isOcrSelectionSender,
    finishScreenshotSession,
    getScreenshotPinManager: () => screenshotPinManager,
    getInvalidPinPayloadMessage: () => t('screenshot.pin.invalidPayload'),
    cancelOcrSelection,
    submitOcrSelection,
    recognizeOcrSelectionAction,
    translateOcrSelectionAction,
    translateOcrPanelText: (text, onDelta) => translateOcrPanelText(text, whenApplicationServicesReady, () => legacyTranslationSettings(getSettings()), getDingTalkConfiguration, getAiConfiguration, onDelta),
    copyOcrSelectionImageAction,
    saveOcrSelectionImageAction,
    copyAnnotatedOcrSelectionImageAction,
    saveAnnotatedOcrSelectionImageAction,
    markActiveRequest: (requestId, sessionId) =>
      activeScreenshotOcrRequests.set(requestId, sessionId),
    cropCurrentOcrSelectionPng,
    createScreenshotExpiredError: () =>
      new ScreenshotSelectionError('snapshot-expired', t('error.screenshotExpired')),
    showScreenshotToast,
    handleScreenshotToastShowWindow,
    translateClipboardImage
  })
  registerTranslationIpc({
    isPopupWebContents,
    clearSelectionTranslation,
    openManualTranslation,
    translateManualRequest,
    cancelEdgeSpeech,
    synthesizeEdgeSpeech,
    applySettingsPatch,
    getLastOcrText: () => lastOcrText,
    getLastSelectedText: () => lastSelectedText,
    getLastOcrAnchor: () => lastOcrAnchor,
    getLastSelectionAnchor: () => lastSelectionAnchor,
    translateText,
    translationHistory,
    translateSelectionButton
  })

  registerOptionalComponentIpc(isSettingsWindowSender)
  registerSettingsIpc({
    deferredServices,
    ensureReady: ensureDeferredStartupServicesInitialized,
    getSettings,
    getShortcutRegistrationStates: () => shortcutRegistrationStates,
    applySettingsPatch,
    getLogHistory: () => appLogger.getHistory(),
    getLogFilePath: () => appLogger.getLogFilePath(),
    showSaveDialog: (options) => dialog.showSaveDialog(options),
    copyFile,
    writeFile,
    getCaptureDiagnosticsSummary: () => getCaptureDiagnosticsStore().getSummary(),
    getCaptureDiagnosticsExportData: () => getCaptureDiagnosticsStore().getExportData(),
    checkDingTalk,
    checkMicrosoft,
    checkBilibiliIndex,
    listAiModels,
    checkAi,
    getOcrStatus,
    checkDeepLx,
    buildDockerCommand,
    openDeployDoc,
    getLogExportTitle: () => t('dialog.exportLogs.title'),
    getDiagnosticsExportTitle: () => t('dialog.exportDiagnostics.title')
  })
  registerUpdaterIpc({
    getStatus: getUpdateStatusSnapshot,
    check: checkForApplicationUpdates,
    download: downloadApplicationUpdate,
    cancelDownload: cancelApplicationUpdateDownload,
    install: installApplicationUpdate,
    openReleasePage: openApplicationReleasePage,
    removeQuarantine: removeApplicationQuarantine
  })
}
