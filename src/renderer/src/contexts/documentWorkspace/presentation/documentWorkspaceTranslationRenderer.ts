/**
 * 文档工作台 translationRenderer 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type {
  DocumentBlock,
  DocumentContentArea,
  DocumentImageBlock,
  DocumentModel,
  DocumentTableBlock,
  DocumentTextBlock,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes'
import { runAfterNextPaint } from '../application/documentDeferredTranslationRender'
import { translationContent } from '../infrastructure/documentElements'
import { resolvePreviewKind } from '../domain/documentPreviewKind'
import {
  applyScalableTextStyle,
  effectiveTextStyle
} from '../domain/documentTextStyle'
import type {
  DocumentRenderSide,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import { t } from '../application/documentWorkspaceLanguage.ts'
import { cleanupPdfPreview } from '../application/documentWorkspaceTabLifecycle.ts'
import { resolveDocumentImageRenderPending } from './documentWorkspaceBlockRenderer.ts'
import {
  applyTranslationBlockGeometry,
  initialTranslationPageScale
} from './documentWorkspaceLayout.ts'
import {
  createOcrTextLayer,
  createOcrTranslationLayer,
  ocrTranslationLayerSignature
} from './documentWorkspaceOcrRenderer.ts'
import {
  appendTranslationWatermark,
  renderFlowDocument,
  renderHtmlSourcePreview,
  renderMarkdownDocument,
  renderPage,
  renderSubtitleDocument,
  renderTableDocument
} from './documentWorkspacePageRenderer.ts'
import { renderPdfPages } from './documentWorkspacePdfRenderer.ts'
import {
  beginTranslationLayoutUpdate,
  cancelTranslationPageLayout,
  observeTranslationPageScale,
  renderDocumentWarnings,
  scheduleTranslationPageLayout
} from './documentWorkspaceTranslationLayout.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/** 文档模型渲染选项；仅原文侧使用预览就绪回调。 */
export interface DocumentModelRenderOptions {
  /** 原文首帧完成后通知调用方；PDF 由首张 Canvas 绘制触发。 */
  onSourcePreviewReady?: () => void
}

/**
 * 原位更新文本区块中的 run；run 结构不兼容时返回失败并交由上层整块或整页回退。
 * @param element 已渲染的文本区块。
 * @param block 最新文本区块模型。
 * @param side 当前渲染侧。
 * @param pageWidth 区块所属页面宽度。
 * @param contentArea 区块所属页面的正文内容区。
 * @returns 是否已原位更新成功。
 * @author zhenghq
 */
export function patchTranslationTextBlock(
  element: HTMLElement,
  block: DocumentTextBlock,
  side: DocumentRenderSide,
  pageWidth: number,
  contentArea?: DocumentContentArea
): boolean {
  if (side !== 'translation') return false
  // 正在手改的区块不能被流式补丁覆盖，避免用户输入被自动译文覆盖或选中范围失效。
  if (documentState.documentManualEdit.isEditingBlock(block.blockId)) return true
  if (block.toc) {
    const title = element.querySelector<HTMLElement>(':scope > .document-toc-title')
    const pageNumber = element.querySelector<HTMLElement>(':scope > .document-toc-page')
    if (!title || !pageNumber) return false
    const titleRun = block.runs.find((run) => run.protected !== true)
    title.dataset.runId = titleRun?.runId ?? `${block.blockId}-toc-title`
    const titleText = block.runs
      .filter((run) => run.protected !== true)
      .map((run) => run.text)
      .join('')
    if (title.textContent !== titleText) title.textContent = titleText
    applyScalableTextStyle(title, titleRun ? effectiveTextStyle(block, titleRun) : block.style)
    if (pageNumber.textContent !== block.toc.pageNumber) {
      pageNumber.textContent = block.toc.pageNumber
    }
    if (element.dataset.tableCellContent !== 'true') {
      applyTranslationBlockGeometry(element, block, pageWidth, contentArea)
    }
    return true
  }
  const existingRuns = Array.from(element.querySelectorAll<HTMLElement>('.document-text-run'))
  if (existingRuns.length !== block.runs.length) return false
  for (let index = 0; index < block.runs.length; index += 1) {
    const run = block.runs[index]!
    const existingRun = existingRuns[index]!
    // 正在编辑的 run 保留用户输入，不被自动译文覆盖。
    if (documentState.documentManualEdit.isEditingRun(run.runId)) continue
    if (existingRun.dataset.runId !== run.runId) return false
    if (existingRun.textContent !== run.text) existingRun.textContent = run.text
    applyScalableTextStyle(existingRun, effectiveTextStyle(block, run))
  }
  // 流式更新只替换文本节点时仍须按最新页面正文区重算宽度，否则会沿用首次较窄的 bbox。
  if (element.dataset.tableCellContent !== 'true') {
    applyTranslationBlockGeometry(element, block, pageWidth, contentArea)
  }
  return true
}

