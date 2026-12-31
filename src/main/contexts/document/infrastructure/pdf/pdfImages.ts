/**
 * PDF 内嵌图片区域提取与图片堆叠解析。
 * @author zhenghq
 */

import type { DocumentAsset, DocumentBlock, DocumentBoundingBox, DocumentImageBlock, DocumentTextBlock } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId, createDocumentPageId } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { DOCUMENT_MAX_IMAGE_PIXELS, hashDocumentBytes, readDocumentImageDimensions } from '../documentParserShared.ts'
import type { PdfPage, PdfJsRuntime, ParsePdfOptions, PdfMatrix, PdfEmbeddedImageRegion, PdfImageStackCandidate } from './pdfTypes.ts'
import { PDF_MIN_IMAGE_SIZE, PDF_MIN_IMAGE_AREA, PDF_IMAGE_STACK_MIN_OVERLAP_RATIO, PDF_IMAGE_OVERLAY_MIN_TEXT_OVERLAP_RATIO } from './pdfTypes.ts'
import { isPdfAbortError } from './pdfRuntime.ts'

/**
 * 创建扫描页图像资源；未注入栅格化器时保留待渲染状态。
 * @param page 页面。
 * @param pageIndex 页面索引。
 * @param fingerprint 文档指纹。
 * @param renderPageToImage 可选栅格化适配器。
 * @param maxImagePixels 单张图片允许的最大像素数。
 * @returns 图像区块与资源。
 * @author zhenghq
 */
export async function createScannedPageImage(
  page: PdfPage,
  pageIndex: number,
  fingerprint: string,
  renderPageToImage: ParsePdfOptions['renderPageToImage'],
  registerAssetBytes?: ParsePdfOptions['registerAssetBytes'],
  maxImagePixels = DOCUMENT_MAX_IMAGE_PIXELS
): Promise<{ block: DocumentImageBlock; asset: DocumentAsset } | null> {
  const pageId = createDocumentPageId(fingerprint, pageIndex)
  const blockId = createDocumentBlockId(fingerprint, pageId, 0, 'image')
  const bytes = renderPageToImage ? await renderPageToImage(page, pageIndex) : null
  const content = bytes ?? new Uint8Array()
  const dimensions = bytes ? readDocumentImageDimensions(bytes) : null
  if (dimensions && dimensions.width * dimensions.height > maxImagePixels) return null
  const viewport = page.getViewport({ scale: 1 })
  const sha256 = hashDocumentBytes(content)
  const assetId = `asset-${sha256.slice(0, 16)}`
  if (bytes) registerAssetBytes?.(assetId, bytes)
  return {
    block: {
      kind: 'image',
      blockId,
      readingOrder: 0,
      translatable: false,
      assetId,
      bbox: { x: 0, y: 0, width: viewport.width, height: viewport.height },
      renderPending: bytes === null
    },
    asset: {
      assetId,
      kind: 'image',
      mimeType: 'image/png',
      sha256,
      byteLength: content.byteLength,
      ...(dimensions ? { width: dimensions.width, height: dimensions.height } : {})
    }
  }
}

/**
 * 按 Canvas 语义右乘两个仿射变换矩阵。
 * @param left 当前变换矩阵。
 * @param right 新应用的变换矩阵。
 * @returns 组合后的变换矩阵。
 * @author zhenghq
 */
export function multiplyPdfMatrix(left: PdfMatrix, right: PdfMatrix): PdfMatrix {
  return [
    left[0] * right[0] + left[2] * right[1],
    left[1] * right[0] + left[3] * right[1],
    left[0] * right[2] + left[2] * right[3],
    left[1] * right[2] + left[3] * right[3],
    left[0] * right[4] + left[2] * right[5] + left[4],
    left[1] * right[4] + left[3] * right[5] + left[5]
  ]
}

/**
 * 将未知长度的数字数组转换为仿射变换矩阵。
 * @param value 待检查值。
 * @returns 合法的六元矩阵；无效时返回 null。
 * @author zhenghq
 */
