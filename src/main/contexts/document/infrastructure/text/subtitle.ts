import type {
  DocumentBlock,
  DocumentModel
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  createDocumentModel,
  createDocumentWarning,
  createTextBlock,
  decodeDocumentText,
  sanitizeDocumentText,
  type DocumentParseInput
} from '../documentParserShared.ts'
import { finishTextDocument } from './parseText.ts'

/**
 * 解析 SRT/VTT 字幕，时间轴和序号保存在文本块元数据中。
 * @param input 解析输入。
 * @returns 字幕文档模型。
 * @author zhenghq
 */
export function parseSubtitleDocument(input: DocumentParseInput): DocumentModel {
  const content = sanitizeDocumentText(decodeDocumentText(input.bytes))
  const model = createDocumentModel(input)
  const pageId = model.pages[0]!.pageId
  const blocks: DocumentBlock[] = []
  const lines = content.split('\n')
  let index = 0
  let sequence = 0
  while (index < lines.length) {
    const line = lines[index]!.trim()
    if (!line || line.toUpperCase() === 'WEBVTT') {
      index += 1
      continue
    }
    let sequenceValue: number | undefined
    if (/^\d+$/u.test(line)) {
      sequenceValue = Number(line)
      index += 1
    }
    const timing = lines[index]?.trim() ?? ''
    if (!/^\d{1,2}:\d{2}:\d{2}[.,]\d{3}\s+-->\s+\d{1,2}:\d{2}:\d{2}[.,]\d{3}/u.test(timing)) {
      index += 1
      continue
    }
    index += 1
    const subtitleLines: string[] = []
    while (index < lines.length && lines[index]!.trim().length > 0) {
      subtitleLines.push(lines[index]!)
      index += 1
    }
    if (subtitleLines.length === 0) continue
    const block = createTextBlock(
      input,
      pageId,
      blocks.length,
      subtitleLines.join('\n'),
      'caption',
      {
        timing,
        ...(sequenceValue === undefined ? {} : { sequence: sequenceValue })
      }
    )
    blocks.push(block)
    sequence += 1
  }
  if (blocks.length === 0) {
    model.warnings.push(createDocumentWarning('invalid-subtitle', 'No valid subtitle timeline was found.'))
  }
  return finishTextDocument(input, blocks)
}
