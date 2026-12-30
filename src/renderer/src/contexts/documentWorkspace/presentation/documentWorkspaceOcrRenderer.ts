/**
 * 文档工作台 ocrRenderer 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import {
  normalizeDocumentOcrRegionBox,
  resolveDocumentOcrOverlayBox,
  resolveDocumentOcrTranslationHorizontalBounds,
  resolveOcrRegionFontSize,
  resolveOcrRegionGapBefore,
  resolveOcrRegionLineHeight,
  resolveOcrRegionPadding,
  shouldRenderDocumentOcrTranslationRegion
} from '../../../../../shared/contexts/document/domain/documentOcrLayout'
import type {
  DocumentBlock,
  DocumentFormulaBlock,
  DocumentImageBlock,
  DocumentOcrRegion,
  DocumentPage,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes'
import {
  effectiveTextStyle,
  pdfPreviewFontFamily
} from '../domain/documentTextStyle'
import type {
  DocumentRenderSide,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import { hasVisibleText } from './documentWorkspaceLayout.ts'

/**
 * 按阅读顺序排列 OCR 区域；缺少坐标时保持引擎返回顺序。
 * @param regions OCR 区域列表。
 * @returns 已按从上到下、从左到右排列的区域副本。
 * @author zhenghq
 */
export function orderedOcrRegions(regions: readonly DocumentOcrRegion[]): DocumentOcrRegion[] {
  return regions
    .map((region, index) => ({ region, index }))
    .sort((left, right) => {
      const topDifference = left.region.bbox.y - right.region.bbox.y
      if (Math.abs(topDifference) > 0.002) return topDifference
      const leftDifference = left.region.bbox.x - right.region.bbox.x
      return Math.abs(leftDifference) > 0.002 ? leftDifference : left.index - right.index
    })
    .map((entry) => entry.region)
}

/**
 * 计算 OCR 覆盖层的可见内容签名，用于跳过未变化图片的覆盖层替换。
 * @param block 图片区块。
 * @returns 覆盖层签名；没有可见译文时返回空字符串。
 * @author zhenghq
 */
export function ocrTranslationLayerSignature(block: DocumentImageBlock): string {
  const regions = orderedOcrRegions(block.ocrRegions ?? [])
    .filter(shouldRenderDocumentOcrTranslationRegion)
  if (regions.length === 0) return ''
  return JSON.stringify(regions.map((region) => ({
    regionId: region.regionId,
    bbox: region.bbox,
    translatedText: region.translatedText,
    style: region.style,
    textAlign: region.textAlign,
    status: region.status,
    manuallyEdited: region.manuallyEdited
  })))
}

/**
 * 创建 OCR 译文覆盖层；源文侧不叠加识别文本，译文侧为每个已识别区域保留交互槽位。
 * 缺少译文时槽位保持透明，但仍可悬停、右键手改或触发单目标重译。
 * 覆盖层高度随译文实际换行增长，相邻区域由流式布局避让，避免文字被裁切或重叠。
 * @param imageBlock 图片区块。
 * @param region OCR 区域。
 * @param previousRegion 上一条可见 OCR 区域。
 * @param side 当前渲染侧。
 * @returns OCR 覆盖元素；无需显示时返回 null。
 * @author zhenghq
 */
