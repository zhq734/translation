import type {
  DocumentBlock,
  DocumentModel,
  DocumentOcrRegion,
  DocumentTextBlock,
  DocumentTextStyle
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentTaskState } from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type { DocumentLanguagePair } from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import {
  applyDocumentGlossary,
  type DocumentTranslationRequestContext,
  type TranslationUnit
} from '../../../../../shared/contexts/document/domain/documentTranslation.ts'
import { findDocumentTarget, parseDocumentTargetId } from '../../../../../shared/contexts/document/domain/documentTargetLocator.ts'
import { splitText } from '../../../../../shared/contexts/webReader/domain/webBlockSplitter.ts'
import { splitBoundaryWhitespace, throwIfAborted } from './common.ts'
import {
  DOCUMENT_TABLE_CELL_MARKER_PREFIX,
  DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS,
  DOCUMENT_TRANSLATION_REQUEST_CONTEXT_MAX_CHARS,
  serializeBlockPath,
  type DocumentBlockPath,
  type DocumentPipelineDeps,
  type TranslationRunRange,
  type TranslationTableCellRange,
  type TranslationTarget
} from './types.ts'

/**
 * 将文本块中的连续可翻译 run 聚合为大段，受保护 run 作为边界保留原位置。
 * @param block 待聚合的文本区块。
 * @returns 按原文顺序排列的连续 run 区间。
 * @author zhenghq
 */
function collectTextRunRanges(block: DocumentTextBlock): TranslationRunRange[] {
  const ranges: TranslationRunRange[] = []
  let current: TranslationRunRange | undefined
  for (const run of block.runs) {
    if (run.protected || !run.text.trim()) {
      if (current) ranges.push(current)
      current = undefined
      continue
    }
    // 样式变化会改变字号、颜色或粗细；合并翻译会让译文全部继承首 run，必须在此切段。
    if (current && !sameDocumentTextStyle(current.style, run.style)) {
      ranges.push(current)
      current = undefined
    }
    if (!current) {
      current = {
        runId: run.runId,
        runIds: [],
        text: '',
        ...(run.style ? { style: { ...run.style } } : {})
      }
    }
    current.runIds.push(run.runId)
    current.text += run.text
  }
  if (current) ranges.push(current)
  return ranges
}

/**
 * 比较两个文本 run 的有效样式是否一致；缺失字段与显式默认值视为不同，以保留原始排版意图。
 * @param left 前一个 run 样式。
 * @param right 后一个 run 样式。
 * @returns 样式是否可直接合并翻译。
 * @author zhenghq
 */
function sameDocumentTextStyle(
  left: DocumentTextStyle | undefined,
  right: DocumentTextStyle | undefined
): boolean {
  if (!left || !right) return left === right
  const keys: Array<keyof DocumentTextStyle> = [
    'fontFamily',
    'fontSize',
    'fontWeight',
    'color',
    'backgroundColor',
    'italic',
    'underline',
    'strikethrough',
    'letterSpacing',
    'lineHeight'
  ]
  return keys.every((key) => left[key] === right[key])
}

/**
 * 判断两个连续 run 是否需要保留空白边界，避免翻译前把单词直接粘连。
 * @param previousText 前一个 run 的末尾文本。
 * @param nextText 后一个 run 的开头文本。
 * @returns 是否应插入一个空格。
 * @author zhenghq
 */
function needsRunSeparator(previousText: string, nextText: string): boolean {
  if (!previousText || !nextText) return false
  if (/\s$/u.test(previousText) || /^\s/u.test(nextText)) return false
  return /[A-Za-z0-9]$/u.test(previousText) && /^[A-Za-z0-9]/u.test(nextText)
}

/**
 * 收集表格单元格内所有文本 run，并把同一文本块内的连续 run 聚合成大段。
 * @param blocks 单元格子区块。
 * @param path 当前子区块路径。
 * @returns 按阅读顺序排列的文本区块路径与 run 区间。
 * @author zhenghq
 */
function collectCellTextRanges(
  blocks: DocumentBlock[],
  path: DocumentBlockPath = []
): Array<{ blockPath: DocumentBlockPath; runs: TranslationRunRange[] }> {
  const output: Array<{ blockPath: DocumentBlockPath; runs: TranslationRunRange[] }> = []
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!
    const blockPath = [...path, blockIndex]
    if (block.kind === 'text' && block.translatable) {
      const runs = collectTextRunRanges(block)
      if (runs.length > 0) output.push({ blockPath, runs })
      continue
    }
    if (block.kind === 'table') {
      for (let rowIndex = 0; rowIndex < block.rows.length; rowIndex += 1) {
        for (let cellIndex = 0; cellIndex < block.rows[rowIndex]!.cells.length; cellIndex += 1) {
          output.push(...collectCellTextRanges(
            block.rows[rowIndex]!.cells[cellIndex]!.blocks,
            [...blockPath, { row: rowIndex, cell: cellIndex }]
          ))
        }
      }
    }
  }
  return output
}

