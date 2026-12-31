/**
 * 调试版 PDF 解析入口：类型与主流程的对外聚合导出。
 * @author zhenghq
 */

export type { ParsePdfOptions, PdfObjectStore, PdfPage } from './contexts/document/infrastructure/pdf/debug/pdfTypes.ts'
export type { PdfCanvasEntry } from './contexts/document/infrastructure/pdf/debug/pdfRuntime.ts'
export { parsePdfDocument } from './contexts/document/infrastructure/pdf/debug/pdfPageAssembly.ts'