export function asPdfMatrix(value: unknown): PdfMatrix | null {
  if (!Array.isArray(value) && !ArrayBuffer.isView(value)) return null
  const values = Array.from(value as ArrayLike<unknown>)
  if (values.length !== 6 || values.some((item) => typeof item !== 'number' || !Number.isFinite(item))) {
    return null
  }
  return values as PdfMatrix
}

/**
 * 将单位正方形经当前变换矩阵映射为页面视图坐标。
 * @param matrix 图片绘制时的完整变换矩阵。
 * @param pageWidth 页面宽度。
 * @param pageHeight 页面高度。
 * @returns 裁切后的页面边界框。
 * @author zhenghq
 */
function transformedImageBoundingBox(
  matrix: PdfMatrix,
  pageWidth: number,
  pageHeight: number
): DocumentBoundingBox {
  const points = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => ({
    x: matrix[0] * x! + matrix[2] * y! + matrix[4],
    // PDF.js 视口矩阵已经完成左下角原点到页面视图左上角的转换；
    // 此处只能应用图片操作符矩阵，不能再翻转一次，否则图片会上下颠倒。
    y: matrix[1] * x! + matrix[3] * y! + matrix[5]
  }))
  const left = Math.max(0, Math.min(pageWidth, Math.min(...points.map((point) => point.x))))
  const top = Math.max(0, Math.min(pageHeight, Math.min(...points.map((point) => point.y))))
  const right = Math.max(0, Math.min(pageWidth, Math.max(...points.map((point) => point.x))))
  const bottom = Math.max(0, Math.min(pageHeight, Math.max(...points.map((point) => point.y))))
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

/**
 * 从 PDF 操作符列表中提取图片绘制区域，并跟踪 save/restore 与 Form XObject 变换。
 * 软掩膜组（beginGroup 携带 smask）内的图片绘制是亮度掩膜内容，不是可见图片，
 * 必须排除，否则这些灰度掩膜会被当成不透明图片渲染成黑框。
 * 该函数同时被单元测试直接调用以验证掩膜组过滤行为。
 * @param operatorList PDF.js 操作符列表。
 * @param runtime PDF.js 运行时。
 * @param viewport 页面视口。
 * @returns 去重后的图片区域。
 * @author zhenghq
 */
