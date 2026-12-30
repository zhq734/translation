/**
 * 文档工作台 taskStatus 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { resolveDocumentRetryActionState } from '../../../../../shared/contexts/document/domain/documentCompletion'
import type { DocumentPartialExportSummary } from '../../../../../shared/contexts/document/domain/documentPartialExport'
import { findDocumentTarget } from '../../../../../shared/contexts/document/domain/documentTargetLocator'
import { countVisibleDocumentWarnings } from '../../../../../shared/contexts/document/domain/documentWarnings'
import type {
  DocumentRunResult,
  DocumentWorkspaceSnapshot
} from '../../../../../shared/types'
import {
  cancelButton,
  exportButton,
  partialExportDialog,
  partialExportSummary,
  partialStatus,
  progressBlocks,
  progressCount,
  progressPages,
  progressRemaining,
  progressStage,
  progressWarnings,
  progressbar,
  rerunButton,
  retryButton,
  sourceContent,
  translationContent,
  workbench
} from '../infrastructure/documentElements'
import { hasUsableExportResult } from '../domain/documentExportAvailability'
import {
  calculateDocumentRemainingMilliseconds,
  formatDocumentDuration
} from '../domain/documentFormatting'
import {
  approvedDocumentSourceRequest,
  isReadOnlyDocumentTab,
  isRestoredDocumentTab
} from '../infrastructure/documentSourceAccess'
import type { DocumentWorkspaceTab } from '../domain/documentUiModel'
import { refreshDocumentEditHistoryButtons } from '../presentation/documentWorkspaceControls.ts'
import { renderSnapshot } from '../presentation/documentWorkspaceSnapshotRenderer.ts'
import {
  canRetranslateDocumentTab,
  t
} from './documentWorkspaceLanguage.ts'
import { releaseDocumentJob } from './documentWorkspaceTabLifecycle.ts'
import {
  canRenderDocumentTabSnapshot,
  getActiveDocumentTab
} from './documentWorkspaceTabs.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 在指定栏中定位完成报告目标对应的可见 DOM。
 * 文本优先定位 run，表格行定位到 tr，OCR 优先定位可见覆盖层并回退到图片区块。
 * @param container 原文或译文栏容器。
 * @param target 已解析的目标。
 * @returns 可标记的 DOM 元素；目标未渲染时返回 null。
 * @author zhenghq
 */
export function findRenderedDocumentTarget(
  container: HTMLElement,
  target: NonNullable<ReturnType<typeof findDocumentTarget>>
): HTMLElement | null {
  const pages = container.querySelectorAll<HTMLElement>(
    '.document-page, .document-pdf-page[data-page-number]'
  )
  const page = pages[target.page.index]
  if (!page) return null
  const block = page.querySelector<HTMLElement>(
    `[data-block-id="${CSS.escape(target.block.blockId)}"]`
  )
  if (!block) return null
  if (target.kind === 'text' && target.runId) {
    return block.querySelector<HTMLElement>(
      `[data-run-id="${CSS.escape(target.runId)}"]`
    ) ?? block
  }
  if (target.kind === 'row' && target.rowId) {
    return page.querySelector<HTMLElement>(
      `[data-row-id="${CSS.escape(target.rowId)}"]`
    ) ?? block
  }
  if (target.kind === 'ocr' && target.regionId) {
    return block.querySelector<HTMLElement>(
      `.document-ocr-region[data-region-id="${CSS.escape(target.regionId)}"]`
    ) ?? block
  }
  return block
}

/**
 * 清理双栏上一次动态状态，避免流式重绘后遗留失败、未完成或疑似未翻译边框。
 * @returns 无返回值。
 * @author zhenghq
 */
export function clearDocumentTargetStatuses(): void {
  for (const container of [sourceContent, translationContent]) {
    container.querySelectorAll<HTMLElement>('[data-translation-status]').forEach((element) => {
      element.classList.remove(
        'document-translation-failed',
        'document-translation-pending',
        'document-translation-suspect-untranslated'
      )
      delete element.dataset.translationStatus
      delete element.dataset.translationCache
    })
  }
}

