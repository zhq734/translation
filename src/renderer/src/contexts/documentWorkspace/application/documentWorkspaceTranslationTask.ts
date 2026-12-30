/**
 * 文档工作台 translationTask 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import {
  collectRetryableDocumentTargetIds,
  resolveDocumentRetryActionState
} from '../../../../../shared/contexts/document/domain/documentCompletion'
import { findDocumentTarget } from '../../../../../shared/contexts/document/domain/documentTargetLocator'
import type {
  DocumentBlock,
  DocumentModel
} from '../../../../../shared/contexts/document/domain/documentTypes'
import type {
  DocumentRunResult,
  DocumentWorkspaceSnapshot
} from '../../../../../shared/types'
import {
  actualLanguage,
  cancelButton,
  exportButton,
  partialStatus,
  progressCount,
  progressStage,
  progressbar,
  rerunButton,
  retryButton,
  sourceContent,
  startButton,
  uploadPanel,
  workbench,
  workbenchMeta,
  workbenchName
} from '../infrastructure/documentElements'
import { hasUsableExportResult } from '../domain/documentExportAvailability'
import { formatFileSize } from '../domain/documentFormatting'
import {
  hasReusablePdfSourcePreview,
  isReadOnlyDocumentTab,
  isRestoredDocumentTab
} from '../infrastructure/documentSourceAccess'
import { DOCUMENT_GENERATION_STORAGE_KEY } from '../domain/documentUiModel'
import type { DocumentWorkspaceTab } from '../domain/documentUiModel'
import { renderPendingPdfSourcePreview } from '../presentation/documentWorkspacePdfRenderer.ts'
import {
  canRetranslateDocumentTab,
  prepareDocumentTabForLanguageRetranslation,
  t
} from './documentWorkspaceLanguage.ts'
import {
  chooseDocumentFiles,
  clearActiveTabTranslationPreview,
  releaseDocumentJob
} from './documentWorkspaceTabLifecycle.ts'
import {
  getActiveDocumentTab,
  refreshActiveTabMirror,
  renderDocumentTabs,
  resolveDocumentTabStatus,
  updateDocumentTabSnapshot
} from './documentWorkspaceTabs.ts'
import {
  cancelDocumentJob,
  cancelLateDocumentRunResult,
  closePartialExportDialog,
  flushSnapshotRenderForTab,
  renderTaskState,
  scheduleSnapshotRenderForTab
} from './documentWorkspaceTaskStatus.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 从 sessionStorage 恢复上次任务代际；存储不可用时从零开始。
 * @returns 可继续递增的非负整数。
 * @author zhenghq
 */
export function readPersistedGeneration(): number {
  try {
    const value = Number(sessionStorage.getItem(DOCUMENT_GENERATION_STORAGE_KEY))
    return Number.isSafeInteger(value) && value >= 0 ? value : 0
  } catch {
    return 0
  }
}

/**
 * 生成并持久化下一次任务代际，确保 Renderer 重载后仍严格递增。
 * @returns 新的任务代际。
 * @author zhenghq
 */
export function nextGeneration(): number {
  documentState.generation = Math.max(documentState.generation, readPersistedGeneration()) + 1
  try {
    sessionStorage.setItem(DOCUMENT_GENERATION_STORAGE_KEY, String(documentState.generation))
  } catch {
    // 存储不可用时仍使用内存代际，当前窗口内的事件隔离不受影响。
  }
  return documentState.generation
}

/**
 * 采用主进程建议的代际，并同步到当前 Renderer 的内存与会话存储。
 * 仅当建议值严格大于本地值时生效，避免异常响应让代际回退。
 * @param suggestedGeneration 主进程返回的下一可用代际。
 * @returns 是否成功采用。
 * @author zhenghq
 */
