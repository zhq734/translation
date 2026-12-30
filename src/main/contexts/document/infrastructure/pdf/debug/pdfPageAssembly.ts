/**
 * 调试版 PDF 页面区块排序与文档解析主流程。
 * @author zhenghq
 */

import type { DocumentAsset, DocumentBlock, DocumentModel, DocumentPage, DocumentTableBlock, DocumentWarning } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentBlockId, createDocumentPageId } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import { DOCUMENT_MAX_PAGES, DOCUMENT_MAX_IMAGES, createDocumentModelId, createDocumentWarning, createTableCellId, createTableRowId, createTextRunId } from '../../documentParserShared.ts'
import type { DocumentParseInput } from '../../documentParserShared.ts'
import type { ParsePdfOptions } from './pdfTypes.ts'
import { createPdfCanvasFactory, createPdfAbortError, loadPdfJs } from './pdfRuntime.ts'
import { extractPdfTextColors, applyPdfTextColors } from './pdfColors.ts'
import { hasVisiblePdfPageContent, extractPdfGridLines, mergePdfGridLines, createPdfDividerBlocks, pdfBlocksShareVisualRow, detectPdfTableGrids, isPdfHeaderImageGrid, filterNestedPdfTableGrids, isPdfPageFrameGrid } from './pdfGridExtraction.ts'
import { groupPdfTextItems, inferPdfLineHeights, groupPdfParagraphs } from './pdfTextLayout.ts'
import { inferPdfContentArea, inferPdfBodyFontSize, createPdfTextBlock, createPdfTableBlock, createPdfTableCellBlockId, enrichPdfFontStyles } from './pdfBlocks.ts'
import { createScannedPageImage, extractPdfImageRegions, createEmbeddedImageBlock, resolvePdfImageStacks } from './pdfImages.ts'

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
  fingerprint: string
): DocumentBlock[] {
  const imageStacks = resolvePdfImageStacks(blocks, pageId, fingerprint)
  const ordered = blocks
    .map((block, sourceIndex) => ({ block, sourceIndex }))
    .sort((left, right) => {
      const leftY = left.block.bbox?.y ?? Number.POSITIVE_INFINITY
      const rightY = right.block.bbox?.y ?? Number.POSITIVE_INFINITY
      if (leftY !== rightY) return leftY - rightY
      const leftX = left.block.bbox?.x ?? Number.POSITIVE_INFINITY
      const rightX = right.block.bbox?.x ?? Number.POSITIVE_INFINITY
      if (leftX !== rightX) return leftX - rightX
      return left.sourceIndex - right.sourceIndex
    })

  // 仅将页面顶部的小图片与紧邻文字归为同一视觉行，避免正文双栏或表格被误合并。
  let flowGroupIndex = 0
  const flowGroups = new Map<number, string>()
  for (let index = 0; index < ordered.length; index += 1) {
    const current = ordered[index]!
    const next = ordered[index + 1]
    if (!next || !pdfBlocksShareVisualRow(current.block, next.block)) continue
    // 叠放图片由独立图层容器统一布局，不能同时进入横向 flowGroup。
    if (current.block.kind === 'image' && current.block.stackGroupId ||
      next.block.kind === 'image' && next.block.stackGroupId) continue
    const groupId = `flow-${createDocumentBlockId(fingerprint, pageId, index, 'shape')}-${flowGroupIndex}`
      .replace(/^flow-block-/u, 'flow-')
    flowGroups.set(index, groupId)
    flowGroups.set(index + 1, groupId)
    flowGroupIndex += 1
    index += 1
  }

  return ordered.map(({ block }, readingOrder) => {
    const flowGroupId = flowGroups.get(readingOrder)
    const imageStack = block.kind === 'image' ? imageStacks.get(block) : undefined
    const blockId = createDocumentBlockId(fingerprint, pageId, readingOrder, block.kind)
    if (block.kind === 'text') {
      return {
        ...block,
        blockId,
        readingOrder,
        ...(flowGroupId ? { flowGroupId } : {}),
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
            const cellImageStacks = resolvePdfImageStacks(cell.blocks, cellId, fingerprint)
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
    return {
      ...block,
      blockId,
      readingOrder,
      ...(imageStack
        ? { stackGroupId: imageStack.stackGroupId, stackOrder: imageStack.stackOrder }
        : flowGroupId ? { flowGroupId } : {})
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
    const pageCount = Math.min(document.numPages, DOCUMENT_MAX_PAGES)
    const pages: DocumentPage[] = []
    const assets: DocumentAsset[] = []
    const warnings: DocumentWarning[] = []
    if (document.numPages > DOCUMENT_MAX_PAGES) {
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
      if (hasNativeText) {
        applyPdfTextColors(textContent.items, extractPdfTextColors(operatorList, runtime))
        const styles = enrichPdfFontStyles(page, textContent.items, textContent.styles ?? {})
        const lines = groupPdfTextItems(textContent.items, viewport.height)
        const bodyFontSize = inferPdfBodyFontSize(lines)
        const lineHeights = inferPdfLineHeights(lines)
        contentArea = inferPdfContentArea(lines, viewport.width)
        const gridLines = mergePdfGridLines(extractPdfGridLines(operatorList, runtime, viewport))
        const detectedGrids = detectPdfTableGrids(gridLines).filter((grid) =>
          !isPdfHeaderImageGrid(grid, imageRegions))
        // 页面装饰边框会形成整页闭合网格，不能作为表格接管正文，也不能过滤边框内的普通分隔线。
        const pageFrameGrids = detectedGrids.filter((grid) =>
          isPdfPageFrameGrid(grid, viewport.width, viewport.height))
        const grids = filterNestedPdfTableGrids(
          detectedGrids.filter((grid) => !pageFrameGrids.includes(grid))
        )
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
            contentArea
          )
          if (parsed.table.rows.some((row) => row.cells.some((cell) => cell.blocks.length > 0))) {
            tableBlocks.push(parsed.table)
            remainingLines = parsed.remainingLines
          }
        }
        const paragraphs = groupPdfParagraphs(
          remainingLines,
          viewport.width,
          bodyFontSize,
          styles,
          lineHeights,
          contentArea
        )
        blocks.push(...tableBlocks, ...createPdfDividerBlocks(
          gridLines,
          grids,
          pageFrameGrids,
          viewport.width,
          viewport.height,
          pageId,
          input.sha256
        ), ...paragraphs.map((paragraph, readingOrder) =>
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
            contentArea
          )))
      }
      const isBlankPage = blocks.length === 0 && !hasVisiblePdfPageContent(operatorList, runtime)
      if (blocks.length === 0 && !isBlankPage) {
        const scanned = await createScannedPageImage(
          page,
          pageIndex,
          input.sha256,
          options.renderPageToImage,
          options.registerAssetBytes
        )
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
        const availableImageSlots = Math.max(0, DOCUMENT_MAX_IMAGES - assets.length)
        const acceptedRegions = regions.slice(0, availableImageSlots)
        if (regions.length > acceptedRegions.length) {
          warnings.push(createDocumentWarning('image-limit-reached', 'The PDF image limit was reached; remaining images were skipped.', { pageId }))
        }
        const assetBytesById = new Map<string, Uint8Array>()
        for (let regionIndex = 0; regionIndex < acceptedRegions.length; regionIndex += 1) {
          if (options.signal?.aborted) throw createPdfAbortError()
          const image = await createEmbeddedImageBlock(
            page,
            pageIndex,
            input.sha256,
            blocks.length + regionIndex,
            acceptedRegions[regionIndex]!.bbox,
            acceptedRegions[regionIndex]!.objectId,
            options.renderEmbeddedImageToImage,
            options.renderPageRegionToImage,
            options.registerAssetBytes,
            assetBytesById
          )
          blocks.push(image.block)
          if (!assets.some((asset) => asset.assetId === image.asset.assetId)) assets.push(image.asset)
        }
        if (acceptedRegions.length > 0) {
          warnings.push(createDocumentWarning('embedded-image-ocr-required', 'The PDF page contains images whose text will be recognized during OCR.', { pageId }))
        }
      }
      pages.push({
        pageId,
        index: pageIndex,
        width: viewport.width,
        height: viewport.height,
        ...(contentArea ? { contentArea } : {}),
        ...(isBlankPage ? { background: { kind: 'solid' as const, color: '#ffffff' } } : {}),
        blocks: orderPdfPageBlocks(blocks, pageId, input.sha256)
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
