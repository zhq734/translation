import type { PDFDocument as PdfDocumentType, PDFImage } from 'pdf-lib'
import type {
  DocumentBlock,
  DocumentBoundingBox,
  DocumentImageBlock,
  DocumentPage,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentTranslationImageFlowRow } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentPdfLayout.ts'
import { resolveDocumentImageOverlayBounds } from '../../../../../renderer/src/contexts/documentWorkspace/domain/documentImageOverlayLayout.ts'
import { decodePng } from '../../../core/infrastructure/pngCodec.ts'
import {
  type DocumentPdfExportDependencies,
  type DrawContext,
  type PageComposer,
  type PdfImageMaskImage,
  type PdfImageMaskRect
} from './types.ts'
import { rgb } from './runtime.ts'
import { parseColor, pdfY, safeFontText } from './fonts.ts'
import { ensureGeometryBlockSpace, recordPdfFlowAnchor } from './pageComposer.ts'
import { drawOcrRegions, drawOcrTextLayer } from './ocr.ts'
import { drawTextBlock } from './text.ts'

/**
 * 根据文件头识别常见图片格式，避免把 JPEG 等资源误当作 PNG 嵌入。
 * @param bytes 图片字节。
 * @returns 可交给 PDF 文档嵌入的格式；无法识别时返回 null。
 * @author zhenghq
 */
function detectImageFormat(bytes: Uint8Array): 'png' | 'jpg' | null {
  if (bytes.byteLength >= 8 &&
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a) {
    return 'png'
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'jpg'
  }
  return null
}

/**
 * 计算两个遮罩采样矩形的交集。
 * @param rect 待裁剪矩形。
 * @param bounds 图片实际绘制边界。
 * @returns 有效交集；完全不相交时返回 undefined。
 * @author zhenghq
 */
function intersectPdfImageMaskRect(
  rect: PdfImageMaskRect,
  bounds: PdfImageMaskRect
): PdfImageMaskRect | undefined {
  const intersection = {
    left: Math.max(rect.left, bounds.left),
    top: Math.max(rect.top, bounds.top),
    right: Math.min(rect.right, bounds.right),
    bottom: Math.min(rect.bottom, bounds.bottom)
  }
  return intersection.right > intersection.left && intersection.bottom > intersection.top
    ? intersection
    : undefined
}

/**
 * 将图片原图像素矩形换算为页面坐标。
 * @param rect 页面坐标矩形。
 * @param image 已解码图片尺寸。
 * @param imageBox 图片在页面中的实际绘制边界。
 * @returns 有面积的像素矩形；越界时返回 undefined。
 * @author zhenghq
 */
function resolvePdfImageMaskPixelRect(
  rect: PdfImageMaskRect,
  image: PdfImageMaskImage,
  imageBox: PdfImageMaskRect
): PdfImageMaskRect | undefined {
  const clipped = intersectPdfImageMaskRect(rect, imageBox)
  if (!clipped) return undefined
  const scaleX = image.width / Math.max(1, imageBox.right - imageBox.left)
  const scaleY = image.height / Math.max(1, imageBox.bottom - imageBox.top)
  return {
    left: Math.max(0, Math.floor((clipped.left - imageBox.left) * scaleX)),
    top: Math.max(0, Math.floor((clipped.top - imageBox.top) * scaleY)),
    right: Math.min(image.width, Math.ceil((clipped.right - imageBox.left) * scaleX)),
    bottom: Math.min(image.height, Math.ceil((clipped.bottom - imageBox.top) * scaleY))
  }
}

/**
 * 从图片文字 bbox 上下外侧采样完全透明之外的平均背景色。
 * 采样区刻意避开 bbox 内的原字形，避免把待遮盖文字混入遮罩颜色。
 * @param image 已解码图片像素。
 * @param textBox 原文字在页面中的实际边界。
 * @param imageBox 图片在页面中的实际绘制边界。
 * @returns 归一化 RGB 颜色；没有可采样的不透明像素时返回 undefined。
 * @author zhenghq
 */
