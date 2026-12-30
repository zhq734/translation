/**
 * 文档工作台 tabLifecycle 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import {
  DOCUMENT_ZIP_TAIL_BYTES,
  getDocumentZipCentralDirectoryRange,
  validateDocumentFile
} from '../../../../../shared/contexts/document/domain/documentFormat'
import type { DocumentFileSelectionResult } from '../../../../../shared/types'
import {
  actualLanguage,
  cancelButton,
  documentWorkbenchReplaceButton,
  exportButton,
  partialStatus,
  progressCount,
  progressStage,
  progressbar,
  rerunButton,
  retryButton,
  sourceContent,
  sourceLanguageSelect,
  sourceOcrMode,
  sourcePageCount,
  targetLanguageSelect,
  translationContent,
  translationPageCount,
  uploadPanel,
  uploadStatus,
  workbench,
  workbenchMeta,
  workbenchName
} from '../infrastructure/documentElements'
import { formatFileSize } from '../domain/documentFormatting'
import {
  hasReusablePdfSourcePreview,
  isReadOnlyDocumentTab,
  isRestoredDocumentTab
} from '../infrastructure/documentSourceAccess'
import type { DocumentWorkspaceTab } from '../domain/documentUiModel'
import { EMPTY_SELECTION } from '../domain/documentUiModel'
import {
  releaseHtmlPreviewUrl,
  revokeAssetUrls
} from '../presentation/documentWorkspaceAssets.ts'
import { syncOcrDisplayModeControls } from '../presentation/documentWorkspaceControls.ts'
import { renderPendingPdfSourcePreview } from '../presentation/documentWorkspacePdfRenderer.ts'
import type { DocumentSnapshotRenderOptions } from '../presentation/documentWorkspaceSnapshotRenderer.ts'
import { renderSnapshot } from '../presentation/documentWorkspaceSnapshotRenderer.ts'
import { cancelTranslationPageLayout } from '../presentation/documentWorkspaceTranslationLayout.ts'
import { t } from './documentWorkspaceLanguage.ts'
import {
  findDocumentTabByPath,
  getActiveDocumentTab,
  refreshActiveTabMirror,
  renderDocumentTabs,
  renderSelectionState,
  syncActiveTabMirror
} from './documentWorkspaceTabs.ts'
import {
  cancelDocumentJob,
  renderTaskState
} from './documentWorkspaceTaskStatus.ts'
import {
  hasOcrSourceText,
  nextGeneration,
  resetDocumentModeSwitchState,
  startDocumentTabTranslation
} from './documentWorkspaceTranslationTask.ts'
import {
  persistActiveDocumentViewerState,
  readDocumentViewMode,
  restoreDocumentTabScroll,
  restoreDocumentTabViewerState,
  saveDocumentTabScroll,
  saveDocumentTabViewerState
} from './documentWorkspaceViewerPersistence.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 清理 Tab 切换或关闭后遗留的区块高亮、用户滚动意图和双栏联动方向。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetDocumentTabInteractionState(): void {
  documentState.documentNavigation.clearBlockHighlight()
  const activeTab = getActiveDocumentTab()
  if (activeTab) activeTab.activeBlockId = null
  if (documentState.userScrollIntentTimer !== null) {
    window.clearTimeout(documentState.userScrollIntentTimer)
    documentState.userScrollIntentTimer = null
  }
  documentState.userScrollSide = null
  documentState.documentScrollSyncedSide = null
}

/**
 * 释放滚动容器及其内层预览宿主登记的 PDF.js 文档、渲染任务和观察器。
 * PDF 渲染清理函数登记在内层宿主，切换 Tab 时必须同时检查外层容器与现有子宿主。
 * @param container 原文或译文的滚动容器。
 * @returns 无返回值。
 * @author zhenghq
 */
