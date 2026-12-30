/**
 * 文档工作台 viewerPersistence 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentPage } from '../../../../../shared/contexts/document/domain/documentTypes'
import {
  documentPageInput,
  sourceContent,
  translationContent
} from '../infrastructure/documentElements'
import type {
  DocumentViewMode,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import { DOCUMENT_VIEW_MODE_STORAGE_KEY } from '../domain/documentUiModel'
import type {
  DocumentViewerFileState,
  DocumentViewerState,
  DocumentViewerTabState
} from '../presentation/documentViewer'
import {
  DOCUMENT_VIEWER_STATE_STORAGE_KEY,
  DOCUMENT_VIEWER_STATE_VERSION,
  clampDocumentZoom,
  createRestoredDocumentWorkspaceSnapshot,
  migrateRestoredPdfDocumentWorkspaceSnapshot,
  parseDocumentViewerState,
  resolveDocumentBlockHighlight,
  serializeDocumentViewerState,
  validateRestoredDocumentViewerFile
} from '../presentation/documentViewer'
import {
  syncDocumentScrollSyncControl,
  syncDocumentViewModeControls
} from '../presentation/documentWorkspaceControls.ts'
import { renderActiveDocumentTab } from './documentWorkspaceTabLifecycle.ts'
import {
  findDocumentTabByPath,
  getActiveDocumentTab,
  renderDocumentTabs,
  syncActiveTabMirror
} from './documentWorkspaceTabs.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 读取上次保存的文档预览方式。
 * @returns 有效偏好值；存储不可用或内容无效时返回双面显示。
 * @author zhenghq
 */
export function readDocumentViewMode(): DocumentViewMode {
  try {
    const storedMode = localStorage.getItem(DOCUMENT_VIEW_MODE_STORAGE_KEY)
    return storedMode === 'source' || storedMode === 'translation' ? storedMode : 'spread'
  } catch {
    return 'spread'
  }
}

/**
 * 保存文档预览方式，供下次打开文件翻译窗口时恢复。
 * @param mode 用户选择的预览方式。
 * @returns 无返回值。
 * @author zhenghq
 */
export function persistDocumentViewMode(mode: DocumentViewMode): void {
  try {
    localStorage.setItem(DOCUMENT_VIEW_MODE_STORAGE_KEY, mode)
  } catch {
    // 存储不可用时只影响下次启动的偏好恢复，当前窗口仍可正常切换。
  }
}

/**
 * 从本地缓存恢复上次完成的文档译文工作台。
 * 首个阶段只等待上次活动 Tab 的文件重新授权、指纹校验和原文渲染；其他 Tab 随后在后台按原顺序补入。
 * 这样历史中保留的大文件不会阻塞用户重新打开工作台，同时所有恢复文件仍必须通过内容指纹校验。
 * @returns 活动 Tab 恢复完成后的 Promise；没有缓存或所有候选都失效时保持上传态。
 * @author zhenghq
 */
export async function restoreDocumentViewerState(): Promise<void> {
  const state = readDocumentViewerState()
  if (state.tabs.length === 0 || !documentState.platformCapability?.supported) return
  const restoreEpoch = ++documentState.documentViewerRestoreEpoch
  const activeSavedIndex = Math.max(
    0,
    state.tabs.findIndex((savedTab) => savedTab.id === state.activeTabId)
  )
  const activeSavedTab = state.tabs[activeSavedIndex]!
  documentState.pendingRestoredDocumentViewerTabs = [...state.tabs]
  documentState.restoredDocumentTabIndexes.clear()

  let activeTab: DocumentWorkspaceTab | null = null
  let activeTabIndex = activeSavedIndex
  try {
    activeTab = await restoreDocumentViewerTab(activeSavedTab)
  } finally {
    removePendingRestoredDocumentViewerTab(activeSavedTab.selection.path)
  }
  // 上次活动文件已移动、删除或内容变化时，只在首屏阶段继续寻找首个有效文件作为回退。
  if (!activeTab) {
    for (let index = 0; index < state.tabs.length; index += 1) {
      if (index === activeSavedIndex) continue
      const savedTab = state.tabs[index]!
      try {
        activeTab = await restoreDocumentViewerTab(savedTab)
      } finally {
        removePendingRestoredDocumentViewerTab(savedTab.selection.path)
      }
      if (activeTab) {
        activeTabIndex = index
        break
      }
    }
  }
  if (!activeTab || restoreEpoch !== documentState.documentViewerRestoreEpoch) {
    if (restoreEpoch === documentState.documentViewerRestoreEpoch) documentState.pendingRestoredDocumentViewerTabs = []
    return
  }

  documentState.documentTabs = [activeTab]
  documentState.restoredDocumentTabIndexes.set(activeTab.id, activeTabIndex)
  documentState.activeDocumentTabId = activeTab.id
  syncActiveTabMirror(activeTab)
  syncDocumentViewModeControls()
  renderDocumentTabs()
  renderActiveDocumentTab(getActiveDocumentTab()!, { deferTranslationUntilSourceReady: true })
  // 模型 DOM 挂载后才能恢复持久化高亮，不能在渲染前操作旧节点。
  const activeBlockId = getActiveDocumentTab()?.activeBlockId
  if (activeBlockId) requestAnimationFrame(() => documentState.documentNavigation.highlightBlock(activeBlockId))
  // 首屏原文已经可见，剩余文件在后台逐个重新授权并补入顶栏，不阻塞设置页返回工作台。
  void restoreRemainingDocumentViewerTabs(state, restoreEpoch)
}