/**
 * 原位更新图片 OCR 覆盖层；底图节点与资源 URL 保持不变，只替换覆盖层内容。
 * @param element 已渲染的图片区块。
 * @param block 最新图片区块模型。
 * @param tab 图片所属的文档 Tab。
 * @returns 是否已原位更新成功。
 * @author zhenghq
 */
export function patchTranslationOcrLayer(
  element: HTMLElement,
  block: DocumentImageBlock,
  tab: DocumentWorkspaceTab
): boolean {
  if (!element.classList.contains('document-image-block')) return false
  // 图片区块内存在活动 OCR 手改时跳过覆盖层替换，保留用户正在编辑的节点。
  if (documentState.documentManualEdit.hasActiveOcrEditInBlock(block.blockId)) return true
  const renderPending = element.dataset.pending === 'true'
  const nextRenderPending = resolveDocumentImageRenderPending(block, tab)
  const assetFailed = element.dataset.assetState === 'error'
  if (!assetFailed && renderPending !== nextRenderPending) return false
  const image = element.querySelector<HTMLImageElement>(':scope > img.document-page-image')
  if (!nextRenderPending && !image && !assetFailed) return false
  if (image) image.alt = block.alt ?? ''
  const existingTextLayer = element.querySelector<HTMLElement>(':scope > .document-ocr-text-layer')
  const nextTextLayer = createOcrTextLayer(block)
  if (nextTextLayer) {
    if (existingTextLayer) existingTextLayer.replaceWith(nextTextLayer)
    else element.append(nextTextLayer)
    element.dataset.ocrText = 'true'
  } else {
    existingTextLayer?.remove()
    delete element.dataset.ocrText
  }
  const existingLayer = element.querySelector<HTMLElement>(':scope > .document-ocr-translation-layer')
  const signature = ocrTranslationLayerSignature(block)
  if (!signature) {
    existingLayer?.remove()
    delete element.dataset.ocrTranslation
    return true
  }
  if (existingLayer?.dataset.ocrTranslationSignature === signature) return true
  const nextLayer = createOcrTranslationLayer(block)
  if (nextLayer) {
    if (existingLayer) existingLayer.replaceWith(nextLayer)
    else element.append(nextLayer)
    element.dataset.ocrTranslation = 'true'
  } else {
    existingLayer?.remove()
    delete element.dataset.ocrTranslation
  }
  return true
}

/**
 * 校验并原位更新表格内的单元格文本，避免流式译文触发整表重绘。
 * @param element 已渲染的表格区块。
 * @param block 最新表格区块模型。
 * @param takeBlockElement 按 DOM 顺序取得区块元素。
 * @param tab 表格所属的文档 Tab。
 * @returns 是否已原位更新成功。
 * @author zhenghq
 */