export function adoptSuggestedGeneration(suggestedGeneration: number | undefined): boolean {
  const currentGeneration = Math.max(documentState.generation, readPersistedGeneration())
  if (!Number.isSafeInteger(suggestedGeneration) || (suggestedGeneration ?? 0) <= currentGeneration) {
    return false
  }
  documentState.generation = suggestedGeneration as number
  try {
    sessionStorage.setItem(DOCUMENT_GENERATION_STORAGE_KEY, String(documentState.generation))
  } catch {
    // 存储不可用时仍可在当前页面内完成本次重试。
  }
  return true
}

/**
 * 清空指定 Tab 的 OCR 模式切换状态。
 * @param tab 目标 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetDocumentModeSwitchState(tab: DocumentWorkspaceTab): void {
  tab.pendingOcrModeTarget = null
  tab.ocrModeSwitchInFlight = false
  tab.pendingModeSwitchGeneration = null
  tab.pendingModeSwitchSnapshot = null
  tab.pendingModeSwitchSnapshotTerminal = false
  documentState.documentModeSwitchRetriedTabs.delete(tab.id)
}

/**
 * 判断任务快照是否已经进入终态；主进程仅允许在这种状态下复用源模型切换模式。
 * @param snapshot 待检查的任务快照。
 * @returns 是否已结算。
 * @author zhenghq
 */
export function isDocumentSnapshotSettled(snapshot: DocumentWorkspaceSnapshot | null): boolean {
  if (!snapshot) return false
  return snapshot.task.status === 'completed' ||
    snapshot.task.status === 'partial' ||
    snapshot.task.status === 'failed' ||
    snapshot.task.status === 'cancelled'
}

/**
 * 在旧任务终态后请求主进程复用已解析与已识别的源模型切换 OCR 模式。
 * 运行中的任务不会被取消或清空；事件先到而响应未到时按新代际缓冲。
 * @param tab 目标文件 Tab。
 * @returns 切换请求处理完成后的 Promise。
 * @author zhenghq
 */
