import type {
  DocumentBlock,
  DocumentModel,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  createDocumentModel,
  createDocumentWarning,
  createTextBlock,
  decodeDocumentText,
  limitDocumentBlocks,
  splitTextParagraphs,
  type DocumentParseInput
} from '../documentParserShared.ts'

/**
 * 创建文本类文档模型并写入单页区块。
 * @param input 解析输入。
 * @param blocks 页面区块。
 * @param options 可选标题。
 * @returns 文本类文档模型。
 * @author zhenghq
 */
export function finishTextDocument(
  input: DocumentParseInput,
  blocks: DocumentBlock[],
  options: { title?: string } = {}
): DocumentModel {
  const model = createDocumentModel(input, options)
  model.pages[0]!.blocks = limitDocumentBlocks(blocks, model.warnings)
  return model
}

/**
 * 构造 JSON 中的可翻译字符串区块。
 * JSON 键名和结构不进入文本区块，避免翻译服务改写键名。
 * @param value 当前 JSON 值。
 * @param path 当前值路径，仅用于稳定顺序。
 * @returns 可翻译字符串路径与内容。
 * @author zhenghq
 */
function collectJsonStrings(value: unknown, path: string[] = []): Array<{ path: string[]; text: string }> {
  if (typeof value === 'string') return [{ path, text: value }]
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => collectJsonStrings(item, [...path, String(index)]))
  }
  if (value && typeof value === 'object') {
    return Object.entries(value as Record<string, unknown>)
      .flatMap(([key, child]) => collectJsonStrings(child, [...path, key]))
  }
  return []
}

/**
 * 解析 JSON 文档，仅把字符串值转换为可翻译文本块。
 * @param input 解析输入。
 * @returns JSON 文档模型。
 * @author zhenghq
 */
function parseJsonDocument(input: DocumentParseInput): DocumentModel {
  const content = decodeDocumentText(input.bytes)
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    const model = createDocumentModel(input)
    model.warnings.push(createDocumentWarning('invalid-json', 'The JSON content could not be parsed and was treated as plain text.'))
    model.pages[0]!.blocks = splitTextParagraphs(content).map((paragraph, index) =>
      createTextBlock(input, model.pages[0]!.pageId, index, paragraph))
    return model
  }
  const model = createDocumentModel(input)
  const blocks = collectJsonStrings(parsed).map((entry, index) =>
    createTextBlock(input, model.pages[0]!.pageId, index, entry.text))
  return finishTextDocument(input, blocks)
}

/**
 * 解析 TXT 文档并保留段落边界。
 * @param input 解析输入。
 * @returns TXT 文档模型。
 * @author zhenghq
 */
export function parseTextDocument(input: DocumentParseInput): DocumentModel {
  if (input.format === 'json') return parseJsonDocument(input)
  const content = decodeDocumentText(input.bytes)
  const blocks = splitTextParagraphs(content).map((paragraph, index) =>
    createTextBlock(input, createDocumentModel(input).pages[0]!.pageId, index, paragraph))
  return finishTextDocument(input, blocks)
}
