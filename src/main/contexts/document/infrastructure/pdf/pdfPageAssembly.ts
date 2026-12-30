/**
 * PDF 页面区块排序与文档解析主流程。
 * @author zhenghq
 */

import type { DocumentAsset, DocumentBlock, DocumentModel, DocumentPage, DocumentTableBlock, DocumentTextBlock, DocumentWarning } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId, createDocumentPageId } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { DOCUMENT_MAX_PAGES, DOCUMENT_MAX_IMAGES, DOCUMENT_MAX_IMAGE_PIXELS, createDocumentModelId, createDocumentWarning, createTableCellId, createTableRowId, createTextRunId } from '../documentParserShared.ts'
import type { DocumentParseInput } from '../documentParserShared.ts'
import type { ParsePdfOptions, PdfLine, PdfTableGridTarget, PdfColumnLayout } from './pdfTypes.ts'
import { PDF_TABLE_LINE_TOLERANCE } from './pdfTypes.ts'
import { createPdfCanvasFactory, createPdfAbortError, loadPdfJs } from './pdfRuntime.ts'
import { extractPdfTextColors, applyPdfTextColors, ensurePdfTextContrast } from './pdfColors.ts'
import { extractPdfGridLines, mergePdfGridLines, createPdfDividerBlocks, pdfBlocksShareVisualRow, pdfBlocksShareVisualTextRow } from './pdfGridExtraction.ts'
import { trimPdfFormContainerBottom, detectPdfTableGrids, refinePdfSingleColumnGrid } from './pdfTableGridDetection.ts'
import { detectPdfTextRowTableGrids, pdfGridsHaveSubstantialOverlap, preferPdfMultiColumnGrids, mergeAdjacentPdfTableGrids, extendPdfTableHeaderBands, isPdfHeaderImageGrid, filterNestedPdfTableGrids, isPdfPageFrameGrid } from './pdfTableGridRefinement.ts'
import { filterPdfCodeFrameGrids, filterPdfOpenContainerGrids, detectPdfOpenCodeContainers, selectPdfCodeFrames } from './pdfCodeFrameDetection.ts'
import { groupPdfTextItems, isPdfTextItemRotated, hasSignificantPdfTextOverlap, splitPdfLinesAtHorizontalGaps, splitPdfTwoColumnLines, inferPdfLineHeights, enrichPdfFontStyles } from './pdfTextItems.ts'
import { groupPdfParagraphs, orderPdfLinesForReading } from './pdfParagraphs.ts'
import { hasVisiblePdfPageContent, shouldRenderLowDensityPdfPage, isPdfStandaloneFormulaText, createPdfFormulaBlock, inferPdfContentArea, inferPdfBodyFontSize, createPdfCaptionFallbackRegions } from './pdfPageAnalysis.ts'
import { createPdfTextBlock, createPdfTableBlock, pdfTableCellIndexForRegion, appendPdfTableCellBlock, createPdfTableCellBlockId } from './pdfBlocks.ts'
import { createScannedPageImage, extractPdfImageRegions, createEmbeddedImageBlock, resolvePdfImageStacks, resolvePdfImageOverlayTextGroups } from './pdfImages.ts'

/**
 * 按页面坐标合并排序文本与图片区块，并同步重建阅读顺序相关标识。
 * @param blocks 当前页提取出的全部区块。
 * @param pageId 页面稳定标识。
 * @param fingerprint 文档指纹。
 * @returns 按从上到下、从左到右排列的区块数组。
 * @author zhenghq
 */