export function samplePdfImageTextMaskColor(
  image: PdfImageMaskImage,
  textBox: DocumentBoundingBox,
  imageBox: DocumentBoundingBox
): readonly [number, number, number] | undefined {
  if (image.width <= 0 || image.height <= 0) return undefined
  const textRect: PdfImageMaskRect = {
    left: textBox.x,
    top: textBox.y,
    right: textBox.x + textBox.width,
    bottom: textBox.y + textBox.height
  }
  const imageRect: PdfImageMaskRect = {
    left: imageBox.x,
    top: imageBox.y,
    right: imageBox.x + imageBox.width,
    bottom: imageBox.y + imageBox.height
  }
  const clippedText = intersectPdfImageMaskRect(textRect, imageRect)
  if (!clippedText) return undefined
  const horizontalPadding = Math.max(1, clippedText.right - clippedText.left) * 0.08
  const sampleLeft = clippedText.left + horizontalPadding
  const sampleRight = clippedText.right - horizontalPadding
  const textHeight = Math.max(1, clippedText.bottom - clippedText.top)
  const bandGap = Math.max(0.75, Math.min(1.5, textHeight * 0.15))
  const bandHeight = Math.max(1, Math.min(4, textHeight * 0.6))
  const bands: PdfImageMaskRect[] = [{
    left: sampleLeft,
    top: clippedText.top - bandGap - bandHeight,
    right: sampleRight,
    bottom: clippedText.top - bandGap
  }, {
    left: sampleLeft,
    top: clippedText.bottom + bandGap,
    right: sampleRight,
    bottom: clippedText.bottom + bandGap + bandHeight
  }]
  let red = 0
  let green = 0
  let blue = 0
  let count = 0
  for (const band of bands) {
    const pixelRect = resolvePdfImageMaskPixelRect(band, image, imageRect)
    if (!pixelRect) continue
    for (let y = pixelRect.top; y < pixelRect.bottom; y += 1) {
      for (let x = pixelRect.left; x < pixelRect.right; x += 1) {
        const offset = (y * image.width + x) * 4
        if (image.data[offset + 3] !== 255) continue
        red += image.data[offset] ?? 0
        green += image.data[offset + 1] ?? 0
        blue += image.data[offset + 2] ?? 0
        count += 1
      }
    }
  }
  if (count === 0) return undefined
  return [red / count / 255, green / count / 255, blue / count / 255]
}

/**
 * 按 contain 语义把图片等比放入目标边界。
 * @param image 已加载的 PDF 图片。
 * @param box 目标边界。
 * @returns 居中后的图片绘制边界。
 * @author zhenghq
 */
export function fitImageWithinBox(
  image: PDFImage,
  box: DocumentBoundingBox
): DocumentBoundingBox {
  const sourceRatio = image.width / image.height
  const boxRatio = box.width / box.height
  const width = sourceRatio > boxRatio ? box.width : box.height * sourceRatio
  const height = sourceRatio > boxRatio ? box.width / sourceRatio : box.height
  return {
    x: box.x + (box.width - width) / 2,
    y: box.y + (box.height - height) / 2,
    width,
    height
  }
}

/**
 * 读取并缓存图片原始字节，供 PDF 嵌入与文字遮罩采样共享。
 * @param context 绘制上下文。
 * @param assetId 资源标识。
 * @param dependencies 导出依赖。
 * @returns 图片字节；资源不存在或读取失败时返回 null。
 * @author zhenghq
 */
async function loadAssetBytes(
  context: DrawContext,
  assetId: string,
  dependencies: DocumentPdfExportDependencies
): Promise<Uint8Array | null> {
  if (context.assetBytes.has(assetId)) return context.assetBytes.get(assetId) ?? null
  let bytes: Uint8Array | null = null
  try {
    bytes = await dependencies.loadAssetBytes(assetId)
  } catch {
    bytes = null
  }
  context.assetBytes.set(assetId, bytes)
  return bytes
}