/**
 * 重新授权并恢复单个持久化 Tab。
 * @param savedTab 待恢复的持久化 Tab。
 * @returns 通过文件指纹校验的只读工作台 Tab；文件失效或校验异常时返回 null。
 * @author zhenghq
 */
export async function restoreDocumentViewerTab(savedTab: DocumentViewerTabState): Promise<DocumentWorkspaceTab | null> {
  try {
    const authorized = await window.api.approveDocumentFile(savedTab.selection.path)
    if (!validateRestoredDocumentViewerFile(savedTab.selection, authorized).ok) return null
    return createRestoredDocumentWorkspaceTab(savedTab)
  } catch {
    // 单个文件移动、删除或内容变化时只丢弃该 Tab，不能阻断其他历史文件恢复。
    return null
  }
}

/**
 * 在活动 Tab 首屏完成后逐个恢复其余持久化 Tab。
 * 后台恢复只增量更新顶栏，不修改活动 Tab；用户期间手动打开同一路径时直接跳过，避免重复 Tab。
 * @param state 本次读取的完整查看器状态。
 * @param restoreEpoch 启动后台任务时的恢复会话代际。
 * @returns 全部剩余 Tab 处理完成后的 Promise。
 * @author zhenghq
 */
export async function restoreRemainingDocumentViewerTabs(
  state: DocumentViewerState,
  restoreEpoch: number
): Promise<void> {
  for (let index = 0; index < state.tabs.length; index += 1) {
    if (restoreEpoch !== documentState.documentViewerRestoreEpoch) return
    const savedTab = state.tabs[index]!
    if (findDocumentTabByPath(savedTab.selection.path)) {
      removePendingRestoredDocumentViewerTab(savedTab.selection.path)
      continue
    }
    let tab: DocumentWorkspaceTab | null = null
    try {
      tab = await restoreDocumentViewerTab(savedTab)
    } finally {
      removePendingRestoredDocumentViewerTab(savedTab.selection.path)
    }
    if (restoreEpoch !== documentState.documentViewerRestoreEpoch) return
    if (!tab || findDocumentTabByPath(savedTab.selection.path)) continue
    insertRestoredDocumentTabAtOriginalPosition(tab, index)
    renderDocumentTabs()
  }
}

/**
 * 将后台恢复完成的 Tab 放回持久化时的原始相对位置。
 * @param tab 已完成授权和模型恢复的 Tab。
 * @param originalIndex 该 Tab 在持久化状态中的原始下标。
 * @returns 无返回值。
 * @author zhenghq
 */
export function insertRestoredDocumentTabAtOriginalPosition(
  tab: DocumentWorkspaceTab,
  originalIndex: number
): void {
  documentState.restoredDocumentTabIndexes.set(tab.id, originalIndex)
  const nextTabIndex = documentState.documentTabs.findIndex((candidate) => {
    const candidateIndex = documentState.restoredDocumentTabIndexes.get(candidate.id)
    return candidateIndex !== undefined && candidateIndex > originalIndex
  })
  if (nextTabIndex >= 0) documentState.documentTabs.splice(nextTabIndex, 0, tab)
  else documentState.documentTabs.push(tab)
}

/**
 * 从待恢复集合中移除已经处理过的文件。
 * @param path 已尝试重新授权或已经手动打开的文件路径。
 * @returns 无返回值。
 * @author zhenghq
 */
export function removePendingRestoredDocumentViewerTab(path: string): void {
  documentState.pendingRestoredDocumentViewerTabs = documentState.pendingRestoredDocumentViewerTabs.filter((tab) =>
    tab.selection.path !== path
  )
}

/**
 * 将已重新授权的持久化 Tab 转换为只读工作台 Tab。
 * @param savedTab 已通过文件内容指纹校验的持久化 Tab。
 * @returns 使用固定恢复任务身份、保留独立阅读状态的工作台 Tab。
 * @author zhenghq
 */
