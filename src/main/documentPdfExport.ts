/**
 * PDF 导出旧路径兼容入口。
 * 实际实现位于 contexts/document/infrastructure/pdf-export 下，按职责拆分。
 * @author zhenghq
 */
export {
  DocumentPdfExportError,
  type DocumentPdfExportDependencies,
  type DocumentPdfExportErrorCode,
  type DocumentPdfExportOptions,
  type DocumentPdfExportResult
} from './contexts/document/infrastructure/pdf-export/types.ts'
export { exportDocumentToPdf } from './contexts/document/infrastructure/pdf-export/exportDocumentToPdf.ts'