export function renderOcrRegion(
  imageBlock: DocumentImageBlock,
  region: DocumentOcrRegion,
  previousRegion: DocumentOcrRegion | undefined,
  side: DocumentRenderSide
): HTMLElement | null {
  void side
  const translatedText = region.translatedText?.trim()
  if (!shouldRenderDocumentOcrTranslationRegion(region)) return null
  const element = document.createElement('div')
  element.className = 'document-ocr-region'
  element.dataset.status = region.status
  element.dataset.translationState = translatedText ? 'translated' : 'untranslated'
  element.dataset.regionId = region.regionId
  // 纵向沿用 OCR 安全框；左对齐译文可扩展到同行右侧区域前，避免中文在窄框内逐字换行。
  const box = resolveDocumentOcrOverlayBox(region.bbox)
  const horizontalBounds = resolveDocumentOcrTranslationHorizontalBounds(
    region,
    imageBlock.ocrRegions ?? []
  )
  const imageHeight = Math.max(1, imageBlock.bbox?.height ?? 1)
  const imageWidth = Math.max(1, imageBlock.bbox?.width ?? 1)
  const fontSize = resolveOcrRegionFontSize(region, imageHeight)
  const lineHeight = resolveOcrRegionLineHeight(fontSize)
  const padding = resolveOcrRegionPadding(imageWidth, imageHeight, region)
  element.style.left = `${horizontalBounds.x * 100}%`
  element.style.width = `${horizontalBounds.width * 100}%`
  element.dataset.sourceTop = String(box.y)
  element.dataset.sourceHeight = String(box.height)
  const sourceGapBefore = resolveOcrRegionGapBefore(region, previousRegion, imageHeight)
  element.dataset.sourceGapBefore = String(sourceGapBefore)
  // CSS 变量使用原图像素坐标，再由页面缩放比例统一换算到预览尺寸。
  element.style.setProperty('--document-ocr-source-top', `${box.y * imageHeight}px`)
  element.style.setProperty('--document-ocr-source-height', `${box.height * imageHeight}px`)
  // 独立图片会随预览栏缩放，百分比坐标可与底图保持同一纵向基准。
  element.style.setProperty('--document-ocr-source-top-percent', `${box.y * 100}%`)
  element.style.setProperty('--document-ocr-source-height-percent', `${box.height * 100}%`)
  element.style.setProperty('--document-ocr-gap-before', `${sourceGapBefore}px`)
  element.style.setProperty(
    '--document-ocr-padding-x',
    `${padding.x}px`
  )
  element.style.setProperty('--document-ocr-padding-y', `${padding.y}px`)
  element.style.setProperty('--document-ocr-font-size-pt', String(fontSize))
  element.style.setProperty('--document-ocr-line-height', String(lineHeight / fontSize))
  if (region.style?.color) element.style.color = region.style.color
  if (region.style?.fontWeight !== undefined) element.style.fontWeight = String(region.style.fontWeight)
  element.style.fontFamily = pdfPreviewFontFamily(region.style?.fontFamily ?? 'Noto Sans SC')
  if (region.style?.italic) element.style.fontStyle = 'italic'
  if (region.textAlign) element.style.textAlign = region.textAlign
  // 白底由译文文字本身绘制，换行后每一行只覆盖实际内容宽度，避免继续沿用原文识别框。
  const textElement = document.createElement('span')
  textElement.className = 'document-ocr-region-text'
  textElement.textContent = translatedText ?? ''
  // OCR 译文覆盖层只在译文侧渲染，双击即可块级手改。
  textElement.dataset.manuallyEditable = 'true'
  element.append(textElement)
  return element
}

/**
 * 创建图片的 OCR 译文覆盖层；只要存在已识别原文就返回可交互覆盖层。
 * @param block 图片区块。
 * @returns 可直接挂载到图片区块的 OCR 覆盖层。
 * @author zhenghq
 */
export function createOcrTranslationLayer(block: DocumentImageBlock): HTMLElement | null {
  const regions = orderedOcrRegions(block.ocrRegions ?? [])
    .filter(shouldRenderDocumentOcrTranslationRegion)
  if (regions.length === 0) return null
  const layer = document.createElement('div')
  layer.className = 'document-ocr-translation-layer'
  layer.dataset.ocrTranslationSignature = ocrTranslationLayerSignature(block)
  let previousRegion: DocumentOcrRegion | undefined
  for (const region of regions) {
    const overlay = renderOcrRegion(block, region, previousRegion, 'translation')
    if (overlay) layer.append(overlay)
    previousRegion = region
  }
  return layer
}

/**
 * 判断 OCR 区域是否具有可展示的识别原文。
 * @param region OCR 区域。
 * @returns 是否存在非空识别原文。
 * @author zhenghq
 */
