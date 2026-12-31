/**
 * 文档工作台页面入口。
 * 负责启动主题与语言运行时、组装控制器并初始化 DOM 交互；按职责拆出的实现位于 contexts/documentWorkspace。
 * @author zhenghq
 */
import * as pdfjsModule from 'pdfjs-dist/legacy/build/pdf.js'
import pdfWorkerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.js?url'
import { applyDocumentWorkspaceTranslationUpdate } from '../../shared/contexts/document/domain/documentWorkspace'
import type { DocumentWorkspaceTranslationUpdate } from '../../shared/types'
import {
  initializeDocumentLanguages,
  localizeDocumentWarning,
  populateDocumentLanguages,
  retranslateDocumentAfterLanguageChange,
  t,
  validationMessage
} from './contexts/documentWorkspace/application/documentWorkspaceLanguage.ts'
import {
  activateDocumentTab,
  addDocumentFilesFromWorkbench,
  chooseDocumentFiles,
  createDocumentTab,
  inspectBrowserFiles,
  renderActiveDocumentTab
} from './contexts/documentWorkspace/application/documentWorkspaceTabLifecycle.ts'
import {
  findDocumentTabByPath,
  findDocumentTabByTranslationUpdate,
  getActiveDocumentTab,
  refreshActiveTabMirror,
  renderDocumentTabs,
  renderSelectionState,
  resolveDocumentTabStatus,
  routeDocumentSnapshot,
  scrollDocumentTabs,
  updateDocumentTabScrollButtons,
  updateDocumentTabSnapshot
} from './contexts/documentWorkspace/application/documentWorkspaceTabs.ts'
import {
  closePartialExportDialog,
  confirmPartialExport,
  exposeDocumentPrintPreview,
  flushSnapshotRenderForTab,
  renderTaskState,
  revealFirstIncompleteTarget,
  scheduleSnapshotRenderForTab
} from './contexts/documentWorkspace/application/documentWorkspaceTaskStatus.ts'
import {
  cancelDocumentTranslation,
  maybeSwitchDocumentOcrMode,
  readPersistedGeneration,
  rerunDocumentTranslation,
  retranslateDocumentTarget,
  retryFailedDocumentTarget,
  retryFailedDocumentTranslation,
  startDocumentTabTranslation,
  startDocumentTranslation
} from './contexts/documentWorkspace/application/documentWorkspaceTranslationTask.ts'
import {
  persistActiveDocumentViewerState,
  readDocumentViewMode,
  restoreDocumentViewerState,
  scheduleDocumentViewerStatePersist
} from './contexts/documentWorkspace/application/documentWorkspaceViewerPersistence.ts'
import {
  releaseHtmlPreviewUrl,
  revokeAssetUrls,
  revokeAssetUrlsForTab
} from './contexts/documentWorkspace/presentation/documentWorkspaceAssets.ts'
import {
  initializeDocumentToolbarMenus,
  initializePlatformCapability,
  initializeWindowTitlebar,
  refreshDocumentEditHistoryButtons,
  renderWindowMaximizedState,
  setDocumentFitZoom,
  setDocumentScrollSync,
  setDocumentViewMode,
  setDocumentZoom,
  stepDocumentZoom,
  syncDocumentScrollSyncControl,
  syncDocumentViewModeControls,
  syncOcrDisplayModeControls
} from './contexts/documentWorkspace/presentation/documentWorkspaceControls.ts'
import {
  applyDocumentZoom,
  documentPageAvailableHeight,
  documentPageContentWidth
} from './contexts/documentWorkspace/presentation/documentWorkspaceLayout.ts'
import { renderSnapshot } from './contexts/documentWorkspace/presentation/documentWorkspaceSnapshotRenderer.ts'
import {
  handleDocumentScroll,
  markUserScrollIntent
} from './contexts/documentWorkspace/presentation/documentWorkspaceTranslationLayout.ts'
import { createDocumentBlockActionController } from './contexts/documentWorkspace/application/documentBlockActionController'
import { createDocumentDeferredTranslationRenderController } from './contexts/documentWorkspace/application/documentDeferredTranslationRender'
import {
  cancelButton,
  documentFileInput,
  documentFileTabsNextButton,
  documentFileTabsPreviousButton,
  documentSearchInput,
  documentSearchNextButton,
  documentSearchPreviousButton,
  documentSearchStatus,
  documentSyncScrollButton,
  documentViewModeControl,
  documentWorkbenchReplaceButton,
  documentWorkspaceTabs,
  dropZone,
  editRedoButton,
  editUndoButton,
  fileReplaceButton,
  partialExportCancelButton,
  partialExportConfirmButton,
  partialExportDialog,
  partialExportRetryButton,
  rerunButton,
  retryButton,
  sourceContent,
  sourceLanguageSelect,
  sourceOcrMode,
  startButton,
  targetLanguageSelect,
  translationContent,
  windowMaximizeButton
} from './contexts/documentWorkspace/infrastructure/documentElements'
import { hasUsableExportResult } from './contexts/documentWorkspace/domain/documentExportAvailability'
import { createDocumentExportController } from './contexts/documentWorkspace/application/documentExportController'
import { formatFileSize } from './contexts/documentWorkspace/domain/documentFormatting'
import { createDocumentHistoryController } from './contexts/documentWorkspace/application/documentHistoryController'
import { createDocumentManualEditController } from './contexts/documentWorkspace/application/documentManualEditController'
import { createDocumentNavigationController } from './contexts/documentWorkspace/application/documentNavigationController'
import type { DocumentScrollSide } from './contexts/documentWorkspace/presentation/documentScrollSync'
import { createDocumentSearchController } from './contexts/documentWorkspace/application/documentSearchController'
import {
  approvedDocumentSourceRequest,
  isReadOnlyDocumentTab
} from './contexts/documentWorkspace/infrastructure/documentSourceAccess'
import { createDocumentTranslationDomCache } from './contexts/documentWorkspace/infrastructure/documentTranslationDomCache'
import type { DocumentViewMode } from './contexts/documentWorkspace/domain/documentUiModel'
import { startLocaleRuntime } from './contexts/core/infrastructure/locale'
import { startThemeRuntime } from './contexts/core/infrastructure/theme'
import { documentState } from './contexts/documentWorkspace/infrastructure/documentWorkspaceState.ts'

