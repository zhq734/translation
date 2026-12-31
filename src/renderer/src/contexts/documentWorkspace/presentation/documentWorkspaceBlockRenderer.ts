/**
 * 文档工作台 blockRenderer 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type {
  DocumentBlock,
  DocumentContentArea,
  DocumentImageBlock,
  DocumentTableBlock,
  DocumentTableCell,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes'
import {
  renderDocumentTableCellBlocks,
  resolveDocumentImageStackBounds,
  resolveDocumentImageStackMemberOffset
} from '../domain/documentImageStackLayout'
import { normalizeDocumentTableColumnWidths } from '../domain/documentPdfLayout'
import { isReadOnlyDocumentTab } from '../infrastructure/documentSourceAccess'
import {
  applyScalableTextStyle,
  effectiveTextStyle
} from '../domain/documentTextStyle'
import type {
  DocumentRenderSide,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import { t } from '../application/documentWorkspaceLanguage.ts'
import {
  loadDocumentImageAsset,
  renderDocumentImagePlaceholder
} from './documentWorkspaceAssets.ts'
import {
  applyBlockGeometry,
  applyTranslationBlockGeometry,
  applyTranslationImageGeometry
} from './documentWorkspaceLayout.ts'
import { appendImageOcrLayers } from './documentWorkspaceOcrRenderer.ts'

/**
 * 创建文本区块 DOM；正文只通过 textContent 写入，避免把译文当 HTML 执行。
 * @param block 文本区块。
 * @param side 当前渲染侧。
 * @param pageWidth 原始页面宽度。
 * @param contentArea 原文正文内容区。
 * @returns 文本区块元素。
 * @author zhenghq
 */
export function renderTextBlock(
  block: DocumentTextBlock,
  side: DocumentRenderSide,
  pageWidth: number,
  contentArea?: DocumentContentArea
): HTMLElement {
  const element = document.createElement('div')
  element.className = `document-text-block document-text-${block.role}`
  element.dataset.blockId = block.blockId
  if (block.role === 'code') {
    // 代码块即使只恢复出横向外框，也必须显式标记为代码框，确保译文侧始终有
    // 主题边框和独立滚动区域；不能依赖 codeFrame 是否完整识别。
    element.dataset.codeFrame = 'true'
  }
  applyBlockGeometry(element, block)
  if (block.textAlign) {
    element.style.textAlign = block.textAlign
    element.dataset.align = block.textAlign
  }
  if (block.codeFrame) {
    // 代码框使用解析器识别的原始外框，不依赖已经移出模型的独立形状线。
    element.style.setProperty('--document-code-frame-left', `${block.codeFrame.x}px`)
    element.style.setProperty('--document-code-frame-width', `${block.codeFrame.width}px`)
  }
  if (side === 'translation') {
    applyTranslationBlockGeometry(element, block, pageWidth, contentArea)
  }
  if (block.toc) {
    // 目录项必须把标题、引导线和页码拆开排版；整段按普通 run 排列会把页码挤到下一行。
    element.classList.add('document-text-toc')
    const titleRun = block.runs.find((run) => run.protected !== true)
    const title = document.createElement('span')
    title.className = 'document-toc-title'
    title.dataset.runId = titleRun?.runId ?? `${block.blockId}-toc-title`
    title.textContent = block.runs
      .filter((run) => run.protected !== true)
      .map((run) => run.text)
      .join('')
    // 只有译文侧的目录标题允许就地手改，原文侧保持只读。
    if (side === 'translation') title.dataset.manuallyEditable = 'true'
    applyScalableTextStyle(title, titleRun ? effectiveTextStyle(block, titleRun) : block.style)
    const leader = document.createElement('span')
    leader.className = 'document-toc-leader'
    leader.setAttribute('aria-hidden', 'true')
    const pageNumber = document.createElement('span')
    pageNumber.className = 'document-toc-page'
    pageNumber.textContent = block.toc.pageNumber
    element.append(title, leader, pageNumber)
    return element
  }
  if (side === 'translation' && block.runs.some((run) => run.protected !== true)) {
    // 不含受保护片段的普通文本块作为整体编辑，避免用户只能逐 run 删除和输入。
    // 混合块仍按 run 编辑，防止在一次整块提交中覆盖 URL、公式等受保护内容。
    if (block.runs.every((run) => run.protected !== true)) element.dataset.manuallyEditable = 'true'
  }
  for (const run of block.runs) {
    const span = document.createElement('span')
    span.className = 'document-text-run'
    span.dataset.runId = run.runId
    span.textContent = run.text
    // 纯普通文本块由外层承载整块编辑；混合块才逐 run 编辑，受保护片段始终保持只读。
    if (side === 'translation' && run.protected !== true && !element.dataset.manuallyEditable) {
      span.dataset.manuallyEditable = 'true'
    }
    applyScalableTextStyle(span, effectiveTextStyle(block, run))
    element.append(span)
  }
  return element
}

