/**
 * 文档工作台 translationLayout 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentWarning } from '../../../../../shared/contexts/document/domain/documentTypes'
import { filterVisibleDocumentWarnings } from '../../../../../shared/contexts/document/domain/documentWarnings'
import {
  documentSyncScrollButton,
  sourceContent,
  translationContent
} from '../infrastructure/documentElements'
import type { DocumentScrollSide } from './documentScrollSync'
import { shouldSyncDocumentScroll } from './documentScrollSync'
import type { DocumentScrollPositions } from '../domain/documentUiModel'
import { clampDocumentZoom } from './documentViewer'
import { localizeDocumentWarning } from '../application/documentWorkspaceLanguage.ts'
import {
  documentPageContentWidth,
  normalizeTranslationFlowLayout
} from './documentWorkspaceLayout.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 让译文 PDF 页面跟随双栏可用宽度缩放，并保持与左侧 Canvas 相同的页面基准。
 * 宽度只从真正发生横向滚动的译文容器读取；页面高度增长仅触发流式锚点重排。
 * @param scrollContainer 译文滚动容器，也是唯一的页面缩放宽度来源。
 * @param previewHost 译文页面宿主，仅用于观察页面高度和异步内容变化。
 * @returns 无返回值。
 * @author zhenghq
 */
export function observeTranslationPageScale(scrollContainer: HTMLElement, previewHost: HTMLElement): void {
  documentState.pageScaleObserver?.disconnect()
  documentState.pageScaleObserver = null
  if (documentState.pageLayoutFrame !== null) {
    cancelAnimationFrame(documentState.pageLayoutFrame)
    documentState.pageLayoutFrame = null
  }
  documentState.translationLayoutUpdating = false
  documentState.pendingTranslationLayoutScrollPositions = null
  // 调度器归属于创建时的 Tab；切换后旧 RAF 不得继续读取或恢复新 Tab 的滚动位置。
  const layoutTabId = documentState.activeDocumentTabId
  const pages = Array.from(previewHost.querySelectorAll<HTMLElement>(".document-page[data-layout='translation-flow']"))
  if (pages.length === 0 || typeof ResizeObserver === 'undefined') return
  // 最近一次实际写入页面缩放时使用的容器宽度；高度变化不得改变该基准。
  let lastScaleWidth: number | null = null
  // 最近一次观察到的滚动容器内容宽度；ResizeObserver 同时上报高度变化，必须按数值区分。
  let lastObservedScrollWidth: number | null = null
  // 当前帧是否需要重新计算页面缩放；多个观察回调合并时保留更严格的请求。
  let recalculateScalePending = false
  // 显式缩放只由用户控件修改；容器宽度变化必须保持用户比例，不能静默重置为适合宽度。
  let lastUserZoom = documentState.documentZoom
  // 观察器可能因自身样式变化再次触发；统一在下一帧批量重排，避免同步测量循环造成卡顿。
  const scheduleLayout = (recalculateScale = false): void => {
    recalculateScalePending ||= recalculateScale
    if (documentState.pageLayoutFrame !== null) cancelAnimationFrame(documentState.pageLayoutFrame)
    documentState.pageLayoutFrame = requestAnimationFrame(() => {
      documentState.pageLayoutFrame = null
      if (layoutTabId === null || layoutTabId !== documentState.activeDocumentTabId) return
      const scrollPositions = documentState.pendingTranslationLayoutScrollPositions ?? captureDocumentScrollPositions()
      documentState.translationLayoutUpdating = true
      try {
        const availableWidth = documentPageContentWidth(scrollContainer)
        // 首次布局只记录宽度基准；页面在挂载前已按各自宽度完成初始缩放，不能再次改写。
        const userZoomChanged = Math.abs(documentState.documentZoom - lastUserZoom) >= 0.001
        const shouldRecalculateScale = userZoomChanged || (recalculateScalePending &&
          (lastScaleWidth === null || Math.abs(availableWidth - lastScaleWidth) >= 0.5))
        for (const page of pages) {
          if (!page.isConnected) continue
          if (shouldRecalculateScale) {
            const sourceWidth = Number(page.dataset.sourceWidth)
            if (Number.isFinite(sourceWidth) && sourceWidth > 0) {
              // 原文 Canvas 与译文页面使用同一内容宽度，确保左右两侧缩放比例一致。
              const nextScale = String(clampDocumentZoom(availableWidth / sourceWidth) * documentState.documentZoom)
              if (page.style.getPropertyValue('--document-page-scale') !== nextScale) {
                page.style.setProperty('--document-page-scale', nextScale)
              }
            }
          }
          // 页面高度只影响流式锚点；仅容器宽度变化时才同步重算缩放，避免流式过程中反复缩放。
          normalizeTranslationFlowLayout(page)
        }
        if (lastScaleWidth === null || shouldRecalculateScale) {
          lastScaleWidth = availableWidth
        }
        lastUserZoom = documentState.documentZoom
      } finally {
        recalculateScalePending = false
        restoreDocumentScrollPositions(scrollPositions)
        documentState.pendingTranslationLayoutScrollPositions = null
        documentState.translationLayoutUpdating = false
      }
    })
  }
  documentState.activePageLayoutScheduler = scheduleLayout
  const observer = new ResizeObserver((entries) => {
    // 只有滚动容器自身宽度变化才允许重算缩放。previewHost 的宽度会随页面内容联动，
    // 不能把它作为宽度基准，否则页面高度增长也会被误判为缩放变化。
    const scrollContainerWidthChanged = entries.some((entry) => {
      if (entry.target !== scrollContainer) return false
      const nextWidth = entry.contentRect.width
      const changed = lastObservedScrollWidth !== null &&
        Math.abs(nextWidth - lastObservedScrollWidth) >= 0.5
      lastObservedScrollWidth = nextWidth
      return changed
    })
    if (scrollContainerWidthChanged) scheduleLayout(true)
    else scheduleLayout(false)
  })
  documentState.pageScaleObserver = observer
  observer.observe(scrollContainer)
  // 字体或图片异步加载会改变页面自身高度，只观察外层容器无法触发装饰线重新锚定。
  observer.observe(previewHost)
  for (const page of pages) observer.observe(page)
  // 初次观察只建立宽度基准；只有后续滚动容器宽度真正变化时才允许重算页面缩放。
  scheduleLayout(false)
}