export async function maybeSwitchDocumentOcrMode(tab: DocumentWorkspaceTab): Promise<void> {
  const target = tab.pendingOcrModeTarget
  if (!target || tab.ocrModeSwitchInFlight || !documentState.documentTabs.includes(tab) ||
    isReadOnlyDocumentTab(tab)) {
    return
  }
  const jobId = tab.activeJobId ?? tab.expectedJobId
  if (!jobId || !isDocumentSnapshotSettled(tab.snapshot)) return
  const targetMode = target === 'ocr-text' ? 'ocr' as const : 'translation' as const
  // 主进程与新快照都已处于目标模式时无需再切换，只清理本地待切换标记。
  if ((tab.snapshot?.runMode ?? 'translation') === targetMode) {
    tab.pendingOcrModeTarget = null
    if (tab.id === documentState.activeDocumentTabId) refreshActiveTabMirror(tab)
    return
  }
  const settledGeneration = tab.generation
  let nextModeGeneration = nextGeneration()
  tab.ocrModeSwitchInFlight = true
  tab.pendingModeSwitchGeneration = nextModeGeneration
  tab.pendingModeSwitchSnapshot = null
  tab.pendingModeSwitchSnapshotTerminal = false
  if (tab.id === documentState.activeDocumentTabId) refreshActiveTabMirror(tab)
  const requestModeSwitch = (generationValue: number): Promise<DocumentRunResult> =>
    window.api.switchDocumentMode({
      jobId,
      generation: settledGeneration,
      nextGeneration: generationValue,
      mode: targetMode
    })
  let response = await requestModeSwitch(nextModeGeneration)
  if (!documentState.documentTabs.includes(tab)) return
  // 本地存储可能落后于主进程；只在主进程给出更高代际时安全重试一次。
  if (!response.accepted && response.code === 'generation-conflict' &&
    adoptSuggestedGeneration(response.suggestedGeneration)) {
    nextModeGeneration = documentState.generation
    tab.pendingModeSwitchGeneration = nextModeGeneration
    response = await requestModeSwitch(nextModeGeneration)
  }
  if (!documentState.documentTabs.includes(tab)) return
  if (!response.accepted) {
    tab.ocrModeSwitchInFlight = false
    tab.pendingModeSwitchGeneration = null
    tab.pendingModeSwitchSnapshot = null
    tab.pendingModeSwitchSnapshotTerminal = false
    if (tab.id === documentState.activeDocumentTabId) refreshActiveTabMirror(tab)
    // not-ready 表示主进程尚在结算；每个 Tab 延迟重试一次，其余拒绝留待后续终态事件。
    if (response.code === 'not-ready' && !documentState.documentModeSwitchRetriedTabs.has(tab.id)) {
      documentState.documentModeSwitchRetriedTabs.add(tab.id)
      window.setTimeout(() => {
        if (documentState.documentTabs.includes(tab)) void maybeSwitchDocumentOcrMode(tab)
      }, 250)
    }
    return
  }
  const bufferedSnapshot = tab.pendingModeSwitchSnapshot
  const bufferedTerminal = tab.pendingModeSwitchSnapshotTerminal
  tab.generation = nextModeGeneration
  tab.expectedJobId = response.jobId ?? jobId
  tab.activeJobId = response.jobId ?? jobId
  tab.ocrModeSwitchInFlight = false
  tab.pendingModeSwitchGeneration = null
  tab.pendingModeSwitchSnapshot = null
  tab.pendingModeSwitchSnapshotTerminal = false
  if (tab.pendingOcrModeTarget === target) tab.pendingOcrModeTarget = null
  documentState.documentModeSwitchRetriedTabs.delete(tab.id)
  if (bufferedSnapshot) {
    // 主进程新代际事件可能早于 IPC 响应到达，确认后再按终态或流式方式消费。
    const applied = updateDocumentTabSnapshot(tab, bufferedSnapshot)
    if (tab.id === documentState.activeDocumentTabId) {
      if (bufferedTerminal) flushSnapshotRenderForTab(tab, applied)
      else scheduleSnapshotRenderForTab(tab, applied)
    }
  } else {
    if (tab.id === documentState.activeDocumentTabId) refreshActiveTabMirror(tab)
    renderDocumentTabs()
  }
  // 请求在途期间用户可能又选择了其他目标，确认后必须继续处理最新选择。
  if (tab.pendingOcrModeTarget) void maybeSwitchDocumentOcrMode(tab)
}

/**
 * 启动指定文件 Tab 的翻译或 OCR 任务。
 * 所有请求参数均从目标 Tab 捕获，后台 Tab 的启动结果不会覆盖当前可见 Tab。
 * @param tab 要启动的文件 Tab。
 * @param options 启动选项；重新翻译时跳过两层缓存。
 * @returns 启动请求完成后的 Promise。
 * @author zhenghq
 */