function orderPdfPageBlocks(
  blocks: readonly DocumentBlock[],
  pageId: string,
  fingerprint: string,
  columnLayout?: PdfColumnLayout
): DocumentBlock[] {
  const imageResolution = resolvePdfImageStacks(blocks, pageId, fingerprint)
  const imageStacks = imageResolution.stacks
  const topBandBottom = blocks.reduce((bottom, block) => block.bbox
    ? Math.min(bottom, block.bbox.y + block.bbox.height)
    : bottom, Number.POSITIVE_INFINITY) + PDF_TABLE_LINE_TOLERANCE
  const ordered = blocks
    .map((block, sourceIndex) => ({ block, sourceIndex }))
    .sort((left, right) => {
      if (columnLayout) {
        // 双栏正文开始前的顶部独立区块必须先按视觉纵坐标输出。右上角表格或
        // 页眉区块不跨越栏线，若直接按栏等级排序会被错误压到左栏正文之后。
        const leftY = left.block.bbox?.y ?? Number.POSITIVE_INFINITY
        const rightY = right.block.bbox?.y ?? Number.POSITIVE_INFINITY
        const leftIsTop = left.block.bbox !== undefined && leftY <= topBandBottom
        const rightIsTop = right.block.bbox !== undefined && rightY <= topBandBottom
        if (leftIsTop !== rightIsTop) return leftIsTop ? -1 : 1
        const columnRank = (block: DocumentBlock): number => {
          if (!block.bbox) return 0
          const crosses = block.bbox.x < columnLayout.splitX &&
            block.bbox.x + block.bbox.width > columnLayout.splitX
          if (crosses) return 0
          return block.bbox.x + block.bbox.width / 2 < columnLayout.splitX ? 1 : 2
        }
        const leftRank = columnRank(left.block)
        const rightRank = columnRank(right.block)
        if (leftRank !== rightRank) return leftRank - rightRank
      }
      const leftY = left.block.bbox?.y ?? Number.POSITIVE_INFINITY
      const rightY = right.block.bbox?.y ?? Number.POSITIVE_INFINITY
      if (leftY !== rightY) return leftY - rightY
      const leftX = left.block.bbox?.x ?? Number.POSITIVE_INFINITY
      const rightX = right.block.bbox?.x ?? Number.POSITIVE_INFINITY
      if (leftX !== rightX) return leftX - rightX
      return left.sourceIndex - right.sourceIndex
    })

  const imageOverlayGroups = resolvePdfImageOverlayTextGroups(
    ordered.map((entry) => entry.block),
    imageResolution.components,
    pageId,
    fingerprint
  )
  const overlayTextGroups = imageOverlayGroups.textGroups

  // 页面顶部小图片与紧邻文字共享一行；网页导出的同一视觉行文字被拆成多个
  // 独立块时也共享 flowGroupId，让译文预览横向排布而不是每项各占一行。
  let flowGroupIndex = 0
  const flowGroups = new Map<number, string>()
  for (let index = 0; index < ordered.length - 1; index += 1) {
    const current = ordered[index]!
    const next = ordered[index + 1]!
    // 叠放图片和图内覆盖文字由独立图层容器统一布局，不能同时进入横向 flowGroup。
    if (current.block.kind === 'image' && current.block.stackGroupId ||
      next.block.kind === 'image' && next.block.stackGroupId ||
      overlayTextGroups.has(current.block as DocumentTextBlock) ||
      overlayTextGroups.has(next.block as DocumentTextBlock)) continue
    const sharesRow = pdfBlocksShareVisualRow(current.block, next.block) ||
      pdfBlocksShareVisualTextRow(current.block, next.block)
    if (!sharesRow) continue
    // 连续相邻的同行区块共享同一分组，导航栏等超过两个短标签的视觉行
    // 不会被切成多个两两一组的小段。
    const existingGroupId = flowGroups.get(index)
    const groupId = existingGroupId ??
      `flow-${createDocumentBlockId(fingerprint, pageId, index, 'shape')}-${flowGroupIndex}`
        .replace(/^flow-block-/u, 'flow-')
    if (!existingGroupId) {
      flowGroups.set(index, groupId)
      flowGroupIndex += 1
    }
    flowGroups.set(index + 1, groupId)
  }

  return ordered.map(({ block }, readingOrder) => {
    const flowGroupId = flowGroups.get(readingOrder)
    const imageStack = block.kind === 'image' ? imageStacks.get(block) : undefined
    const overlayGroupId = block.kind === 'text' ? overlayTextGroups.get(block) : undefined
    const blockId = createDocumentBlockId(fingerprint, pageId, readingOrder, block.kind)
    if (block.kind === 'text') {
      return {
        ...block,
        blockId,
        readingOrder,
        ...(overlayGroupId ? { overlayGroupId } : flowGroupId ? { flowGroupId } : {}),
        runs: block.runs.map((run, index) => ({ ...run, runId: createTextRunId(blockId, index) }))
      }
    }
    if (block.kind === 'table') {
      return {
        ...block,
        blockId,
        readingOrder,
        ...(flowGroupId ? { flowGroupId } : {}),
        rows: block.rows.map((row, rowIndex) => ({
          ...row,
          rowId: createTableRowId(blockId, rowIndex),
          cells: row.cells.map((cell, cellIndex) => {
            const cellId = createTableCellId(fingerprint, pageId, blockId, rowIndex, cellIndex)
            // 单元格内的图片使用单元格标识建立独立叠放组，避免不同单元格的组标识互相冲突。
            const cellImageStacks = resolvePdfImageStacks(cell.blocks, cellId, fingerprint).stacks
            return {
              ...cell,
              cellId,
              blocks: cell.blocks.map((child, childIndex) => {
                const childBlockId = createPdfTableCellBlockId(cellId, childIndex)
                if (child.kind === 'image') {
                  const imageStack = cellImageStacks.get(child)
                  return {
                    ...child,
                    blockId: childBlockId,
                    readingOrder: childIndex,
                    ...(imageStack ?? {})
                  }
                }
                if (child.kind !== 'text') return child
                return {
                  ...child,
                  blockId: childBlockId,
                  runs: child.runs.map((run, runIndex) => ({
                    ...run,
                    runId: createTextRunId(childBlockId, runIndex)
                  }))
                }
              })
            }
          })
        }))
      }
    }
    const imageOverlayGroupId = block.kind === 'image'
      ? imageOverlayGroups.imageGroups.get(block)
      : undefined
    return {
      ...block,
      blockId,
      readingOrder,
      ...(imageStack
        ? { stackGroupId: imageStack.stackGroupId, stackOrder: imageStack.stackOrder }
        : flowGroupId ? { flowGroupId } : {}),
      ...(imageOverlayGroupId ? { overlayGroupId: imageOverlayGroupId } : {})
    }
  })
}

