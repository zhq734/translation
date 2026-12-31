import type { DocumentBlock, DocumentTableBlock } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { parseTableRowTranslation } from './targets.ts'
import {
  serializeBlockPath,
  type DocumentBlockPath,
  type TranslationTableCellRange,
  type TranslationTarget
} from './types.ts'

/**
 * 用目标译文替换页面区块树中的对应文本或 OCR 区域，并返回新的区块树。
 * @param blocks 原区块树。
 * @param path 目标路径。
 * @param target 翻译目标。
 * @param translatedText 已恢复空白的译文。
 * @returns 更新后的区块树。
 * @author zhenghq
 */
export function replaceTargetInBlocks(
  blocks: DocumentBlock[],
  path: DocumentBlockPath,
  target: TranslationTarget,
  translatedText: string
): DocumentBlock[] {
  const [head, ...rest] = path
  if (head === undefined) return blocks
  if (typeof head === 'number') {
    const block = blocks[head]
    if (!block) return blocks
    let updated = block
    if (rest.length === 0) {
      if (target.kind === 'text-block' && block.kind === 'text') {
        const participatingRunIds = new Set(target.runIds ?? (target.runId ? [target.runId] : []))
        let translatedRunAssigned = false
        updated = {
          ...block,
          runs: block.runs.map((run) => {
            if (!participatingRunIds.has(run.runId)) return run
            if (!translatedRunAssigned) {
              translatedRunAssigned = true
              return { ...run, text: translatedText }
            }
            return { ...run, text: '' }
          })
        }
      } else if (target.kind === 'ocr-region' && block.kind === 'image' && block.ocrRegions) {
        updated = {
          ...block,
          ocrRegions: block.ocrRegions.map((region) => region.regionId === target.regionId
            ? { ...region, translatedText }
            : region)
        }
      } else if (target.kind === 'table-row' && block.kind === 'table') {
        const translatedCells = parseTableRowTranslation(target, translatedText)
        if (!translatedCells) return blocks
        updated = replaceTableRowTarget(block, target.tableRowIndex ?? -1, target, translatedCells)
      }
    } else if (block.kind === 'table' && typeof rest[0] === 'object') {
      const cellRef = rest[0]
      const row = block.rows[cellRef.row]
      const cell = row?.cells[cellRef.cell]
      if (row && cell) {
        const updatedChildBlocks = replaceTargetInBlocks(
          cell.blocks,
          rest.slice(1),
          target,
          translatedText
        )
        const updatedTable: DocumentTableBlock = {
          ...block,
          rows: block.rows.map((candidateRow, rowIndex) => rowIndex === cellRef.row
            ? {
                ...candidateRow,
                cells: candidateRow.cells.map((candidateCell, cellIndex) => cellIndex === cellRef.cell
                  ? { ...candidateCell, blocks: updatedChildBlocks }
                  : candidateCell)
              }
            : candidateRow)
        }
        updated = updatedTable
      }
    }
    if (updated === block) return blocks
    return blocks.map((candidate, index) => index === head ? updated : candidate)
  }
  return blocks
}

/**
 * 将表格行译文按单元格和文本块映射写回，并保留未参与翻译的子区块。
 * @param table 原表格区块。
 * @param rowIndex 目标行索引。
 * @param target 表格行目标。
 * @param translatedCells 已拆分并与单元格顺序一致的译文。
 * @returns 更新后的表格区块；无法定位行时返回原表格。
 * @author zhenghq
 */
function replaceTableRowTarget(
  table: DocumentTableBlock,
  rowIndex: number,
  target: TranslationTarget,
  translatedCells: string[]
): DocumentTableBlock {
  const row = table.rows[rowIndex]
  if (!row) return table
  const cells = target.cells ?? []
  const translatedByCell = new Map(cells.map((cell, index) => [cell.cellIndex, translatedCells[index] ?? '']))
  return {
    ...table,
    rows: table.rows.map((candidateRow, index) => {
      if (index !== rowIndex) return candidateRow
      return {
        ...candidateRow,
        cells: candidateRow.cells.map((cell, cellIndex) => {
          const translated = translatedByCell.get(cellIndex)
          const cellRange = cells.find((candidate) => candidate.cellIndex === cellIndex)
          if (translated === undefined || !cellRange) return cell
          return { ...cell, blocks: replaceCellBlocks(cell.blocks, cellRange.blocks, translated) }
        })
      }
    })
  }
}

/**
 * 将单个单元格译文写回其首个文本 run，并清空同一单元格内其他参与 run。
 * @param blocks 单元格子区块。
 * @param ranges 参与翻译的文本块路径。
 * @param translated 单元格译文。
 * @returns 更新后的子区块。
 * @author zhenghq
 */
function replaceCellBlocks(
  blocks: DocumentBlock[],
  ranges: TranslationTableCellRange['blocks'],
  translated: string
): DocumentBlock[] {
  const rangeByPath = new Map(ranges.map((range) => [serializeBlockPath(range.blockPath), range]))
  let translatedAssigned = false
  /**
   * 递归写回单元格内文本，同时保持图片、公式和嵌套表格的原有位置。
   * @param candidates 当前子区块。
   * @param path 当前路径。
   * @returns 更新后的子区块。
   * @author zhenghq
   */
  const visit = (candidates: DocumentBlock[], path: DocumentBlockPath): DocumentBlock[] =>
    candidates.map((block, blockIndex) => {
      const blockPath = [...path, blockIndex]
      if (block.kind === 'text') {
        const range = rangeByPath.get(serializeBlockPath(blockPath))
        if (!range) return block
        const runIds = new Set(range.runs.flatMap((run) => run.runIds))
        return {
          ...block,
          runs: block.runs.map((run) => {
            if (!runIds.has(run.runId)) return run
            if (!translatedAssigned) {
              translatedAssigned = true
              return { ...run, text: translated }
            }
            return { ...run, text: '' }
          })
        }
      }
      if (block.kind === 'table') {
        return {
          ...block,
          rows: block.rows.map((row, rowIndex) => ({
            ...row,
            cells: row.cells.map((cell, cellIndex) => ({
              ...cell,
              blocks: visit(cell.blocks, [...blockPath, { row: rowIndex, cell: cellIndex }])
            }))
          }))
        }
      }
      return block
    })
  return visit(blocks, [])
}