/**
 * 请求合并执行当前译文页面的缩放与流式重排。
 * @returns 无返回值。
 * @author zhenghq
 */
export function scheduleTranslationPageLayout(recalculateScale = false): void {
  if (documentState.activePageLayoutScheduler) {
    documentState.activePageLayoutScheduler(recalculateScale)
    return
  }
  // Markdown、表格、字幕和普通流没有页面缩放帧；当前 DOM 写入完成后必须立即恢复视口，
  // 否则流式保护会一直残留并阻断后续用户滚动联动。
  const positions = documentState.pendingTranslationLayoutScrollPositions
  if (positions) restoreDocumentScrollPositions(positions)
  documentState.pendingTranslationLayoutScrollPositions = null
  documentState.translationLayoutUpdating = false
}

/**
 * 在流式译文写入 DOM 前开启滚动保护，并保存本轮首次更新前的双栏视口。
 * @returns 无返回值。
 * @author zhenghq
 */
export function beginTranslationLayoutUpdate(): void {
  documentState.pendingTranslationLayoutScrollPositions ??= captureDocumentScrollPositions()
  documentState.translationLayoutUpdating = true
}

/**
 * 捕获双栏当前滚动位置；布局更新前后只恢复用户原本的视口，不能改变其阅读进度。
 * @returns 原文栏与译文栏的滚动位置。
 * @author zhenghq
 */
export function captureDocumentScrollPositions(): DocumentScrollPositions {
  return {
    source: sourceContent.scrollTop,
    translation: translationContent.scrollTop
  }
}

/**
 * 恢复双栏滚动位置；若用户在重排期间产生了新滚动意图，则保留用户当前位置。
 * @param positions 重排开始前捕获的滚动位置。
 * @returns 无返回值。
 * @author zhenghq
 */
export function restoreDocumentScrollPositions(positions: DocumentScrollPositions): void {
  if (documentState.userScrollSide !== 'source' && sourceContent.scrollTop !== positions.source) {
    documentState.pendingProgrammaticScrollTops.set(sourceContent, positions.source)
    sourceContent.scrollTop = positions.source
  }
  if (documentState.userScrollSide !== 'translation' && translationContent.scrollTop !== positions.translation) {
    documentState.pendingProgrammaticScrollTops.set(translationContent, positions.translation)
    translationContent.scrollTop = positions.translation
  }
}

/**
 * 清理待执行的译文页面重排帧。
 * @returns 无返回值。
 * @author zhenghq
 */
export function cancelTranslationPageLayout(): void {
  documentState.activePageLayoutScheduler = null
  if (documentState.pageLayoutFrame !== null) {
    cancelAnimationFrame(documentState.pageLayoutFrame)
    documentState.pageLayoutFrame = null
  }
  documentState.pendingTranslationLayoutScrollPositions = null
  documentState.translationLayoutUpdating = false
}

/**
 * 创建独立告警层；告警更新不会替换 PDF Canvas 或正文页面。
 * @param container 目标滚动容器。
 * @param warnings 当前解析或翻译告警。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderDocumentWarnings(container: HTMLElement, warnings: readonly DocumentWarning[] = []): void {
  container.querySelector(':scope > .document-warning-list')?.remove()
  const visibleWarnings = filterVisibleDocumentWarnings(warnings)
  if (visibleWarnings.length === 0) return
  const notice = document.createElement('aside')
  notice.className = 'document-warning-list'
  notice.setAttribute('role', 'status')
  notice.setAttribute('aria-live', 'polite')
  for (const warning of visibleWarnings) {
    const item = document.createElement('p')
    item.className = 'document-warning-item'
    item.dataset.severity = warning.severity
    item.textContent = localizeDocumentWarning(warning)
    notice.append(item)
  }
  const previewHost = container.querySelector<HTMLElement>(':scope > .document-preview-host')
  if (previewHost) previewHost.after(notice)
  else container.append(notice)
}

/**
 * 消费一次程序性写入产生的 scrollTop 值；值匹配时不再把它当作用户滚动联动。
 * @param element 收到 scroll 事件的容器。
 * @returns 是否属于程序性滚动。
 * @author zhenghq
 */