export function cleanupPdfPreview(container: HTMLElement): void {
  documentState.pdfPreviewCleanups.get(container)?.()
  for (const previewHost of container.querySelectorAll<HTMLElement>('.document-preview-host')) {
    documentState.pdfPreviewCleanups.get(previewHost)?.()
  }
}

/**
 * 清空当前可见预览与异步渲染资源，但不修改任何 Tab 的任务状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function clearActiveTabPreview(): void {
  documentState.deferredTranslationRender.cancel()
  if (documentState.pendingRenderFrame !== null) {
    cancelAnimationFrame(documentState.pendingRenderFrame)
    documentState.pendingRenderFrame = null
  }
  documentState.pageScaleObserver?.disconnect()
  documentState.pageScaleObserver = null
  cancelTranslationPageLayout()
  documentState.watermarkResizeObserver?.disconnect()
  documentState.watermarkResizeObserver = null
  documentState.renderedSourcePreviewIdentity = ''
  documentState.renderedSourcePreviewTabId = null
  documentState.renderedSourcePreviewSha256 = ''
  documentState.renderedSourceWarningSignature = ''
  documentState.renderedTranslationSignature = ''
  documentState.renderedTranslationTabId = null
  documentState.renderedTranslationSha256 = ''
  documentState.renderedTranslationPreviewKind = null
  documentState.hasRenderedTranslation = false
  documentState.renderedTranslationWarningSignature = ''
  revokeAssetUrls()
  releaseHtmlPreviewUrl()
  cleanupPdfPreview(sourceContent)
  cleanupPdfPreview(translationContent)
  sourceContent.replaceChildren()
  translationContent.replaceChildren()
  sourceContent.dataset.previewKind = ''
  translationContent.dataset.previewKind = ''
  sourcePageCount.textContent = ''
  translationPageCount.textContent = ''
  actualLanguage.textContent = ''
  actualLanguage.hidden = true
}

/**
 * 仅清空当前译文预览及其异步渲染资源，保留左侧原文 DOM。
 * 用于 OCR 原文与译文模式切换，避免同一源文档的左侧预览重复加载。
 * @returns 无返回值。
 * @author zhenghq
 */
export function clearActiveTabTranslationPreview(): void {
  if (documentState.pendingRenderFrame !== null) {
    cancelAnimationFrame(documentState.pendingRenderFrame)
    documentState.pendingRenderFrame = null
  }
  documentState.pageScaleObserver?.disconnect()
  documentState.pageScaleObserver = null
  cancelTranslationPageLayout()
  documentState.watermarkResizeObserver?.disconnect()
  documentState.watermarkResizeObserver = null
  documentState.renderedTranslationSignature = ''
  documentState.renderedTranslationTabId = null
  documentState.renderedTranslationSha256 = ''
  documentState.renderedTranslationPreviewKind = null
  documentState.hasRenderedTranslation = false
  documentState.renderedTranslationWarningSignature = ''
  cleanupPdfPreview(translationContent)
  translationContent.replaceChildren()
  translationContent.dataset.previewKind = ''
  translationPageCount.textContent = ''
}

