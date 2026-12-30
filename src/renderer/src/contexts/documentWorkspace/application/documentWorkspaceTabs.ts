/**
 * 文档工作台 tabs 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { preserveDocumentManualTranslationEdits } from '../../../../../shared/contexts/document/domain/documentManualTranslationEdits'
import { canApplyDocumentTaskEvent } from '../../../../../shared/contexts/document/domain/documentTask'
import type { DocumentAsset } from '../../../../../shared/contexts/document/domain/documentTypes'
import type {
  DocumentWorkspaceSnapshot,
  DocumentWorkspaceTranslationUpdate
} from '../../../../../shared/types'
import {
  documentFileTabsNextButton,
  documentFileTabsPreviousButton,
  documentWorkspaceTabs,
  dropZone,
  fileDetail,
  fileName,
  fileSummary,
  sourceLanguageSelect,
  sourceOcrMode,
  startButton,
  targetLanguageSelect,
  uploadStatus
} from '../infrastructure/documentElements'
import { formatFileSize } from '../domain/documentFormatting'
import {
  resolveDocumentTabScrollState,
  resolveDocumentTabScrollTarget,
  shouldRevealActiveDocumentTab
} from '../presentation/documentTabScroll'
import type {
  DocumentTabStatus,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import { EMPTY_SELECTION } from '../domain/documentUiModel'
import { syncOcrDisplayModeControls } from '../presentation/documentWorkspaceControls.ts'
import {
  t,
  validationMessage
} from './documentWorkspaceLanguage.ts'
import {
  activateDocumentTab,
  closeDocumentTab
} from './documentWorkspaceTabLifecycle.ts'
import {
  flushSnapshotRenderForTab,
  scheduleSnapshotRenderForTab
} from './documentWorkspaceTaskStatus.ts'
import { maybeSwitchDocumentOcrMode } from './documentWorkspaceTranslationTask.ts'
import {
  readDocumentViewMode,
  scheduleDocumentViewerStatePersist
} from './documentWorkspaceViewerPersistence.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 根据当前选择状态刷新上传卡片、开始按钮与状态提示。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderSelectionState(): void {
  const hasFile = Boolean(documentState.selectionState.path)
  fileSummary.hidden = !hasFile
  startButton.disabled = !hasFile || !documentState.platformCapability?.supported
  // 文件通过预检后立即提供模式选择，不等待解析或 OCR 完成。
  sourceOcrMode.hidden = !(
    hasFile &&
    !documentState.selectionState.error &&
    (documentState.selectionState.format === 'pdf' || documentState.selectionState.format === 'image')
  )
  syncOcrDisplayModeControls()
  if (hasFile) {
    fileName.textContent = documentState.selectionState.name
    fileDetail.textContent = `${documentState.selectionState.format.toUpperCase()} · ${formatFileSize(documentState.selectionState.size)}`
  }
  uploadStatus.textContent = documentState.selectionState.error ? validationMessage(documentState.selectionState.error) : ''
  uploadStatus.dataset.state = documentState.selectionState.error ? 'error' : 'normal'
  dropZone.setAttribute('aria-invalid', String(Boolean(documentState.selectionState.error)))
  if (!documentState.platformCapability?.supported && documentState.platformCapability) {
    uploadStatus.textContent = documentState.platformCapability.reason === 'windows-7-unsupported'
      ? t('document.error.windows7Unsupported')
      : t('document.error.unsupportedPlatform')
    uploadStatus.dataset.state = 'error'
  }
}

/**
 * 按绝对路径查找已打开的文件 Tab。
 * @param path 文件绝对路径。
 * @returns 已打开的 Tab；不存在时返回 null。
 * @author zhenghq
 */
export function findDocumentTabByPath(path: string): DocumentWorkspaceTab | null {
  return documentState.documentTabs.find((tab) => tab.selection.path === path) ?? null
}