/**
 * 根据完成报告标记失败、未完成、疑似未翻译和缓存命中目标。
 * 区块内不显示状态角标或操作按钮，避免遮挡译文；重试统一使用工具栏入口。
 * @param snapshot 当前任务快照。
 * @returns 无返回值。
 * @author zhenghq
 */
export function markDocumentTargetStatuses(snapshot: DocumentWorkspaceSnapshot): void {
  clearDocumentTargetStatuses()
  const model = snapshot.source ?? snapshot.translation
  const report = snapshot.completionReport
  if (!model || (!report && !(snapshot.cacheHitTargetIds?.length))) return
  const cacheHitIds = new Set(snapshot.cacheHitTargetIds ?? [])
  const statusGroups = [
    ['failed', report?.failedTargetIds ?? []],
    ['pending', report?.pendingTargetIds ?? []],
    ['suspect-untranslated', report?.suspectUntranslatedTargetIds ?? []]
  ] as const
  for (const [status, targetIds] of statusGroups) {
    for (const targetId of targetIds) {
      const target = findDocumentTarget(model, targetId)
      if (!target) continue
      for (const container of [sourceContent, translationContent]) {
        const element = findRenderedDocumentTarget(container, target)
        if (!element) continue
        element.dataset.translationStatus = status
        element.classList.add(`document-translation-${status}`)
      }
    }
  }
  for (const targetId of cacheHitIds) {
    const target = findDocumentTarget(model, targetId)
    if (!target) continue
    const element = findRenderedDocumentTarget(translationContent, target)
    if (!element) continue
    element.dataset.translationCache = 'hit'
  }
}

/**
 * 从完成报告的目标标识中解析页面索引与目标类型。
 * 目标格式为 `pageIndex:blockPath:kind:identifier`，只读取稳定定位所需字段。
 * @param targetId 完成报告中的目标标识。
 * @returns 页面索引、目标类型和可选表格行标识。
 * @author zhenghq
 */
export function parseFailedTargetId(targetId: string): {
  pageIndex: number
  kind: string
  rowId?: string
} | null {
  const match = /^(\d+):(.+):(text|ocr|row):(.+)$/u.exec(targetId)
  if (!match) return null
  const pageIndex = Number(match[1])
  if (!Number.isSafeInteger(pageIndex) || pageIndex < 0) return null
  return {
    pageIndex,
    kind: match[3]!,
    ...(match[3] === 'row' ? { rowId: match[4]! } : {})
  }
}

/**
 * 滚动到完成报告中第一个失败、未完成或疑似未翻译目标。
 * 优先使用稳定目标标识；表格行使用 data-row-id，其余目标回退到页面级定位。
 * @param snapshot 当前任务快照。
 * @returns 是否找到并定位了目标。
 * @author zhenghq
 */
export function revealFirstIncompleteTarget(snapshot: DocumentWorkspaceSnapshot): boolean {
  const report = snapshot.completionReport
  if (!report) return false
  const targetIds = [
    ...report.failedTargetIds,
    ...report.pendingTargetIds,
    ...report.suspectUntranslatedTargetIds
  ]
  for (const targetId of targetIds) {
    const target = parseFailedTargetId(targetId)
    if (!target) continue
    const pages = translationContent.querySelectorAll<HTMLElement>('.document-page')
    const page = pages[target.pageIndex]
    let element: HTMLElement | null = null
    if (target.rowId) {
      element = translationContent.querySelector<HTMLElement>(
        `[data-row-id="${CSS.escape(target.rowId)}"]`
      )
    }
    element ??= page ?? null
    if (!element) continue
    element.scrollIntoView({ block: 'center', behavior: 'smooth' })
    element.dataset.incompleteTarget = 'true'
    return true
  }
  return false
}

/**
 * 等待字体、图片和两帧布局稳定后插入部分导出可见标记。
 * 该函数由主进程打印脚本调用，不能读取未序列化的任务对象。
 * @param summary 部分导出目标统计。
 * @param label 可见标记标题。
 * @returns 打印准备完成状态。
 * @author zhenghq
 */