export function hasOcrRegionText(region: DocumentOcrRegion): boolean {
  return Boolean(region.text?.trim())
}

/**
 * 创建图片的 OCR 原文透明覆盖层；文字与底图坐标一致，便于对照阅读和复制。
 * 覆盖层不使用纸张底或遮罩，只承载透明文字，因此切换显示方式时原文图片不受遮挡。
 * @param block 图片区块。
 * @returns 可挂载到图片区块的 OCR 原文覆盖层；没有原文时返回 null。
 * @author zhenghq
 */
export function createOcrTextLayer(block: DocumentImageBlock): HTMLElement | null {
  const regions = orderedOcrRegions(block.ocrRegions ?? []).filter(hasOcrRegionText)
  if (regions.length === 0) return null
  const layer = document.createElement('div')
  layer.className = 'document-ocr-text-layer document-ocr-print-text-layer'
  const imageHeight = Math.max(1, block.bbox?.height ?? 1)
  for (const region of regions) {
    const box = normalizeDocumentOcrRegionBox(region.bbox)
    const regionElement = document.createElement('span')
    regionElement.className = 'document-ocr-text-region'
    regionElement.dataset.regionId = region.regionId
    regionElement.dataset.status = region.status
    regionElement.style.left = `${box.x * 100}%`
    regionElement.style.top = `${box.y * 100}%`
    regionElement.style.width = `${box.width * 100}%`
    regionElement.style.height = `${box.height * 100}%`
    const fontSize = resolveOcrRegionFontSize(region, imageHeight)
    const lineHeight = resolveOcrRegionLineHeight(fontSize)
    regionElement.style.setProperty('--document-ocr-font-size-pt', String(fontSize))
    regionElement.style.setProperty('--document-ocr-line-height', String(lineHeight / fontSize))
    if (region.style?.fontWeight !== undefined) regionElement.style.fontWeight = String(region.style.fontWeight)
    regionElement.style.fontFamily = pdfPreviewFontFamily(region.style?.fontFamily ?? 'Noto Sans SC')
    if (region.style?.italic) regionElement.style.fontStyle = 'italic'
    if (region.textAlign) regionElement.style.textAlign = region.textAlign
    regionElement.textContent = region.text
    layer.append(regionElement)
  }
  return layer
}

/**
 * 按当前栏位和 OCR 展示模式挂载图片的透明文字层与译文覆盖层。
 * 原文栏只允许显示原图，必要时叠加透明可选文字；译文栏始终保留打印文字层，
 * 并在译文模式下额外挂载可见译文覆盖层。
 * @param wrapper 图片区块容器。
 * @param block 图片区块。
 * @param side 当前渲染侧。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function appendImageOcrLayers(
  wrapper: HTMLElement,
  block: DocumentImageBlock,
  side: DocumentRenderSide,
  tab: DocumentWorkspaceTab
): void {
  if (side === 'source') {
    if (tab.ocrDisplayMode !== 'ocr-text') return
    const textLayer = createOcrTextLayer(block)
    if (!textLayer) return
    wrapper.dataset.ocrText = 'true'
    wrapper.append(textLayer)
    return
  }

  // 译文栏的打印文字层在译文模式下仅屏幕隐藏，仍须挂载供双层 PDF 导出。
  const textLayer = createOcrTextLayer(block)
  if (textLayer) {
    wrapper.dataset.ocrText = 'true'
    wrapper.append(textLayer)
  }
  if (tab.ocrDisplayMode === 'ocr-text') return
  const translationLayer = createOcrTranslationLayer(block)
  if (!translationLayer) return
  wrapper.dataset.ocrTranslation = 'true'
  wrapper.append(translationLayer)
}

/**
 * 递归收集页面中所有带 OCR 原文的图片区块；表格单元格内的图片也必须进入双层 PDF 文字层。
 * @param blocks 待遍历区块。
 * @param output 收集结果。
 * @returns 无返回值。
 * @author zhenghq
 */