startThemeRuntime(window.api)
documentState.localeRuntime = startLocaleRuntime(window.api)

pdfjsModule.GlobalWorkerOptions.workerSrc = pdfWorkerUrl

documentState.generation = readPersistedGeneration()

documentState.documentViewMode = readDocumentViewMode()

documentState.translationDomCache = createDocumentTranslationDomCache()

documentState.translationDomCache.onEvict(revokeAssetUrlsForTab)

documentState.documentHistory = createDocumentHistoryController({
  t,
  getLocale: () => documentState.localeRuntime.locale,
  formatFileSize,
  validationMessage,
  isPlatformSupported: () => Boolean(documentState.platformCapability?.supported),
  getDocumentTabs: () => documentState.documentTabs,
  findDocumentTabByPath,
  addDocumentTab: (tab) => documentState.documentTabs.push(tab),
  allocateDocumentTabId: () => `document-tab-${documentState.nextDocumentTabSequence++}`,
  activateDocumentTab,
  createDocumentTab: (result, options) => createDocumentTab(result, options),
  startDocumentTabTranslation: (tab) => startDocumentTabTranslation(tab),
  getViewerDefaults: () => ({
    zoom: documentState.documentZoom,
    viewMode: documentState.documentViewMode,
    scrollSyncEnabled: documentState.documentScrollSyncEnabled
  }),
  resolveDocumentTabStatus
})

documentState.documentNavigation = createDocumentNavigationController({
  t,
  getSnapshot: () => documentState.latestSnapshot,
  getActiveDocumentTab,
  getCurrentPageNumber: () => documentState.currentDocumentPageNumber,
  setCurrentPageNumber: (pageNumber) => {
    documentState.currentDocumentPageNumber = pageNumber
    const tab = getActiveDocumentTab()
    if (tab) tab.pageNumber = pageNumber
  },
  setActiveBlockId: (blockId) => {
    documentState.activeDocumentBlockId = blockId
  },
  getViewMode: () => documentState.documentViewMode,
  getZoom: () => documentState.documentZoom,
  setZoom: setDocumentZoom,
  setFitZoom: setDocumentFitZoom,
  stepZoom: stepDocumentZoom,
  scheduleStatePersist: scheduleDocumentViewerStatePersist,
  getSourceContent: () => sourceContent,
  getTranslationContent: () => translationContent,
  getPageContentWidth: documentPageContentWidth,
  getPageAvailableHeight: documentPageAvailableHeight
})

