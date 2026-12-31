import type {
  DocumentBoundingBox,
  DocumentBlock,
  DocumentImageBlock,
  DocumentModel,
  DocumentOcrRegion,
  DocumentTextAlign,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { OcrRecognizeResult } from '../../../../../shared/contexts/ocr/domain/ocrEngine.ts'
import { DOCUMENT_OCR_UNIFORM_FONT_SIZE } from '../../../../../shared/contexts/document/domain/documentOcrLayout.ts'
import { evaluateOcrQuality } from '../../../../../shared/contexts/ocr/domain/ocrQuality.ts'
import { isAbortError, throwIfAborted, type OcrSemaphore } from './common.ts'
import {
  DOCUMENT_DECORATIVE_IMAGE_MAX_PAGE_RATIO,
  DOCUMENT_DECORATIVE_IMAGE_MIN_REPEAT_PAGES,
  DOCUMENT_DECORATIVE_IMAGE_TOP_MAX_RATIO,
  DOCUMENT_DECORATIVE_IMAGE_TOP_MIN_RATIO,
  type DocumentPipelineDeps
} from './types.ts'

/**
 * 将 OCR 引擎返回的图片像素边界归一化为图片相对坐标。
 * @param box 引擎文本行边界。
 * @param block 图片区块；缺少像素尺寸时以其版面边界作为基准。
 * @param asset 图片资源；存在真实像素尺寸时优先使用。
 * @param coordinateScale OCR 识别图相对原图的坐标倍率，默认 1。
 * @returns 相对图片左上角且取值在 0 到 1 之间的边界。
 * @author zhenghq
 */
function normalizeOcrBoundingBox(
  box: DocumentBoundingBox | undefined,
  block: DocumentImageBlock,
  asset?: DocumentModel['assets'][number],
  coordinateScale = 1
): DocumentBoundingBox {
  if (!box || !Number.isFinite(box.x) || !Number.isFinite(box.y) ||
    !Number.isFinite(box.width) || !Number.isFinite(box.height) || box.width <= 0 || box.height <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 }
  }
  const safeScale = Number.isFinite(coordinateScale) && coordinateScale > 0 ? coordinateScale : 1
  const sourceWidthValue = asset?.width && asset.width > 0 ? asset.width : block.bbox?.width
  const sourceHeightValue = asset?.height && asset.height > 0 ? asset.height : block.bbox?.height
  const sourceWidth = sourceWidthValue ? sourceWidthValue * safeScale : undefined
  const sourceHeight = sourceHeightValue ? sourceHeightValue * safeScale : undefined
  if (!sourceWidth || !sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 }
  }
  const normalize = (value: number): number => Math.round(value * 1_000_000) / 1_000_000
  const left = normalize(Math.max(0, Math.min(1, box.x / sourceWidth)))
  const top = normalize(Math.max(0, Math.min(1, box.y / sourceHeight)))
  const right = normalize(Math.max(left, Math.min(1, (box.x + box.width) / sourceWidth)))
  const bottom = normalize(Math.max(top, Math.min(1, (box.y + box.height) / sourceHeight)))
  if (right <= left || bottom <= top) return { x: 0, y: 0, width: 1, height: 1 }
  // 宽高也要按同一精度量化，避免两个量化边界相减后再次出现浮点尾差。
  return {
    x: left,
    y: top,
    width: normalize(right - left),
    height: normalize(bottom - top)
  }
}

/**
 * 根据 OCR 文本行在图片中的位置推断对齐方式。
 * @param bbox 归一化后的 OCR 边界。
 * @returns 推断出的对齐方式；普通左对齐文本返回 undefined。
 * @author zhenghq
 */
function inferOcrTextAlignment(bbox: DocumentBoundingBox): DocumentTextAlign | undefined {
  const leftGap = bbox.x
  const rightGap = Math.max(0, 1 - bbox.x - bbox.width)
  // 归一化坐标存在浮点误差，边界值需要按同一容差比较，避免 5% 右边距被判成左对齐。
  const alignmentTolerance = 0.000001
  if (bbox.width >= 0.82) return undefined
  if (leftGap >= 0.08 && rightGap >= 0.08 &&
    Math.abs(leftGap - rightGap) <= 0.04 + alignmentTolerance) return 'center'
  if (rightGap <= 0.05 + alignmentTolerance && leftGap >= 0.12) return 'right'
  return undefined
}