/**
 * 递归收集表格单元格内图片区块中已识别成功的 OCR 区域。
 * 表格单元格里的图片可能又嵌套在子表格中，因此需要与文本收集一样递归遍历整棵子区块树。
 * @param blocks 单元格子区块。
 * @param path 当前子区块路径。
 * @returns 按阅读顺序排列的 OCR 区域及其所属图片区块路径。
 * @author zhenghq
 */
function collectCellOcrRegions(
  blocks: DocumentBlock[],
  path: DocumentBlockPath = []
): Array<{ blockPath: DocumentBlockPath; region: DocumentOcrRegion }> {
  const output: Array<{ blockPath: DocumentBlockPath; region: DocumentOcrRegion }> = []
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!
    const blockPath = [...path, blockIndex]
    if (block.kind === 'image' && block.ocrRegions) {
      for (const region of block.ocrRegions) {
        if (region.status !== 'recognized' || !region.text.trim()) continue
        output.push({ blockPath, region })
      }
      continue
    }
    if (block.kind === 'table') {
      for (let rowIndex = 0; rowIndex < block.rows.length; rowIndex += 1) {
        for (let cellIndex = 0; cellIndex < block.rows[rowIndex]!.cells.length; cellIndex += 1) {
          output.push(...collectCellOcrRegions(
            block.rows[rowIndex]!.cells[cellIndex]!.blocks,
            [...blockPath, { row: rowIndex, cell: cellIndex }]
          ))
        }
      }
    }
  }
  return output
}

/**
 * 将单元格内的多个文本块拼接为翻译原文，并在块边界补充必要空白。
 * @param blocks 单元格内文本块及 run 区间。
 * @param visualLinesOnly 是否只包含 PDF 视觉行；为 true 时使用空格避免把排版断行带入译文。
 * @returns 单元格待翻译原文。
 * @author zhenghq
 */
function joinCellTextRanges(
  blocks: Array<{ blockPath: DocumentBlockPath; runs: TranslationRunRange[] }>,
  visualLinesOnly = false
): string {
  let output = ''
  for (const block of blocks) {
    // PDF 的独立文本块只是视觉行，不能把版面断行当成语义段落；其他格式仍保留真实换行。
    if (output && block.runs.length > 0) output += visualLinesOnly ? ' ' : '\n'
    for (const run of block.runs) {
      if (needsRunSeparator(output, run.text)) output += ' '
      output += run.text
    }
  }
  return output
}

/**
 * 构造表格行内单元格之间的稳定分隔标记。
 * @param index 单元格在行内的顺序。
 * @returns 可被翻译服务原样保留的标记。
 * @author zhenghq
 */
function tableCellMarker(index: number): string {
  return `\n[[[${DOCUMENT_TABLE_CELL_MARKER_PREFIX}-${index}]]]\n`
}

/**
 * 把表格行的单元格拼接为一个待翻译大块。
 * @param cells 当前行的单元格。
 * @returns 带内部单元格标记的原文。
 * @author zhenghq
 */
function joinTableRowCells(cells: TranslationTableCellRange[]): string {
  return cells.map((cell, index) =>
    `${index === 0 ? '' : tableCellMarker(index - 1)}${cell.text}`).join('')
}

/**
 * 按内部单元格标记拆回表格行译文；标记缺失或顺序错误时返回 null。
 * @param target 表格行目标。
 * @param translated 模型返回的整行译文。
 * @returns 与单元格一一对应的译文；无法可靠拆分时返回 null。
 * @author zhenghq
 */