export async function startDocumentTabTranslation(
  tab: DocumentWorkspaceTab,
  options: { bypassCache?: boolean } = {}
): Promise<void> {
  if (!tab.selection.path || !documentState.platformCapability?.supported) return
  // 历史与恢复态只读；需要新任务时应重新选择文件，不能复用旧任务身份发起请求。
  if (isReadOnlyDocumentTab(tab)) return
  if (tab.startInFlight) {
    // 同一 Tab 的模式或语言变更必须等当前启动请求返回后再执行，避免主进程拒绝并发任务。
    tab.pendingLanguageRetranslation = true
    return
  }
  if (!documentState.documentTabs.includes(tab)) return

  tab.pendingLanguageRetranslation = false
  resetDocumentModeSwitchState(tab)
  tab.startInFlight = true
  tab.status = 'starting'
  let jobGeneration = nextGeneration()
  tab.generation = jobGeneration
  const selectedPath = tab.selection.path
  const sourceLang = tab.sourceLang
  const targetLang = tab.targetLang
  const mode = tab.ocrDisplayMode === 'ocr-text' ? 'ocr' as const : 'translation' as const
  tab.activeJobId = null
  tab.expectedJobId = null
  tab.snapshot = null
  const isActive = tab.id === documentState.activeDocumentTabId
  if (isActive) {
    refreshActiveTabMirror(tab)
    uploadPanel.hidden = true
    workbench.hidden = false
    workbenchName.textContent = tab.selection.name
    workbenchMeta.textContent = `${tab.selection.format.toUpperCase()} · ${formatFileSize(tab.selection.size)}`
    // 模式切换重启时只清空右侧，左侧原文由同一文件继续复用。
    clearActiveTabTranslationPreview()
    if (tab.selection.format === 'pdf' && !hasReusablePdfSourcePreview(
      tab,
      documentState.renderedSourcePreviewIdentity,
      documentState.renderedSourcePreviewTabId,
      documentState.renderedSourcePreviewSha256
    )) {
      renderPendingPdfSourcePreview(sourceContent, '', tab)
    }
    progressStage.textContent = t('document.progress.preparing')
    progressCount.textContent = t('document.progress.pending')
    progressbar.setAttribute('aria-valuenow', '0')
    progressbar.style.width = '0%'
    actualLanguage.textContent = ''
    actualLanguage.hidden = true
    cancelButton.hidden = false
    exportButton.disabled = true
    retryButton.disabled = true
    rerunButton.disabled = false
    partialStatus.hidden = true
    closePartialExportDialog(false)
    startButton.disabled = true
  }
  renderDocumentTabs()

  try {
    let result: DocumentRunResult = await window.api.runDocument({
      path: selectedPath,
      generation: jobGeneration,
      sourceLang,
      targetLang,
      mode,
      bypassCache: options.bypassCache === true
    })
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) {
      await cancelLateDocumentRunResult(result, jobGeneration)
      return
    }
    // 首个任务可能因 Renderer 重载或旧窗口留下更高代际而冲突，仅在尚无任何事件时安全重试一次。
    if (!result.accepted && result.code === 'generation-conflict' &&
      tab.expectedJobId === null && tab.snapshot === null &&
      adoptSuggestedGeneration(result.suggestedGeneration)) {
      tab.generation = documentState.generation
      jobGeneration = documentState.generation
      tab.startInFlight = true
      result = await window.api.runDocument({
        path: selectedPath,
        generation: jobGeneration,
        sourceLang,
        targetLang,
        mode,
        bypassCache: options.bypassCache === true
      })
    }
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) {
      await cancelLateDocumentRunResult(result, jobGeneration)
      return
    }
    if (!result.accepted || !result.jobId) {
      tab.status = 'failed'
      if (tab.id === documentState.activeDocumentTabId) {
        refreshActiveTabMirror(tab)
        progressStage.textContent = t('document.run.failed')
        progressCount.textContent = t('document.run.failedCode', { code: result.code ?? 'run-failed' })
        cancelButton.hidden = true
        startButton.disabled = false
      }
      renderDocumentTabs()
      return
    }
    tab.expectedJobId = result.jobId
    tab.activeJobId = result.jobId
    // 首条进度可能早于 runDocument 返回；此处读取异步事件写入后的最新值，而非启动前清空的快照。
    const pendingSnapshot = tab.snapshot as DocumentWorkspaceSnapshot | null
    if (pendingSnapshot?.jobId === result.jobId && tab.id === documentState.activeDocumentTabId) {
      refreshActiveTabMirror(tab)
      scheduleSnapshotRenderForTab(tab, pendingSnapshot)
    }
  } catch {
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    tab.status = 'failed'
    if (tab.id === documentState.activeDocumentTabId) {
      refreshActiveTabMirror(tab)
      progressStage.textContent = t('document.run.failed')
      cancelButton.hidden = true
      startButton.disabled = false
    }
    renderDocumentTabs()
  } finally {
    if (documentState.documentTabs.includes(tab)) {
      tab.startInFlight = false
      if (tab.id === documentState.activeDocumentTabId) {
        documentState.documentStartInFlight = false
        startButton.disabled = false
      }
      if (tab.pendingLanguageRetranslation) {
        tab.pendingLanguageRetranslation = false
        await startDocumentTabTranslation(tab)
      }
      // 完成快照可能早于 runDocument 请求返回；忙碌标记清除后必须重绘任务状态，
      // 否则重新翻译按钮会保留快照渲染时的禁用状态，直到下一次无关事件才恢复。
      if (tab.id === documentState.activeDocumentTabId && tab.snapshot) {
        renderTaskState(tab.snapshot, tab)
      }
      renderDocumentTabs()
    }
  }
}