documentState.documentExport = createDocumentExportController({
  t,
  getActiveDocumentTab,
  getActiveDocumentTabId: () => documentState.activeDocumentTabId,
  isDocumentTabOpen: (tab) => documentState.documentTabs.includes(tab),
  activateDocumentTab,
  flushSnapshotRenderForTab,
  isReadOnlyDocumentTab,
  approvedDocumentSourceRequest,
  revealFirstIncompleteTarget,
  confirmPartialExport,
  localizeDocumentWarning,
  hasUsableExportResult,
  retryFailedDocumentTranslation,
  getApi: () => window.api,
  commitActiveManualEdit: () => documentState.documentManualEdit.commitActiveEdit()
})

documentState.documentManualEdit = createDocumentManualEditController({
  getActiveDocumentTab,
  getTranslationContent: () => translationContent,
  onCommit: (tab) => {
    // 手改直接改写译文模型，必须让内容签名失配以触发下一次按需重绘，并恢复样式与检索高亮。
    if (tab.id === documentState.activeDocumentTabId) documentState.renderedTranslationSignature = ''
    documentState.documentManualEdit.refresh()
    documentState.documentSearch.refresh()
    if (tab.snapshot) renderTaskState(tab.snapshot, tab)
    scheduleDocumentViewerStatePersist()
  },
  onHistoryChange: refreshDocumentEditHistoryButtons
})

documentState.documentSearch = createDocumentSearchController({
  t,
  getInput: () => documentSearchInput,
  getStatus: () => documentSearchStatus,
  getPreviousButton: () => documentSearchPreviousButton,
  getNextButton: () => documentSearchNextButton,
  getSourceContent: () => sourceContent,
  getTranslationContent: () => translationContent
})

documentState.documentBlockActions = createDocumentBlockActionController({
  t,
  getTranslationContent: () => translationContent,
  getActiveDocumentTab,
  isEditing: () => documentState.documentManualEdit.isEditing(),
  commitActiveEdit: () => documentState.documentManualEdit.commitActiveEdit(),
  startEdit: (element) => documentState.documentManualEdit.startEdit(element),
  retranslateTarget: (targetId) => retranslateDocumentTarget(targetId),
  undo: () => documentState.documentManualEdit.undo(),
  redo: () => documentState.documentManualEdit.redo(),
  onHistoryChange: refreshDocumentEditHistoryButtons
})

documentState.deferredTranslationRender = createDocumentDeferredTranslationRenderController({
  isTranslationRendered: (tab) => documentState.hasRenderedTranslation &&
    documentState.renderedTranslationTabId === tab.id &&
    documentState.renderedTranslationSha256 === tab.selection.sha256,
  canRender: (snapshot, tab) => tab.id === documentState.activeDocumentTabId && tab.snapshot === snapshot,
  render: (snapshot, tab) => renderSnapshot(snapshot, tab),
  onError: (error) => console.error(
    'document-restored-translation-render-failed',
    error instanceof Error ? error.name : 'unknown'
  )
})

