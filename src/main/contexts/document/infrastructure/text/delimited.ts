import type {
  DocumentModel,
  DocumentTableBlock,
  DocumentTableCell,
  DocumentTableRow
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  createDocumentModel,
  createTableCellId,
  createTableRowId,
  createTextBlock,
  decodeDocumentText,
  sanitizeDocumentText,
  type DocumentParseInput
} from '../documentParserShared.ts'

/**
 * 解析 CSV/TSV 表格，支持双引号转义和单元格内换行。
 * @param content 原始分隔文本。
 * @param delimiter 分隔符。
 * @returns 二维单元格文本。
 * @author zhenghq
 */
function parseDelimitedRows(content: string, delimiter: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let index = 0; index < content.length; index += 1) {
    const character = content[index]!
    if (quoted) {
      if (character === '"' && content[index + 1] === '"') {
        cell += '"'
        index += 1
      } else if (character === '"') {
        quoted = false
      } else {
        cell += character
      }
      continue
    }
    if (character === '"') {
      quoted = true
    } else if (character === delimiter) {
      row.push(cell)
      cell = ''
    } else if (character === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (character !== '\r') {
      cell += character
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

/**
 * 解析 CSV/TSV 文档为表格区块。
 * @param input 解析输入。
 * @returns 表格文档模型。
 * @author zhenghq
 */
export function parseDelimitedDocument(input: DocumentParseInput): DocumentModel {
  const content = sanitizeDocumentText(decodeDocumentText(input.bytes))
  const delimiter = input.format === 'csv' && input.fileName.toLowerCase().endsWith('.tsv') ? '\t' : ','
  const rawRows = parseDelimitedRows(content, delimiter)
  const columnCount = Math.max(0, ...rawRows.map((row) => row.length))
  const model = createDocumentModel(input)
  const pageId = model.pages[0]!.pageId
  const tableId = `table-${input.sha256.slice(0, 12)}`
  const rows: DocumentTableRow[] = rawRows.map((row, rowIndex) => ({
    rowId: createTableRowId(tableId, rowIndex),
    cells: Array.from({ length: columnCount }, (_, cellIndex): DocumentTableCell => {
      const cellText = row[cellIndex] ?? ''
      return {
        cellId: createTableCellId(input.sha256, pageId, tableId, rowIndex, cellIndex),
        rowSpan: 1,
        colSpan: 1,
        blocks: cellText.length > 0
          ? [createTextBlock(input, pageId, rowIndex * Math.max(1, columnCount) + cellIndex, cellText)]
          : []
      }
    })
  }))
  const table: DocumentTableBlock = {
    kind: 'table',
    blockId: tableId,
    readingOrder: 0,
    translatable: true,
    rows,
    headerRows: 1
  }
  model.pages[0]!.blocks = [table]
  return model
}