/**
 * 解析图片当前是否仍处于运行期 OCR 占位状态。
 * 只读恢复/历史快照中的 renderPending 已过时，必须忽略并立即尝试受控资源加载。
 * @param block 图片区块模型。
 * @param tab 图片所属的文档 Tab。
 * @returns 仅活动任务确实等待图片生成时返回 true。
 * @author zhenghq
 */
export function resolveDocumentImageRenderPending(
  block: DocumentImageBlock,
  tab: DocumentWorkspaceTab
): boolean {
  return block.renderPending === true && !isReadOnlyDocumentTab(tab)
}

/**
 * 创建图片区块；资源加载成功前使用占位区域，加载完成后填入图片。
 * @param block 图片区块。
 * @param side 当前渲染侧。
 * @param pageWidth 原始页面宽度。
 * @param jobId 图片所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 图片所在页面索引。
 * @returns 图片区块元素。
 * @author zhenghq
 */
export function renderImageBlock(
  block: DocumentImageBlock,
  side: DocumentRenderSide,
  pageWidth: number,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = 'document-image-block'
  wrapper.dataset.blockId = block.blockId
  applyBlockGeometry(wrapper, block)
  if (side === 'translation') applyTranslationImageGeometry(wrapper, block, pageWidth)
  const renderPending = resolveDocumentImageRenderPending(block, tab)
  if (renderPending) {
    wrapper.dataset.pending = 'true'
    renderDocumentImagePlaceholder(wrapper, block)
  } else {
    const image = document.createElement('img')
    image.className = 'document-page-image'
    image.alt = block.alt ?? ''
    image.decoding = 'async'
    wrapper.append(image)
    loadDocumentImageAsset(wrapper, image, block, jobId, tab, pageIndex)
  }
  appendImageOcrLayers(wrapper, block, side, tab)
  return wrapper
}

/**
 * 创建译文侧的图片叠放组；外层只占一次普通流空间，成员按原始坐标绝对覆盖。
 * @param blocks 同一 stackGroupId 下的图片区块。
 * @param side 当前渲染侧。
 * @param pageWidth 原始页面宽度。
 * @param jobId 图片所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 图片所在页面索引。
 * @returns 叠放组容器。
 * @author zhenghq
 */
export function renderImageStackBlock(
  blocks: readonly DocumentImageBlock[],
  side: DocumentRenderSide,
  pageWidth: number,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  const stack = document.createElement('div')
  stack.className = 'document-image-stack'
  stack.dataset.stackGroupId = blocks[0]?.stackGroupId ?? ''
  const bounds = resolveDocumentImageStackBounds(blocks)
  if (bounds) {
    stack.style.setProperty('--document-image-left', `${Math.max(0, Math.min(pageWidth, bounds.x))}px`)
    stack.style.setProperty('--document-image-width', `${Math.max(1, bounds.width)}px`)
    stack.style.setProperty('--document-image-height', `${Math.max(1, bounds.height)}px`)
    stack.style.setProperty('--document-image-stack-height', `${Math.max(1, bounds.height)}px`)
    stack.style.setProperty('--document-image-stack-base-height', `${Math.max(1, bounds.height)}px`)
  }
  const orderedBlocks = [...blocks].sort((left, right) =>
    (left.stackOrder ?? 0) - (right.stackOrder ?? 0))
  for (const block of orderedBlocks) {
    const member = renderImageBlock(block, side, pageWidth, jobId, tab, pageIndex)
    member.dataset.imageStackMember = 'true'
    member.dataset.stackOrder = String(block.stackOrder ?? 0)
    if (bounds && block.bbox) {
      const offset = resolveDocumentImageStackMemberOffset(block.bbox, bounds)
      member.style.setProperty(
        '--document-image-stack-member-left',
        `${offset.left}px`
      )
      member.style.setProperty(
        '--document-image-stack-member-top',
        `${offset.top}px`
      )
      // 成员本身不能建立堆叠上下文，否则底层图片的 OCR 译文永远无法盖过上层底图。
      // 只给底图分层；OCR 层在 CSS 中统一提升到全部底图之上。
      member.style.setProperty('--document-image-stack-layer', String((block.stackOrder ?? 0) + 1))
    }
    stack.append(member)
  }
  return stack
}