/**
 * 取消当前任务并从源文件完整重新翻译，跳过文档缓存与通用翻译缓存。
 * @returns 重新翻译启动完成后的 Promise。
 * @author zhenghq
 */
export async function rerunDocumentTranslation(): Promise<void> {
  const tab = getActiveDocumentTab()
  if (!canRetranslateDocumentTab(tab)) return
  if (tab.startInFlight) return
  if (isReadOnlyDocumentTab(tab) && !prepareDocumentTabForLanguageRetranslation(tab)) {
    partialStatus.textContent = t('document.error.unreadable')
    partialStatus.hidden = false
    refreshActiveTabMirror(tab)
    return
  }
  const jobId = tab.activeJobId ?? tab.expectedJobId
  const jobGeneration = tab.generation
  rerunButton.disabled = true
  progressStage.textContent = t('document.rerunStarted')
  progressCount.textContent = t('document.progress.pending')
  progressbar.setAttribute('aria-valuenow', '0')
  progressbar.style.width = '0%'
  partialStatus.hidden = false
  partialStatus.textContent = t('document.rerunStarted')
  await cancelDocumentJob(jobId, jobGeneration)
  if (!documentState.documentTabs.includes(tab)) return
  if (jobId) await releaseDocumentJob(jobId)
  if (!documentState.documentTabs.includes(tab)) return
  // 清空旧任务身份和快照，避免取消终态或迟到事件混入新任务。
  tab.snapshot = null
  tab.activeJobId = null
  tab.expectedJobId = null
  if (tab.id === documentState.activeDocumentTabId) {
    documentState.latestSnapshot = null
    documentState.activeJobId = null
    documentState.expectedJobId = null
    clearActiveTabTranslationPreview()
  }
  await startDocumentTabTranslation(tab, { bypassCache: true })
}

/**
 * 启动当前激活 Tab 的翻译任务。
 * @returns 启动流程完成后的 Promise。
 * @author zhenghq
 */
export async function startDocumentTranslation(): Promise<void> {
  const tab = getActiveDocumentTab()
  if (!tab) return
  if (isReadOnlyDocumentTab(tab)) {
    // 只读回放不可继续使用旧任务身份，显式重新选择同一文件即可开始新的翻译任务。
    await chooseDocumentFiles()
    return
  }
  await startDocumentTabTranslation(tab)
}