export function extractPdfImageRegions(
  operatorList: { fnArray: number[]; argsArray: unknown[][] },
  runtime: PdfJsRuntime,
  viewport: { width: number; height: number; transform?: number[] }
): PdfEmbeddedImageRegion[] {
  const initial = asPdfMatrix(viewport.transform) ?? [1, 0, 0, -1, 0, viewport.height]
  let current = initial
  const stack: PdfMatrix[] = []
  // 软掩膜组嵌套栈：记录每层 beginGroup 是否携带 smask。
  const smaskGroupStack: boolean[] = []
  const regions: PdfEmbeddedImageRegion[] = []
  const seen = new Set<string>()
  const saveOperation = runtime.OPS['save']
  const restoreOperation = runtime.OPS['restore']
  const transformOperation = runtime.OPS['transform']
  const formBeginOperation = runtime.OPS['paintFormXObjectBegin']
  const formEndOperation = runtime.OPS['paintFormXObjectEnd']
  const beginGroupOperation = runtime.OPS['beginGroup']
  const endGroupOperation = runtime.OPS['endGroup']
  const imageOperations = new Set([
    runtime.OPS['paintImageXObject'],
    runtime.OPS['paintInlineImageXObject']
  ].filter((value): value is number => typeof value === 'number'))
  const repeatOperation = runtime.OPS['paintImageXObjectRepeat']
  const inlineGroupOperation = runtime.OPS['paintInlineImageXObjectGroup']
  const imageMaskOperation = runtime.OPS['paintImageMaskXObject']
  const imageMaskGroupOperation = runtime.OPS['paintImageMaskXObjectGroup']
  const imageMaskRepeatOperation = runtime.OPS['paintImageMaskXObjectRepeat']

  const addRegion = (matrix: PdfMatrix, objectId?: string, operationIndex?: number): void => {
    // 软掩膜组内的图片绘制只作为遮罩内容存在，不能生成可见图片区块。
    if (smaskGroupStack.some(Boolean)) return
    const bbox = transformedImageBoundingBox(matrix, viewport.width, viewport.height)
    if (bbox.width < PDF_MIN_IMAGE_SIZE || bbox.height < PDF_MIN_IMAGE_SIZE ||
      bbox.width * bbox.height < PDF_MIN_IMAGE_AREA) return
    // 同一个图片对象可以在同一位置重复绘制，不同对象也可能完全重合。
    // 因此 bbox 只能用于过滤几何重复，不能作为图片对象身份的唯一依据。
    const key = [bbox.x, bbox.y, bbox.width, bbox.height]
      .map((value) => value.toFixed(2))
      .join(':')
      .concat(`:${objectId ?? 'inline'}:${operationIndex ?? 'unknown'}`)
    if (seen.has(key)) return
    seen.add(key)
    regions.push({ bbox, ...(objectId ? { objectId } : {}) })
  }

  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const operation = operatorList.fnArray[index]!
    const args = operatorList.argsArray[index] ?? []
    if (operation === saveOperation) {
      stack.push(current)
    } else if (operation === restoreOperation) {
      current = stack.pop() ?? initial
    } else if (operation === transformOperation) {
      // PDF.js 将 transform 的 a、b、c、d、e、f 六个参数平铺在 argsArray 中，
      // 而不是包装成一个数组；直接解析 args 才能还原绘制时的完整矩阵。
      const transform = asPdfMatrix(args)
      if (transform) current = multiplyPdfMatrix(current, transform)
    } else if (operation === formBeginOperation) {
      stack.push(current)
      const transform = asPdfMatrix(args[0])
      if (transform) current = multiplyPdfMatrix(current, transform)
    } else if (operation === formEndOperation) {
      current = stack.pop() ?? initial
    } else if (operation === beginGroupOperation) {
      const groupOptions = args[0] as { smask?: unknown } | undefined
      smaskGroupStack.push(
        Boolean(groupOptions && typeof groupOptions === 'object' && groupOptions.smask)
      )
    } else if (operation === endGroupOperation) {
      smaskGroupStack.pop()
    } else if (imageOperations.has(operation)) {
      const objectId = operation === runtime.OPS['paintImageXObject'] && typeof args[0] === 'string'
        ? args[0]
        : undefined
      addRegion(current, objectId, index)
    } else if (operation === repeatOperation) {
      const scaleX = typeof args[1] === 'number' ? args[1] : 1
      const scaleY = typeof args[2] === 'number' ? args[2] : 1
      const positions = Array.from(args[3] as ArrayLike<unknown> | undefined ?? [])
      const objectId = typeof args[0] === 'string' ? args[0] : undefined
      for (let position = 0; position + 1 < positions.length; position += 2) {
        const x = positions[position]
        const y = positions[position + 1]
        if (typeof x !== 'number' || typeof y !== 'number') continue
        addRegion(multiplyPdfMatrix(current, [scaleX, 0, 0, scaleY, x, y]), objectId, index)
      }
    } else if (operation === inlineGroupOperation && Array.isArray(args[1])) {
      for (const entry of args[1]) {
        if (!entry || typeof entry !== 'object' || !('transform' in entry)) continue
        const transform = asPdfMatrix((entry as { transform?: unknown }).transform)
        if (transform) addRegion(multiplyPdfMatrix(current, transform), undefined, index)
      }
    } else if (operation === imageMaskOperation) {
      // ImageMask 与普通图片一样绘制在当前单位正方形中，只是像素表示透明度。
      // 不传 objectId，后续统一从整页渲染结果裁切，保留其真实填充色。
      addRegion(current, undefined, index)
    } else if (operation === imageMaskGroupOperation && Array.isArray(args[0])) {
      for (const entry of args[0]) {
        if (!entry || typeof entry !== 'object' || !('transform' in entry)) continue
        const transform = asPdfMatrix((entry as { transform?: unknown }).transform)
        if (transform) addRegion(multiplyPdfMatrix(current, transform), undefined, index)
      }
    } else if (operation === imageMaskRepeatOperation) {
      // mask repeat 的参数依次为图片、scaleX、skewX、skewY、scaleY、positions，
      // 与普通图片 repeat 的参数顺序不同，不能复用上面的分支。
      const scaleX = typeof args[1] === 'number' ? args[1] : 1
      const skewX = typeof args[2] === 'number' ? args[2] : 0
      const skewY = typeof args[3] === 'number' ? args[3] : 0
      const scaleY = typeof args[4] === 'number' ? args[4] : 1
      const positions = Array.from(args[5] as ArrayLike<unknown> | undefined ?? [])
      for (let position = 0; position + 1 < positions.length; position += 2) {
        const x = positions[position]
        const y = positions[position + 1]
        if (typeof x !== 'number' || typeof y !== 'number') continue
        addRegion(multiplyPdfMatrix(current, [scaleX, skewX, skewY, scaleY, x, y]), undefined, index)
      }
    }
  }
  return regions
}