/**
 * 从快照源模型或译文模型中查找资源元数据。
 * @param tab 资源所属文档 Tab。
 * @param assetId 稳定资源标识。
 * @returns 匹配的资源元数据；不存在时返回 undefined。
 * @author zhenghq
 */
export function findDocumentAssetMetadata(
  tab: DocumentWorkspaceTab,
  assetId: string
): DocumentAsset | undefined {
  return tab.snapshot?.source?.assets.find((asset) => asset.assetId === assetId) ??
    tab.snapshot?.translation?.assets.find((asset) => asset.assetId === assetId)
}

/**
 * 获取当前激活的文档 Tab。
 * @returns 当前 Tab；没有打开文件时返回 null。
 * @author zhenghq
 */
export function getActiveDocumentTab(): DocumentWorkspaceTab | null {
  return documentState.documentTabs.find((tab) => tab.id === documentState.activeDocumentTabId) ?? null
}

/**
 * 将任务快照状态映射为顶栏 Tab 状态。
 * @param snapshot 任务快照。
 * @returns 对应的 Tab 状态。
 * @author zhenghq
 */
export function resolveDocumentTabStatus(snapshot: DocumentWorkspaceSnapshot): DocumentTabStatus {
  switch (snapshot.task.status) {
    case 'completed':
    case 'partial':
    case 'failed':
    case 'cancelled':
      return snapshot.task.status
    case 'validating':
    case 'parsing':
    case 'ocr':
    case 'translating':
    case 'rendering':
    case 'exporting':
      return 'running'
    default:
      return 'starting'
  }
}

/**
 * 将激活 Tab 的字段同步到现有渲染函数使用的镜像变量。
 * 镜像只服务当前可见页面，后台 Tab 的任务字段始终保存在自身对象中。
 * @param tab 要激活的 Tab；null 表示清空镜像。
 * @returns 无返回值。
 * @author zhenghq
 */
export function syncActiveTabMirror(tab: DocumentWorkspaceTab | null): void {
  documentState.selectionState = tab ? { ...tab.selection } : { ...EMPTY_SELECTION }
  documentState.activeJobId = tab?.activeJobId ?? null
  documentState.expectedJobId = tab?.expectedJobId ?? null
  documentState.latestSnapshot = tab?.snapshot ?? null
  documentState.ocrDisplayMode = tab?.ocrDisplayMode ?? 'translation'
  documentState.documentViewMode = tab?.viewMode ?? readDocumentViewMode()
  documentState.activeDocumentBlockId = tab?.activeBlockId ?? null
  documentState.documentStartInFlight = tab?.startInFlight ?? false
  documentState.pendingLanguageRetranslation = tab?.pendingLanguageRetranslation ?? false
  documentState.pendingOcrModeTarget = tab?.pendingOcrModeTarget ?? null
  documentState.ocrModeSwitchInFlight = tab?.ocrModeSwitchInFlight ?? false
  documentState.pendingModeSwitchGeneration = tab?.pendingModeSwitchGeneration ?? null
  if (tab) {
    // 多个 Tab 共用会话级单调代际；切回旧 Tab 时不能把全局代际退回旧值。
    documentState.generation = Math.max(documentState.generation, tab.generation)
    sourceLanguageSelect.value = tab.sourceLang
    targetLanguageSelect.value = tab.targetLang
    documentState.appliedLanguagePair = `${tab.sourceLang}\u0000${tab.targetLang}`
  }
}