/**
 * 渲染激活 Tab 的文件信息、语言、OCR 模式、快照与任务状态。
 * @param tab 要展示的 Tab。
 * @param options 快照首屏渲染选项；工作台自动恢复时可延迟构建译文。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderActiveDocumentTab(
  tab: DocumentWorkspaceTab,
  options: DocumentSnapshotRenderOptions = {}
): void {
  syncActiveTabMirror(tab)
  restoreDocumentTabViewerState(tab)
  uploadPanel.hidden = true
  workbench.hidden = false
  workbenchName.textContent = tab.selection.name
  workbenchMeta.textContent = `${tab.selection.format.toUpperCase()} · ${formatFileSize(tab.selection.size)}`
  sourceLanguageSelect.value = tab.sourceLang
  targetLanguageSelect.value = tab.targetLang
  documentState.appliedLanguagePair = `${tab.sourceLang}\u0000${tab.targetLang}`
  documentState.ocrDisplayMode = tab.ocrDisplayMode
  syncOcrDisplayModeControls()
  sourceOcrMode.hidden = !(tab.selection.format === 'pdf' || tab.selection.format === 'image' || Boolean(tab.snapshot?.source && hasOcrSourceText(tab.snapshot.source)))
  if (tab.snapshot) {
    renderSnapshot(tab.snapshot, tab, options)
    renderTaskState(tab.snapshot, tab)
  } else {
    progressStage.textContent = tab.status === 'starting'
      ? t('document.progress.preparing')
      : t('document.progress.ready')
    progressCount.textContent = tab.status === 'starting' ? t('document.progress.pending') : ''
    progressbar.setAttribute('aria-valuenow', '0')
    progressbar.style.width = '0%'
    cancelButton.hidden = tab.status !== 'starting' && tab.status !== 'running'
    exportButton.disabled = true
    retryButton.disabled = true
    rerunButton.disabled = true
    partialStatus.hidden = true
    workbench.dataset.state = tab.status
    // 文件选择完成后立即使用受控源字节渲染 PDF，不能等待任务接受或首条进度快照。
    if (tab.selection.format === 'pdf' && !hasReusablePdfSourcePreview(
      tab,
      documentState.renderedSourcePreviewIdentity,
      documentState.renderedSourcePreviewTabId,
      documentState.renderedSourcePreviewSha256
    )) {
      renderPendingPdfSourcePreview(sourceContent, '', tab)
    }
  }
  restoreDocumentTabScroll(tab)
  // 切换 Tab 后 DOM 属于新文件，必须按新快照重建手改标识与检索高亮。
  documentState.documentManualEdit.refresh()
  documentState.documentSearch.refresh()
}

/**
 * 激活指定文件 Tab，保存旧 Tab 滚动位置并恢复目标任务视图。
 * @param tabId 目标 Tab 标识。
 * @returns 激活完成后的 Promise。
 * @author zhenghq
 */
export async function activateDocumentTab(tabId: string): Promise<void> {
  if (tabId === documentState.activeDocumentTabId) return
  documentState.documentBlockActions.close()
  const currentTab = getActiveDocumentTab()
  if (currentTab) {
    saveDocumentTabScroll(currentTab)
    saveDocumentTabViewerState(currentTab)
  }
  const tab = documentState.documentTabs.find((candidate) => candidate.id === tabId)
  if (!tab) return
  // 阅读联动状态属于上一 Tab，切换后必须清空，避免旧栏位继续驱动新文档滚动。
  resetDocumentTabInteractionState()
  clearActiveTabPreview()
  documentState.activeDocumentTabId = tab.id
  syncActiveTabMirror(tab)
  restoreDocumentTabViewerState(tab)
  renderDocumentTabs()
  renderActiveDocumentTab(tab)
  if (tab.activeBlockId) documentState.documentNavigation.highlightBlock(tab.activeBlockId)
  else documentState.documentNavigation.clearBlockHighlight()
}

/**
 * 创建独立文件 Tab；重复路径只激活已有 Tab，不重复启动任务。
 * @param result 已通过主进程校验的文件选择结果。
 * @param options 是否激活以及是否立即开始翻译。
 * @returns 创建或复用的 Tab。
 * @author zhenghq
 */