export function parseTableRowTranslation(target: TranslationTarget, translated: string): string[] | null {
  const cells = target.cells ?? []
  if (cells.length === 0) return null
  if (cells.length === 1) return [translated.trim()]
  const pattern = new RegExp(`\\[\\[\\[\\s*${DOCUMENT_TABLE_CELL_MARKER_PREFIX}-(\\d+)\\s*\\]\\]\\]`, 'gu')
  const markers: Array<{ index: number; start: number; end: number }> = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(translated)) !== null) {
    markers.push({ index: Number(match[1]), start: match.index, end: match.index + match[0].length })
  }
  if (markers.length !== cells.length - 1) return null
  for (let index = 0; index < markers.length; index += 1) {
    if (markers[index]!.index !== index) return null
  }
  const parts: string[] = []
  let lastIndex = 0
  for (const marker of markers) {
    parts.push(translated.slice(lastIndex, marker.start).trim())
    lastIndex = marker.end
  }
  parts.push(translated.slice(lastIndex).trim())
  return parts.every((part) => part.length > 0) ? parts : null
}

/**
 * 判断完整表格行译文是否仍保留足够的单元格分隔标记。
 * @param target 待校验的翻译目标。
 * @param translated 模型返回的完整行译文。
 * @returns 单单元格或可可靠拆分的多单元格行返回 true。
 * @author zhenghq
 */
export function isTableRowTranslationValid(target: TranslationTarget, translated: string): boolean {
  if (target.kind !== 'table-row' || (target.cells?.length ?? 0) <= 1) return true
  return parseTableRowTranslation(target, translated) !== null
}

/**
 * 将逐单元格译文按协议标记重新拼接为表格行译文。
 * @param target 表格行目标。
 * @param translatedCells 与目标单元格顺序一致的译文。
 * @returns 可被现有表格行写回逻辑拆分的译文。
 * @author zhenghq
 */
export function composeTableRowTranslation(
  target: TranslationTarget,
  translatedCells: string[]
): string {
  const cells = target.cells ?? []
  return cells.map((_cell, index) =>
    `${index === 0 ? '' : tableCellMarker(index - 1)}${translatedCells[index] ?? ''}`).join('')
}

/**
 * 在整行翻译无法可靠拆分时逐单元格请求翻译，作为表格行的确定性回退。
 * @param target 表格行目标。
 * @param signal 当前取消信号。
 * @param deps 流水线依赖。
 * @returns 重组后的表格行译文；任一单元格翻译为空时返回 null。
 * @author zhenghq
 */
export async function translateTableRowCells(
  target: TranslationTarget,
  signal: AbortSignal,
  deps: DocumentPipelineDeps,
  languagePair: DocumentLanguagePair,
  contextFactory?: (text: string) => DocumentTranslationRequestContext
): Promise<string | null> {
  const cells = target.cells ?? []
  if (cells.length === 0) return null
  const translatedCells: string[] = []
  for (const cell of cells) {
    throwIfAborted(signal)
    const parts = splitText(cell.text.trim(), DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS)
    const translatedParts: string[] = []
    for (const part of parts) {
      const translated = await deps.translate(
        part,
        signal,
        languagePair,
        undefined,
        contextFactory?.(part)
      )
      throwIfAborted(signal)
      if (!translated.trim()) return null
      translatedParts.push(translated.trim())
    }
    translatedCells.push(translatedParts.join(''))
  }
  return composeTableRowTranslation(target, translatedCells)
}

/**
 * 递归收集页面区块中的文本 run、OCR 区域与表格单元格文本目标。
 * @param blocks 待遍历区块。
 * @param pageIndex 页面索引。
 * @param path 当前区块路径。
 * @param targets 目标收集数组。
 * @param visualLinesOnly 是否把表格单元格内的文本块视为 PDF 视觉行。
 * @returns 无返回值。
 * @author zhenghq
 */