/**
 * 把当前激活 Tab 的运行时字段回写到镜像变量。
 * @param tab 当前激活 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function refreshActiveTabMirror(tab: DocumentWorkspaceTab): void {
  if (tab.id !== documentState.activeDocumentTabId) return
  documentState.selectionState = { ...tab.selection }
  documentState.activeJobId = tab.activeJobId
  documentState.expectedJobId = tab.expectedJobId
  documentState.latestSnapshot = tab.snapshot
  documentState.ocrDisplayMode = tab.ocrDisplayMode
  documentState.documentViewMode = tab.viewMode
  documentState.activeDocumentBlockId = tab.activeBlockId
  documentState.documentStartInFlight = tab.startInFlight
  documentState.pendingLanguageRetranslation = tab.pendingLanguageRetranslation
  documentState.pendingOcrModeTarget = tab.pendingOcrModeTarget
  documentState.ocrModeSwitchInFlight = tab.ocrModeSwitchInFlight
  documentState.pendingModeSwitchGeneration = tab.pendingModeSwitchGeneration
  documentState.generation = Math.max(documentState.generation, tab.generation)
}

/**
 * 按任务标识查找所属 Tab，用于把后台进度路由到正确文件。
 * @param jobId 主进程任务标识。
 * @returns 匹配的 Tab；不存在时返回 null。
 * @author zhenghq
 */
export function findDocumentTabByJob(jobId: string): DocumentWorkspaceTab | null {
  return documentState.documentTabs.find((tab) => tab.activeJobId === jobId || tab.expectedJobId === jobId) ?? null
}

/**
 * 根据任务快照的标识与代际定位所属 Tab。
 * @param snapshot 收到的任务快照。
 * @returns 匹配的 Tab；不属于任何已打开文件时返回 null。
 * @author zhenghq
 */
export function findDocumentTabForSnapshot(snapshot: DocumentWorkspaceSnapshot): DocumentWorkspaceTab | null {
  return documentState.documentTabs.find((tab) =>
    (tab.generation === snapshot.generation ||
      tab.pendingModeSwitchGeneration === snapshot.generation) &&
    (tab.activeJobId === snapshot.jobId || tab.expectedJobId === snapshot.jobId)
  ) ?? null
}

/**
 * 将首条进度快照绑定到仍在等待 runDocument 结果的 Tab。
 * @param snapshot 首条任务快照。
 * @returns 可绑定的 Tab；没有唯一候选时返回 null。
 * @author zhenghq
 */
export function bindPendingDocumentTabSnapshot(snapshot: DocumentWorkspaceSnapshot): DocumentWorkspaceTab | null {
  const candidates = documentState.documentTabs.filter((tab) =>
    tab.generation === snapshot.generation &&
    tab.startInFlight &&
    tab.activeJobId === null &&
    tab.expectedJobId === null
  )
  if (candidates.length !== 1) return null
  const tab = candidates[0]!
  tab.expectedJobId = snapshot.jobId
  return tab
}

/**
 * 将任务快照保存到所属 Tab，并仅在活动 Tab 时刷新可见界面。
 * 自动生成快照必须叠加此前的译文手改，否则流式增量或模式切换会覆盖用户修改。
 * @param tab 目标 Tab。
 * @param snapshot 最新任务快照。
 * @returns 实际写入 Tab 并可用于渲染的合并快照。
 * @author zhenghq
 */
export function updateDocumentTabSnapshot(
  tab: DocumentWorkspaceTab,
  snapshot: DocumentWorkspaceSnapshot
): DocumentWorkspaceSnapshot {
  const previousTranslation = tab.snapshot?.translation
  const mergedSnapshot = previousTranslation
    ? {
        ...snapshot,
        translation: preserveDocumentManualTranslationEdits(previousTranslation, snapshot.translation)
      }
    : snapshot
  tab.snapshot = mergedSnapshot
  tab.activeJobId = snapshot.jobId
  tab.expectedJobId = snapshot.jobId
  tab.generation = Math.max(tab.generation, snapshot.generation)
  tab.status = resolveDocumentTabStatus(snapshot)
  if (tab.id !== documentState.activeDocumentTabId) {
    renderDocumentTabs()
    return mergedSnapshot
  }
  refreshActiveTabMirror(tab)
  renderDocumentTabs()
  return mergedSnapshot
}

/**
 * 判断任务快照是否仍可覆盖指定 Tab 的可见界面。
 * 这里只读取 Tab 自身状态，避免后台任务受到当前激活 Tab 的干扰。
 * @param tab 目标任务所属 Tab。
 * @param snapshot 待渲染的任务快照。
 * @returns 是否可以安全渲染该快照。
 * @author zhenghq
 */