export async function createDocumentTab(
  result: DocumentFileSelectionResult,
  options: { activate?: boolean; start?: boolean } = {}
): Promise<DocumentWorkspaceTab | null> {
  if (result.status !== 'selected') return null
  const existing = findDocumentTabByPath(result.path)
  if (existing) {
    const selectionChanged = existing.selection.sha256 !== result.sha256 ||
      existing.selection.size !== result.size ||
      existing.selection.format !== result.format
    // 同一路径内容变化时必须使用新的哈希与模型，不能继续复用旧文件的任务快照。
    const previousJobId = existing.activeJobId ?? existing.expectedJobId
    const previousGeneration = existing.generation
    existing.selection = {
      path: result.path,
      name: result.fileName,
      size: result.size,
      format: result.format,
      sha256: result.sha256,
      error: null
    }
    if (selectionChanged) {
      // 先推进代际，再异步取消旧任务；旧启动请求和旧进度事件都不能写入新文件身份。
      existing.generation = nextGeneration()
      existing.snapshot = null
      existing.activeJobId = null
      existing.expectedJobId = null
      existing.startInFlight = false
      existing.status = 'idle'
      existing.scrollPositions = { source: 0, translation: 0 }
      existing.zoom = 1
      existing.viewMode = readDocumentViewMode()
      existing.pageNumber = 1
      existing.scrollSyncEnabled = true
      existing.activeBlockId = null
      existing.pendingLanguageRetranslation = false
      resetDocumentModeSwitchState(existing)
      existing.languageRevision += 1
      if (existing.id === documentState.activeDocumentTabId) {
        clearActiveTabPreview()
        refreshActiveTabMirror(existing)
        renderActiveDocumentTab(existing)
      }
      if (previousJobId) {
        void cancelDocumentJob(previousJobId, previousGeneration)
          .then(() => releaseDocumentJob(previousJobId))
      }
    }
    if (options.activate !== false) await activateDocumentTab(existing.id)
    else renderDocumentTabs()
    if (selectionChanged && options.start !== false) await startDocumentTabTranslation(existing)
    return existing
  }
  const tab: DocumentWorkspaceTab = {
    id: `document-tab-${documentState.nextDocumentTabSequence++}`,
    sourceKind: 'task',
    selection: {
      path: result.path,
      name: result.fileName,
      size: result.size,
      format: result.format,
      sha256: result.sha256,
      error: null
    },
    snapshot: null,
    activeJobId: null,
    expectedJobId: null,
    generation: 0,
    startInFlight: false,
    status: 'idle',
    scrollPositions: { source: 0, translation: 0 },
    zoom: 1,
    viewMode: documentState.documentViewMode,
    pageNumber: 1,
    scrollSyncEnabled: true,
    sourceLang: sourceLanguageSelect.value || 'auto',
    targetLang: targetLanguageSelect.value || 'auto',
    ocrDisplayMode: documentState.ocrDisplayMode,
    activeBlockId: null,
    pendingLanguageRetranslation: false,
    pendingOcrModeTarget: null,
    ocrModeSwitchInFlight: false,
    pendingModeSwitchGeneration: null,
    pendingModeSwitchSnapshot: null,
    pendingModeSwitchSnapshotTerminal: false,
    languageRevision: 0,
    sourceAuthorized: true
  }
  documentState.documentTabs.push(tab)
  if (tab.selection.path) {
    documentState.documentHistory.rememberSelectedDocument({
      path: tab.selection.path,
      name: tab.selection.name,
      size: tab.selection.size,
      format: tab.selection.format
    })
  }
  if (options.activate !== false) await activateDocumentTab(tab.id)
  else renderDocumentTabs()
  if (options.start !== false) await startDocumentTabTranslation(tab)
  return tab
}

/**
 * 关闭指定文件 Tab；运行中的任务先取消并释放主进程资源。
 * @param tabId 要关闭的 Tab 标识。
 * @returns 关闭流程完成后的 Promise。
 * @author zhenghq
 */