/**
 * 读取并缓存图片资源。
 * @param context 绘制上下文。
 * @param assetId 资源标识。
 * @param dependencies 导出依赖。
 * @returns PDF 图片或 null。
 * @author zhenghq
 */
export async function loadImage(
  context: DrawContext,
  assetId: string,
  dependencies: DocumentPdfExportDependencies
): Promise<PDFImage | null> {
  if (context.images.has(assetId)) return context.images.get(assetId) ?? null
  let image: PDFImage | null = null
  try {
    const bytes = await loadAssetBytes(context, assetId, dependencies)
    if (bytes) {
      const format = detectImageFormat(bytes)
      if (format === 'png') image = await context.page.doc.embedPng(bytes)
      else if (format === 'jpg') image = await context.page.doc.embedJpg(bytes)
    }
  } catch {
    image = null
  }
  context.images.set(assetId, image)
  return image
}

/**
 * 解码 PNG 资源供图内文字遮罩局部采样；JPEG 等格式无法无依赖解码时保留白色兜底。
 * @param context 绘制上下文。
 * @param assetId 资源标识。
 * @param dependencies 导出依赖。
 * @returns 可采样的 RGBA 图片；资源缺失、格式不支持或解码失败时返回 null。
 * @author zhenghq
 */
export async function loadMaskImage(
  context: DrawContext,
  assetId: string,
  dependencies: DocumentPdfExportDependencies
): Promise<PdfImageMaskImage | null> {
  if (context.maskImages.has(assetId)) return context.maskImages.get(assetId) ?? null
  let maskImage: PdfImageMaskImage | null = null
  try {
    const bytes = await loadAssetBytes(context, assetId, dependencies)
    if (bytes && detectImageFormat(bytes) === 'png') maskImage = decodePng(bytes)
  } catch {
    maskImage = null
  }
  context.maskImages.set(assetId, maskImage)
  return maskImage
}

/**
 * 绘制图片；失败时绘制可辨认的占位框。
 * @param context 绘制上下文。
 * @param block 图片区块。
 * @param page 页面模型。
 * @param dependencies 导出依赖。
 * @param composer 页面排版器；传入后可在页底续页。
 * @param document PDF 文档；传入排版器时必须提供。
 * @returns 图片和 OCR 译文实际占用后的底部坐标。
 * @author zhenghq
 */
export async function drawImageBlock(
  context: DrawContext,
  block: DocumentImageBlock,
  page: DocumentPage,
  dependencies: DocumentPdfExportDependencies,
  composer?: PageComposer,
  document?: PdfDocumentType,
  includeOcrTextLayer = false,
  drawOcrTranslations = true
): Promise<number> {
  const bbox = block.bbox ?? { x: 24, y: 24, width: page.width - 48, height: 240 }
  const image = await loadImage(context, block.assetId, dependencies)
  if (!image) {
    context.warnings.push({
      code: 'image-asset-unavailable',
      severity: 'warning',
      message: 'An image asset could not be embedded and was replaced with a placeholder.',
      pageId: page.pageId,
      blockId: block.blockId
    })
  }
  if (image) {
    context.page.drawImage(image, {
      x: bbox.x,
      y: pdfY(page.height, bbox.y, bbox.height),
      width: Math.max(1, bbox.width),
      height: Math.max(1, bbox.height)
    })
    if (includeOcrTextLayer) {
      drawOcrTextLayer(context, block, page, bbox)
    }
  } else {
    context.page.drawRectangle({
      x: bbox.x,
      y: pdfY(page.height, bbox.y, bbox.height),
      width: Math.max(1, bbox.width),
      height: Math.max(1, bbox.height),
      borderColor: rgb(0.75, 0.78, 0.82),
      borderWidth: 0.8
    })
    context.page.drawText(safeFontText('Image unavailable', context.regular), {
      x: bbox.x + 8,
      y: pdfY(page.height, bbox.y + Math.min(24, bbox.height / 2), 10),
      size: 10,
      font: context.regular,
      color: rgb(0.45, 0.48, 0.52)
    })
  }
  return drawOcrTranslations
    ? drawOcrRegions(context, block, page, composer, document)
    : bbox.y + bbox.height
}