/**
 * 创建 PDF 内嵌图片区块并登记裁切后的 PNG 资源。
 * @param page 页面。
 * @param pageIndex 页面索引。
 * @param fingerprint 文档指纹。
 * @param readingOrder 阅读顺序。
 * @param bbox 图片页面区域。
 * @param objectId PDF.js 图片对象标识。
 * @param renderEmbeddedImageToImage 可选内嵌图片对象导出函数。
 * @param renderPageRegionToImage 可选区域栅格化函数。
 * @param registerAssetBytes 可选资源字节登记函数。
 * @param assetBytesById 当前已登记的资源字节。
 * @param maxImagePixels 单张图片允许的最大像素数。
 * @returns 图片区块与资源。
 * @author zhenghq
 */
export async function createEmbeddedImageBlock(
  page: PdfPage,
  pageIndex: number,
  fingerprint: string,
  readingOrder: number,
  bbox: DocumentBoundingBox,
  objectId: string | undefined,
  renderEmbeddedImageToImage: ParsePdfOptions['renderEmbeddedImageToImage'],
  renderPageRegionToImage: ParsePdfOptions['renderPageRegionToImage'],
  registerAssetBytes: ParsePdfOptions['registerAssetBytes'],
  assetBytesById: Map<string, Uint8Array>,
  maxImagePixels = DOCUMENT_MAX_IMAGE_PIXELS
): Promise<{ block: DocumentImageBlock; asset: DocumentAsset } | null> {
  const pageId = createDocumentPageId(fingerprint, pageIndex)
  let bytes: Uint8Array | null = null
  if (objectId && renderEmbeddedImageToImage) {
    try {
      bytes = await renderEmbeddedImageToImage(page, pageIndex, objectId)
    } catch (error) {
      if (isPdfAbortError(error)) throw error
      // 个别图片对象可能使用暂不支持的编码，继续尝试整页区域裁切。
    }
  }
  if (!bytes && renderPageRegionToImage) {
    bytes = await renderPageRegionToImage(page, pageIndex, bbox)
  }
  const content = bytes ?? new TextEncoder().encode(`pdf-image:${pageIndex}:${readingOrder}`)
  const dimensions = bytes ? readDocumentImageDimensions(bytes) : null
  if (dimensions && dimensions.width * dimensions.height > maxImagePixels) return null
  const sha256 = hashDocumentBytes(content)
  const assetId = `asset-${sha256.slice(0, 16)}`
  if (bytes) {
    assetBytesById.set(assetId, bytes)
    registerAssetBytes?.(assetId, bytes)
  }
  return {
    block: {
      kind: 'image',
      blockId: createDocumentBlockId(fingerprint, pageId, readingOrder, 'image'),
      readingOrder,
      translatable: false,
      bbox,
      assetId,
      alt: 'Embedded PDF image',
      renderPending: bytes === null
    },
    asset: {
      assetId,
      kind: 'image',
      mimeType: 'image/png',
      sha256,
      byteLength: content.byteLength,
      ...(dimensions ? { width: dimensions.width, height: dimensions.height } : {})
    }
  }
}

