import {
  completeDocumentTask,
  completeDocumentTaskPhase,
  markDocumentTaskPartial,
  moveDocumentTaskToPhase,
  requestDocumentTaskCancellation,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type {
  DocumentBlock,
  DocumentModel,
  DocumentTableBlock
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentLanguagePair } from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import {
  collectRetryableDocumentTargetIds,
  evaluateDocumentCompletion,
  isLikelyUntranslatedTranslation,
  type DocumentCompletionReport,
  type DocumentCompletionTarget
} from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import { emitProgress, restoreTargetWhitespace } from './common.ts'
import {
  collectTranslationTargets,
  composeTableRowTranslation,
  isTableRowTranslationValid,
  parseTableRowTranslation
} from './targets.ts'
import {
  DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT,
  type DocumentBatchSegment,
  type DocumentBlockPath,
  type DocumentPipelineDeps,
  type DocumentPipelineResult,
  type SegmentApplicationResult,
  type TargetTranslationState,
  type TranslationTableCellRange,
  type TranslationTarget
} from './types.ts'

/**
 * 构造取消终态结果，并保留取消前已经完成的源模型与译文页面。
 * @param source 已完成解析和 OCR 的源文档。
 * @param translation 取消前已经合成的译文文档。
 * @param state 当前任务状态。
 * @param deps 流水线依赖。
 * @returns 可直接返回给任务服务的取消结果。
 * @author zhenghq
 */
export function createCancelledResult(
  source: DocumentModel,
  translation: DocumentModel,
  state: DocumentTaskState,
  deps: DocumentPipelineDeps,
  languageResolution: Pick<DocumentPipelineResult, 'sourcePreference' | 'targetPreference' | 'languagePair'>,
  failedTargetIds?: string[],
  targetStates?: Map<string, TargetTranslationState>
): DocumentPipelineResult {
  const cancelled = requestDocumentTaskCancellation(state)
  emitProgress(cancelled, deps)
  const completionReport = buildDocumentCompletionReport(
    source,
    translation,
    cancelled,
    targetStates,
    deps,
    languageResolution,
    true
  )
  return {
    source,
    translation,
    task: cancelled,
    completionReport,
    retryableTargetIds: collectRetryableTargetIds(completionReport),
    ...languageResolution,
    languageResolution: {
      sourcePreference: languageResolution.sourcePreference ?? 'auto',
      targetPreference: languageResolution.targetPreference ?? 'auto',
      languagePair: languageResolution.languagePair ?? { sourceLang: 'auto', targetLang: 'auto' }
    },
    ...(failedTargetIds ? { failedTargetIds: [...failedTargetIds] } : {})
  }
}

/**
 * 完成指定翻译目标后的布局与导出阶段，并生成可继续重试的任务状态。
 * @param source 已完成解析与 OCR 的源文档。
 * @param translation 已合并成功译文、仍保留失败原文的译文文档。
 * @param state 已完成翻译阶段的任务状态。
 * @param failedTargetIds 本轮仍失败的目标标识。
 * @param failedBlockCount 包含 OCR 与翻译在内的失败块总数。
 * @param deps 流水线依赖。
 * @returns 可返回给任务服务的完整流水线结果。
 * @author zhenghq
 */
export function finalizeTranslationResult(
  source: DocumentModel,
  translation: DocumentModel,
  state: DocumentTaskState,
  failedTargetIds: string[],
  ocrFailedCount: number,
  deps: DocumentPipelineDeps,
  languageResolution: Pick<DocumentPipelineResult, 'sourcePreference' | 'targetPreference' | 'languagePair'>,
  targetStates?: Map<string, TargetTranslationState>,
  cacheHitTargetIds: readonly string[] = []
): DocumentPipelineResult {
  const completionReport = buildDocumentCompletionReport(
    source,
    translation,
    state,
    targetStates,
    deps,
    languageResolution
  )
  const retryableTargetIds = collectRetryableTargetIds(completionReport)
  const failedBlockCount = retryableTargetIds.length + Math.max(0, ocrFailedCount)
  let layoutState = moveDocumentTaskToPhase(state, 'layout')
  layoutState = completeDocumentTaskPhase(layoutState)
  emitProgress(layoutState, deps)
  let exportState = moveDocumentTaskToPhase(layoutState, 'export')
  exportState = completeDocumentTaskPhase(exportState)
  emitProgress(exportState, deps)
  // 没有成功译文时任务必须保持 failed 以阻止完整导出；可重试目标由任务服务
  // 单独记录，不能为了让按钮可用而把无可用结果的任务伪装成 partial。
  const finalState = completionReport.status === 'failed'
    ? {
        ...exportState,
        status: 'failed' as const,
        errorCode: 'translation-failed',
        failedBlocks: failedBlockCount,
        warningCount: translation.warnings.length
      }
    : completionReport.status === 'cancelled'
      ? requestDocumentTaskCancellation(exportState)
      : completionReport.status === 'partial' || ocrFailedCount > 0
    ? markDocumentTaskPartial(exportState, {
        failedBlocks: failedBlockCount,
        warningCount: translation.warnings.length
      })
    : completeDocumentTask(exportState, {
        failedBlocks: 0,
        warningCount: translation.warnings.length
      })
  emitProgress(finalState, deps)
  return {
    source,
    translation,
    task: finalState,
    failedTargetIds: [...completionReport.failedTargetIds],
    retryableTargetIds,
    ...(cacheHitTargetIds.length > 0 ? { cacheHitTargetIds: [...cacheHitTargetIds] } : {}),
    completionReport,
    ...languageResolution,
    languageResolution: {
      sourcePreference: languageResolution.sourcePreference ?? 'auto',
      targetPreference: languageResolution.targetPreference ?? 'auto',
      languagePair: languageResolution.languagePair ?? { sourceLang: 'auto', targetLang: 'auto' }
    }
  }
}

/**
 * 判断目标译文是否达到可写入成功缓存的质量门槛。
 * @param target 已完成目标。
 * @param translatedText 完整目标译文。
 * @param languagePair 本任务冻结的实际语言方向。
 * @param state 当前任务状态。
 * @param deps 流水线依赖。
 * @returns 仅当目标被完成报告归类为真正翻译时返回 true。
 * @author zhenghq
 */
export function isCacheableDocumentTargetTranslation(
  target: TranslationTarget,
  translatedText: string,
  languagePair: DocumentLanguagePair,
  state: DocumentTaskState,
  deps: DocumentPipelineDeps
): boolean {
  const tableMappingValid = target.kind !== 'table-row' ||
    (target.cells?.length ?? 0) <= 1 ||
    parseTableRowTranslation(target, translatedText) !== null
  const report = evaluateDocumentCompletion({
    jobId: state.jobId,
    generation: state.generation,
    documentId: 'document-translation-cache-check',
    modelFingerprint: deps.getModelFingerprint?.() ?? DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT,
    sourcePreference: 'auto',
    targetPreference: 'auto',
    languagePair,
    targets: [{
      targetId: target.targetId,
      sourceText: target.text,
      translatedText,
      state: 'translated',
      tableMappingValid
    }]
  })
  return report.translated === 1
}

/**
 * 判断完整目标译文是否可以安全写回模型；语言回退不能进入成功结果。
 * @param target 已完成目标。
 * @param translatedText 完整目标译文。
 * @param languagePair 本任务冻结的实际语言方向。
 * @param targetPreference 用户选择的原始目标语言偏好。
 * @returns 可写回时返回 true。
 * @author zhenghq
 */
export function isAcceptableDocumentTargetTranslation(
  target: TranslationTarget,
  translatedText: string,
  languagePair: DocumentLanguagePair,
  targetPreference: string
): boolean {
  if (!translatedText.trim()) return false
  if (!isTableRowTranslationValid(target, translatedText)) return false
  // 自动目标语言沿用既有兼容行为；用户显式选择语言时才拒绝短文本语言回退，
  // 避免把 Markdown 等历史自动模式结果误判为失败。
  if (targetPreference.toLowerCase() === 'auto') return true
  return !isLikelyUntranslatedTranslation(target.text, translatedText, languagePair)
}

/**
 * 在目标全部译文通过最终校验后标记成功，确保校验失败时仍可回滚原文。
 * @param targetStates 全部目标状态。
 * @param segment 当前完成分段。
 * @param translation 已通过校验的完整译文。
 * @returns 无返回值。
 * @author zhenghq
 */
export function acceptTargetTranslation(
  targetStates: Map<string, TargetTranslationState>,
  segment: DocumentBatchSegment,
  translation: string
): void {
  const state = targetStates.get(segment.target.targetId)
  if (!state || state.finished) return
  state.failed = false
  state.finished = true
  state.translation = translation
  state.failureReason = undefined
}

/**
 * 从已完成 OCR 与翻译的模型读取单个目标当前译文。
 * @param model 当前译文模型。
 * @param target 待读取的稳定目标。
 * @returns 目标译文；目标无法定位或表格映射损坏时返回 undefined。
 * @author zhenghq
 */
function readTargetTranslation(
  model: DocumentModel,
  target: TranslationTarget
): string | undefined {
  const page = model.pages[target.pageIndex]
  if (!page) return undefined
  const block = resolveTargetBlock(page.blocks, target.path)
  if (!block) return undefined
  if (target.kind === 'text-block' && block.kind === 'text') {
    const runIds = new Set(target.runIds ?? (target.runId ? [target.runId] : []))
    const translatedRuns = block.runs.filter((run) => runIds.has(run.runId))
    if (translatedRuns.length === 0) return undefined
    return translatedRuns.map((run) => run.text).join('')
  }
  if (target.kind === 'ocr-region' && block.kind === 'image') {
    const region = block.ocrRegions?.find((candidate) => candidate.regionId === target.regionId)
    return region?.translatedText
  }
  if (target.kind === 'table-row' && block.kind === 'table') {
    return readTableRowTranslation(block, target)
  }
  return undefined
}

/**
 * 判断目标在译文模型中是否仍保留可可靠读回的表格结构。
 * @param model 当前译文模型。
 * @param target 待检查的翻译目标。
 * @returns 目标不是表格行或表格结构完整时返回 true。
 * @author zhenghq
 */
function isTargetTableMappingValid(model: DocumentModel, target: TranslationTarget): boolean {
  if (target.kind !== 'table-row' || (target.cells?.length ?? 0) <= 1) return true
  const page = model.pages[target.pageIndex]
  if (!page) return false
  const block = resolveTargetBlock(page.blocks, target.path)
  return block?.kind === 'table' && readTableRowTranslation(block, target) !== undefined
}

/**
 * 生成基于完整文档目标的完成报告，供终态、快照和重试复用。
 * @param source 已完成 OCR 的源文档。
 * @param translation 当前完整译文模型。
 * @param state 当前任务状态，用于绑定任务标识与代际。
 * @param targetStates 本代际参与翻译的目标状态；重试时只包含本轮目标。
 * @param deps 流水线依赖，用于读取模型指纹。
 * @param languageResolution 本任务冻结的语言偏好与实际语言对。
 * @param cancelled 是否由取消终态触发。
 * @returns 覆盖全部可翻译目标的完成报告。
 * @author zhenghq
 */
export function buildDocumentCompletionReport(
  source: DocumentModel,
  translation: DocumentModel,
  state: DocumentTaskState,
  targetStates: Map<string, TargetTranslationState> | undefined,
  deps: DocumentPipelineDeps,
  languageResolution: Pick<DocumentPipelineResult, 'sourcePreference' | 'targetPreference' | 'languagePair'>,
  cancelled = false
): DocumentCompletionReport {
  const targets: DocumentCompletionTarget[] = collectTranslationTargets(source).map((target) => {
    const targetState = targetStates?.get(target.targetId)
    const translatedText = readTargetTranslation(translation, target)
    if (targetState?.finished) {
      if (targetState.failed) {
        return {
          targetId: target.targetId,
          sourceText: target.text,
          state: 'failed',
          failureReason: targetState.failureReason ?? 'translation-failed'
        }
      }
      return {
        targetId: target.targetId,
        sourceText: target.text,
        ...(targetState.translation !== undefined
          ? { translatedText: targetState.translation }
          : translatedText !== undefined ? { translatedText } : {}),
        state: 'translated',
        tableMappingValid: isTargetTableMappingValid(translation, target)
      }
    }
    if (targetState) {
      return {
        targetId: target.targetId,
        sourceText: target.text,
        state: 'pending'
      }
    }
    // 重试时已成功目标不在本轮 targetStates 中，必须从完整译文模型读回。
    if (translatedText === undefined) {
      return {
        targetId: target.targetId,
        sourceText: target.text,
        state: 'pending'
      }
    }
    return {
      targetId: target.targetId,
      sourceText: target.text,
      translatedText,
      state: 'translated',
      tableMappingValid: isTargetTableMappingValid(translation, target)
    }
  })
  const sourcePreference = languageResolution.sourcePreference ?? 'auto'
  const targetPreference = languageResolution.targetPreference ?? 'auto'
  const languagePair = languageResolution.languagePair ?? { sourceLang: 'auto', targetLang: 'auto' }
  return evaluateDocumentCompletion({
    jobId: state.jobId,
    generation: state.generation,
    documentId: source.documentId,
    modelFingerprint: deps.getModelFingerprint?.() ?? DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT,
    sourcePreference,
    targetPreference,
    languagePair,
    targets,
    cancelled
  })
}

/**
 * 从完成报告中提取需要用户重试的全部目标，保持稳定顺序。
 * @param report 当前完成报告。
 * @returns 失败、未完成与疑似未翻译目标标识。
 * @author zhenghq
 */
function collectRetryableTargetIds(report: DocumentCompletionReport): string[] {
  return collectRetryableDocumentTargetIds(report)
}

/**
 * 沿区块路径定位目标所在区块，支持表格单元格中的嵌套区块。
 * @param blocks 当前区块树。
 * @param path 目标区块路径。
 * @returns 定位到的区块；路径无效时返回 undefined。
 * @author zhenghq
 */
function resolveTargetBlock(
  blocks: DocumentBlock[],
  path: DocumentBlockPath
): DocumentBlock | undefined {
  const [head, ...rest] = path
  if (head === undefined) return undefined
  if (typeof head === 'number') {
    const block = blocks[head]
    if (!block || rest.length === 0) return block
    const [cellRef, ...cellRest] = rest
    if (!cellRef || typeof cellRef === 'number' || block.kind !== 'table') return undefined
    const cell = block.rows[cellRef.row]?.cells[cellRef.cell]
    return cell ? resolveNestedBlock(cell.blocks, cellRest) : undefined
  }
  return undefined
}

/**
 * 从译文模型表格行重组目标译文，并验证单元格标记仍可可靠拆分。
 * @param table 当前译文表格区块。
 * @param target 表格行目标。
 * @returns 重组后的行译文；无法可靠映射时返回 undefined。
 * @author zhenghq
 */
function readTableRowTranslation(
  table: DocumentTableBlock,
  target: TranslationTarget
): string | undefined {
  const row = table.rows[target.tableRowIndex ?? -1]
  const cells = target.cells ?? []
  if (!row || cells.length === 0) return undefined
  const translatedCells: string[] = []
  for (const cellRange of cells) {
    const cell = row.cells[cellRange.cellIndex]
    if (!cell) return undefined
    const translated = readCellTranslation(cell.blocks, cellRange)
    if (translated === undefined) return undefined
    translatedCells.push(translated)
  }
  const translated = composeTableRowTranslation(target, translatedCells)
  return isTableRowTranslationValid(target, translated) ? translated : undefined
}

/**
 * 从单元格子区块中按目标 run 映射读取聚合译文。
 * @param blocks 单元格子区块。
 * @param cellRange 目标单元格映射。
 * @returns 单元格译文；映射缺失时返回 undefined。
 * @author zhenghq
 */
function readCellTranslation(
  blocks: DocumentBlock[],
  cellRange: TranslationTableCellRange
): string | undefined {
  const translatedBlocks: string[] = []
  for (const range of cellRange.blocks) {
    const block = resolveNestedBlock(blocks, range.blockPath)
    if (!block || block.kind !== 'text') return undefined
    const runIds = new Set(range.runs.flatMap((run) => run.runIds))
    const translated = block.runs
      .filter((run) => runIds.has(run.runId))
      .map((run) => run.text)
      .join('')
    translatedBlocks.push(translated)
  }
  const translated = translatedBlocks.join('\n')
  return translated.trim() ? translated : undefined
}

/**
 * 按数字与表格单元格引用组成的路径读取嵌套区块。
 * @param blocks 当前区块树。
 * @param path 嵌套区块路径。
 * @returns 定位到的区块；路径无效时返回 undefined。
 * @author zhenghq
 */
function resolveNestedBlock(
  blocks: DocumentBlock[],
  path: DocumentBlockPath
): DocumentBlock | undefined {
  const [head, ...rest] = path
  if (head === undefined) return undefined
  if (typeof head === 'number') {
    const block = blocks[head]
    if (!block) return undefined
    if (rest.length === 0) return block
    const [cellRef, ...cellRest] = rest
    if (!cellRef || typeof cellRef === 'number' || block.kind !== 'table') return undefined
    const cell = block.rows[cellRef.row]?.cells[cellRef.cell]
    return cell ? resolveNestedBlock(cell.blocks, cellRest) : undefined
  }
  return undefined
}

/**
 * 将单个分段的译文记录到目标状态；全部分段完成后返回最终译文。
 * @param targetStates 全部目标状态。
 * @param segment 已完成分段。
 * @param translated 分段译文。
 * @returns 目标完成时返回恢复空白后的译文，否则返回 undefined。
 * @author zhenghq
 */
export function applySegmentTranslation(
  targetStates: Map<string, TargetTranslationState>,
  segment: DocumentBatchSegment,
  translated: string
): SegmentApplicationResult {
  const state = targetStates.get(segment.target.targetId)
  if (!state || state.finished) return { finished: false, failed: false }
  if (state.pieces[segment.pieceIndex] !== undefined) return { finished: false, failed: false }
  const piece = translated.trim()
  if (!piece) {
    // 失败收尾统一交给 failTarget，确保统计、失败原因和原文回滚只发生一次。
    return { finished: true, failed: true }
  }
  const pieces = state.pieces.slice()
  pieces[segment.pieceIndex] = piece
  const completed = state.completed + 1
  if (completed < state.pieceTotal) {
    state.pieces = pieces
    state.completed = completed
    return { finished: false, failed: false }
  }
  const translation = restoreTargetWhitespace(state, (pieces as string[]).join(''))
  if (!isTableRowTranslationValid(state.target, translation)) {
    return { finished: false, failed: false, needsTableRowFallback: true }
  }
  state.pieces = pieces
  state.completed = completed
  // 最终语言校验由调用方在写回前完成；此处不能提前收尾，否则拒绝译文时
  // failTarget 会因 finished=true 直接返回，导致流式英文残留在界面。
  return {
    finished: true,
    failed: false,
    translation
  }
}

/**
 * 将逐单元格回退得到的完整表格行译文直接标记为成功，并返回可写回结果。
 * @param targetStates 全部目标状态。
 * @param segment 触发表格行回退的分段。
 * @param translation 已重组单元格标记的完整表格行译文。
 * @returns 目标完成结果；目标已收尾时返回未完成状态。
 * @author zhenghq
 */
export function completeTableRowFallback(
  targetStates: Map<string, TargetTranslationState>,
  segment: DocumentBatchSegment,
  translation: string
): SegmentApplicationResult {
  const state = targetStates.get(segment.target.targetId)
  if (!state || state.finished) return { finished: false, failed: false }
  if (!isTableRowTranslationValid(state.target, translation)) {
    return { finished: false, failed: false, needsTableRowFallback: true }
  }
  state.pieces = state.pieces.map((_piece, index) => index === segment.pieceIndex ? translation : undefined)
  state.completed = state.pieceTotal
  // 与普通分段一致，等最终语言校验通过后再由调用方标记成功。
  return { finished: true, failed: false, translation }
}