/**
 * 绘制同一 stackGroupId 下的叠放图片。
 * 整组只进行一次纵向排版，全部底图先按 stackOrder 覆盖绘制，再统一绘制各成员 OCR 译文，
 * 避免上层图片遮住底层 OCR，也避免第二张图片把后续正文再次下推。
 * @param context 绘制上下文。
 * @param blocks 同一叠放组内的图片区块。
 * @param page 页面模型。
 * @param dependencies 导出依赖。
 * @param composer 页面排版器。
 * @param document PDF 文档。
 * @param includeOcrTextLayer 是否写入透明 OCR 原文文字层。
 * @returns 叠放组实际占用后的纵向底部坐标。
 * @author zhenghq
 */
export async function drawImageStack(
  context: DrawContext,
  blocks: readonly DocumentImageBlock[],
  page: DocumentPage,
  dependencies: DocumentPdfExportDependencies,
  composer: PageComposer,
  document: PdfDocumentType,
  includeOcrTextLayer = false
): Promise<number> {
  const bounds = blocks
    .map((block) => block.bbox)
    .filter((bbox): bbox is NonNullable<DocumentImageBlock['bbox']> => bbox !== undefined)
  if (bounds.length === 0) return composer.cursor
  const left = Math.min(...bounds.map((bbox) => bbox.x))
  const top = Math.min(...bounds.map((bbox) => bbox.y))
  const stackBounds = {
    x: left,
    y: top,
    width: Math.max(1, Math.max(...bounds.map((bbox) => bbox.x + bbox.width)) - left),
    height: Math.max(1, Math.max(...bounds.map((bbox) => bbox.y + bbox.height)) - top)
  }
  if (stackBounds.y > composer.cursor) composer.cursor = stackBounds.y
  const stackTop = ensureGeometryBlockSpace(
    composer,
    document,
    context,
    composer.cursor,
    stackBounds.height,
    stackBounds.y,
    stackBounds.height
  )
  const orderedBlocks = [...blocks].sort((leftBlock, rightBlock) =>
    (leftBlock.stackOrder ?? 0) - (rightBlock.stackOrder ?? 0))
  const positionedBlocks = orderedBlocks.map((block) => ({
    block,
    drawBbox: block.bbox
      ? {
          ...block.bbox,
          y: stackTop + Math.max(0, block.bbox.y - stackBounds.y)
        }
      : { ...stackBounds, y: stackTop }
  }))
  let stackBottom = stackTop + stackBounds.height
  // 先铺完全部底图，再绘制 OCR，保证底层图片的译文不会被上层图片覆盖。
  for (const entry of positionedBlocks) {
    stackBottom = Math.max(stackBottom, await drawImageBlock(
      context,
      { ...entry.block, bbox: entry.drawBbox },
      page,
      dependencies,
      composer,
      document,
      includeOcrTextLayer,
      false
    ))
  }
  for (const entry of positionedBlocks) {
    stackBottom = Math.max(
      stackBottom,
      drawOcrRegions(
        context,
        { ...entry.block, bbox: entry.drawBbox },
        page,
        composer,
        document
      )
    )
  }
  composer.cursor = stackBottom
  composer.sourceBottom = Math.max(composer.sourceBottom, stackBounds.y + stackBounds.height)
  recordPdfFlowAnchor(
    composer,
    { ...orderedBlocks[0]!, bbox: stackBounds },
    stackTop,
    stackBottom
  )
  return stackBottom
}

