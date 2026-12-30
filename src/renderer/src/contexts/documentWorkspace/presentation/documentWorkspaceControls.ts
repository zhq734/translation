/**
 * 文档工作台 controls 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentWorkspaceSnapshot } from '../../../../../shared/types'
import {
  documentColumns,
  documentSyncScrollButton,
  documentViewModeControl,
  dropZone,
  editRedoButton,
  editUndoButton,
  historyButton,
  sourceOcrMode,
  titlebar,
  translationContent,
  windowCloseButton,
  windowMaximizeButton,
  windowMinimizeButton
} from '../infrastructure/documentElements'
import type {
  DocumentViewMode,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import {
  clampDocumentZoom,
  resolveFitDocumentZoom
} from './documentViewer'
import { t } from '../application/documentWorkspaceLanguage.ts'
import {
  getActiveDocumentTab,
  renderSelectionState
} from '../application/documentWorkspaceTabs.ts'
import { hasOcrSourceText } from '../application/documentWorkspaceTranslationTask.ts'
import {
  persistDocumentViewMode,
  scheduleDocumentViewerStatePersist
} from '../application/documentWorkspaceViewerPersistence.ts'
import { applyDocumentZoom } from './documentWorkspaceLayout.ts'
import { scheduleTranslationPageLayout } from './documentWorkspaceTranslationLayout.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 同步译文手改回退与前进按钮的可用状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function refreshDocumentEditHistoryButtons(): void {
  editUndoButton.disabled = !documentState.documentManualEdit.canUndo()
  editRedoButton.disabled = !documentState.documentManualEdit.canRedo()
}

/**
 * 根据原文栏 OCR 展示方式更新分段控件的选中态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function syncOcrDisplayModeControls(): void {
  for (const button of Array.from(sourceOcrMode.querySelectorAll<HTMLButtonElement>('[data-ocr-mode]'))) {
    button.setAttribute('aria-pressed', String(button.dataset.ocrMode === documentState.ocrDisplayMode))
  }
}

/**
 * 根据当前预览方式同步顶栏开关选中态和工作台布局标记。
 * @returns 无返回值。
 * @author zhenghq
 */
export function syncDocumentViewModeControls(): void {
  documentColumns.dataset.viewMode = documentState.documentViewMode
  for (const button of documentViewModeControl.querySelectorAll<HTMLButtonElement>('[data-document-view-mode]')) {
    button.setAttribute('aria-pressed', String(button.dataset.documentViewMode === documentState.documentViewMode))
  }
}

/**
 * 根据当前开关状态同步滚动同步控件的无障碍状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function syncDocumentScrollSyncControl(): void {
  documentSyncScrollButton.setAttribute('aria-checked', String(documentState.documentScrollSyncEnabled))
  documentSyncScrollButton.dataset.enabled = String(documentState.documentScrollSyncEnabled)
}

/**
 * 设置双栏滚动同步开关；重新开启时允许任一侧重新成为主动栏。
 * @param enabled 是否启用同步。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setDocumentScrollSync(enabled: boolean): void {
  documentState.documentScrollSyncEnabled = enabled
  documentState.documentScrollSyncedSide = null
  const tab = getActiveDocumentTab()
  if (tab) tab.scrollSyncEnabled = enabled
  syncDocumentScrollSyncControl()
}

/**
 * 设置文档缩放比例并刷新百分比显示。
 * @param nextZoom 用户选择的比例，最终限制在 50% 到 200%。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setDocumentZoom(nextZoom: number): void {
  const normalized = clampDocumentZoom(nextZoom)
  if (Math.abs(normalized - documentState.documentZoom) < 0.001) return
  applyDocumentZoom(normalized)
  const tab = getActiveDocumentTab()
  if (tab) tab.zoom = normalized
  scheduleDocumentViewerStatePersist()
}

/**
 * 应用适合宽度或适合高度的精确缩放比例。
 * 适配结果允许超出手动缩放的 50% 到 200% 范围，以确保页面真正铺满容器。
 * @param nextZoom 已按页面与容器尺寸计算出的适配比例。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setDocumentFitZoom(nextZoom: number): void {
  const normalized = Number.isFinite(nextZoom) && nextZoom > 0 ? nextZoom : 1
  applyDocumentZoom(normalized)
  const tab = getActiveDocumentTab()
  if (tab) tab.zoom = normalized
  scheduleDocumentViewerStatePersist()
}

/**
 * 按固定步长调整文档缩放，并保持 50% 到 200% 的边界。
 * @param delta 相对当前缩放比例的增量。
 * @returns 无返回值。
 * @author zhenghq
 */
export function stepDocumentZoom(delta: number): void {
  setDocumentZoom(Math.round((documentState.documentZoom + delta) * 10) / 10)
}