export function patchTranslationTableBlock(
  element: HTMLElement,
  block: DocumentTableBlock,
  takeBlockElement: (blockId: string) => HTMLElement | undefined,
  tab: DocumentWorkspaceTab
): boolean {
  if (!element.classList.contains('document-table-block')) return false
  const table = element.querySelector<HTMLTableElement>(':scope > table')
  if (!table || table.rows.length !== block.rows.length) return false
  const headerRowCount = Math.max(0, Math.min(block.headerRows ?? 0, block.rows.length))
  for (let rowIndex = 0; rowIndex < block.rows.length; rowIndex += 1) {
    const row = block.rows[rowIndex]!
    const tableRow = table.rows[rowIndex]!
    if (tableRow.cells.length !== row.cells.length) return false
    for (let cellIndex = 0; cellIndex < row.cells.length; cellIndex += 1) {
      const cell = row.cells[cellIndex]!
      const tableCell = tableRow.cells[cellIndex]!
      if (tableCell.colSpan !== Math.max(1, cell.colSpan) ||
        tableCell.rowSpan !== Math.max(1, cell.rowSpan) ||
        (rowIndex < headerRowCount ? tableCell.tagName !== 'TH' : tableCell.tagName !== 'TD')) {
        return false
      }
      const renderedBlocks = Array.from(tableCell.children)
      if (renderedBlocks.length !== cell.blocks.length) return false
      for (let blockIndex = 0; blockIndex < cell.blocks.length; blockIndex += 1) {
        const child = cell.blocks[blockIndex]!
        const renderedBlock = child.kind === 'break'
          ? renderedBlocks[blockIndex]
          : takeBlockElement(child.blockId)
        if (!(renderedBlock instanceof HTMLElement) ||
          !patchTranslationBlock(child, renderedBlock, takeBlockElement, tab, 1)) {
          return false
        }
      }
    }
  }
  return true
}

/**
 * 按区块类型原位更新译文；结构不兼容时返回失败。
 * @param block 最新区块模型。
 * @param element 已渲染区块元素；分隔符没有稳定 DOM 标识时为 undefined。
 * @param takeBlockElement 按 DOM 顺序取得区块元素。
 * @param tab 区块所属的文档 Tab。
 * @param pageWidth 区块所属页面宽度。
 * @param contentArea 区块所属页面的正文内容区。
 * @returns 是否已原位更新成功。
 * @author zhenghq
 */
export function patchTranslationBlock(
  block: DocumentBlock,
  element: HTMLElement | undefined,
  takeBlockElement: (blockId: string) => HTMLElement | undefined,
  tab: DocumentWorkspaceTab,
  pageWidth: number,
  contentArea?: DocumentContentArea
): boolean {
  if (block.kind === 'break') return true
  if (!element) return false
  switch (block.kind) {
    case 'text':
      return patchTranslationTextBlock(element, block, 'translation', pageWidth, contentArea)
    case 'image':
      return patchTranslationOcrLayer(element, block, tab)
    case 'table':
      return patchTranslationTableBlock(element, block, takeBlockElement, tab)
    case 'formula':
      return element.classList.contains('document-formula-block')
    case 'shape':
      return element.classList.contains('document-shape-block')
  }
}

/**
 * 收集模型中会生成 data-block-id 的区块标识；显式分页标记没有对应标识。
 * @param block 当前区块模型。
 * @param blockIds 收集结果。
 * @returns 无返回值。
 * @author zhenghq
 */
export function collectDocumentBlockIds(block: DocumentBlock, blockIds: string[]): void {
  if (block.kind === 'break') return
  blockIds.push(block.blockId)
  if (block.kind !== 'table') return
  for (const row of block.rows) {
    for (const cell of row.cells) {
      for (const child of cell.blocks) collectDocumentBlockIds(child, blockIds)
    }
  }
}

/**
 * 在现有译文 DOM 上原位更新流式内容；只有结构变化时才返回失败并允许整页重绘。
 * @param container 译文滚动容器。
 * @param model 最新译文模型。
 * @param tab 译文所属的文档 Tab。
 * @returns 是否已原位更新成功。
 * @author zhenghq
 */