export async function preparePartialExport(
  summary: DocumentPartialExportSummary,
  label: string
): Promise<{ ready: true; summary: DocumentPartialExportSummary }> {
  const host = translationContent
  host.querySelector('.document-partial-export-notice')?.remove()
  const notice = document.createElement('aside')
  notice.className = 'document-partial-export-notice'
  notice.setAttribute('role', 'note')
  notice.textContent = `${label} · ${t('document.partialExport.notice', {
    reverted: summary.reverted,
    failed: summary.failed,
    pending: summary.pending,
    suspectUntranslated: summary.suspectUntranslated
  })}`
  host.insertBefore(notice, host.firstChild)
  await new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
  })
  return { ready: true, summary }
}

/**
 * 恢复部分导出前的实时译文预览，清除仅用于打印的标记并强制重绘最新快照。
 * @returns 恢复完成状态。
 * @author zhenghq
 */
export function restorePrintPreview(): { restored: true } {
  translationContent.querySelectorAll('.document-partial-export-notice').forEach((notice) => notice.remove())
  const tab = getActiveDocumentTab()
  if (documentState.latestSnapshot && tab?.snapshot === documentState.latestSnapshot) {
    documentState.renderedTranslationSignature = ''
    documentState.hasRenderedTranslation = false
    renderSnapshot(documentState.latestSnapshot, tab)
  }
  return { restored: true }
}

/**
 * 等待用户在部分导出确认对话框中选择继续或返回。
 * @param snapshot 当前任务快照。
 * @returns 用户是否确认导出部分结果。
 * @author zhenghq
 */
export function confirmPartialExport(snapshot: DocumentWorkspaceSnapshot): Promise<boolean> {
  const completionReport = snapshot.completionReport
  const failed = completionReport ? completionReport.failed : snapshot.task.failedBlocks
  const pending = completionReport ? completionReport.pending : 0
  const suspectUntranslated = completionReport ? completionReport.suspectUntranslated : 0
  partialExportSummary.textContent = t('document.partialExport.summary', {
    failed,
    pending,
    suspectUntranslated,
    reverted: failed + pending + suspectUntranslated
  })
  if (typeof partialExportDialog.showModal === 'function') partialExportDialog.showModal()
  else partialExportDialog.setAttribute('open', '')
  return new Promise((resolve) => {
    documentState.resolvePartialExportConfirmation = resolve
  })
}

/**
 * 关闭部分导出确认对话框并解析等待中的导出请求。
 * @param confirmed 是否由“导出部分结果”按钮确认。
 * @returns 无返回值。
 * @author zhenghq
 */
export function closePartialExportDialog(confirmed: boolean): void {
  const resolve = documentState.resolvePartialExportConfirmation
  documentState.resolvePartialExportConfirmation = null
  if (partialExportDialog.open) partialExportDialog.close()
  else partialExportDialog.removeAttribute('open')
  resolve?.(confirmed)
}

/**
 * 将打印所需的受控预览能力暴露给主进程，限制为准备和恢复两个动作。
 * @returns 无返回值。
 * @author zhenghq
 */
export function exposeDocumentPrintPreview(): void {
  window.__documentPrintPreview = {
    preparePartialExport,
    restorePrintPreview
  }
}