/**
 * 创建表格区块并递归渲染单元格中的受支持内容。
 * @param block 表格区块。
 * @param side 当前渲染侧。
 * @param pageWidth 原始页面宽度，用于约束表格横向范围。
 * @param jobId 表格所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 表格所在页面索引。
 * @returns 表格区块元素。
 * @author zhenghq
 */
export function renderTableBlock(
  block: DocumentTableBlock,
  side: DocumentRenderSide,
  pageWidth: number,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = 'document-table-block'
  wrapper.dataset.blockId = block.blockId
  applyBlockGeometry(wrapper, block)
  if (block.bbox) {
    const left = Math.max(0, Math.min(pageWidth, block.bbox.x))
    const width = Math.max(1, Math.min(block.bbox.width, pageWidth - left))
    wrapper.style.setProperty('--document-table-left', `${left}px`)
    wrapper.style.setProperty('--document-table-width', `${width}px`)
  }
  const table = document.createElement('table')
  const renderCellBlocks = (cell: DocumentTableCell): HTMLElement[] =>
    renderDocumentTableCellBlocks(
      cell.blocks,
      (child) => renderTableCellBlock(child, side, jobId, tab, pageIndex),
      (image) => renderTableCellImageBlock(image, side, jobId, tab, pageIndex),
      (text) => renderTableCellBlock(text, side, jobId, tab, pageIndex)
    )
  // 两侧都沿用原文列宽，保证译文表格与源 PDF 的列边界一致。
  table.style.tableLayout = 'fixed'
  if (block.columnWidths?.length) {
    const columns = document.createElement('colgroup')
    for (const width of normalizeDocumentTableColumnWidths(block.columnWidths, block.bbox?.width)) {
      const column = document.createElement('col')
      column.style.width = `${width}px`
      columns.append(column)
    }
    table.append(columns)
  }
  const headerRowCount = Math.max(0, Math.min(block.headerRows ?? 0, block.rows.length))
  if (headerRowCount > 0) {
    const head = document.createElement('thead')
    for (const row of block.rows.slice(0, headerRowCount)) {
      const tableRow = document.createElement('tr')
      tableRow.dataset.rowId = row.rowId
      for (const cell of row.cells) {
        const tableCell = document.createElement('th')
        tableCell.scope = 'col'
        tableCell.colSpan = Math.max(1, cell.colSpan)
        tableCell.rowSpan = Math.max(1, cell.rowSpan)
        for (const child of renderCellBlocks(cell)) {
          tableCell.append(child)
        }
        tableRow.append(tableCell)
      }
      head.append(tableRow)
    }
    table.append(head)
  }
  const body = document.createElement('tbody')
  for (const row of block.rows.slice(headerRowCount)) {
    const tableRow = document.createElement('tr')
    tableRow.dataset.rowId = row.rowId
    for (const cell of row.cells) {
      const tableCell = document.createElement('td')
      tableCell.colSpan = Math.max(1, cell.colSpan)
      tableCell.rowSpan = Math.max(1, cell.rowSpan)
      for (const child of renderCellBlocks(cell)) {
        tableCell.append(child)
      }
      tableRow.append(tableCell)
    }
    body.append(tableRow)
  }
  table.append(body)
  wrapper.append(table)
  return wrapper
}

/**
 * 渲染表格单元格内容；译文单元格是独立流式区域，不能沿用 PDF 页面的绝对坐标。
 * @param block 单元格子区块。
 * @param side 当前渲染侧。
 * @param jobId 单元格内容所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 单元格所在页面索引。
 * @returns 单元格子区块元素。
 * @author zhenghq
 */
export function renderTableCellBlock(
  block: DocumentBlock,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  const pageWidth = 1
  const element = block.kind === 'image'
    ? renderTableCellImageBlock(block, side, jobId, tab, pageIndex)
    : renderBlock(block, side, pageWidth, undefined, jobId, tab, pageIndex)
  // 单元格内子区块的 bbox 是整页坐标，标记后由 CSS 清除页面级偏移并限制在单元格内。
  element.dataset.tableCellContent = 'true'
  return element
}

/**
 * 创建表格单元格图片；图片进入单元格普通流并按列宽等比缩放。
 * @param block 表格单元格内的图片区块。
 * @param side 当前渲染侧。
 * @param jobId 图片所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 图片所在页面索引。
 * @returns 不继承页面绝对坐标的图片区块元素。
 * @author zhenghq
 */