export function collectOcrImageBlocks(blocks: readonly DocumentBlock[], output: DocumentImageBlock[] = []): DocumentImageBlock[] {
  for (const block of blocks) {
    if (block.kind === 'image') {
      if ((block.ocrRegions ?? []).some(hasOcrRegionText)) output.push(block)
      continue
    }
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) collectOcrImageBlocks(cell.blocks, output)
    }
  }
  return output
}

/**
 * 递归收集页面中的原生文本、表格文本和公式原文。
 * PDF.js 已能从原生 PDF 提取文本，但页面仍以 Canvas 展示；这些区块必须补入透明文字层，
 * 才能在“OCR 原文”中选中文字，并让导出的双层 PDF 保留可检索文本。
 * @param blocks 待遍历区块。
 * @param output 收集结果。
 * @returns 按原阅读顺序收集到的文本区块。
 * @author zhenghq
 */
export function collectPdfTextBlocks(
  blocks: readonly DocumentBlock[],
  output: DocumentTextBlock[] = []
): DocumentTextBlock[] {
  for (const block of blocks) {
    if (block.kind === 'text') {
      if (hasVisibleText(block)) output.push(block)
      continue
    }
    if (block.kind === 'formula') continue
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) collectPdfTextBlocks(cell.blocks, output)
    }
  }
  return output
}

/**
 * 递归收集页面中的公式原文；公式可能位于表格单元格内。
 * @param blocks 待遍历区块。
 * @param output 收集结果。
 * @returns 带可展示原文的公式区块。
 * @author zhenghq
 */
export function collectPdfFormulaBlocks(
  blocks: readonly DocumentBlock[],
  output: DocumentFormulaBlock[] = []
): DocumentFormulaBlock[] {
  for (const block of blocks) {
    if (block.kind === 'formula') {
      if (block.sourceText?.trim()) output.push(block)
      continue
    }
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) collectPdfFormulaBlocks(cell.blocks, output)
    }
  }
  return output
}

/**
 * 将区块坐标转换为整页百分比，并限制在页面范围内。
 * @param value 原始坐标。
 * @param total 页面宽度或高度。
 * @returns 0 到 100 的百分比值。
 * @author zhenghq
 */
export function pdfPagePercent(value: number, total: number): number {
  return Math.max(0, Math.min(100, value / Math.max(1, total) * 100))
}

/**
 * 创建覆盖整张 PDF 页面的透明文字层。
 * 原生文本和公式使用整页坐标，图片 OCR 区域使用图片内归一化坐标；
 * 两类坐标都换算到同一页面矩形后，才能随 Canvas 等比缩放并正确导出双层 PDF。
 * @param page 当前文档页面。
 * @returns 透明文字层；页面没有可检索文字时返回 null。
 * @author zhenghq
 */