/**
 * 请求取消当前任务并立即禁用重复取消。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function cancelDocumentTranslation(): Promise<void> {
  const tab = getActiveDocumentTab()
  const jobId = tab?.activeJobId ?? tab?.expectedJobId
  if (!tab || !jobId) return
  cancelButton.disabled = true
  try {
    await cancelDocumentJob(jobId, tab.generation)
  } finally {
    cancelButton.disabled = false
  }
}

/**
 * 仅重新翻译当前文档中失败的目标，不清空已有译文或重新解析源文件。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function retryFailedDocumentTranslation(): Promise<void> {
  const tab = getActiveDocumentTab()
  const snapshot = tab?.snapshot
  if (!tab || !snapshot?.translation) return
  if (isRestoredDocumentTab(tab) || isReadOnlyDocumentTab(tab)) return
  if (resolveDocumentRetryActionState(snapshot).retryDisabled) return
  const previousGeneration = tab.generation
  let jobGeneration = nextGeneration()
  tab.generation = jobGeneration
  tab.status = 'running'
  refreshActiveTabMirror(tab)
  retryButton.disabled = true
  cancelButton.hidden = false
  exportButton.disabled = true
  partialStatus.hidden = false
  partialStatus.textContent = t('document.retryStarted')
  progressStage.textContent = t('document.progress.translating')
  progressCount.textContent = t('document.progress.pending')
  try {
    let result = await window.api.retryFailedDocument(snapshot.jobId, jobGeneration)
    // 重试同样可能遇到 Renderer 重载后遗留的更高代际；采用建议值后只安全重试一次。
    if (!result.accepted && result.code === 'generation-conflict' &&
      adoptSuggestedGeneration(result.suggestedGeneration)) {
      jobGeneration = documentState.generation
      tab.generation = jobGeneration
      refreshActiveTabMirror(tab)
      result = await window.api.retryFailedDocument(snapshot.jobId, jobGeneration)
    }
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    if (!result.accepted) {
      tab.generation = previousGeneration
      tab.status = resolveDocumentTabStatus(snapshot)
      refreshActiveTabMirror(tab)
      partialStatus.textContent = result.code === 'no-retryable-failures'
        ? t('document.progress.completed')
        : t('document.run.failedCode', { code: result.code ?? 'retry-failed' })
      retryButton.disabled = true
      cancelButton.hidden = true
      // 重试请求被拒绝时仍停留在原来的部分完成快照，应恢复已有译文的导出能力。
      exportButton.disabled = !hasUsableExportResult(snapshot)
      renderDocumentTabs()
    }
  } catch {
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    tab.generation = previousGeneration
    tab.status = resolveDocumentTabStatus(snapshot)
    refreshActiveTabMirror(tab)
    partialStatus.textContent = t('document.run.failed')
    retryButton.disabled = false
    cancelButton.hidden = true
    exportButton.disabled = !hasUsableExportResult(snapshot)
    renderDocumentTabs()
  }
}

/**
 * 仅重试当前任务中指定的失败目标，不清空其他译文、重新解析文档或重跑 OCR。
 * @param targetId 完成报告中的稳定目标标识。
 * @returns 重试请求完成后的 Promise。
 * @author zhenghq
 */
export async function retryFailedDocumentTarget(targetId: string): Promise<void> {
  const tab = getActiveDocumentTab()
  const snapshot = tab?.snapshot
  if (!tab || !snapshot?.translation) return
  if (!collectRetryableDocumentTargetIds(snapshot.completionReport).includes(targetId)) return
  const previousGeneration = tab.generation
  const previousStatus = tab.status
  let jobGeneration = nextGeneration()
  tab.generation = jobGeneration
  tab.status = 'running'
  refreshActiveTabMirror(tab)
  retryButton.disabled = true
  exportButton.disabled = true
  cancelButton.hidden = false
  partialStatus.hidden = false
  partialStatus.textContent = t('document.retryStarted')
  progressStage.textContent = t('document.progress.translating')
  progressCount.textContent = t('document.progress.pending')
  const restoreRetryUi = (): void => {
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    tab.generation = previousGeneration
    tab.status = previousStatus
    refreshActiveTabMirror(tab)
    cancelButton.hidden = true
    exportButton.disabled = !hasUsableExportResult(snapshot)
    renderTaskState(snapshot, tab)
    renderDocumentTabs()
  }
  try {
    let result = await window.api.retryFailedDocumentTarget(
      snapshot.jobId,
      jobGeneration,
      targetId
    )
    if (!result.accepted && result.code === 'generation-conflict' &&
      adoptSuggestedGeneration(result.suggestedGeneration)) {
      jobGeneration = documentState.generation
      tab.generation = jobGeneration
      refreshActiveTabMirror(tab)
      result = await window.api.retryFailedDocumentTarget(
        snapshot.jobId,
        jobGeneration,
        targetId
      )
    }
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    if (result.accepted) return
    restoreRetryUi()
    partialStatus.textContent = result.code === 'not-retryable-target'
      ? t('document.progress.completed')
      : t('document.run.failedCode', { code: result.code ?? 'retry-failed' })
    partialStatus.hidden = false
  } catch {
    restoreRetryUi()
    partialStatus.textContent = t('document.run.failed')
    partialStatus.hidden = false
  }
}