/**
 * 计算两个页面边界框的交集面积。
 * @param left 第一个边界框。
 * @param right 第二个边界框。
 * @returns 交集面积；没有交集时返回 0。
 * @author zhenghq
 */
function pdfBoundingBoxIntersectionArea(
  left: DocumentBoundingBox,
  right: DocumentBoundingBox
): number {
  const width = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x))
  const height = Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y))
  return width * height
}

/**
 * 为页面顶层图片生成稳定的叠放分组元数据。
 * 只有显著重叠的图片才进入同一组，并允许通过传递重叠形成完整图层组。
 * @param blocks 当前页的全部区块，数组顺序保持 PDF 原始绘制顺序。
 * @param pageId 页面稳定标识。
 * @param fingerprint 文档指纹。
 * @returns 图片区块到叠放组标识与组内顺序的映射。
 * @author zhenghq
 */
export function resolvePdfImageStacks(
  blocks: readonly DocumentBlock[],
  pageId: string,
  fingerprint: string
): {
  stacks: Map<DocumentImageBlock, { stackGroupId: string; stackOrder: number }>
  components: DocumentImageBlock[][]
} {
  const candidates: PdfImageStackCandidate[] = []
  blocks.forEach((block, sourceIndex) => {
    if (block.kind === 'image' && block.bbox) candidates.push({ block, sourceIndex })
  })
  const parents = candidates.map((_, index) => index)
  const findRoot = (index: number): number => {
    let root = index
    while (parents[root] !== root) root = parents[root]!
    let current = index
    while (parents[current] !== current) {
      const next = parents[current]!
      parents[current] = root
      current = next
    }
    return root
  }
  const union = (left: number, right: number): void => {
    const leftRoot = findRoot(left)
    const rightRoot = findRoot(right)
    if (leftRoot === rightRoot) return
    // 固定保留较小根节点，保证相同输入生成相同的组标识。
    parents[Math.max(leftRoot, rightRoot)] = Math.min(leftRoot, rightRoot)
  }
  for (let left = 0; left < candidates.length; left += 1) {
    for (let right = left + 1; right < candidates.length; right += 1) {
      const leftBox = candidates[left]!.block.bbox!
      const rightBox = candidates[right]!.block.bbox!
      const intersection = pdfBoundingBoxIntersectionArea(leftBox, rightBox)
      const smallerArea = Math.min(leftBox.width * leftBox.height, rightBox.width * rightBox.height)
      if (smallerArea <= 0 || intersection / smallerArea < PDF_IMAGE_STACK_MIN_OVERLAP_RATIO) continue
      union(left, right)
    }
  }
  const groups = new Map<number, PdfImageStackCandidate[]>()
  candidates.forEach((candidate, index) => {
    const root = findRoot(index)
    const group = groups.get(root) ?? []
    group.push(candidate)
    groups.set(root, group)
  })
  const stacks = new Map<DocumentImageBlock, { stackGroupId: string; stackOrder: number }>()
  const components: DocumentImageBlock[][] = []
  for (const group of groups.values()) {
    group.sort((left, right) => left.sourceIndex - right.sourceIndex)
    components.push(group.map((candidate) => candidate.block))
    if (group.length < 2) continue
    const first = group[0]!
    const stackGroupId = `stack-${createDocumentBlockId(
      fingerprint,
      pageId,
      first.sourceIndex,
      'image'
    ).replace(/^block-/u, '')}`
    group.forEach((candidate, stackOrder) => {
      stacks.set(candidate.block, { stackGroupId, stackOrder })
    })
  }
  return { stacks, components }
}