/**
 * 解析 PDF 文档；优先读取原生文本层，扫描页生成待 OCR 图像区块。
 * @param input 解析输入。
 * @param options 可选页面栅格化适配器。
 * @returns PDF 文档模型。
 * @author zhenghq
 */
export async function parsePdfDocument(
  input: DocumentParseInput,
  options: ParsePdfOptions = {}
): Promise<DocumentModel> {
  const maxPages = Math.max(1, options.maxPages ?? DOCUMENT_MAX_PAGES)
  const maxImages = Math.max(0, options.maxImages ?? DOCUMENT_MAX_IMAGES)
  const maxImagePixels = Math.max(1, options.maxImagePixels ?? DOCUMENT_MAX_IMAGE_PIXELS)
  const runtime = await loadPdfJs()
  const pdfBytes = input.bytes instanceof Uint8Array && !Buffer.isBuffer(input.bytes)
    ? input.bytes
    : new Uint8Array(input.bytes)
  const loadingTask = runtime.getDocument({
    data: pdfBytes,
    canvasFactory: createPdfCanvasFactory(),
    isEvalSupported: false,
    useSystemFonts: true,
    verbosity: 0
  })
  const document = await loadingTask.promise
  try {
    const pageCount = Math.min(document.numPages, maxPages)
    const pages: DocumentPage[] = []
    const assets: DocumentAsset[] = []
    const warnings: DocumentWarning[] = []
    if (document.numPages > maxPages) {
      warnings.push(createDocumentWarning('page-limit-reached', 'The PDF page limit was reached; remaining pages were skipped.'))
    }
    for (let pageIndex = 0; pageIndex < pageCount; pageIndex += 1) {
      if (options.signal?.aborted) throw createPdfAbortError()
      const page = await document.getPage(pageIndex + 1)
      const viewport = page.getViewport({ scale: 1 })
      const pageId = createDocumentPageId(input.sha256, pageIndex)
      const textContent = await page.getTextContent()
      const hasNativeText = textContent.items.some((item) => item.str.trim().length > 0)
      const blocks: DocumentBlock[] = []
      const operatorList = await page.getOperatorList()
      const imageRegions = extractPdfImageRegions(operatorList, runtime, viewport)
      let contentArea: { left: number; right: number; center: number } | undefined
      let nativeLines: PdfLine[] = []
      let columnLayout: PdfColumnLayout | undefined
      const tableGridTargets: PdfTableGridTarget[] = []
      if (hasNativeText) {
        if (!applyPdfTextColors(textContent.items, extractPdfTextColors(operatorList, runtime))) {
          warnings.push(createDocumentWarning('pdf-text-color-unavailable',
            'Text colors could not be aligned reliably; readable default colors were used.', { pageId }))
        }
        const styles = enrichPdfFontStyles(page, textContent.items, textContent.styles ?? {})
        const lines = groupPdfTextItems(textContent.items, viewport.height)
        nativeLines = lines
        const bodyFontSize = inferPdfBodyFontSize(lines)
        const lineHeights = inferPdfLineHeights(lines)
        const rawGridLines = extractPdfGridLines(operatorList, runtime, viewport)
        const gridLines = mergePdfGridLines(rawGridLines)
        contentArea = inferPdfContentArea(lines, viewport.width, gridLines)
        const closedDetectedGrids = detectPdfTableGrids(gridLines, lines)
        const textRowDetectedGrids = detectPdfTextRowTableGrids(
          rawGridLines,
          lines,
          viewport.width,
          viewport.height
        )
        // 文本行候选没有竖线闭合证据，容易把页眉 logo 框和正文表格之间
        // 的空白误当成一整张表。闭合网格是更强证据，只保留与闭合网格
        // 没有明显重叠的文本行候选，同时仍支持真正无竖线的网页表格。
        const filteredTextRowGrids = textRowDetectedGrids.filter((candidate) =>
          !closedDetectedGrids.some((closed) =>
            closed.columns.length >= 3 && pdfGridsHaveSubstantialOverlap(candidate, closed)))
        const detectedGrids = preferPdfMultiColumnGrids([
          ...closedDetectedGrids,
          ...filteredTextRowGrids
        ].map((grid) => refinePdfSingleColumnGrid(grid, rawGridLines, lines, viewport.height)))
          .filter((grid) => !isPdfHeaderImageGrid(grid, imageRegions))
        // 页面装饰边框会形成整页闭合网格，不能作为表格接管正文，也不能过滤边框内的普通分隔线。
        const pageFrameGrids = detectedGrids.filter((grid) =>
          isPdfPageFrameGrid(grid, viewport.width, viewport.height))
        const tableCandidateGrids = detectedGrids.filter((grid) => !pageFrameGrids.includes(grid))
        // 开放代码容器的局部横线会形成单列闭合候选。若先走闭合代码框
        // 识别，就会把代码框收缩到局部横线范围；必须先排除开放容器候选，
        // 再用完整左右边线生成可随译文增长的代码框。
        const nonOpenContainerGrids = filterPdfOpenContainerGrids(tableCandidateGrids, gridLines)
        const closedCodeFrameGrids = selectPdfCodeFrames(
          nonOpenContainerGrids,
          lines,
          styles
        )
        // 开放代码容器没有完整闭合外框，需要单独恢复代码语义，并保留完整容器
        // 区域用于裁掉贯穿页面的长竖线和局部横线。
        // 章节代码容器可能没有闭合上下边，普通网格检测只能看到局部横线。
        // 将开放容器的代码区域并入代码框，并把完整左右边界作为裁剪区域，
        // 既让代码文本获得语义与边框，也避免贯穿页面的长竖线残留到译文。
        const openCodeContainers = detectPdfOpenCodeContainers(
          gridLines,
          lines,
          styles,
          tableCandidateGrids
        )
        // 开放容器中的代码文本块必须携带完整容器边界，而不是仅覆盖代码行的
        // 局部边界；否则译文增长后边框会在最后一个源码行处提前结束。
        const allCodeFrameGrids = [...closedCodeFrameGrids, ...openCodeContainers.codeRegions]
        const tableCandidates = filterPdfCodeFrameGrids(
          nonOpenContainerGrids,
          lines,
          styles
        )
        // 先在原始候选上合并表头、数据区等相邻网格，再统一裁剪表单容器底边。
        // 若提前裁剪，表头候选会失去与正文候选共享的完整纵向范围。
        const mergedGrids = mergeAdjacentPdfTableGrids(
          filterPdfOpenContainerGrids(tableCandidates, gridLines)
        ).map((grid) => extendPdfTableHeaderBands(grid, gridLines, lines))
          .map((grid) => trimPdfFormContainerBottom(grid, gridLines, lines))
        const grids = filterNestedPdfTableGrids(mergedGrids)
        let remainingLines = [...lines]
        const tableBlocks: DocumentTableBlock[] = []
        for (const grid of grids) {
          const parsed = createPdfTableBlock(
            grid,
            remainingLines,
            pageId,
            input.sha256,
            viewport.height,
            viewport.width,
            bodyFontSize,
            styles,
            lineHeights,
            imageRegions,
            rawGridLines,
            contentArea
          )
          if (parsed.table.rows.some((row) => row.cells.some((cell) => cell.blocks.length > 0))) {
            tableBlocks.push(parsed.table)
            tableGridTargets.push({
              table: parsed.table,
              grid,
              rowBands: parsed.rowBands
            })
            remainingLines = parsed.remainingLines
          }
        }
        // 表格和代码框先从原始几何关系提取；剩余普通文本再按栏恢复阅读顺序。
        // 双栏行必须在此阶段拆开，否则共享基线的左右栏文本会始终被视为同一视觉行，
        // 交错内容流随后只能得到左一、右一、左二的错误段落顺序。
        const columnSplitLines = splitPdfTwoColumnLines(
          remainingLines,
          viewport.width,
          allCodeFrameGrids
        )
        const orderedLines = orderPdfLinesForReading(columnSplitLines, viewport.width)
        columnLayout = orderedLines.columnLayout
        // 行高必须在阅读顺序恢复后重新估算。交错内容流中的“下一行”可能是另一栏
        // 的同行文本，提前计算会把左右栏行距错误绑定到同栏续行，导致段落被拆散。
        const orderedLineHeights = inferPdfLineHeights(orderedLines.lines)
        if (orderedLines.uncertain) {
          warnings.push(createDocumentWarning(
            'pdf-reading-order-uncertain',
            'The PDF reading order could not be recovered reliably.',
            { pageId }
          ))
        }
        // 横向断开只影响表格与代码框之外的普通文本；表格列识别仍需保留
        // 同一视觉行内的完整片段关系。拆分后的行在同一基线上会由段落合并
        // 的基线推进约束自然分开，不会把导航控件重新拼成一句话。
        const paragraphs = groupPdfParagraphs(
          splitPdfLinesAtHorizontalGaps(orderedLines.lines),
          viewport.width,
          bodyFontSize,
          styles,
          orderedLineHeights,
          contentArea,
          allCodeFrameGrids
        )
        const formulaParagraphs = new Set(paragraphs.filter((paragraph) =>
          isPdfStandaloneFormulaText(paragraph.items.map((item) => item.str).join(''))))
        const formulaBlocks = paragraphs
          .map((paragraph, readingOrder) => ({ paragraph, readingOrder }))
          .filter(({ paragraph }) => formulaParagraphs.has(paragraph))
          .map(({ paragraph, readingOrder }) =>
            createPdfFormulaBlock(paragraph, pageId, input.sha256, readingOrder))
        if (formulaBlocks.length > 0) {
          warnings.push(createDocumentWarning(
            'formula-unrecognized',
            'A formula was preserved as source text because it could not be recognized reliably.',
            { pageId, blockId: formulaBlocks[0]!.blockId }
          ))
        }
        blocks.push(...tableBlocks, ...createPdfDividerBlocks(
          gridLines,
          grids,
          pageFrameGrids,
          [...allCodeFrameGrids, ...openCodeContainers.clipRegions],
          imageRegions,
          viewport.width,
          viewport.height,
          pageId,
          input.sha256
        ), ...paragraphs.filter((paragraph) => !formulaParagraphs.has(paragraph)).map((paragraph, readingOrder) =>
          createPdfTextBlock(
            paragraph.items,
            pageId,
            input.sha256,
            readingOrder,
            paragraph.bbox,
            viewport.width,
            bodyFontSize,
            styles,
            paragraph.lineHeight,
            contentArea,
            paragraph.codeFrame ? 'code' : 'paragraph',
            paragraph.codeFrameIndex === undefined
              ? undefined
              : allCodeFrameGrids[paragraph.codeFrameIndex]?.bbox
          )), ...formulaBlocks)
        if (hasSignificantPdfTextOverlap(textContent.items, viewport.height)) {
          warnings.push(createDocumentWarning(
            'pdf-overlapping-text',
            'Significantly overlapping text was detected and preserved in its original position.',
            { pageId }
          ))
        }
        if (textContent.items.some(isPdfTextItemRotated)) {
          warnings.push(createDocumentWarning(
            'pdf-rotated-text',
            'Rotated text was detected and preserved in its original orientation.',
            { pageId }
          ))
        }
        // 题注通常比普通正文更可靠地指示图表位置。仅当附近没有已提取的图片或表格时，
        // 才按图注上方、表注下方回退裁切，避免模型式版面检测缺失时图表直接丢失。
        if (options.renderPageRegionToImage) {
          imageRegions.push(...createPdfCaptionFallbackRegions(
            blocks,
            imageRegions,
            viewport.width,
            viewport.height,
            contentArea
          ))
        }
      }
      const isBlankPage = blocks.length === 0 && !hasVisiblePdfPageContent(operatorList, runtime)
      const isLowDensityScanPage = shouldRenderLowDensityPdfPage(
        nativeLines,
        imageRegions,
        viewport.width,
        viewport.height
      )
      if ((blocks.length === 0 && !isBlankPage) || isLowDensityScanPage) {
        const scanned = await createScannedPageImage(
          page,
          pageIndex,
          input.sha256,
          options.renderPageToImage,
          options.registerAssetBytes,
          maxImagePixels
        )
        if (!scanned) {
          warnings.push(createDocumentWarning(
            'image-pixel-limit-reached',
            'A scanned page exceeded the image pixel limit and was skipped.',
            { pageId }
          ))
          continue
        }
        // 低文本密度扫描页可能只有页眉或页码残留在原生文本层中；整页图像
        // 一旦生成，就必须以 OCR 结果作为唯一内容来源，避免重复展示外围文字。
        blocks.length = 0
        blocks.push(scanned.block)
        assets.push(scanned.asset)
        if (scanned.block.renderPending) {
          warnings.push(createDocumentWarning(
            'ocr-required',
            'A scanned page requires local rendering before OCR.',
            { pageId, blockId: scanned.block.blockId }
          ))
        }
      } else if (blocks.length > 0) {
        const regions = imageRegions
        const availableImageSlots = Math.max(0, maxImages - assets.length)
        const acceptedRegions = regions.slice(0, availableImageSlots)
        if (regions.length > acceptedRegions.length) {
          warnings.push(createDocumentWarning('image-limit-reached', 'The PDF image limit was reached; remaining images were skipped.', { pageId }))
        }
        const assetBytesById = new Map<string, Uint8Array>()
        let acceptedImageCount = 0
        for (let regionIndex = 0; regionIndex < acceptedRegions.length; regionIndex += 1) {
          if (options.signal?.aborted) throw createPdfAbortError()
          const region = acceptedRegions[regionIndex]!
          const image = await createEmbeddedImageBlock(
            page,
            pageIndex,
            input.sha256,
            blocks.length + regionIndex,
            region.bbox,
            region.objectId,
            options.renderEmbeddedImageToImage,
            options.renderPageRegionToImage,
            options.registerAssetBytes,
            assetBytesById,
            maxImagePixels
          )
          if (!image) {
            warnings.push(createDocumentWarning(
              'image-pixel-limit-reached',
              'A PDF image exceeded the pixel limit and was skipped.',
              { pageId }
            ))
            continue
          }
          let tableTarget: PdfTableGridTarget | undefined
          let cellIndex: { rowIndex: number; cellIndex: number } | undefined
          for (const target of tableGridTargets) {
            const targetCell = pdfTableCellIndexForRegion(target.grid, region, target.rowBands)
            if (!targetCell) continue
            tableTarget = target
            cellIndex = targetCell
            break
          }
          if (!tableTarget || !cellIndex || !appendPdfTableCellBlock(
            tableTarget.table,
            cellIndex.rowIndex,
            cellIndex.cellIndex,
            image.block
          )) {
            blocks.push(image.block)
          }
          acceptedImageCount += 1
          if (!assets.some((asset) => asset.assetId === image.asset.assetId)) assets.push(image.asset)
        }
        // 只有真正接收了图片资源时才提示后续 OCR；像素或资源预算跳过时
        // 再提示“图片文字会识别”会误导用户。
        if (acceptedImageCount > 0 && warnings.some((warning) =>
          warning.code === 'embedded-image-ocr-required' && warning.pageId === pageId
        ) === false) {
          warnings.push(createDocumentWarning('embedded-image-ocr-required', 'The PDF page contains images whose text will be recognized during OCR.', { pageId }))
        }
      }
      const orderedBlocks = orderPdfPageBlocks(blocks, pageId, input.sha256, columnLayout)
      if (ensurePdfTextContrast(orderedBlocks)) {
        warnings.push(createDocumentWarning('pdf-text-contrast-adjusted',
          'Low-contrast text was darkened for reflow; vector backgrounds may not be preserved.', { pageId }))
      }
      pages.push({
        pageId,
        index: pageIndex,
        width: viewport.width,
        height: viewport.height,
        ...(contentArea ? { contentArea } : {}),
        ...(isBlankPage ? { background: { kind: 'solid' as const, color: '#ffffff' } } : {}),
        blocks: orderedBlocks
      })
      if (options.signal?.aborted) throw createPdfAbortError()
    }
    return {
      schemaVersion: 1,
      documentId: createDocumentModelId(input.sha256),
      source: {
        path: input.path,
        fileName: input.fileName,
        format: 'pdf',
        sha256: input.sha256,
        size: input.bytes.byteLength,
        pageCount: pages.length
      },
      metadata: { direction: 'auto' },
      pages,
      assets,
      warnings
    }
  } finally {
    await document.destroy()
  }
}