/**
 * 创建 OCR 区域；区域坐标使用图片相对坐标，便于不同显示尺寸下稳定覆盖。
 * @param block 图片区块。
 * @param index 区域序号。
 * @param text OCR 文本。
 * @param confidence 可选置信度。
 * @param bbox 可选图片像素边界。
 * @param asset 可选图片资源，用于读取真实像素尺寸。
 * @param pageId 图片所属页面标识。
 * @param coordinateScale OCR 识别图相对原图的坐标倍率，默认 1。
 * @returns OCR 区域。
 * @author zhenghq
 */
function createOcrRegion(
  block: DocumentImageBlock,
  index: number,
  text: string,
  confidence?: number,
  bbox?: DocumentBoundingBox,
  asset?: DocumentModel['assets'][number],
  pageId = '',
  coordinateScale = 1
): DocumentOcrRegion {
  const normalizedBbox = normalizeOcrBoundingBox(bbox, block, asset, coordinateScale)
  const textAlign = inferOcrTextAlignment(normalizedBbox)
  return {
    regionId: `${block.blockId}-ocr-${index}`,
    pageId,
    blockId: block.blockId,
    assetId: block.assetId,
    bbox: normalizedBbox,
    text,
    // OCR 原文识别框高度差异较大，译文统一字号可避免标题、表格和短文本忽大忽小。
    style: { fontSize: DOCUMENT_OCR_UNIFORM_FONT_SIZE },
    ...(textAlign ? { textAlign } : {}),
    status: 'recognized',
    ...(confidence === undefined ? {} : { confidence })
  }
}

/**
 * 将 OCR 结果转换为图片区块的识别区域；无文字时保留可展示的跳过状态。
 * @param block 原始图片区块。
 * @param result OCR 识别结果。
 * @param asset 可选图片资源，用于把 OCR 像素边界归一化。
 * @returns 带 OCR 区域的图片区块。
 * @author zhenghq
 */
function imageBlockWithOcrResult(
  block: DocumentImageBlock,
  result: OcrRecognizeResult,
  asset?: DocumentModel['assets'][number],
  pageId = ''
): DocumentImageBlock {
  const text = result.text.trim()
  const coordinateScale = result.coordinateScale && result.coordinateScale > 0
    ? result.coordinateScale
    : 1
  const textLines = result.lines
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => line.text.length > 0)
  if (!text && textLines.length === 0) {
    return { ...block, ocrRegions: [{
      regionId: `${block.blockId}-ocr-0`,
      pageId,
      blockId: block.blockId,
      assetId: block.assetId,
      bbox: block.bbox ?? { x: 0, y: 0, width: 1, height: 1 },
      text: '',
      status: 'skipped',
      reason: 'no-text'
    }] }
  }
  // OCR 引擎返回文本并不代表结果可直接用于翻译。统一质量门禁会在低置信度、
  // 噪声或语言明显不匹配时保留原文和图片，阻止不可靠文本进入翻译请求。
  if (!evaluateOcrQuality(result).safeToAccept) {
    const boundedLines = textLines.filter((line) => line.box)
    const unboundedLines = textLines.filter((line) => !line.box)
    const regions = boundedLines.map((line, index) => ({
      ...createOcrRegion(
        block,
        index,
        line.text,
        line.confidence,
        line.box,
        asset,
        pageId,
        coordinateScale
      ),
      status: 'skipped' as const,
      reason: 'low-confidence' as const
    }))
    if (unboundedLines.length > 0) {
      regions.push({
        ...createOcrRegion(
          block,
          regions.length,
          unboundedLines.map((line) => line.text).join('\n'),
          unboundedLines[0]?.confidence,
          undefined,
          asset,
          pageId
        ),
        status: 'skipped' as const,
        reason: 'low-confidence' as const
      })
    }
    return {
      ...block,
      ocrRegions: regions.length > 0
        ? regions
        : [{
            ...createOcrRegion(block, 0, text, result.lines[0]?.confidence, undefined, asset, pageId),
            status: 'skipped' as const,
            reason: 'low-confidence'
          }]
    }
  }
  if (textLines.length > 0) {
    const boundedLines = textLines.filter((line) => line.box)
    const unboundedLines = textLines.filter((line) => !line.box)
    const regions = boundedLines.map((line, index) =>
      createOcrRegion(
        block,
        index,
        line.text,
        line.confidence,
        line.box,
        asset,
        pageId,
        coordinateScale
      ))
    if (unboundedLines.length > 0) {
      regions.push(createOcrRegion(
        block,
        regions.length,
        unboundedLines.map((line) => line.text).join('\n'),
        unboundedLines[0]?.confidence,
        undefined,
        asset,
        pageId
      ))
    }
    return {
      ...block,
      ocrRegions: regions
    }
  }
  const confidence = result.lines[0]?.confidence
  return { ...block, ocrRegions: [createOcrRegion(block, 0, text, confidence, undefined, asset, pageId)] }
}