/**
 * 强制重新翻译当前文档中的指定译文目标，绕过缓存并在失败时保留旧译文。
 * @param targetId 当前快照中的稳定目标标识。
 * @returns 重译请求完成后的 Promise。
 * @author zhenghq
 */
export async function retranslateDocumentTarget(targetId: string): Promise<void> {
  const tab = getActiveDocumentTab()
  const snapshot = tab?.snapshot
  if (!tab || !snapshot?.translation || !snapshot.source) return
  if (isReadOnlyDocumentTab(tab)) return
  if (!findDocumentTarget(snapshot.source, targetId)) return
  const previousGeneration = tab.generation
  const previousStatus = tab.status
  let jobGeneration = nextGeneration()
  tab.generation = jobGeneration
  tab.status = 'running'
  refreshActiveTabMirror(tab)
  retryButton.disabled = true
  rerunButton.disabled = true
  exportButton.disabled = true
  cancelButton.hidden = false
  partialStatus.hidden = false
  partialStatus.textContent = t('document.rerunStarted')
  progressStage.textContent = t('document.progress.translating')
  progressCount.textContent = t('document.progress.pending')
  const restoreRetranslateUi = (): void => {
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    tab.generation = previousGeneration
    tab.status = previousStatus
    refreshActiveTabMirror(tab)
    cancelButton.hidden = true
    exportButton.disabled = !hasUsableExportResult(snapshot)
    renderTaskState(snapshot, tab)
    renderDocumentTabs()
  }
  try {
    let result = await window.api.retranslateDocumentTarget(
      snapshot.jobId,
      jobGeneration,
      targetId
    )
    if (!result.accepted && result.code === 'generation-conflict' &&
      adoptSuggestedGeneration(result.suggestedGeneration)) {
      jobGeneration = documentState.generation
      tab.generation = jobGeneration
      refreshActiveTabMirror(tab)
      result = await window.api.retranslateDocumentTarget(
        snapshot.jobId,
        jobGeneration,
        targetId
      )
    }
    if (!documentState.documentTabs.includes(tab) || tab.generation !== jobGeneration) return
    if (result.accepted) return
    restoreRetranslateUi()
    partialStatus.textContent = t('document.run.failedCode', { code: result.code ?? 'retranslate-failed' })
    partialStatus.hidden = false
  } catch {
    restoreRetranslateUi()
    partialStatus.textContent = t('document.run.failed')
    partialStatus.hidden = false
  }
}

/**
 * 判断模型是否包含至少一个带识别原文的图片区块。
 * @param model 文档模型。
 * @returns 是否存在可切换的 OCR 原文。
 * @author zhenghq
 */
export function hasOcrSourceText(model: DocumentModel | undefined): boolean {
  if (!model) return false
  // 图片可能嵌套在表格单元格内，必须递归检查整棵区块树，不能只遍历页面顶层区块。
  const hasVisibleOcrText = (block: DocumentBlock): boolean => {
    if (block.kind === 'image') {
      return (block.ocrRegions ?? []).some((region) => Boolean(region.text?.trim()))
    }
    if (block.kind === 'table') {
      return block.rows.some((row) => row.cells.some((cell) => cell.blocks.some(hasVisibleOcrText)))
    }
    return false
  }
  return model.pages.some((page) => page.blocks.some(hasVisibleOcrText))
}