export function createPdfOcrTextLayer(page: DocumentPage): HTMLElement | null {
  const textBlocks = collectPdfTextBlocks(page.blocks)
  const formulaBlocks = collectPdfFormulaBlocks(page.blocks)
  const imageBlocks = collectOcrImageBlocks(page.blocks)
  if (textBlocks.length === 0 && formulaBlocks.length === 0 && imageBlocks.length === 0) return null
  const layer = document.createElement('div')
  layer.className = 'document-ocr-text-layer document-ocr-print-text-layer'
  for (const block of textBlocks) {
    const box = block.bbox
    if (!box || box.width <= 0 || box.height <= 0) continue
    const regionElement = document.createElement('span')
    regionElement.className = 'document-ocr-text-region'
    regionElement.dataset.blockId = block.blockId
    regionElement.style.left = `${pdfPagePercent(box.x, page.width)}%`
    regionElement.style.top = `${pdfPagePercent(box.y, page.height)}%`
    regionElement.style.width = `${pdfPagePercent(box.width, page.width)}%`
    regionElement.style.height = `${pdfPagePercent(box.height, page.height)}%`
    const style = effectiveTextStyle(block, block.runs[0] ?? {
      runId: `${block.blockId}-text-layer`,
      text: ''
    })
    const fontSize = style.fontSize ?? Math.max(1, box.height)
    const lineHeight = style.lineHeight ?? fontSize * 1.15
    regionElement.style.setProperty('--document-ocr-font-size-pt', String(fontSize))
    regionElement.style.setProperty('--document-ocr-line-height', String(lineHeight / fontSize))
    if (style.fontWeight !== undefined) regionElement.style.fontWeight = String(style.fontWeight)
    if (style.fontFamily) regionElement.style.fontFamily = pdfPreviewFontFamily(style.fontFamily)
    if (style.italic) regionElement.style.fontStyle = 'italic'
    if (block.textAlign) regionElement.style.textAlign = block.textAlign
    regionElement.textContent = block.runs.map((run) => run.text).join('')
    layer.append(regionElement)
  }
  for (const block of formulaBlocks) {
    const box = block.bbox
    const text = block.sourceText?.trim()
    if (!box || !text || box.width <= 0 || box.height <= 0) continue
    const regionElement = document.createElement('span')
    regionElement.className = 'document-ocr-text-region'
    regionElement.dataset.blockId = block.blockId
    regionElement.style.left = `${pdfPagePercent(box.x, page.width)}%`
    regionElement.style.top = `${pdfPagePercent(box.y, page.height)}%`
    regionElement.style.width = `${pdfPagePercent(box.width, page.width)}%`
    regionElement.style.height = `${pdfPagePercent(box.height, page.height)}%`
    regionElement.style.setProperty('--document-ocr-font-size-pt', String(Math.max(1, box.height)))
    regionElement.style.setProperty('--document-ocr-line-height', '1.15')
    regionElement.textContent = text
    layer.append(regionElement)
  }
  for (const block of imageBlocks) {
    const imageBox = block.bbox
    if (!imageBox || imageBox.width <= 0 || imageBox.height <= 0) continue
    for (const region of orderedOcrRegions(block.ocrRegions ?? []).filter(hasOcrRegionText)) {
      const normalizedRegion = normalizeDocumentOcrRegionBox(region.bbox)
      const regionElement = document.createElement('span')
      regionElement.className = 'document-ocr-text-region'
      regionElement.dataset.regionId = region.regionId
      regionElement.dataset.status = region.status
      const left = Math.max(0, Math.min(1,
        (imageBox.x + normalizedRegion.x * imageBox.width) / page.width))
      const top = Math.max(0, Math.min(1,
        (imageBox.y + normalizedRegion.y * imageBox.height) / page.height))
      const width = Math.max(0, Math.min(1 - left,
        normalizedRegion.width * imageBox.width / page.width))
      const height = Math.max(0, Math.min(1 - top,
        normalizedRegion.height * imageBox.height / page.height))
      regionElement.style.left = `${left * 100}%`
      regionElement.style.top = `${top * 100}%`
      regionElement.style.width = `${width * 100}%`
      regionElement.style.height = `${height * 100}%`
      const fontSize = resolveOcrRegionFontSize(region, imageBox.height)
      const lineHeight = resolveOcrRegionLineHeight(fontSize)
      regionElement.style.setProperty('--document-ocr-font-size-pt', String(fontSize))
      regionElement.style.setProperty('--document-ocr-line-height', String(lineHeight / fontSize))
      if (region.style?.fontWeight !== undefined) {
        regionElement.style.fontWeight = String(region.style.fontWeight)
      }
      regionElement.style.fontFamily = pdfPreviewFontFamily(region.style?.fontFamily ?? 'Noto Sans SC')
      if (region.style?.italic) regionElement.style.fontStyle = 'italic'
      if (region.textAlign) regionElement.style.textAlign = region.textAlign
      regionElement.textContent = region.text
      layer.append(regionElement)
    }
  }
  return layer.childElementCount > 0 ? layer : null
}