export function consumeProgrammaticScroll(element: HTMLElement): boolean {
  const expected = documentState.pendingProgrammaticScrollTops.get(element)
  if (expected === undefined) return false
  documentState.pendingProgrammaticScrollTops.delete(element)
  return Math.abs(element.scrollTop - expected) < 1
}

/**
 * 记录用户滚动意图，并让程序性重排在这段时间内不覆盖用户视口。
 * @param side 用户正在操作的栏。
 * @returns 无返回值。
 * @author zhenghq
 */
export function markUserScrollIntent(side: DocumentScrollSide): void {
  if (documentState.documentScrollSyncEnabled && documentState.documentScrollSyncedSide !== null && documentState.documentScrollSyncedSide !== side) {
    // 用户直接操作非联动侧即视为接管阅读位置；必须等用户重新开启同步后才能恢复联动。
    documentState.documentScrollSyncEnabled = false
    documentState.documentScrollSyncedSide = null
    documentSyncScrollButton.setAttribute('aria-checked', 'false')
  }
  documentState.userScrollSide = side
  if (documentState.userScrollIntentTimer !== null) window.clearTimeout(documentState.userScrollIntentTimer)
  // 键盘与滚动条拖动不会持续触发 wheel；保留一小段时间以覆盖其后续 scroll 事件。
  documentState.userScrollIntentTimer = window.setTimeout(() => {
    documentState.userScrollIntentTimer = null
    documentState.userScrollSide = null
  }, 180)
}

/**
 * 处理文档双栏 scroll 事件；只有真实用户意图才允许驱动另一栏。
 * @param side 产生事件的栏。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handleDocumentScroll(side: DocumentScrollSide): void {
  const source = side === 'source' ? sourceContent : translationContent
  const target = side === 'source' ? translationContent : sourceContent
  const programmatic = consumeProgrammaticScroll(source)
  // 页码必须跟随当前阅读栏更新，即使同步开关关闭也不能停留在旧页。
  documentState.documentNavigation.updateCurrentPage(side)
  if (!shouldSyncDocumentScroll(side, {
    userScrollSide: documentState.userScrollSide,
    programmatic,
    translationLayoutUpdating: documentState.translationLayoutUpdating,
    enabled: documentState.documentScrollSyncEnabled,
    ...(documentState.documentScrollSyncedSide ? { syncedSide: documentState.documentScrollSyncedSide } : {})
  })) return
  documentState.documentScrollSyncedSide = side
  documentSyncScrollButton.setAttribute('aria-checked', 'true')
  syncScroll(source, target)
}

/**
 * 同步左右两栏滚动比例；调用方必须先确认这是真实用户滚动。
 * @param source 主动滚动的容器。
 * @param target 需要跟随的容器。
 * @returns 无返回值。
 * @author zhenghq
 */
export function syncScroll(source: HTMLElement, target: HTMLElement): void {
  const sourceAnchor = findVisibleDocumentBlockAnchor(source)
  const targetAnchor = sourceAnchor
    ? target.querySelector<HTMLElement>(`[data-block-id="${CSS.escape(sourceAnchor.dataset.blockId ?? '')}"]`)
    : null
  if (sourceAnchor && targetAnchor) {
    const sourceRect = sourceAnchor.getBoundingClientRect()
    const targetRect = targetAnchor.getBoundingClientRect()
    const nextScrollTop = target.scrollTop + targetRect.top - sourceRect.top
    documentState.pendingProgrammaticScrollTops.set(target, nextScrollTop)
    target.scrollTop = nextScrollTop
    return
  }
  const sourceRange = source.scrollHeight - source.clientHeight
  const targetRange = target.scrollHeight - target.clientHeight
  if (sourceRange <= 0 || targetRange <= 0) return
  const nextScrollTop = (source.scrollTop / sourceRange) * targetRange
  documentState.pendingProgrammaticScrollTops.set(target, nextScrollTop)
  target.scrollTop = nextScrollTop
}

/**
 * 查找滚动容器视口顶部附近第一个可见区块，作为双栏同步的稳定锚点。
 * @param container 当前滚动容器。
 * @returns 可见区块元素；没有区块或区块不在视口内时返回 null。
 * @author zhenghq
 */
export function findVisibleDocumentBlockAnchor(container: HTMLElement): HTMLElement | null {
  const containerRect = container.getBoundingClientRect()
  let best: HTMLElement | null = null
  let bestDistance = Number.POSITIVE_INFINITY
  for (const block of container.querySelectorAll<HTMLElement>('[data-block-id]')) {
    const rect = block.getBoundingClientRect()
    if (rect.bottom <= containerRect.top || rect.top >= containerRect.bottom) continue
    const distance = Math.abs(rect.top - containerRect.top)
    if (distance >= bestDistance) continue
    best = block
    bestDistance = distance
  }
  return best
}
