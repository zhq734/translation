/**
 * PDF 解析入口：类型与主流程的对外聚合导出。
 * @author zhenghq
 */

export type { ParsePdfOptions, PdfObjectStore, PdfPage } from './contexts/document/infrastructure/pdf/pdfTypes.ts'
export type { PdfCanvasEntry } from './contexts/document/infrastructure/pdf/pdfRuntime.ts'
export { extractPdfImageRegions } from './contexts/document/infrastructure/pdf/pdfImages.ts'
export { parsePdfDocument } from './contexts/document/infrastructure/pdf/pdfPageAssembly.ts'