/**
 * 初始化上传交互、拖放、键盘操作与窗口控制。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeDocumentWorkspace(): Promise<void> {
  exposeDocumentPrintPreview()
  await initializeWindowTitlebar()
  await initializePlatformCapability()
  await initializeDocumentLanguages()
  initializeDocumentToolbarMenus()
  await restoreDocumentViewerState()
  await documentState.documentHistory.loadTaskHistory()
  documentFileTabsPreviousButton.addEventListener('click', () => scrollDocumentTabs(-1))
  documentFileTabsNextButton.addEventListener('click', () => scrollDocumentTabs(1))
  documentWorkspaceTabs.addEventListener('scroll', updateDocumentTabScrollButtons)
  window.addEventListener('resize', updateDocumentTabScrollButtons)
  updateDocumentTabScrollButtons()

  dropZone.addEventListener('click', () => void chooseDocumentFiles())
  dropZone.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    void chooseDocumentFiles()
  })
  dropZone.addEventListener('dragover', (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    dropZone.dataset.dragging = 'true'
  })
  dropZone.addEventListener('dragleave', (event) => {
    if (event.relatedTarget && dropZone.contains(event.relatedTarget as Node)) return
    documentState.dragDepth = Math.max(0, documentState.dragDepth - 1)
    if (documentState.dragDepth === 0) dropZone.dataset.dragging = 'false'
  })
  dropZone.addEventListener('dragenter', (event) => {
    event.preventDefault()
    documentState.dragDepth += 1
    dropZone.dataset.dragging = 'true'
  })
  dropZone.addEventListener('drop', (event) => {
    event.preventDefault()
    documentState.dragDepth = 0
    dropZone.dataset.dragging = 'false'
    void inspectBrowserFiles(Array.from(event.dataTransfer?.files ?? []))
  })
  documentFileInput.addEventListener('change', (event) => {
    const input = event.currentTarget as HTMLInputElement
    void inspectBrowserFiles(Array.from(input.files ?? []))
    input.value = ''
  })
  fileReplaceButton.addEventListener('click', () => documentFileInput.click())
  documentWorkbenchReplaceButton.addEventListener('click', () => void addDocumentFilesFromWorkbench())
  startButton.addEventListener('click', () => void startDocumentTranslation())
  cancelButton.addEventListener('click', () => void cancelDocumentTranslation())
  documentState.documentExport.bindEvents()
  documentState.documentManualEdit.bindEvents()
  documentState.documentBlockActions.bindEvents()
  documentState.documentSearch.bindEvents()
  retryButton.addEventListener('click', () => void retryFailedDocumentTranslation())
  rerunButton.addEventListener('click', () => void rerunDocumentTranslation())
  editUndoButton.addEventListener('click', () => {
    documentState.documentManualEdit.undo()
    refreshDocumentEditHistoryButtons()
  })
  editRedoButton.addEventListener('click', () => {
    documentState.documentManualEdit.redo()
    refreshDocumentEditHistoryButtons()
  })
  partialExportRetryButton.addEventListener('click', () => {
    closePartialExportDialog(false)
    void retryFailedDocumentTranslation()
  })
  partialExportConfirmButton.addEventListener('click', () => closePartialExportDialog(true))
  partialExportCancelButton.addEventListener('click', () => closePartialExportDialog(false))
  partialExportDialog.addEventListener('cancel', (event) => {
    event.preventDefault()
    closePartialExportDialog(false)
  })
  partialExportDialog.addEventListener('close', () => {
    // 点击遮罩等原生关闭路径不会经过按钮；统一按取消处理，避免导出 Promise 悬挂。
    if (documentState.resolvePartialExportConfirmation) closePartialExportDialog(false)
  })
  sourceLanguageSelect.addEventListener('change', () => void retranslateDocumentAfterLanguageChange())
  targetLanguageSelect.addEventListener('change', () => void retranslateDocumentAfterLanguageChange())
  for (const button of Array.from(sourceOcrMode.querySelectorAll<HTMLButtonElement>('[data-ocr-mode]'))) {
    button.addEventListener('click', async () => {
      const nextMode = button.dataset.ocrMode === 'ocr-text' ? 'ocr-text' : 'translation'
      const tab = getActiveDocumentTab()
      if (!tab || tab.ocrDisplayMode === nextMode) return
      // 历史任务没有活动主进程任务，只允许切换本地展示，不得取消或重启旧任务。
      if (isReadOnlyDocumentTab(tab)) {
        tab.ocrDisplayMode = nextMode
        documentState.ocrDisplayMode = nextMode
        syncOcrDisplayModeControls()
        renderActiveDocumentTab(tab)
        return
      }
      tab.ocrDisplayMode = nextMode
      documentState.ocrDisplayMode = nextMode
      syncOcrDisplayModeControls()
      // 本地展示立即切换；主进程只在旧任务终态后复用已解析源模型，不再取消或整篇重跑。
      tab.pendingOcrModeTarget = nextMode
      if (tab.id === documentState.activeDocumentTabId) refreshActiveTabMirror(tab)
      renderDocumentTabs()
      if (!(tab.activeJobId ?? tab.expectedJobId)) {
        // 尚未创建任务的文件没有可复用源模型，按目标模式正常启动首次任务。
        tab.pendingOcrModeTarget = null
        if (tab.id === documentState.activeDocumentTabId) refreshActiveTabMirror(tab)
        await startDocumentTabTranslation(tab)
        return
      }
      void maybeSwitchDocumentOcrMode(tab)
    })
  }
  syncOcrDisplayModeControls()
  for (const button of Array.from(documentViewModeControl.querySelectorAll<HTMLButtonElement>('[data-document-view-mode]'))) {
    button.addEventListener('click', () => {
      const mode = button.dataset.documentViewMode
      const nextMode: DocumentViewMode =
        mode === 'source' || mode === 'translation' || mode === 'spread'
          ? mode
          : 'spread'
      setDocumentViewMode(nextMode)
    })
  }
  syncDocumentViewModeControls()
  syncDocumentScrollSyncControl()
  applyDocumentZoom(documentState.documentZoom)
  documentState.documentNavigation.bindEvents()
  documentSyncScrollButton.addEventListener('click', () => {
    setDocumentScrollSync(!documentState.documentScrollSyncEnabled)
  })
  documentState.documentHistory.initialize()
  // 订阅任务进度前先同步当前 OCR 展示模式，确保启动期间切换模式时旧事件不会污染新状态。
  syncOcrDisplayModeControls()
  window.api.onDocumentProgress((snapshot) => { routeDocumentSnapshot(snapshot, false) })
  window.api.onDocumentExportProgress((progress) => {
    documentState.documentExport.updateProgress(progress)
  })
  window.api.onDocumentBlockTranslated((update: DocumentWorkspaceTranslationUpdate) => {
    const tab = findDocumentTabByTranslationUpdate(update)
    if (!tab) return
    if (tab.pendingModeSwitchGeneration === update.generation) {
      // 模式切换确认前的新代际增量先并入缓冲快照，避免污染旧代际模型。
      const buffered = tab.pendingModeSwitchSnapshot
      if (!buffered || buffered.jobId !== update.jobId || buffered.generation !== update.generation) return
      const nextBuffered = applyDocumentWorkspaceTranslationUpdate(buffered, update)
      if (nextBuffered !== buffered) tab.pendingModeSwitchSnapshot = nextBuffered
      return
    }
    const snapshot = tab.snapshot
    if (!snapshot || snapshot.jobId !== update.jobId || snapshot.generation !== update.generation) return
    const next = applyDocumentWorkspaceTranslationUpdate(snapshot, update)
    if (next === snapshot) return
    const applied = updateDocumentTabSnapshot(tab, next)
    if (tab.id !== documentState.activeDocumentTabId) return
    refreshActiveTabMirror(tab)
    scheduleSnapshotRenderForTab(tab, applied)
    scheduleDocumentViewerStatePersist()
  })
  // 重试按钮会随增量重绘被替换，使用文档级事件委托保证始终响应最新按钮。
  document.addEventListener('click', (event) => {
    const target = event.target
    if (!(target instanceof Element)) return
    const button = target.closest<HTMLButtonElement>('[data-retry-target-id]')
    if (!button) return
    event.preventDefault()
    const targetId = button.dataset.retryTargetId
    if (targetId) void retryFailedDocumentTarget(targetId)
  })
  window.api.onDocumentCompleted((snapshot) => {
    routeDocumentSnapshot(snapshot, true)
  })
  /**
   * 标记双栏内的真实滚动输入；滚动事件本身无法区分用户操作和布局引起的位移。
   * @param side 当前操作的栏。
   * @returns 无返回值。
   * @author zhenghq
   */
  const registerUserScrollIntent = (side: DocumentScrollSide): void => {
    markUserScrollIntent(side)
  }
  sourceContent.addEventListener('wheel', () => registerUserScrollIntent('source'), { passive: true })
  translationContent.addEventListener('wheel', () => registerUserScrollIntent('translation'), { passive: true })
  sourceContent.addEventListener('touchstart', () => registerUserScrollIntent('source'), { passive: true })
  translationContent.addEventListener('touchstart', () => registerUserScrollIntent('translation'), { passive: true })
  sourceContent.addEventListener('keydown', () => registerUserScrollIntent('source'))
  translationContent.addEventListener('keydown', () => registerUserScrollIntent('translation'))
  sourceContent.addEventListener('scroll', () => {
    handleDocumentScroll('source')
    scheduleDocumentViewerStatePersist()
  })
  translationContent.addEventListener('scroll', () => {
    handleDocumentScroll('translation')
    scheduleDocumentViewerStatePersist()
  })
  window.addEventListener('beforeunload', () => {
    persistActiveDocumentViewerState()
    revokeAssetUrls()
    releaseHtmlPreviewUrl()
  })
  documentState.documentHistory.bindEvents()
  documentState.localeRuntime.onLocaleChanged(() => {
    renderSelectionState()
    documentState.documentHistory.render()
    if (documentState.currentSettings) {
      populateDocumentLanguages(documentState.currentSettings, sourceLanguageSelect.value, targetLanguageSelect.value)
    }
    renderWindowMaximizedState(windowMaximizeButton.dataset.maximized === 'true')
    const tab = getActiveDocumentTab()
    if (documentState.latestSnapshot && tab?.snapshot === documentState.latestSnapshot) {
      documentState.renderedSourcePreviewIdentity = ''
      documentState.renderedSourceWarningSignature = ''
      documentState.renderedTranslationSignature = ''
      documentState.renderedTranslationPreviewKind = null
      documentState.hasRenderedTranslation = false
      documentState.renderedTranslationWarningSignature = ''
      renderSnapshot(documentState.latestSnapshot, tab)
      renderTaskState(documentState.latestSnapshot, tab)
    }
  })
}

void initializeDocumentWorkspace()