/**
 * 计算图片集合的并集边界。
 * @param blocks 图片区块集合。
 * @returns 并集边界；没有有效坐标时返回 undefined。
 * @author zhenghq
 */
function resolvePdfImageGroupBounds(
  blocks: readonly DocumentImageBlock[]
): DocumentBoundingBox | undefined {
  const bounds = blocks
    .map((block) => block.bbox)
    .filter((bbox): bbox is DocumentBoundingBox => bbox !== undefined)
  if (bounds.length === 0) return undefined
  const left = Math.min(...bounds.map((bbox) => bbox.x))
  const top = Math.min(...bounds.map((bbox) => bbox.y))
  const right = Math.max(...bounds.map((bbox) => bbox.x + bbox.width))
  const bottom = Math.max(...bounds.map((bbox) => bbox.y + bbox.height))
  return {
    x: left,
    y: top,
    width: Math.max(1, right - left),
    height: Math.max(1, bottom - top)
  }
}

/**
 * 将明显落在图片并集内部的 PDF 原生文字归入图片覆盖组。
 * 使用文字中心与文字面积覆盖率双重约束，图注和图片外部正文仍保留普通流语义。
 * @param blocks 已按阅读顺序排列的页面区块。
 * @param imageComponents 图片叠放连通分量。
 * @param pageId 页面稳定标识。
 * @param fingerprint 文档指纹。
 * @returns 文字和图片到各自覆盖组标识的映射。
 * @author zhenghq
 */
export function resolvePdfImageOverlayTextGroups(
  blocks: readonly DocumentBlock[],
  imageComponents: readonly DocumentImageBlock[][],
  pageId: string,
  fingerprint: string
): {
  textGroups: Map<DocumentTextBlock, string>
  imageGroups: Map<DocumentImageBlock, string>
} {
  const textGroups = new Map<DocumentTextBlock, string>()
  const imageGroups = new Map<DocumentImageBlock, string>()
  const candidates = imageComponents
    .map((images) => {
      const bounds = resolvePdfImageGroupBounds(images)
      const firstImage = images[0]
      const sourceIndex = firstImage ? blocks.indexOf(firstImage) : -1
      if (!bounds || !firstImage || sourceIndex < 0) return undefined
      return {
        images,
        bounds,
        sourceIndex,
        overlayGroupId: `overlay-${createDocumentBlockId(
          fingerprint,
          pageId,
          sourceIndex,
          'image'
        ).replace(/^block-/u, '')}`
      }
    })
    .filter((entry): entry is {
      images: DocumentImageBlock[]
      bounds: DocumentBoundingBox
      sourceIndex: number
      overlayGroupId: string
    } => entry !== undefined)
  for (const block of blocks) {
    if (block.kind !== 'text' || block.role === 'caption' || !block.bbox) continue
    const textCenterX = block.bbox.x + block.bbox.width / 2
    const textCenterY = block.bbox.y + block.bbox.height / 2
    let best: (typeof candidates)[number] & { ratio: number } | undefined
    for (const entry of candidates) {
      if (textCenterX < entry.bounds.x || textCenterX > entry.bounds.x + entry.bounds.width ||
        textCenterY < entry.bounds.y || textCenterY > entry.bounds.y + entry.bounds.height) continue
      const intersection = pdfBoundingBoxIntersectionArea(block.bbox, entry.bounds)
      const textArea = block.bbox.width * block.bbox.height
      if (textArea <= 0) continue
      const ratio = intersection / textArea
      if (ratio < PDF_IMAGE_OVERLAY_MIN_TEXT_OVERLAP_RATIO) continue
      if (!best || ratio > best.ratio ||
        ratio === best.ratio && entry.sourceIndex < best.sourceIndex) {
        best = { ...entry, ratio }
      }
    }
    if (!best) continue
    textGroups.set(block, best.overlayGroupId)
    for (const image of best.images) imageGroups.set(image, best.overlayGroupId)
  }
  return { textGroups, imageGroups }
}