export function canRenderDocumentTabSnapshot(
  tab: DocumentWorkspaceTab,
  snapshot: DocumentWorkspaceSnapshot
): boolean {
  return documentState.documentTabs.includes(tab) &&
    tab.id === documentState.activeDocumentTabId &&
    tab.generation === snapshot.generation &&
    (tab.activeJobId === snapshot.jobId || tab.expectedJobId === snapshot.jobId)
}

/**
 * 判断任务快照是否可以覆盖指定 Tab 的当前快照。
 * @param tab 目标任务所属 Tab。
 * @param snapshot 收到的任务快照。
 * @returns 是否可以应用该快照。
 * @author zhenghq
 */
export function canApplyDocumentTabProgressSnapshot(
  tab: DocumentWorkspaceTab,
  snapshot: DocumentWorkspaceSnapshot
): boolean {
  if (snapshot.generation !== tab.generation) return false
  if (tab.expectedJobId !== null && snapshot.jobId !== tab.expectedJobId) return false
  if (tab.activeJobId !== null && snapshot.jobId !== tab.activeJobId) return false
  if (!tab.snapshot) return true
  if (tab.snapshot.jobId !== snapshot.jobId) return true
  if (tab.snapshot.generation !== snapshot.generation) {
    return snapshot.generation > tab.snapshot.generation
  }
  return canApplyDocumentTaskEvent(tab.snapshot.task, snapshot.jobId, snapshot.generation)
}

/**
 * 将后台任务事件写入其所属 Tab，并只在激活 Tab 上触发界面渲染。
 * @param snapshot 收到的进度或终态快照。
 * @param terminal 是否为终态事件。
 * @returns 是否成功路由到已打开 Tab。
 * @author zhenghq
 */
export function routeDocumentSnapshot(snapshot: DocumentWorkspaceSnapshot, terminal: boolean): boolean {
  const tab = findDocumentTabForSnapshot(snapshot) ?? bindPendingDocumentTabSnapshot(snapshot)
  if (!tab) return false
  // 模式切换响应返回前，新代际事件可能先于 IPC 到达；先按代际缓冲，确认后再消费。
  if (tab.pendingModeSwitchGeneration !== null &&
    snapshot.generation === tab.pendingModeSwitchGeneration) {
    tab.pendingModeSwitchSnapshot = snapshot
    tab.pendingModeSwitchSnapshotTerminal = terminal
    return true
  }
  if (!terminal && !canApplyDocumentTabProgressSnapshot(tab, snapshot)) return false
  // 在首次有效运行进度到达时固定 ETA 起点；后续进度必须基于同一时间计算，
  // 否则每次重算都会把已耗时清零，剩余时间会被严重低估。
  const taskKey = `${snapshot.jobId}:${snapshot.generation}`
  if (!terminal && !documentState.documentTaskStartedAt.has(taskKey)) {
    documentState.documentTaskStartedAt.set(taskKey, Date.now())
  }
  const appliedSnapshot = updateDocumentTabSnapshot(tab, snapshot)
  if (tab.id !== documentState.activeDocumentTabId) return true
  refreshActiveTabMirror(tab)
  if (terminal) flushSnapshotRenderForTab(tab, appliedSnapshot)
  else scheduleSnapshotRenderForTab(tab, appliedSnapshot)
  if (terminal) scheduleDocumentViewerStatePersist()
  startButton.disabled = false
  // 旧任务进入终态后才能由主进程复用源模型切换；运行中只保留待切换目标继续等待。
  if (terminal && tab.pendingOcrModeTarget && !tab.ocrModeSwitchInFlight) {
    void maybeSwitchDocumentOcrMode(tab)
  }
  return true
}

/**
 * 根据块级翻译增量定位所属文件 Tab。
 * @param update 收到的块级翻译增量。
 * @returns 匹配的 Tab；任务标识、代际不匹配或正在重启时返回 null。
 * @author zhenghq
 */