/**
 * 更新进度、任务状态和操作按钮。
 * @param snapshot 当前任务快照。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderTaskState(snapshot: DocumentWorkspaceSnapshot, tab: DocumentWorkspaceTab): void {
  // 异步任务状态可能晚于 Tab 切换到达，只有仍处于活动状态时才允许覆盖共享界面。
  if (tab.id !== documentState.activeDocumentTabId) return
  const status = snapshot.task.status
  const restored = isRestoredDocumentTab(tab) || isReadOnlyDocumentTab(tab)
  const report = snapshot.completionReport
  const retryAction = resolveDocumentRetryActionState(snapshot)
  const warningCount = countVisibleDocumentWarnings(
    snapshot.source?.warnings ?? [],
    snapshot.translation?.warnings ?? []
  )
  const { failed, pending, suspectUntranslated, reverted } = retryAction
  const hasUsableTranslation = snapshot.runMode === 'ocr'
    ? status === 'completed'
    : report
    ? report.translated + report.unchanged > 0
    : status === 'completed' || status === 'partial'
  const stageKeys: Record<string, string> = {
    validating: 'document.progress.preparing',
    parsing: 'document.progress.parsing',
    ocr: 'document.progress.ocr',
    translating: 'document.progress.translating',
    rendering: 'document.progress.composing',
    exporting: 'document.progress.exporting',
    completed: 'document.progress.completed',
    partial: 'document.partial',
    cancelled: 'document.progress.cancelled',
    failed: 'document.progress.failed'
  }
  progressStage.textContent = t(stageKeys[status] ?? 'document.progress.preparing')
  const percent = Math.max(0, Math.min(100, Math.round(snapshot.percent)))
  progressbar.setAttribute('aria-valuenow', String(percent))
  progressbar.style.width = `${percent}%`
  const progressCompleted = report
    ? report.translated + report.unchanged
    : snapshot.task.progress.completed
  const progressTotal = report ? report.total : snapshot.task.progress.total
  progressCount.textContent = progressTotal > 0
    ? `${progressCompleted} / ${progressTotal} · ${percent}%`
    : `${percent}%`
  const pageTotal = snapshot.source?.pages.length ?? snapshot.translation?.pages.length ?? 0
  const currentPage = pageTotal > 0
    ? Math.max(1, Math.min(pageTotal, tab.pageNumber))
    : 0
  progressPages.textContent = pageTotal > 0
    ? t('document.progress.pages', { current: currentPage, total: pageTotal })
    : ''
  const completedTargets = report
    ? report.translated + report.unchanged
    : snapshot.task.progress.completed
  const totalTargets = report ? report.total : snapshot.task.progress.total
  progressBlocks.textContent = totalTargets > 0
    ? t('document.progress.blocks', { completed: completedTargets, total: totalTargets })
    : ''
  progressWarnings.textContent = t('document.progress.warnings', {
    count: warningCount
  })
  const remaining = resolveDocumentRemainingTime(snapshot)
  progressRemaining.textContent = remaining === null
    ? ''
    : t('document.progress.remaining', { time: formatDocumentDuration(remaining) })
  const terminal = ['completed', 'partial', 'cancelled', 'failed'].includes(status)
  cancelButton.hidden = terminal
  exportButton.disabled = restored
    ? !hasUsableExportResult(snapshot) || !approvedDocumentSourceRequest(tab)
    : status === 'completed'
      ? false
      : status === 'partial' || status === 'failed'
        ? !hasUsableTranslation
        : true
  // phaseCompleted 只表示阶段流程结束，不代表没有可重试目标；partial 终态
  // 仍需与摘要共用同一动作状态，按失败、未完成和疑似未翻译目标决定按钮状态。
  retryButton.disabled = retryAction.retryDisabled
  rerunButton.disabled = !canRetranslateDocumentTab(tab) ||
    tab.startInFlight ||
    snapshot.task.status === 'validating' || snapshot.task.status === 'parsing' ||
    snapshot.task.status === 'ocr' || snapshot.task.status === 'translating' ||
    snapshot.task.status === 'rendering' || snapshot.task.status === 'exporting'
  if (restored) {
    // 恢复态没有活动主进程任务，但已有译文仍可走受控历史导出通道。
    retryButton.disabled = true
    cancelButton.hidden = true
  }
  partialStatus.hidden = status !== 'partial' && status !== 'failed' && status !== 'cancelled'
  if (status === 'partial') {
    partialStatus.textContent = t('document.partialSummary', { failed, pending, suspectUntranslated, reverted, warnings: warningCount })
  } else if (status === 'failed') {
    partialStatus.textContent = hasUsableTranslation
      ? t('document.partialSummary', { failed, pending, suspectUntranslated, reverted, warnings: warningCount })
      : t('document.run.failed')
  } else if (status === 'cancelled') {
    partialStatus.textContent = t('document.cancelled')
  }
  if (restored) {
    // 恢复态是已完成内容的只读回放，进度语义应显示完成而不是可重试的部分结果。
    partialStatus.hidden = true
  }
  workbench.dataset.state = status
  // 切 Tab 或提交手改后，回退/前进栈随 Tab 变化，需要同步按钮可用状态。
  refreshDocumentEditHistoryButtons()
}

/**
 * 根据当前阶段进度和已用时间估算剩余时间。
 * @param snapshot 当前任务快照。
 * @returns 预计剩余毫秒数；尚无足够进度信息时返回 null。
 * @author zhenghq
 */