export function patchTranslationPreview(
  container: HTMLElement,
  model: DocumentModel | undefined,
  tab: DocumentWorkspaceTab
): boolean {
  if (!model || documentState.renderedTranslationPreviewKind === null) return false
  const previewHost = container.querySelector<HTMLElement>(':scope > .document-preview-host')
  if (!previewHost) return false
  const kind = resolvePreviewKind(model, 'translation')
  if (kind !== documentState.renderedTranslationPreviewKind || previewHost.dataset.previewKind !== kind) return false
  // 存在活动手改时暂缓原位补丁；直接返回成功可避免触发整页重绘破坏编辑节点。
  if (documentState.documentManualEdit.isEditing()) return true
  beginTranslationLayoutUpdate()
  let layoutScheduled = false
  try {
    let patched = true
    const existingElements = Array.from(
      previewHost.querySelectorAll<HTMLElement>('[data-block-id]')
    )
    const elementsById = new Map<string, HTMLElement[]>()
    for (const element of existingElements) {
      const blockId = element.dataset.blockId
      if (!blockId) continue
      const matches = elementsById.get(blockId) ?? []
      matches.push(element)
      elementsById.set(blockId, matches)
    }
    let consumedElementCount = 0
    const takeBlockElement = (blockId: string): HTMLElement | undefined => {
      const element = elementsById.get(blockId)?.shift()
      if (element) consumedElementCount += 1
      return element
    }
    const expectedBlockIds: string[] = []
    for (const page of model.pages) {
      for (const block of page.blocks) {
        collectDocumentBlockIds(block, expectedBlockIds)
        if (!patchTranslationBlock(
          block,
          block.kind === 'break' ? undefined : takeBlockElement(block.blockId),
          takeBlockElement,
          tab,
          page.width,
          page.contentArea
        )) {
          patched = false
          break
        }
      }
      if (!patched) break
    }
    if (consumedElementCount !== existingElements.length ||
      expectedBlockIds.length !== existingElements.length) {
      patched = false
    }
    if (!patched) return false
    scheduleTranslationPageLayout()
    layoutScheduled = true
    return true
  } finally {
    // 成功时由布局调度器负责恢复并释放；失败或异常时必须在回退整页重绘前清理保护状态。
    if (!layoutScheduled) cancelTranslationPageLayout()
  }
}