export function findDocumentTabByTranslationUpdate(
  update: DocumentWorkspaceTranslationUpdate
): DocumentWorkspaceTab | null {
  return documentState.documentTabs.find((tab) =>
    (tab.generation === update.generation ||
      tab.pendingModeSwitchGeneration === update.generation) &&
    (tab.activeJobId === update.jobId || tab.expectedJobId === update.jobId)
  ) ?? null
}

/**
 * 根据文件 Tab 栏当前尺寸同步左右滚动按钮的禁用状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function updateDocumentTabScrollButtons(): void {
  const state = resolveDocumentTabScrollState(
    documentWorkspaceTabs.scrollLeft,
    documentWorkspaceTabs.clientWidth,
    documentWorkspaceTabs.scrollWidth
  )
  documentFileTabsPreviousButton.disabled = !state.canScrollBackward
  documentFileTabsNextButton.disabled = !state.canScrollForward
}

/**
 * 按可视宽度滚动文件 Tab 栏。
 * @param direction -1 表示向左，1 表示向右。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scrollDocumentTabs(direction: -1 | 1): void {
  const target = resolveDocumentTabScrollTarget(
    documentWorkspaceTabs.scrollLeft,
    documentWorkspaceTabs.clientWidth,
    documentWorkspaceTabs.scrollWidth,
    direction
  )
  documentWorkspaceTabs.scrollTo({ left: target, behavior: 'smooth' })
  // 平滑滚动期间先按目标位置更新禁用态，避免连续点击仍落到已经越界的方向。
  const nextState = resolveDocumentTabScrollState(
    target,
    documentWorkspaceTabs.clientWidth,
    documentWorkspaceTabs.scrollWidth
  )
  documentFileTabsPreviousButton.disabled = !nextState.canScrollBackward
  documentFileTabsNextButton.disabled = !nextState.canScrollForward
}

/**
 * 渲染顶栏文件 Tab，并同步选中态、状态点和逐个关闭入口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderDocumentTabs(): void {
  const previousScrollLeft = documentWorkspaceTabs.scrollLeft
  documentWorkspaceTabs.replaceChildren()
  for (const tab of documentState.documentTabs) {
    const item = document.createElement('div')
    const label = document.createElement('span')
    const status = document.createElement('span')
    const close = document.createElement('button')
    item.className = 'document-file-tab'
    item.dataset.tabId = tab.id
    item.dataset.status = tab.status
    item.setAttribute('role', 'tab')
    item.setAttribute('aria-selected', String(tab.id === documentState.activeDocumentTabId))
    item.tabIndex = tab.id === documentState.activeDocumentTabId ? 0 : -1
    item.title = tab.selection.path ?? tab.selection.name
    label.className = 'document-file-tab-label'
    label.textContent = tab.selection.name
    status.className = 'document-file-tab-status'
    status.setAttribute('aria-hidden', 'true')
    close.type = 'button'
    close.className = 'document-file-tab-close'
    close.textContent = '×'
    close.setAttribute('aria-label', t('document.tab.close', { name: tab.selection.name }))
    item.append(label, status, close)
    item.addEventListener('click', () => void activateDocumentTab(tab.id))
    item.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      void activateDocumentTab(tab.id)
    })
    close.addEventListener('click', (event) => {
      event.stopPropagation()
      void closeDocumentTab(tab.id)
    })
    documentWorkspaceTabs.append(item)
  }
  documentWorkspaceTabs.scrollLeft = previousScrollLeft
  updateDocumentTabScrollButtons()
  if (!shouldRevealActiveDocumentTab(documentState.activeDocumentTabId, documentState.lastRevealedActiveDocumentTabId)) return
  const activeElement = documentWorkspaceTabs.querySelector<HTMLElement>('[aria-selected="true"]')
  activeElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  documentState.lastRevealedActiveDocumentTabId = documentState.activeDocumentTabId
}