export function createRestoredDocumentWorkspaceTab(savedTab: DocumentViewerTabState): DocumentWorkspaceTab {
  const snapshot = migrateRestoredPdfDocumentWorkspaceSnapshot(
    createRestoredDocumentWorkspaceSnapshot(savedTab)
  )
  const restoredModel = snapshot.source ?? snapshot.translation
  const restoredPageIndex = restoredModel && savedTab.activePageId
    ? restoredModel.pages.findIndex((page: DocumentPage) => page.pageId === savedTab.activePageId)
    : -1
  return {
    id: `document-tab-${documentState.nextDocumentTabSequence++}`,
    sourceKind: 'restored',
    selection: {
      path: savedTab.selection.path,
      name: savedTab.selection.name,
      size: savedTab.selection.size,
      format: savedTab.selection.format,
      sha256: savedTab.selection.sha256,
      error: null
    },
    snapshot,
    activeJobId: null,
    expectedJobId: null,
    generation: 0,
    startInFlight: false,
    status: 'completed',
    scrollPositions: { ...savedTab.scroll },
    zoom: savedTab.zoom,
    viewMode: savedTab.viewMode,
    pageNumber: restoredPageIndex >= 0 ? restoredPageIndex + 1 : savedTab.pageNumber,
    scrollSyncEnabled: savedTab.scrollSyncEnabled,
    sourceLang: savedTab.sourceLang,
    targetLang: savedTab.targetLang,
    ocrDisplayMode: savedTab.ocrDisplayMode,
    activeBlockId: savedTab.activeBlockId,
    pendingLanguageRetranslation: false,
    pendingOcrModeTarget: null,
    ocrModeSwitchInFlight: false,
    pendingModeSwitchGeneration: null,
    pendingModeSwitchSnapshot: null,
    pendingModeSwitchSnapshotTerminal: false,
    languageRevision: 0,
    sourceAuthorized: true
  }
}

/**
 * 读取本地保存的文档查看器状态；存储缺失或损坏时安全回退为空状态。
 * @returns 可安全恢复的查看器状态。
 * @author zhenghq
 */
export function readDocumentViewerState(): DocumentViewerState {
  try {
    return parseDocumentViewerState(localStorage.getItem(DOCUMENT_VIEWER_STATE_STORAGE_KEY) ?? '')
  } catch {
    return parseDocumentViewerState('')
  }
}

/**
 * 将查看器状态写入本地存储；存储不可用时只影响下次恢复。
 * @param state 待保存的查看器状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function writeDocumentViewerState(state: DocumentViewerState): void {
  try {
    localStorage.setItem(DOCUMENT_VIEWER_STATE_STORAGE_KEY, serializeDocumentViewerState(state))
  } catch {
    // 隐私模式或配额不足时仍保持当前窗口可用，不把存储错误暴露给用户。
  }
}

/**
 * 删除本地保存的文档查看器状态。
 * 关闭全部文件 Tab 后必须移除旧快照，避免下次打开页面恢复已经关闭的文件。
 * @returns 无返回值。
 * @author zhenghq
 */
export function removeDocumentViewerState(): void {
  try {
    localStorage.removeItem(DOCUMENT_VIEWER_STATE_STORAGE_KEY)
  } catch {
    // 存储不可用时没有可恢复的旧状态，保持当前窗口正常关闭即可。
  }
}

/**
 * 将所有已完成的文件 Tab、阅读位置和模型保存到本地存储。
 * 未完成翻译或没有源/译文模型的 Tab 不写入，避免下次恢复出不完整任务。
 * @returns 无返回值。
 * @author zhenghq
 */
export function persistActiveDocumentViewerState(): void {
  if (documentState.documentViewerStatePersistTimer !== null) {
    window.clearTimeout(documentState.documentViewerStatePersistTimer)
    documentState.documentViewerStatePersistTimer = null
  }
  const activeTab = getActiveDocumentTab()
  if (activeTab) {
    saveDocumentTabScroll(activeTab)
    saveDocumentTabViewerState(activeTab)
  }
  const persistedTabs = documentState.documentTabs.flatMap((tab) => {
    const savedTab = createPersistedDocumentViewerTab(tab)
    return savedTab ? [savedTab] : []
  })
  // 后台恢复尚未完成时，当前 Tab 集合不包含全部旧文件；必须把待恢复快照合并写入，避免覆盖丢失。
  const persistedPaths = new Set(persistedTabs.map((tab) => tab.selection.path))
  const pendingTabs = documentState.pendingRestoredDocumentViewerTabs.filter((tab) =>
    !persistedPaths.has(tab.selection.path)
  )
  const tabs = [...persistedTabs, ...pendingTabs]
  if (tabs.length === 0) {
    removeDocumentViewerState()
    return
  }
  const activeTabId = tabs.find((tab) => tab.id === activeTab?.id)?.id ?? tabs[0]!.id
  writeDocumentViewerState({
    version: DOCUMENT_VIEWER_STATE_VERSION,
    activeTabId,
    tabs
  })
}