/**
 * 切换原文与译文双面显示或仅译文单面显示；不中断正在执行的翻译任务。
 * @param nextMode 用户选择的预览方式。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setDocumentViewMode(nextMode: DocumentViewMode): void {
  if (documentState.documentViewMode === nextMode) return
  documentState.documentBlockActions.close()
  const layoutTabId = documentState.activeDocumentTabId
  const tab = getActiveDocumentTab()
  if (tab) tab.viewMode = nextMode
  documentState.documentViewMode = nextMode
  persistDocumentViewMode(documentState.documentViewMode)
  syncDocumentViewModeControls()
  scheduleDocumentViewerStatePersist()
  // 单面切换后译文栏宽度改变，只为已渲染的 PDF 页面重新计算缩放。
  const hasPdfPages = Boolean(translationContent.querySelector(".document-page[data-layout='translation-flow']"))
  if (nextMode === 'translation' && hasPdfPages) {
    requestAnimationFrame(() => {
      // 延迟布局属于发起切换的 Tab；用户快速切换文件后不得重排并恢复新 Tab 的滚动位置。
      if (layoutTabId === null || layoutTabId !== documentState.activeDocumentTabId) return
      scheduleTranslationPageLayout(true)
    })
  }
  scheduleDocumentViewerStatePersist()
  // 单面/双面切换不会重绘正文，但会隐藏或显示译文栏，检索高亮需要按新布局重算。
  documentState.documentSearch.refresh()
}

/**
 * 根据当前快照决定原文栏 OCR 切换控件是否可见。
 * 仅当源模型存在带识别原文的图片时显示控件，避免普通文档出现无意义的分段开关。
 * 准备中的快照可能尚未包含源模型，此时回退到快照所属 Tab 已识别的文件格式，避免控件闪烁隐藏。
 * @param snapshot 当前任务快照。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderOcrDisplayModeControls(
  snapshot: DocumentWorkspaceSnapshot,
  tab: DocumentWorkspaceTab
): void {
  // PDF 扫描件可能整体被判定为低置信度或暂无译文；只要 OCR 任务已尝试，就保留顶部切换入口。
  const format = snapshot.source?.source.format ?? tab.selection.format
  sourceOcrMode.hidden = !(format === 'pdf' || format === 'image' || hasOcrSourceText(snapshot.source))
}

/**
 * 根据窗口最大化状态更新标题栏按钮。
 * @param maximized 当前窗口是否已最大化。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderWindowMaximizedState(maximized: boolean): void {
  const label = maximized ? t('document.restoreWindow') : t('document.maximizeWindow')
  windowMaximizeButton.ariaLabel = label
  windowMaximizeButton.title = label
  windowMaximizeButton.dataset.maximized = String(maximized)
  windowMaximizeButton.innerHTML = maximized
    ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5h7v7H5z" /><path d="M3 11V3h8" /></svg>'
    : '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="3.5" width="9" height="9" /></svg>'
}

/**
 * 初始化自绘标题栏窗口控制。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function initializeWindowTitlebar(): Promise<void> {
  windowMinimizeButton.addEventListener('click', () => window.api.windowMinimize())
  windowMaximizeButton.addEventListener('click', () => window.api.windowToggleMaximize())
  windowCloseButton.addEventListener('click', () => window.api.windowClose())
  titlebar.addEventListener('dblclick', (event) => {
    if ((event.target as HTMLElement).closest('.window-controls')) return
    window.api.windowToggleMaximize()
  })
  window.api.onWindowMaximizedChanged(renderWindowMaximizedState)
  renderWindowMaximizedState(await window.api.windowIsMaximized())
}

/**
 * 根据平台能力禁用文档入口并显示原因。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function initializePlatformCapability(): Promise<void> {
  try {
    documentState.platformCapability = await window.api.getDocumentPlatformCapability()
  } catch {
    documentState.platformCapability = { supported: false, reason: 'unsupported-platform' }
  }
  dropZone.tabIndex = documentState.platformCapability.supported ? 0 : -1
  dropZone.setAttribute('aria-disabled', String(!documentState.platformCapability.supported))
  historyButton.disabled = !documentState.platformCapability.supported
  renderSelectionState()
}

/**
 * 初始化顶部设置菜单，同一时间只展开一个菜单，并支持点击空白处或按 Esc 关闭。
 * @returns 无返回值。
 * @author zhenghq
 */
export function initializeDocumentToolbarMenus(): void {
  const menus = Array.from(document.querySelectorAll<HTMLDetailsElement>('.document-toolbar-menu'))
  if (menus.length === 0) return

  for (const menu of menus) {
    menu.addEventListener('toggle', () => {
      if (!menu.open) return
      for (const otherMenu of menus) {
        if (otherMenu !== menu) otherMenu.open = false
      }
    })
  }

  document.addEventListener('pointerdown', (event) => {
    const target = event.target
    if (!(target instanceof Node)) return
    if (menus.some((menu) => menu.contains(target))) return
    for (const menu of menus) menu.open = false
  })

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return
    const openMenu = menus.find((menu) => menu.open)
    if (!openMenu) return
    openMenu.open = false
    openMenu.querySelector<HTMLElement>('summary')?.focus()
  })
}