/**
 * 在图片覆盖组的原始位置绘制图内原生文字。
 * 文字从原顶部开始排版，原始 bbox 只作为起始位置；译文行盒更高时仍完整绘制，
 * 且不传排版器以确保文字不会推进覆盖组普通流游标。
 * @param context 绘制上下文。
 * @param block 原生文字区块。
 * @param page 页面模型。
 * @param bbox 覆盖组内换算后的文字 bbox。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawImageOverlayText(
  context: DrawContext,
  block: DocumentTextBlock,
  page: DocumentPage,
  bbox: DocumentBoundingBox
): void {
  // 不传排版器：图内文字只覆盖在原位，不允许触发换页或改变覆盖组普通流高度。
  // 不能按原 bbox 裁切，否则译文行盒比原始单行 bbox 高时，每行上下都会被截断。
  drawTextBlock(context, { ...block, bbox }, page, bbox.y)
}

/**
 * 绘制图片覆盖组：先按 stackOrder 铺完全部底图，再把图内原生译文绝对绘制到原始位置。
 * 整组只占一次普通流高度；后续正文只从图片与 OCR 译文的实际底边继续。
 * @param context 绘制上下文。
 * @param images 覆盖组内的图片区块。
 * @param texts 覆盖组内的原生文字区块。
 * @param page 页面模型。
 * @param dependencies 导出依赖。
 * @param composer 页面排版器。
 * @param document PDF 文档。
 * @param includeOcrTextLayer 是否写入透明 OCR 原文文字层。
 * @param alignedImageRow 同一原文行首个覆盖组的原始锚点与实际落位。
 * @returns 覆盖组实际占用后的纵向底部坐标。
 * @author zhenghq
 */
export async function drawImageOverlayGroup(
  context: DrawContext,
  images: readonly DocumentImageBlock[],
  texts: readonly DocumentTextBlock[],
  page: DocumentPage,
  dependencies: DocumentPdfExportDependencies,
  composer: PageComposer,
  document: PdfDocumentType,
  includeOcrTextLayer = false,
  alignedImageRow?: DocumentTranslationImageFlowRow
): Promise<number> {
  const bounds = resolveDocumentImageOverlayBounds(images, texts)
  if (!bounds) return composer.cursor
  if (bounds.y > composer.cursor) composer.cursor = bounds.y
  const alignsWithImageRow = alignedImageRow !== undefined &&
    Math.abs(bounds.y - alignedImageRow.sourceTop) <= 0.5
  const desiredTop = alignsWithImageRow
    ? Math.max(bounds.y, alignedImageRow.actualTop)
    : composer.cursor
  const overlayTop = ensureGeometryBlockSpace(
    composer,
    document,
    context,
    desiredTop,
    bounds.height,
    bounds.y,
    bounds.height
  )
  const orderedImages = [...images].sort((left, right) =>
    (left.stackOrder ?? 0) - (right.stackOrder ?? 0))
  const positionedImages = orderedImages.map((block) => ({
    block,
    drawBbox: block.bbox
      ? { ...block.bbox, y: overlayTop + Math.max(0, block.bbox.y - bounds.y) }
      : { ...bounds, y: overlayTop }
  }))
  let overlayBottom = overlayTop + Math.max(0, bounds.height)
  // 先铺完全部底图，再统一绘制 OCR，避免底层图片的译文被上层图片覆盖。
  for (const entry of positionedImages) {
    const imageBottom = await drawImageBlock(
      context,
      { ...entry.block, bbox: entry.drawBbox },
      page,
      dependencies,
      composer,
      document,
      includeOcrTextLayer,
      false
    )
    overlayBottom = Math.max(overlayBottom, imageBottom)
  }
  for (const entry of positionedImages) {
    overlayBottom = Math.max(
      overlayBottom,
      drawOcrRegions(
        context,
        { ...entry.block, bbox: entry.drawBbox },
        page,
        composer,
        document
      )
    )
  }
  for (const block of texts) {
    if (!block.bbox) continue
    drawImageOverlayText(context, block, page, {
      ...block.bbox,
      y: overlayTop + (block.bbox.y - bounds.y)
    })
  }
  composer.cursor = overlayBottom
  composer.sourceBottom = Math.max(composer.sourceBottom, bounds.y + bounds.height)
  recordPdfFlowAnchor(
    composer,
    { ...(orderedImages[0] ?? texts[0]!), bbox: bounds },
    overlayTop,
    overlayBottom
  )
  return overlayBottom
}