function collectBlockTargets(
  blocks: DocumentBlock[],
  pageIndex: number,
  path: DocumentBlockPath,
  targets: TranslationTarget[],
  visualLinesOnly = false
): void {
  for (let blockIndex = 0; blockIndex < blocks.length; blockIndex += 1) {
    const block = blocks[blockIndex]!
    const blockPath = [...path, blockIndex]
    if (block.kind === 'text' && block.translatable) {
      const ranges = collectTextRunRanges(block)
      for (const range of ranges) {
        const whitespace = splitBoundaryWhitespace(range.text)
        targets.push({
          targetId: `${pageIndex}:${serializeBlockPath(blockPath)}:text:${range.runId}`,
          kind: 'text-block',
          pageIndex,
          path: blockPath,
          runId: range.runId,
          ...(range.runIds.length > 1 ? { runIds: range.runIds } : {}),
          ...(range.style ? { runStyle: range.style } : {}),
          text: range.text,
          leadingWhitespace: whitespace.leading,
          trailingWhitespace: whitespace.trailing
        })
      }
      continue
    }
    if (block.kind === 'image' && block.ocrRegions) {
      for (const region of block.ocrRegions) {
        if (region.status !== 'recognized' || !region.text.trim()) continue
        const whitespace = splitBoundaryWhitespace(region.text)
        targets.push({
          targetId: `${pageIndex}:${serializeBlockPath(blockPath)}:ocr:${region.regionId}`,
          kind: 'ocr-region',
          pageIndex,
          path: blockPath,
          regionId: region.regionId,
          text: region.text,
          leadingWhitespace: whitespace.leading,
          trailingWhitespace: whitespace.trailing
        })
      }
      continue
    }
    if (block.kind === 'table') {
      for (let rowIndex = 0; rowIndex < block.rows.length; rowIndex += 1) {
        const row = block.rows[rowIndex]!
        const cells: TranslationTableCellRange[] = []
        for (let cellIndex = 0; cellIndex < row.cells.length; cellIndex += 1) {
          const cell = row.cells[cellIndex]!
          const cellPath = [...blockPath, { row: rowIndex, cell: cellIndex }]
          const cellBlocks = collectCellTextRanges(cell.blocks)
          const text = joinCellTextRanges(cellBlocks, visualLinesOnly)
          if (!text.trim()) continue
          cells.push({
            cellIndex,
            blockPath: cellPath,
            blocks: cellBlocks,
            text
          })
        }
        // 单元格内的图片 OCR 区域无法通过整行文本拆分回写，必须作为独立的 ocr-region
        // 目标参与翻译，path 定位到单元格内的图片区块。
        for (let cellIndex = 0; cellIndex < row.cells.length; cellIndex += 1) {
          const cell = row.cells[cellIndex]!
          const cellPath = [...blockPath, { row: rowIndex, cell: cellIndex }]
          for (const ocr of collectCellOcrRegions(cell.blocks)) {
            const regionPath = [...cellPath, ...ocr.blockPath]
            const whitespace = splitBoundaryWhitespace(ocr.region.text)
            targets.push({
              targetId: `${pageIndex}:${serializeBlockPath(regionPath)}:ocr:${ocr.region.regionId}`,
              kind: 'ocr-region',
              pageIndex,
              path: regionPath,
              regionId: ocr.region.regionId,
              text: ocr.region.text,
              leadingWhitespace: whitespace.leading,
              trailingWhitespace: whitespace.trailing
            })
          }
        }
        if (cells.length > 0) {
          const text = joinTableRowCells(cells)
          const whitespace = splitBoundaryWhitespace(text)
          targets.push({
            targetId: `${pageIndex}:${serializeBlockPath(blockPath)}:row:${row.rowId}`,
            kind: 'table-row',
            pageIndex,
            path: blockPath,
            cells,
            tableRowIndex: rowIndex,
            text,
            // PDF 表格行的列结构由逐行标记承载；跨行合并会放大模型吞标记后的错位风险。
            ...(visualLinesOnly ? { isolateBatch: true } : {}),
            leadingWhitespace: whitespace.leading,
            trailingWhitespace: whitespace.trailing
          })
        }
      }
    }
  }
}

/**
 * 收集文档中的全部可翻译目标。
 * @param model 文档模型。
 * @returns 按阅读顺序排列的翻译目标。
 * @author zhenghq
 */
export function collectTranslationTargets(model: DocumentModel): TranslationTarget[] {
  const targets: TranslationTarget[] = []
  const visualLinesOnly = model.source.format === 'pdf'
  for (let pageIndex = 0; pageIndex < model.pages.length; pageIndex += 1) {
    collectBlockTargets(model.pages[pageIndex]!.blocks, pageIndex, [], targets, visualLinesOnly)
  }
  return targets
}

/**
 * 将完成报告中的精确文本目标转换为可单独请求和写回的翻译目标。
 * 表格整行目标仍按行翻译；这里按正文相同的连续 run 规则补齐精确目标，
 * 确保点击被拆分文本中的任意 run 时都能请求完整语义片段。
 * @param source 已完成解析的源文档。
 * @param targetId 完成报告中的稳定目标标识。
 * @returns 精确文本目标；非文本目标或无法定位时返回 null。
 * @author zhenghq
 */