/**
 * 构造装饰性页眉小图布局键；仅使用归一化位置和尺寸，不依赖每页重新编码的图片哈希。
 * @param block 待判断的图片区块。
 * @param page 图片所属页面。
 * @returns 可跨页比较的布局键；不符合页眉小图条件时返回 null。
 * @author zhenghq
 */
function decorativeHeaderLayoutKey(
  block: DocumentImageBlock,
  page: DocumentModel['pages'][number]
): string | null {
  const bbox = block.bbox
  if (!bbox || page.width <= 0 || page.height <= 0) return null
  const widthRatio = bbox.width / page.width
  const heightRatio = bbox.height / page.height
  const topRatio = bbox.y / page.height
  if (widthRatio <= 0 || heightRatio <= 0) return null
  if (widthRatio > DOCUMENT_DECORATIVE_IMAGE_MAX_PAGE_RATIO ||
    heightRatio > DOCUMENT_DECORATIVE_IMAGE_MAX_PAGE_RATIO) return null
  if (topRatio < DOCUMENT_DECORATIVE_IMAGE_TOP_MIN_RATIO ||
    topRatio > DOCUMENT_DECORATIVE_IMAGE_TOP_MAX_RATIO) return null
  // 按 0.5% 页面尺寸量化，容忍不同页面的轻微像素取整差异。
  const quantize = (value: number): number => Math.round(value * 200)
  return [
    quantize(bbox.x / page.width),
    quantize(bbox.y / page.height),
    quantize(bbox.width / page.width),
    quantize(bbox.height / page.height)
  ].join(':')
}

/**
 * 收集在多页重复出现的页眉小图布局，用于跳过无正文价值的装饰图标 OCR。
 * @param pages 文档页面。
 * @returns 至少重复出现在配置页数上的布局键集合。
 * @author zhenghq
 */
export function collectDecorativeHeaderLayoutKeys(
  pages: DocumentModel['pages']
): Set<string> {
  const pageIndexesByLayout = new Map<string, Set<number>>()
  for (const page of pages) {
    for (const block of page.blocks) {
      if (block.kind !== 'image') continue
      const key = decorativeHeaderLayoutKey(block, page)
      if (!key) continue
      const pageIndexes = pageIndexesByLayout.get(key) ?? new Set<number>()
      pageIndexes.add(page.index)
      pageIndexesByLayout.set(key, pageIndexes)
    }
  }
  return new Set([...pageIndexesByLayout]
    .filter(([, pageIndexes]) => pageIndexes.size >= DOCUMENT_DECORATIVE_IMAGE_MIN_REPEAT_PAGES)
    .map(([key]) => key))
}

/**
 * 将图片标记为无需 OCR 的重复页眉装饰图。
 * @param block 原始图片区块。
 * @returns 带 skipped OCR 区域的图片区块。
 * @author zhenghq
 */
function skipDecorativeImageOcr(block: DocumentImageBlock, pageId = ''): DocumentImageBlock {
  return {
    ...block,
    ocrRegions: [{
      regionId: `${block.blockId}-ocr-0`,
      pageId,
      blockId: block.blockId,
      assetId: block.assetId,
      bbox: block.bbox ?? { x: 0, y: 0, width: 1, height: 1 },
      text: '',
      status: 'skipped',
      reason: 'decorative-image'
    }]
  }
}

