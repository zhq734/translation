import type { PDFImage } from 'pdf-lib'
import type { DocumentModel, DocumentWarning } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  DocumentPdfExportError,
  createExportAbortError,
  isExportAbortError,
  type DocumentPdfExportDependencies,
  type DocumentPdfExportOptions,
  type DocumentPdfExportResult,
  type DrawContext
} from './types.ts'
import { PDFDocument, initializePdfExportRuntime } from './runtime.ts'
import { resolveFonts } from './fonts.ts'
import { createComposedPage } from './pageComposer.ts'
import { appendSourcePdfOcrTextLayers } from './ocr.ts'
import { drawPageBlocks } from './blocks.ts'

/**
 * 将统一文档模型导出为 PDF。
 * @param model 翻译后的文档模型。
 * @param dependencies 字体与资源读取依赖。
 * @returns PDF 字节与可降级告警。
 * @author zhenghq
 */
export async function exportDocumentToPdf(
  model: DocumentModel,
  dependencies: DocumentPdfExportDependencies,
  options: DocumentPdfExportOptions = {}
): Promise<DocumentPdfExportResult> {
  if (options.signal?.aborted) throw createExportAbortError()
  if (!model || !Array.isArray(model.pages) || model.pages.length === 0) {
    throw new DocumentPdfExportError('invalid-document', 'Document has no pages')
  }
  try {
    await initializePdfExportRuntime()
    const sourcePdfBytes = dependencies.sourcePdfBytes
    const document = sourcePdfBytes
      ? await PDFDocument.load(sourcePdfBytes, { updateMetadata: false })
      : await PDFDocument.create()
    if (!sourcePdfBytes) {
      document.setTitle(model.metadata.title ?? model.source.fileName)
      if (model.metadata.author) document.setAuthor(model.metadata.author)
    }
    const fonts = await resolveFonts(document, model, dependencies)
    const images = new Map<string, PDFImage | null>()
    const warnings: DocumentWarning[] = []
    const totalPages = model.pages.length
    if (sourcePdfBytes) {
      const sourcePageCount = document.getPageCount()
      if (sourcePageCount !== model.pages.length) {
        warnings.push({
          code: 'ocr-source-page-count-mismatch',
          severity: 'warning',
          message: 'The source PDF page count differs from the OCR model; original pages were preserved.'
        })
      }
      const pagesByIndex = new Map(model.pages.map((page) => [page.index, page]))
      let writtenOcrTextCount = 0
      for (let pageIndex = 0; pageIndex < sourcePageCount; pageIndex += 1) {
        if (options.signal?.aborted) throw createExportAbortError()
        const pageModel = pagesByIndex.get(pageIndex)
        if (!pageModel) continue
      const page = document.getPage(pageIndex)
      writtenOcrTextCount += appendSourcePdfOcrTextLayers(document, pageModel, {
          page,
          regular: fonts.regular,
          bold: fonts.bold,
          italic: fonts.italic,
          boldItalic: fonts.boldItalic,
          images,
          assetBytes: new Map(),
          maskImages: new Map(),
          warnings
        })
      }
      if (writtenOcrTextCount === 0) {
        warnings.push({
          code: 'ocr-source-text-layer-empty',
          severity: 'warning',
          message: 'No OCR text was available to write into the source PDF text layer.'
        })
      }
      if (options.signal?.aborted) throw createExportAbortError()
      const bytes = await document.save()
      if (options.signal?.aborted) throw createExportAbortError()
      options.onProgress?.({ completedPages: totalPages, totalPages })
      return { bytes, warnings }
    }
    for (let pageIndex = 0; pageIndex < model.pages.length; pageIndex += 1) {
      if (options.signal?.aborted) throw createExportAbortError()
      const pageModel = model.pages[pageIndex]!
      const page = createComposedPage(document, pageModel)
      const context: DrawContext = {
        page,
        regular: fonts.regular,
        bold: fonts.bold,
        italic: fonts.italic,
        boldItalic: fonts.boldItalic,
        images,
        assetBytes: new Map(),
        maskImages: new Map(),
        warnings
      }
      await drawPageBlocks(context, pageModel, dependencies, document, options.includeOcrTextLayer)
      if (options.signal?.aborted) throw createExportAbortError()
      options.onProgress?.({ completedPages: pageIndex + 1, totalPages })
    }
    if (options.signal?.aborted) throw createExportAbortError()
    const bytes = await document.save()
    if (options.signal?.aborted) throw createExportAbortError()
    return { bytes, warnings }
  } catch (error) {
    if (isExportAbortError(error)) throw error
    if (error instanceof DocumentPdfExportError) throw error
    throw new DocumentPdfExportError('export-failed', 'PDF export failed')
  }
}