export function createPreciseTextTarget(source: DocumentModel, targetId: string): TranslationTarget | null {
  const parsed = parseDocumentTargetId(targetId)
  if (!parsed || parsed.kind !== 'text') return null
  const located = findDocumentTarget(source, targetId)
  if (!located || located.kind !== 'text' || located.block.kind !== 'text') return null
  const block = located.block as DocumentTextBlock
  const runIndex = block.runs.findIndex((run) => run.runId === located.runId)
  if (runIndex < 0) return null
  const selectedRun = block.runs[runIndex]!
  if (selectedRun.protected === true || !selectedRun.text.trim()) return null
  // 点击位置可能只覆盖 PDF 拆出的单个字符（例如“4”与“⻚”分属不同 run）。
  // 必须复用正文聚合规则，向两侧扩展到目标所在的完整连续同样式区间。
  const range = collectTextRunRanges(block).find((candidate) =>
    candidate.runIds.includes(selectedRun.runId))
  if (!range) return null
  const whitespace = splitBoundaryWhitespace(range.text)
  return {
    targetId,
    kind: 'text-block',
    pageIndex: parsed.pageIndex,
    path: parsed.blockPath,
    runId: range.runId,
    ...(range.runIds.length > 1 ? { runIds: range.runIds } : {}),
    ...(range.style ? { runStyle: { ...range.style } } : {}),
    text: range.text,
    leadingWhitespace: whitespace.leading,
    trailingWhitespace: whitespace.trailing
  }
}

/**
 * 截取相邻目标摘要，避免上下文无限增长或把整份文档发送给提供方。
 * @param text 相邻目标原文。
 * @returns 最长 240 字符的单行摘要。
 * @author zhenghq
 */
function summarizeDocumentRequestContext(text: string): string {
  const normalized = text.trim().replace(/\s+/gu, ' ')
  return normalized.length <= DOCUMENT_TRANSLATION_REQUEST_CONTEXT_MAX_CHARS
    ? normalized
    : `${normalized.slice(0, DOCUMENT_TRANSLATION_REQUEST_CONTEXT_MAX_CHARS - 1)}…`
}

/**
 * 为每个目标生成受限的前后文摘要，供翻译提供方理解相邻语义。
 * @param targets 按阅读顺序排列的翻译目标。
 * @returns 以稳定目标标识为键的上下文摘要。
 * @author zhenghq
 */
export function buildTargetContextSummaries(targets: readonly TranslationTarget[]): Map<string, string> {
  const summaries = new Map<string, string>()
  for (let index = 0; index < targets.length; index += 1) {
    const parts: string[] = []
    const previous = targets[index - 1]
    const next = targets[index + 1]
    if (previous) parts.push(`上一段：${summarizeDocumentRequestContext(previous.text)}`)
    if (next) parts.push(`下一段：${summarizeDocumentRequestContext(next.text)}`)
    if (parts.length > 0) summaries.set(targets[index]!.targetId, parts.join('\n'))
  }
  return summaries
}

/**
 * 构造单个翻译请求的受控上下文；术语表只发送当前请求命中的条目。
 * @param text 当前请求文本。
 * @param languagePair 本任务冻结的实际语言方向。
 * @param deps 流水线依赖。
 * @param state 当前任务状态，用于携带任务身份。
 * @param contextSummary 可选的相邻目标摘要。
 * @returns 可传给翻译提供方的受控上下文。
 * @author zhenghq
 */
export function createDocumentTranslationRequestContext(
  text: string,
  languagePair: DocumentLanguagePair,
  deps: DocumentPipelineDeps,
  state: DocumentTaskState,
  contextSummary?: string
): DocumentTranslationRequestContext {
  const glossary = deps.glossary
  const unit: TranslationUnit = {
    unitId: 'document-request',
    pageId: 'document-request',
    blockId: 'document-request',
    text,
    protectedSpans: [],
    context: {},
    kind: 'paragraph'
  }
  const glossaryApplication = glossary
    ? applyDocumentGlossary(unit, glossary, languagePair)
    : undefined
  return {
    jobId: state.jobId,
    generation: state.generation,
    glossaryVersion: glossaryApplication?.glossaryVersion ?? 'none',
    glossaryContext: glossaryApplication?.context ?? '',
    ...(contextSummary
      ? { contextSummary: contextSummary.slice(0, DOCUMENT_TRANSLATION_REQUEST_CONTEXT_MAX_CHARS) }
      : {})
  }
}

/**
 * 统计流水线解析阶段已知的文本翻译单元；OCR 单元在识别完成后另行追加。
 * @param model 文档模型。
 * @returns 文本 run 与表格文本 run 的总数。
 * @author zhenghq
 */
export function countPipelineUnits(model: DocumentModel): { textRuns: number } {
  return {
    textRuns: collectTranslationTargets(model).filter((target) =>
      target.kind === 'text-block' || target.kind === 'table-row').length
  }
}