/**
 * 将单个已完成 Tab 转换为可持久化状态。
 * @param tab 待保存的工作台 Tab。
 * @returns 具备完整双模型和文件指纹的持久化 Tab；不完整时返回 null。
 * @author zhenghq
 */
export function createPersistedDocumentViewerTab(tab: DocumentWorkspaceTab): DocumentViewerTabState | null {
  const snapshot = tab.snapshot
  if (!tab.selection.path || !tab.selection.sha256 || !snapshot?.source || !snapshot.translation) {
    return null
  }
  const file: DocumentViewerFileState = {
    path: tab.selection.path,
    name: tab.selection.name,
    size: tab.selection.size,
    format: tab.selection.format,
    sha256: tab.selection.sha256
  }
  return {
    id: tab.id,
    selection: file,
    sourceLang: tab.sourceLang,
    targetLang: tab.targetLang,
    viewMode: tab.viewMode,
    zoom: tab.zoom,
    scroll: { ...tab.scrollPositions },
    scrollSyncEnabled: tab.scrollSyncEnabled,
    pageNumber: tab.pageNumber,
    ocrDisplayMode: tab.ocrDisplayMode,
    activePageId: findActiveDocumentPageId(tab),
    activeBlockId: tab.activeBlockId,
    source: snapshot.source,
    translation: snapshot.translation
  }
}

/**
 * 节流保存当前工作台状态，合并滚动、缩放和流式译文产生的高频变更。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleDocumentViewerStatePersist(): void {
  if (documentState.documentViewerStatePersistTimer !== null) window.clearTimeout(documentState.documentViewerStatePersistTimer)
  documentState.documentViewerStatePersistTimer = window.setTimeout(() => {
    documentState.documentViewerStatePersistTimer = null
    persistActiveDocumentViewerState()
  }, 250)
}

/**
 * 解析当前激活 Tab 的页面锚点；优先使用高亮区块，其次使用页码。
 * @param tab 当前激活的文档 Tab。
 * @returns 可恢复的页面标识；没有模型时返回 null。
 * @author zhenghq
 */
export function findActiveDocumentPageId(tab: DocumentWorkspaceTab): string | null {
  const model = tab.snapshot?.source ?? tab.snapshot?.translation
  if (!model) return null
  if (tab.activeBlockId) {
    // 后台 Tab 不得读取当前可见 Tab 的全局高亮，否则保存时会串用其他文件的页面锚点。
    const activePage = model.pages.find((page) =>
      resolveDocumentBlockHighlight(model, page.pageId, tab.activeBlockId as string) !== null
    )
    if (activePage) return activePage.pageId
  }
  return model.pages[Math.max(0, tab.pageNumber - 1)]?.pageId ?? model.pages[0]?.pageId ?? null
}

/**
 * 保存当前 Tab 的双栏滚动位置，供切回时恢复。
 * @param tab 当前激活 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function saveDocumentTabScroll(tab: DocumentWorkspaceTab): void {
  tab.scrollPositions = {
    source: sourceContent.scrollTop,
    translation: translationContent.scrollTop
  }
}

/**
 * 将当前可见阅读控件状态保存到指定 Tab。
 * @param tab 需要保存阅读状态的 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function saveDocumentTabViewerState(tab: DocumentWorkspaceTab): void {
  tab.zoom = documentState.documentZoom
  tab.viewMode = documentState.documentViewMode
  tab.pageNumber = documentState.currentDocumentPageNumber
  tab.scrollSyncEnabled = documentState.documentScrollSyncEnabled
  tab.activeBlockId = documentState.activeDocumentBlockId
}

/**
 * 将指定 Tab 的阅读控件状态恢复到当前可见页面。
 * @param tab 即将激活的 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function restoreDocumentTabViewerState(tab: DocumentWorkspaceTab): void {
  documentState.documentZoom = clampDocumentZoom(tab.zoom)
  documentState.documentViewMode = tab.viewMode
  documentState.activeDocumentBlockId = tab.activeBlockId
  documentState.currentDocumentPageNumber = tab.pageNumber
  documentState.documentScrollSyncEnabled = tab.scrollSyncEnabled
  documentPageInput.value = String(documentState.currentDocumentPageNumber)
  syncDocumentViewModeControls()
  syncDocumentScrollSyncControl()
}

/**
 * 恢复指定 Tab 的双栏滚动位置。
 * @param tab 要恢复的 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function restoreDocumentTabScroll(tab: DocumentWorkspaceTab): void {
  requestAnimationFrame(() => {
    if (tab.id !== documentState.activeDocumentTabId) return
    sourceContent.scrollTop = tab.scrollPositions.source
    translationContent.scrollTop = tab.scrollPositions.translation
  })
}