/**
 * 创建图片 OCR 失败或跳过区域，统一保留原因与原始图片。
 * @param block 图片区块。
 * @param status 区域状态。
 * @param reason 稳定失败或跳过原因。
 * @returns 带单个状态区域的图片区块。
 * @author zhenghq
 */
function imageBlockWithOcrStatus(
  block: DocumentImageBlock,
  status: 'failed' | 'skipped',
  reason: string,
  pageId = ''
): DocumentImageBlock {
  return {
    ...block,
    ocrRegions: [{
      regionId: `${block.blockId}-ocr-0`,
      pageId,
      blockId: block.blockId,
      assetId: block.assetId,
      bbox: block.bbox ?? { x: 0, y: 0, width: 1, height: 1 },
      text: '',
      status,
      reason
    }]
  }
}

/**
 * 在 OCR 结果返回后检查取消状态，防止迟到结果写入文档或缓存。
 * @param signal 当前取消信号。
 * @returns 无返回值。
 * @author zhenghq
 */
function throwIfOcrAborted(signal: AbortSignal): void {
  throwIfAborted(signal)
}

/**
 * 递归处理区块中的图片 OCR；返回新的区块，不修改源模型。
 * @param block 原始区块。
 * @param assets 文档资源。
 * @param deps 流水线依赖。
 * @param signal 取消信号。
 * @param onFailure 单块失败回调。
 * @param page 区块所属页面；用于重复页眉装饰识别。
 * @param decorativeLayoutKeys 需要跳过 OCR 的重复页眉布局。
 * @param ocrResultCache 按资源或待渲染页面共享的 OCR 结果缓存。
 * @param ocrBudget 任务级 OCR 图片预算状态。
 * @param ocrSemaphore 任务级 OCR 并发限制器。
 * @returns 处理后的区块。
 * @author zhenghq
 */
export async function recognizeBlock(
  block: DocumentBlock,
  assets: DocumentModel['assets'],
  deps: DocumentPipelineDeps,
  signal: AbortSignal,
  onFailure: () => void,
  page?: DocumentModel['pages'][number],
  decorativeLayoutKeys?: ReadonlySet<string>,
  ocrResultCache?: Map<string, Promise<OcrRecognizeResult | null>>,
  ocrBudget?: { maxImages: number; usedHashes: Set<string> },
  ocrSemaphore?: OcrSemaphore
): Promise<DocumentBlock> {
  if (block.kind === 'image') {
    throwIfOcrAborted(signal)
    if (block.ocrRegions && block.ocrRegions.length > 0) return block
    if (page && decorativeLayoutKeys) {
      const layoutKey = decorativeHeaderLayoutKey(block, page)
      if (layoutKey && decorativeLayoutKeys.has(layoutKey)) {
        return skipDecorativeImageOcr(block, page.pageId)
      }
    }
    const asset = assets.find((candidate) => candidate.assetId === block.assetId)
    if (!asset) {
      onFailure()
      return imageBlockWithOcrStatus(block, 'failed', 'asset-missing', page?.pageId)
    }
    // 待补渲染的扫描页资源字节为空，占位哈希无法区分页面；使用页面与区块标识作为稳定键。
    const cacheKey = block.renderPending
      ? `render:${page?.pageId ?? 'unknown'}:${block.blockId}:${asset.assetId}`
      : asset.sha256
    let recognizePromise = ocrResultCache?.get(cacheKey)
    if (!recognizePromise && ocrBudget && !ocrBudget.usedHashes.has(cacheKey)) {
      if (ocrBudget.usedHashes.size >= ocrBudget.maxImages) {
        return imageBlockWithOcrStatus(block, 'skipped', 'ocr-limit-reached', page?.pageId)
      }
      ocrBudget.usedHashes.add(cacheKey)
    }
    try {
      if (!recognizePromise) {
        recognizePromise = (async () => {
          let bytes: Uint8Array | null = null
          try {
            bytes = await deps.loadAssetBytes(asset)
          } catch {
            bytes = null
          }
          throwIfOcrAborted(signal)
          if (!bytes && block.renderPending && deps.renderPage) {
            bytes = await deps.renderPage(page?.index ?? 0)
            throwIfOcrAborted(signal)
          }
          if (!bytes) return null
          return ocrSemaphore
            ? ocrSemaphore.run(() => deps.recognizeImage(bytes, signal))
            : deps.recognizeImage(bytes, signal)
        })().catch((error: unknown) => {
          if (isAbortError(error, signal)) throw error
          return null
        })
        ocrResultCache?.set(cacheKey, recognizePromise)
      }
      const result = await recognizePromise
      throwIfOcrAborted(signal)
      if (!result) {
        onFailure()
        return imageBlockWithOcrStatus(
          block,
          'failed',
          block.renderPending ? 'asset-unavailable' : 'ocr-failed',
          page?.pageId
        )
      }
      return imageBlockWithOcrResult(block, result, asset, page?.pageId)
    } catch (error) {
      if (isAbortError(error, signal)) throw error
      onFailure()
      return imageBlockWithOcrStatus(block, 'failed', 'ocr-failed', page?.pageId)
    }
  }
  if (block.kind === 'table') {
    const rows = await Promise.all(block.rows.map(async (row) => ({
      ...row,
      cells: await Promise.all(row.cells.map(async (cell) => ({
        ...cell,
        blocks: await Promise.all(cell.blocks.map((child) => recognizeBlock(
          child,
          assets,
          deps,
          signal,
          onFailure,
          page,
          decorativeLayoutKeys,
          ocrResultCache,
          ocrBudget,
          ocrSemaphore
        )))
      })))
    })))
    return { ...block, rows }
  }
  return block
}