/**
 * 渲染一个文档模型到指定栏；没有模型时展示等待提示。
 * @param container 目标滚动容器。
 * @param model 文档模型。
 * @param emptyKey 空状态词条。
 * @param side 当前渲染侧。
 * @param jobId 文档所属任务标识。
 * @param warnings 当前文档解析与翻译告警。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderDocumentModel(
  container: HTMLElement,
  model: DocumentModel | undefined,
  emptyKey: string,
  side: DocumentRenderSide,
  jobId: string,
  warnings: readonly DocumentWarning[] | undefined,
  tab: DocumentWorkspaceTab,
  options: DocumentModelRenderOptions = {}
): void {
  // 非 PDF 原文挂载一帧后发出就绪通知；PDF 由首张 Canvas 绘制后通知。
  const notifySourcePreviewReady = (): void => {
    if (side !== 'source' || !options.onSourcePreviewReady || model?.source.format === 'pdf') return
    runAfterNextPaint(options.onSourcePreviewReady)
  }
  if (container === translationContent) {
    // 页面缩放、流式重排与水印观察器只属于译文容器；重绘左侧不能断开右侧布局观察器。
    documentState.pageScaleObserver?.disconnect()
    documentState.pageScaleObserver = null
    documentState.activePageLayoutScheduler = null
    if (documentState.pageLayoutFrame !== null) {
      cancelAnimationFrame(documentState.pageLayoutFrame)
      documentState.pageLayoutFrame = null
    }
    documentState.pendingTranslationLayoutScrollPositions = null
    documentState.translationLayoutUpdating = false
  }
  cleanupPdfPreview(container)
  // 仅替换译文侧时清理旧水印观察器；原文重绘不能中断仍然保留的译文水印。
  if (container === translationContent) {
    documentState.watermarkResizeObserver?.disconnect()
    documentState.watermarkResizeObserver = null
  }
  const previousContent = document.createDocumentFragment()
  previousContent.append(...container.childNodes)
  if (!model) {
    const empty = document.createElement('p')
    empty.className = 'document-empty-state'
    empty.textContent = t(emptyKey)
    container.replaceChildren(empty)
    if (container === translationContent) documentState.renderedTranslationPreviewKind = null
    renderDocumentWarnings(container, warnings)
    notifySourcePreviewReady()
    return
  }
  try {
    const kind = resolvePreviewKind(model, side)
    const nextContent = document.createDocumentFragment()
    const previewHost = document.createElement('div')
    previewHost.className = 'document-preview-host'
    previewHost.dataset.previewKind = kind
    // 独立图片沿用原始像素尺寸；宿主格式标记用于启用 contain，避免窄栏把图片压扁。
    previewHost.dataset.documentFormat = model.source.format
    nextContent.append(previewHost)
    if (side === 'source' && model.source.format === 'html') {
      renderHtmlSourcePreview(previewHost, model, jobId, tab)
    } else if (kind === 'paged') {
      const usePdfCanvas = model.source.format === 'pdf' && side === 'source'
      if (model.source.format === 'pdf' && side === 'source') {
        container.dataset.previewKind = kind
        // PDF.js 异步渲染要求宿主已连接；此时只挂载空宿主，PDF 数据仍由旧内容保留到加载完成。
        container.replaceChildren(previewHost)
        void renderPdfPages(previewHost, model, jobId, tab, options.onSourcePreviewReady)
      } else if (model.source.format === 'pdf' && tab.ocrDisplayMode === 'ocr-text') {
        // OCR 原文模式在右侧复用 PDF 原文 Canvas，并叠加可检索文字层。
        container.dataset.previewKind = kind
        container.replaceChildren(previewHost)
        void renderPdfPages(previewHost, model, jobId, tab)
      } else {
        const isImageDocument = model.source.format === 'image'
        for (const page of model.pages) {
          // 横竖混排 PDF 的每页宽度不同，必须在首次挂载前按自身宽度计算比例，
          // 不能先沿用第一页比例再等待观察器纠正，否则会造成可见缩放。
          const pageScale = side === 'translation' && !isImageDocument
            ? initialTranslationPageScale(container, page.width)
            : 1
          // 图片保留实际渲染侧以挂载译文 OCR 覆盖层，只通过布局覆盖统一为绝对定位。
          previewHost.append(renderPage(
            page,
            side,
            pageScale,
            jobId,
            tab,
            isImageDocument ? 'absolute' : undefined
          ))
        }
      }
    } else if (kind === 'markdown') {
      renderMarkdownDocument(previewHost, model, side, jobId, tab)
    } else if (kind === 'table') {
      renderTableDocument(previewHost, model, side, jobId, tab)
    } else if (kind === 'subtitle') {
      renderSubtitleDocument(previewHost, model, side, jobId, tab)
    } else {
      renderFlowDocument(previewHost, model, side, jobId, tab)
    }
    appendTranslationWatermark(previewHost, side, tab)
    container.dataset.previewKind = kind
    if (previewHost.parentNode !== container) container.replaceChildren(nextContent)
    if (side === 'translation') documentState.renderedTranslationPreviewKind = kind
    if (side === 'translation' && (kind === 'paged' || model.source.format === 'html')) {
      observeTranslationPageScale(container, previewHost)
    }
    renderDocumentWarnings(container, warnings)
    notifySourcePreviewReady()
  } catch (error) {
    console.error('document-model-render-failed', error instanceof Error ? error.name : 'unknown')
    if (side === 'translation') documentState.renderedTranslationPreviewKind = null
    container.replaceChildren(previousContent)
    const failedContent = document.createDocumentFragment()
    const failed = document.createElement('p')
    failed.className = 'document-empty-state'
    failed.textContent = t('document.renderFailed')
    failedContent.append(failed)
    container.replaceChildren(failedContent)
    notifySourcePreviewReady()
  }
}
