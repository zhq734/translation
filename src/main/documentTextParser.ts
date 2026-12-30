/**
 * 文本文档解析旧路径兼容入口。
 * 实际实现位于 contexts/document/infrastructure/text 下，按职责拆分。
 * @author zhenghq
 */
export { parseTextDocument } from './contexts/document/infrastructure/text/parseText.ts'
export {
  getMarkdownProtectedRuns,
  parseMarkdownDocument
} from './contexts/document/infrastructure/text/markdown.ts'
export { parseDelimitedDocument } from './contexts/document/infrastructure/text/delimited.ts'
export { parseSubtitleDocument } from './contexts/document/infrastructure/text/subtitle.ts'
export {
  parseHtmlDocument,
  type HtmlDocumentImage,
  type HtmlDocumentParseOptions
} from './contexts/document/infrastructure/text/htmlDocument.ts'
export {
  sanitizeDocumentCss,
  sanitizeHtmlPreview
} from './contexts/document/infrastructure/text/htmlSanitize.ts'