/**
 * 递归收集图片区块中的 OCR 失败或空结果告警。
 * @param block 已完成 OCR 的区块。
 * @param pageId 区块所属页面标识。
 * @param warnings 告警收集数组。
 * @returns 无返回值。
 * @author zhenghq
 */
export function collectOcrWarnings(
  block: DocumentBlock,
  pageId: string,
  warnings: DocumentWarning[]
): void {
  if (block.kind === 'image') {
    for (const region of block.ocrRegions ?? []) {
      if (region.status === 'failed') {
        warnings.push({
          code: 'ocr-failed',
          severity: 'error',
          message: 'Text recognition failed for an image on this page.',
          pageId,
          blockId: block.blockId
        })
        return
      }
      if (region.status === 'skipped' && region.reason === 'no-text') {
        warnings.push({
          code: 'ocr-no-text',
          severity: 'info',
          message: 'No text was recognized in an image on this page.',
          pageId,
          blockId: block.blockId
        })
        return
      }
      if (region.status === 'skipped' && region.reason === 'low-confidence') {
        warnings.push({
          code: 'ocr-low-confidence',
          severity: 'warning',
          message: 'An OCR result had low confidence and was preserved without translation.',
          pageId,
          blockId: block.blockId
        })
        return
      }
      if (region.status === 'skipped' && region.reason === 'ocr-limit-reached') {
        warnings.push({
          code: 'ocr-limit-reached',
          severity: 'warning',
          message: 'The OCR image limit was reached; remaining images were skipped.',
          pageId,
          blockId: block.blockId
        })
        return
      }
    }
    return
  }
  if (block.kind === 'table') {
    for (const row of block.rows) {
      for (const cell of row.cells) {
        for (const child of cell.blocks) collectOcrWarnings(child, pageId, warnings)
      }
    }
  }
}

/**
 * 统计已缓存 OCR 源模型中的失败区域数量，供模式切换后的终态报告复用。
 * @param model 已完成 OCR 的源模型。
 * @returns 失败 OCR 区域数量。
 * @author zhenghq
 */
export function countFailedOcrRegions(model: DocumentModel): number {
  let count = 0
  /**
   * 递归统计区块树中的失败 OCR 区域。
   * @param block 当前区块。
   * @returns 无返回值。
   * @author zhenghq
   */
  const visit = (block: DocumentBlock): void => {
    if (block.kind === 'image') {
      count += (block.ocrRegions ?? []).filter((region) => region.status === 'failed').length
      return
    }
    if (block.kind !== 'table') return
    for (const row of block.rows) {
      for (const cell of row.cells) {
        for (const child of cell.blocks) visit(child)
      }
    }
  }
  for (const page of model.pages) {
    for (const block of page.blocks) visit(block)
  }
  return count
}