export async function closeDocumentTab(tabId: string): Promise<void> {
  const index = documentState.documentTabs.findIndex((tab) => tab.id === tabId)
  if (index < 0) return
  const tab = documentState.documentTabs[index]!
  const wasActive = tab.id === documentState.activeDocumentTabId
  if (wasActive) {
    saveDocumentTabScroll(tab)
  }
  documentState.documentTabs = documentState.documentTabs.filter((candidate) => candidate.id !== tab.id)
  tab.status = 'cancelled'
  // 关闭 Tab 后立即丢弃其译文 DOM 缓存并释放图片资源。
  documentState.translationDomCache.remove(tab.id)
  if (wasActive) {
    documentState.activeDocumentTabId = null
    const nextTab = documentState.documentTabs[Math.min(index, documentState.documentTabs.length - 1)]
    resetDocumentTabInteractionState()
    clearActiveTabPreview()
    if (nextTab) {
      documentState.activeDocumentTabId = nextTab.id
      syncActiveTabMirror(nextTab)
      renderActiveDocumentTab(nextTab)
    } else {
      syncActiveTabMirror(null)
      workbench.hidden = true
      uploadPanel.hidden = false
      renderSelectionState()
    }
  }
  documentState.restoredDocumentTabIndexes.delete(tab.id)
  if (documentState.documentTabs.length === 0) {
    // 用户明确关闭了最后一个 Tab 时，取消尚未完成的后台恢复，避免旧文件稍后重新出现。
    documentState.documentViewerRestoreEpoch += 1
    documentState.pendingRestoredDocumentViewerTabs = []
    documentState.restoredDocumentTabIndexes.clear()
  }
  renderDocumentTabs()
  // 删除 Tab 后再写入剩余集合；删除前持久化会把刚关闭的文件重新带回下次恢复。
  persistActiveDocumentViewerState()
  // 历史与恢复快照是只读回放，没有可取消或释放的活动任务，不能误伤同标识的任务。
  if (isRestoredDocumentTab(tab)) return
  if (isReadOnlyDocumentTab(tab)) return
  const jobId = tab.activeJobId ?? tab.expectedJobId
  if (jobId) {
    await cancelDocumentJob(jobId, tab.generation)
    await releaseDocumentJob(jobId)
  }
}

/**
 * 释放主进程中的文档任务资源；任务已结束时静默忽略。
 * @param jobId 任务标识。
 * @returns 释放完成后的 Promise。
 * @author zhenghq
 */
export async function releaseDocumentJob(jobId: string): Promise<void> {
  try {
    await window.api.releaseDocumentJob(jobId)
  } catch {
    // 资源可能已由主进程回收，关闭 Tab 不应因此失败。
  }
}

/**
 * 统一添加一组已审批文件，只启动本次新建的 Tab。
 * 已打开的相同路径只激活，不重复启动任务，避免多文件选择时重复解析。
 * @param results 主进程返回的文件选择结果。
 * @returns 本次选择数量与未通过数量。
 * @author zhenghq
 */
export async function addDocumentSelectionResults(
  results: readonly DocumentFileSelectionResult[]
): Promise<{ selectedCount: number; rejectedCount: number }> {
  let selectedCount = 0
  let rejectedCount = 0
  const newTabs: DocumentWorkspaceTab[] = []
  let lastActivatedTab: DocumentWorkspaceTab | null = null
  for (const result of results) {
    if (result.status !== 'selected') {
      // 用户取消文件选择是正常操作，不能与格式或可读性校验失败混为一谈。
      if (result.status === 'rejected') rejectedCount += 1
      continue
    }
    selectedCount += 1
    const existingTab = findDocumentTabByPath(result.path)
    const existed = existingTab !== null
    const previousSelection = existingTab?.selection
    const tab = await createDocumentTab(result, { activate: false, start: false })
    if (!tab) {
      rejectedCount += 1
      continue
    }
    const selectionChanged = Boolean(previousSelection && (
      previousSelection.sha256 !== tab.selection.sha256 ||
      previousSelection.size !== tab.selection.size ||
      previousSelection.format !== tab.selection.format
    ))
    if (existed) lastActivatedTab = tab
    if (!existed || selectionChanged) newTabs.push(tab)
  }
  const activeTab = newTabs.at(-1) ?? lastActivatedTab
  if (activeTab) await activateDocumentTab(activeTab.id)
  await Promise.all(newTabs.map((tab) => startDocumentTabTranslation(tab)))
  return { selectedCount, rejectedCount }
}