export function resolveDocumentRemainingTime(snapshot: DocumentWorkspaceSnapshot): number | null {
  const progress = snapshot.task.progress
  if (progress.completed <= 0 || progress.total <= 0) {
    return null
  }
  const taskKey = `${snapshot.jobId}:${snapshot.generation}`
  const startedAt = documentState.documentTaskStartedAt.get(taskKey) ?? Date.now()
  if (!documentState.documentTaskStartedAt.has(taskKey)) documentState.documentTaskStartedAt.set(taskKey, startedAt)
  return calculateDocumentRemainingMilliseconds(snapshot.percent, startedAt)
}

/**
 * 同步刷新正文快照与任务状态；正文重绘异常不能阻断终态进度和操作按钮更新。
 * @param snapshot 当前任务快照。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderSnapshotAndTaskState(
  snapshot: DocumentWorkspaceSnapshot,
  tab: DocumentWorkspaceTab
): void {
  try {
    renderSnapshot(snapshot, tab)
  } catch (error) {
    console.error('document-snapshot-render-failed', error instanceof Error ? error.name : 'unknown')
  } finally {
    renderTaskState(snapshot, tab)
  }
}

/**
 * 在下一帧合并快照重绘，避免高频进度事件反复重建大文档 DOM。
 * @param tab 快照所属的 Tab。
 * @param snapshot 最新任务快照。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleSnapshotRenderForTab(tab: DocumentWorkspaceTab, snapshot: DocumentWorkspaceSnapshot): void {
  // 模式切换重启期间禁止旧任务快照进入合并队列，避免取消终态在新流程启动前回写界面。
  if (!canRenderDocumentTabSnapshot(tab, snapshot)) return
  documentState.latestSnapshot = snapshot
  if (documentState.pendingRenderFrame !== null) return
  documentState.pendingRenderFrame = requestAnimationFrame(() => {
    documentState.pendingRenderFrame = null
    if (!canRenderDocumentTabSnapshot(tab, snapshot)) return
    documentState.latestSnapshot = snapshot
    renderSnapshotAndTaskState(snapshot, tab)
  })
}

/**
 * 立即渲染指定快照，并取消尚未执行的合并帧，避免终态或导出时沿用旧的流式部分译文。
 * @param tab 快照所属的 Tab。
 * @param snapshot 需要立即落到界面的最新任务快照。
 * @returns 无返回值。
 * @author zhenghq
 */
export function flushSnapshotRenderForTab(tab: DocumentWorkspaceTab, snapshot: DocumentWorkspaceSnapshot): void {
  // 模式切换重启期间终态也必须丢弃，新任务只接受其自身代际的完成事件。
  if (!canRenderDocumentTabSnapshot(tab, snapshot)) return
  if (documentState.pendingRenderFrame !== null) {
    cancelAnimationFrame(documentState.pendingRenderFrame)
    documentState.pendingRenderFrame = null
  }
  documentState.latestSnapshot = snapshot
  renderSnapshotAndTaskState(snapshot, tab)
}

/**
 * 取消指定任务；任务已结束时静默忽略，避免阻断后续新模式启动。
 * @param jobId 可选的当前任务标识。
 * @param jobGeneration 发起取消时对应的任务代际。
 * @returns 取消请求完成后的 Promise。
 * @author zhenghq
 */
export async function cancelDocumentJob(jobId: string | null, jobGeneration: number): Promise<void> {
  if (!jobId) return
  try {
    await window.api.cancelDocument(jobId, jobGeneration)
  } catch {
    // 任务可能已经结束，后续代际仍会隔离迟到事件。
  }
}

/**
 * 取消启动请求在代际失效后才返回的旧任务。
 * @param result 启动请求返回结果。
 * @param jobGeneration 发起该启动请求时使用的任务代际。
 * @returns 取消请求完成后的 Promise。
 * @author zhenghq
 */
export async function cancelLateDocumentRunResult(
  result: DocumentRunResult,
  jobGeneration: number
): Promise<void> {
  if (!result.accepted || !result.jobId) return
  await cancelDocumentJob(result.jobId, jobGeneration)
  // 启动请求迟到时对应 Tab 可能已经关闭，取消后必须立即释放主进程任务资源。
  await releaseDocumentJob(result.jobId)
}