export function renderTableCellImageBlock(
  block: DocumentImageBlock,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  const wrapper = document.createElement('div')
  wrapper.className = 'document-image-block'
  wrapper.dataset.blockId = block.blockId
  wrapper.dataset.tableCellImage = 'true'
  wrapper.dataset.tableCellContent = 'true'
  if (side === 'translation') wrapper.dataset.renderSide = side
  const renderPending = resolveDocumentImageRenderPending(block, tab)
  if (renderPending) {
    wrapper.dataset.pending = 'true'
    renderDocumentImagePlaceholder(wrapper, block)
  } else {
    const image = document.createElement('img')
    image.className = 'document-page-image'
    image.alt = block.alt ?? ''
    image.decoding = 'async'
    wrapper.append(image)
    loadDocumentImageAsset(wrapper, image, block, jobId, tab, pageIndex)
  }
  appendImageOcrLayers(wrapper, block, side, tab)
  return wrapper
}

/**
 * 判断 PDF 形状区块是否为需要与表格外边界统一的结构框线。
 * 原生表格外框通常为 1pt 以上，而原文下划线多为 0.5–0.75pt；仅统一前者，
 * 避免把正文中的细下划线误画成表格边界。
 * @param block 形状区块。
 * @returns 是否为结构框线。
 * @author zhenghq
 */
export function isPdfStructuralLine(block: Extract<DocumentBlock, { kind: 'shape' }>): boolean {
  return Boolean(block.line && (block.line.thickness ?? 1) >= 1)
}

/**
 * 创建可随页面缩放的直线装饰区块；结构框线复用表格边界样式，细线保留原始 PDF 信息。
 * @param block 形状区块。
 * @returns 形状区块元素。
 * @author zhenghq
 */
export function renderShapeBlock(block: Extract<DocumentBlock, { kind: 'shape' }>): HTMLElement {
  const element = document.createElement('div')
  element.className = 'document-shape-block'
  element.dataset.blockId = block.blockId
  element.textContent = block.line ? '' : block.label ?? ''
  applyBlockGeometry(element, block)
  if (block.line) {
    element.dataset.lineOrientation = block.line.orientation
    if (isPdfStructuralLine(block)) {
      element.dataset.structuralLine = 'true'
      element.style.setProperty('--document-line-color', 'var(--document-table-boundary)')
      element.style.setProperty('--document-line-thickness', '2px')
    } else {
      element.style.setProperty('--document-line-color', block.line.color ?? 'var(--document-paper-text)')
      element.style.setProperty('--document-line-thickness', `${Math.max(0.5, block.line.thickness ?? 1)}px`)
    }
    if (block.bbox) {
      element.style.setProperty('--document-shape-left', `${Math.max(0, block.bbox.x)}px`)
      element.style.setProperty('--document-shape-top', `${Math.max(0, block.bbox.y)}px`)
      element.style.setProperty('--document-shape-width', `${Math.max(1, block.bbox.width)}px`)
      element.style.setProperty('--document-shape-height', `${Math.max(1, block.bbox.height)}px`)
    }
  }
  return element
}

/**
 * 创建公式区块；首版保留 LaTeX/MathML 原始表达，不执行任意标记。
 * @param block 公式区块。
 * @returns 公式区块元素。
 * @author zhenghq
 */
export function renderFormulaBlock(block: Extract<DocumentBlock, { kind: 'formula' }>): HTMLElement {
  const element = document.createElement('div')
  element.className = 'document-formula-block'
  element.dataset.blockId = block.blockId
  element.textContent = block.latex ?? block.sourceText ?? block.mathml ?? t('document.formulaPreserved')
  applyBlockGeometry(element, block)
  return element
}

/**
 * 根据区块类型创建安全 DOM。
 * @param block 文档区块。
 * @param side 当前渲染侧。
 * @param pageWidth 原始页面宽度。
 * @param contentArea 原文正文内容区。
 * @param jobId 区块所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 区块所在页面索引。
 * @returns 区块元素。
 * @author zhenghq
 */
export function renderBlock(
  block: DocumentBlock,
  side: DocumentRenderSide,
  pageWidth: number,
  contentArea: DocumentContentArea | undefined,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  switch (block.kind) {
    case 'text': return renderTextBlock(block, side, pageWidth, contentArea)
    case 'image': return renderImageBlock(block, side, pageWidth, jobId, tab, pageIndex)
    case 'table': return renderTableBlock(block, side, pageWidth, jobId, tab, pageIndex)
    case 'formula': return renderFormulaBlock(block)
    case 'shape': return renderShapeBlock(block)
    case 'break': {
      const element = document.createElement('div')
      element.className = 'document-break-block'
      element.dataset.breakType = block.breakType
      return element
    }
  }
}