/**
 * 通过主进程多选对话框一次添加多个文件，每个文件创建独立 Tab。
 * @returns 添加完成后的 Promise。
 * @author zhenghq
 */
export async function addDocumentFilesFromWorkbench(): Promise<void> {
  if (!documentState.platformCapability?.supported) return
  documentWorkbenchReplaceButton.disabled = true
  uploadStatus.hidden = false
  try {
    const results = await window.api.selectDocumentFiles()
    const { rejectedCount: rejected } = await addDocumentSelectionResults(results)
    if (rejected > 0) {
      uploadStatus.textContent = t('document.files.invalid', { count: rejected })
      uploadStatus.dataset.state = 'error'
    }
  } catch {
    uploadStatus.textContent = t('document.error.unreadable')
    uploadStatus.dataset.state = 'error'
  } finally {
    documentWorkbenchReplaceButton.disabled = false
  }
}

/**
 * 读取浏览器 File 对象有限头尾片段和 ZIP 中央目录并执行本地预检。
 * @param file 用户拖放或选择的文件。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function inspectBrowserFiles(files: readonly File[]): Promise<void> {
  if (files.length === 0) return
  uploadStatus.hidden = false
  try {
    const validatedPaths = (await Promise.all(files.map(async (file): Promise<string | null> => {
      try {
        const head = new Uint8Array(await file.slice(0, documentState.DOCUMENT_HEAD_BYTES).arrayBuffer())
        const tailStart = Math.max(0, file.size - DOCUMENT_ZIP_TAIL_BYTES)
        const tail = new Uint8Array(await file.slice(tailStart, file.size).arrayBuffer())
        const zipRange = getDocumentZipCentralDirectoryRange(tail, file.size)
        const zipDirectory = zipRange
          ? new Uint8Array(await file.slice(zipRange.start, zipRange.end).arrayBuffer())
          : undefined
        const path = window.api.getDocumentDroppedFilePath(file)
        if (!path) return null
        const validation = validateDocumentFile({
          fileName: file.name,
          size: file.size,
          head,
          tail,
          ...(zipDirectory ? { zipDirectory } : {})
        })
        if (!validation.ok) return null
        return path
      } catch {
        return null
      }
    }))).filter((path): path is string => path !== null)
    if (validatedPaths.length === 0) {
      documentState.selectionState = { ...EMPTY_SELECTION, error: 'invalid-header' }
      renderSelectionState()
      return
    }
    // Renderer 预检只用于即时反馈，真正可运行资格仍由主进程重新读取文件头并登记。
    const approved = await window.api.approveDocumentFiles(validatedPaths)
    const { selectedCount } = await addDocumentSelectionResults(approved)
    const rejected = files.length - selectedCount
    if (rejected > 0) {
      uploadStatus.textContent = t('document.files.invalid', { count: rejected })
      uploadStatus.dataset.state = 'error'
    }
  } catch {
    documentState.selectionState = { ...EMPTY_SELECTION, error: 'unreadable' }
    renderSelectionState()
  }
}

/**
 * 通过主进程受信任文件选择器选择文档。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function chooseDocumentFiles(): Promise<void> {
  if (!documentState.platformCapability?.supported) {
    renderSelectionState()
    return
  }
  try {
    const results = await window.api.selectDocumentFiles()
    const { rejectedCount: rejected } = await addDocumentSelectionResults(results)
    if (rejected > 0) {
      uploadStatus.textContent = t('document.files.invalid', { count: rejected })
      uploadStatus.dataset.state = 'error'
    }
  } catch {
    documentState.selectionState = { ...EMPTY_SELECTION, error: 'unreadable' }
    renderSelectionState()
  }
}
