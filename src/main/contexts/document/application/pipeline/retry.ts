import {
  completeDocumentTaskPhase,
  moveDocumentTaskToPhase,
  updateDocumentTaskProgress,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type { DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentLanguageResolution } from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import {
  DOCUMENT_PROTECTION_RULES_VERSION,
  DOCUMENT_TRANSLATION_PROTOCOL_VERSION,
  buildDocumentTranslationCacheKey,
  parseDocumentTranslationCacheEntry,
  type DocumentTranslationRequestContext
} from '../../../../../shared/contexts/document/domain/documentTranslation.ts'
import { DOCUMENT_PARSER_VERSION } from '../../../../../shared/contexts/document/domain/documentParserVersion.ts'
import { parseMergedTranslation, splitText } from '../../../../../shared/contexts/webReader/domain/webBlockSplitter.ts'
import {
  emitProgress,
  isAbortError,
  normalizeTranslationConcurrency,
  restoreTargetWhitespace,
  throwIfAborted
} from './common.ts'
import {
  acceptTargetTranslation,
  applySegmentTranslation,
  buildDocumentCompletionReport,
  completeTableRowFallback,
  createCancelledResult,
  finalizeTranslationResult,
  isAcceptableDocumentTargetTranslation,
  isCacheableDocumentTargetTranslation
} from './completion.ts'
import {
  buildDocumentTranslationBatches,
  createDocumentBatchSegments
} from './batching.ts'
import { createDocumentTranslationPublisher, readStreamedMergedSegments } from './publisher.ts'
import { replaceTargetInBlocks } from './replacement.ts'
import {
  buildTargetContextSummaries,
  collectTranslationTargets,
  createDocumentTranslationRequestContext,
  createPreciseTextTarget,
  translateTableRowCells
} from './targets.ts'
import {
  DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT,
  DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS,
  type DocumentBatchSegment,
  type DocumentPipelineDeps,
  type DocumentPipelineResult,
  type DocumentTranslationBatch,
  type RetryDocumentTranslationPipelineOptions,
  type TargetTranslationState,
  type TranslationTarget
} from './types.ts'

/**
 * 重新翻译指定失败目标；不重新解析文档、不执行 OCR，也不请求已成功目标。
 * @param source 已完成解析与 OCR 的源文档。
 * @param translation 当前已包含成功译文的文档。
 * @param failedTargetIds 待重试的稳定目标标识。
 * @param initialState 重试任务的初始状态；调用方应使用新的代际。
 * @param signal 取消信号。
 * @param deps 可注入依赖。
 * @param languageResolution 首次运行冻结的语言方向。
 * @param options 强制重译成功目标时保留旧译文等行为选项。
 * @returns 合并重试结果后的译文与最终状态。
 * @author zhenghq
 */
export async function retryFailedDocumentTranslationPipeline(
  source: DocumentModel,
  translation: DocumentModel,
  failedTargetIds: readonly string[],
  initialState: DocumentTaskState,
  signal: AbortSignal,
  deps: DocumentPipelineDeps,
  languageResolution: DocumentLanguageResolution,
  options: RetryDocumentTranslationPipelineOptions = {}
): Promise<DocumentPipelineResult> {
  const preserveTranslationOnFailure = options.preserveTranslationOnFailure === true
  const languagePair = languageResolution.languagePair
  const requestedIds = new Set(failedTargetIds)
  // 上下文必须基于完整源文档生成；重试目标集合只用于限制实际请求范围。
  const allTargets = collectTranslationTargets(source)
  const targetContextSummaries = buildTargetContextSummaries(allTargets)
  const targets = allTargets.filter((target) => requestedIds.has(target.targetId))
  const targetIds = new Set(targets.map((target) => target.targetId))
  for (const targetId of requestedIds) {
    if (targetIds.has(targetId)) continue
    const preciseTarget = createPreciseTextTarget(source, targetId)
    if (!preciseTarget) continue
    targets.push(preciseTarget)
    targetIds.add(preciseTarget.targetId)
  }
  const translatedPages: DocumentModel['pages'] = translation.pages.map((page) => ({
    ...page,
    blocks: [...page.blocks]
  }))
  let translateState: DocumentTaskState = {
    ...initialState,
    phase: 'translate',
    status: 'translating',
    progress: { completed: 0, total: targets.length },
    cancellationRequested: false,
    failedBlocks: 0,
    warningCount: 0,
    errorCode: undefined,
    phaseCompleted: false
  }
  emitProgress(translateState, deps)

  /**
   * 发布当前完整译文快照，让界面在重试期间继续显示已成功内容。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishTranslation = (): void => {
    if (signal.aborted) return
    deps.publishTranslation?.({
      ...translation,
      pages: translatedPages.map((page) => ({ ...page, blocks: [...page.blocks] }))
    })
  }
  const translationPublisher = createDocumentTranslationPublisher(
    publishTranslation,
    () => signal.aborted
  )
  translationPublisher.publishInitial()

  /**
   * 将成功重试的目标写回页面并请求发布最新快照。
   * @param target 重试成功的目标。
   * @param translatedText 已完成译文。
   * @returns 无返回值。
   * @author zhenghq
   */
  const commitTarget = (target: TranslationTarget, translatedText: string): void => {
    const page = translatedPages[target.pageIndex]
    if (!page) return
    translatedPages[target.pageIndex] = {
      ...page,
      blocks: replaceTargetInBlocks(page.blocks, target.path, target, translatedText)
    }
    translationPublisher.request()
  }

  const targetStates = new Map<string, TargetTranslationState>(targets.map((target) => {
    const pieceTotal = splitText(target.text, DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS).length
    return [target.targetId, {
      target,
      pieces: Array.from({ length: pieceTotal }, () => undefined),
      completed: 0,
      pieceTotal,
      failed: false,
      finished: false
    }]
  }))
  const retryFailedIds = new Set<string>()
  let completed = 0
  const glossaryVersion = deps.glossary?.version ?? 'none'
  const parserVersion = deps.getParserVersion?.() ?? DOCUMENT_PARSER_VERSION
  const modelFingerprint = deps.getModelFingerprint?.() ??
    DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT
  const cacheContext = {
    fileSha256: source.source.sha256,
    parserVersion,
    languagePair,
    modelFingerprint,
    glossaryVersion,
    protectionRulesVersion: DOCUMENT_PROTECTION_RULES_VERSION,
    translationProtocolVersion: DOCUMENT_TRANSLATION_PROTOCOL_VERSION
  }
  const cacheBaseKey = buildDocumentTranslationCacheKey(cacheContext)

  /**
   * 读取重试目标的成功缓存；缓存异常仅视为未命中。
   * @param target 待读取的目标。
   * @returns 校验通过的缓存译文；未命中或异常时返回 undefined。
   * @author zhenghq
   */
  const readTargetCache = async (target: TranslationTarget): Promise<string | undefined> => {
    if (deps.bypassCache || !deps.readTranslationCache) return undefined
    try {
      const value = await deps.readTranslationCache(`${cacheBaseKey}|target:${target.targetId}`)
      const parsed = parseDocumentTranslationCacheEntry(cacheContext, value)
      return parsed.ok ? parsed.translation : undefined
    } catch {
      return undefined
    }
  }

  /**
   * 写入重试目标的成功缓存；失败、取消和校验不通过的目标不会调用。
   * @param target 已完成目标。
   * @param translatedText 已完成译文。
   * @returns 写入完成的 Promise。
   * @author zhenghq
   */
  const writeTargetCache = async (
    target: TranslationTarget,
    translatedText: string
  ): Promise<void> => {
    if (!deps.writeTranslationCache || signal.aborted) return
    try {
      await deps.writeTranslationCache(`${cacheBaseKey}|target:${target.targetId}`, {
        sourceSha256: source.source.sha256,
        translationProtocolVersion: DOCUMENT_TRANSLATION_PROTOCOL_VERSION,
        languagePair: { ...languagePair },
        glossaryVersion,
        protectionRulesVersion: DOCUMENT_PROTECTION_RULES_VERSION,
        status: 'completed',
        translation: translatedText
      })
    } catch {
      // 缓存写入失败不能改变已经完成的翻译结果。
    }
  }

  /**
   * 构造重试请求的受控上下文，复用完整源文档中的相邻目标摘要。
   * @param target 当前请求目标。
   * @param text 当前请求文本。
   * @returns 带术语和相邻上下文的请求上下文。
   * @author zhenghq
   */
  const requestContextForTarget = (
    target: TranslationTarget,
    text: string
  ): DocumentTranslationRequestContext => createDocumentTranslationRequestContext(
    text,
    languagePair,
    deps,
    translateState,
    targetContextSummaries.get(target.targetId)
  )

  /**
   * 校验并持久化重试成功目标，避免失败、空译文或疑似未翻译结果进入缓存。
   * @param target 已完成目标。
   * @param translatedText 已完成译文。
   * @returns 写入完成的 Promise。
   * @author zhenghq
   */
  const persistTargetCache = async (
    target: TranslationTarget,
    translatedText: string
  ): Promise<void> => {
    if (!isCacheableDocumentTargetTranslation(target, translatedText, languagePair, translateState, deps)) {
      return
    }
    await writeTargetCache(target, translatedText)
  }

  /**
   * 更新重试阶段进度。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishProgress = (): void => {
    if (signal.aborted) return
    translateState = updateDocumentTaskProgress(translateState, {
      completed,
      total: targets.length
    })
    emitProgress(translateState, deps)
  }

  // 在创建批次前完成缓存预扫描；命中的目标不进入提供方请求队列。
  const cachedTargetIds = new Set<string>()
  for (const target of targets) {
    throwIfAborted(signal)
    const cachedTranslation = await readTargetCache(target)
    if (cachedTranslation === undefined ||
      !isCacheableDocumentTargetTranslation(target, cachedTranslation, languagePair, translateState, deps)) {
      continue
    }
    const state = targetStates.get(target.targetId)
    if (!state) continue
    state.pieces = state.pieces.map((_piece, index) => index === 0 ? cachedTranslation : undefined)
    state.completed = state.pieceTotal
    state.finished = true
    state.translation = cachedTranslation
    cachedTargetIds.add(target.targetId)
    completed += 1
    commitTarget(target, cachedTranslation)
  }
  if (cachedTargetIds.size > 0) publishProgress()

  const batches = buildDocumentTranslationBatches(createDocumentBatchSegments(
    targets.filter((target) => !cachedTargetIds.has(target.targetId))
  ))

  /**
   * 预览重试合并批次中的流式分段；最终校验完成前不推进重试统计。
   * @param item 当前重试批次。
   * @param translation 当前累计响应。
   * @returns 无返回值。
   * @author zhenghq
   */
  const previewRetriedMergedTranslation = (
    item: DocumentTranslationBatch,
    translation: string
  ): void => {
    if (signal.aborted || preserveTranslationOnFailure) return
    for (const streamed of readStreamedMergedSegments(translation, item.segments.length)) {
      const segment = item.segments[streamed.index]
      if (!segment) continue
      const state = targetStates.get(segment.target.targetId)
      if (!state || state.finished) continue
      // 多分段目标只在全部分段完成后拼接，流式阶段避免展示不完整的拼接结果。
      if (segment.pieceTotal !== 1) continue
      commitTarget(segment.target, restoreTargetWhitespace(state, streamed.translation))
    }
  }

  /**
   * 应用成功分段，并在目标全部分段完成后写回。
   * @param segment 已完成分段。
   * @param translated 分段译文。
   * @returns 无返回值。
   * @author zhenghq
   */
  const applyTranslation = async (segment: DocumentBatchSegment, translated: string): Promise<void> => {
    const applied = applySegmentTranslation(targetStates, segment, translated)
    if (!applied.finished) return
    if (applied.failed || applied.translation === undefined) {
      failTarget(segment, applied.failed ? 'empty-translation' : 'translation-failed')
      return
    }
    if (!isAcceptableDocumentTargetTranslation(
      segment.target,
      applied.translation,
      languagePair,
      languageResolution.targetPreference
    )) {
      failTarget(segment, 'suspect-untranslated')
      return
    }
    acceptTargetTranslation(targetStates, segment, applied.translation)
    completed += 1
    publishProgress()
    commitTarget(segment.target, applied.translation)
    await persistTargetCache(segment.target, applied.translation)
  }

  /**
   * 应用重试分段译文；表格行结构异常时逐单元格重新翻译。
   * @param segment 已完成分段。
   * @param translated 分段译文。
   * @returns 无返回值。
   * @author zhenghq
   */
  const applyOrFallbackTranslation = async (
    segment: DocumentBatchSegment,
    translated: string
  ): Promise<void> => {
    const applied = applySegmentTranslation(targetStates, segment, translated)
    if (applied.needsTableRowFallback) {
      try {
        const fallback = await translateTableRowCells(
          segment.target,
          signal,
          deps,
          languagePair,
          (text) => requestContextForTarget(segment.target, text)
        )
        if (!fallback) {
          failTarget(segment)
          return
        }
        const completedFallback = completeTableRowFallback(targetStates, segment, fallback)
        if (!completedFallback.finished) {
          if (completedFallback.needsTableRowFallback) failTarget(segment)
          return
        }
        if (completedFallback.translation === undefined) {
          failTarget(segment)
          return
        }
        if (!isAcceptableDocumentTargetTranslation(
          segment.target,
          completedFallback.translation,
          languagePair,
          languageResolution.targetPreference
        )) {
          failTarget(segment, 'suspect-untranslated')
          return
        }
        acceptTargetTranslation(targetStates, segment, completedFallback.translation)
        completed += 1
        publishProgress()
        commitTarget(segment.target, completedFallback.translation)
        await persistTargetCache(segment.target, completedFallback.translation)
      } catch (error) {
        if (isAbortError(error, signal)) throw error
        failTarget(segment)
      }
      return
    }
    if (!applied.finished) return
    if (applied.failed || applied.translation === undefined) {
      failTarget(segment, applied.failed ? 'empty-translation' : 'translation-failed')
      return
    }
    if (!isAcceptableDocumentTargetTranslation(
      segment.target,
      applied.translation,
      languagePair,
      languageResolution.targetPreference
    )) {
      failTarget(segment, 'suspect-untranslated')
      return
    }
    acceptTargetTranslation(targetStates, segment, applied.translation)
    completed += 1
    publishProgress()
    commitTarget(segment.target, applied.translation)
    await persistTargetCache(segment.target, applied.translation)
  }

  /**
   * 标记重试目标仍失败，并强制回滚到原文。
   * @param segment 失败分段。
   * @returns 无返回值。
   * @author zhenghq
   */
  const failTarget = (segment: DocumentBatchSegment, reason = 'translation-failed'): void => {
    const state = targetStates.get(segment.target.targetId)
    if (!state || state.finished) return
    state.failed = true
    state.finished = true
    state.failureReason = reason
    state.translation = undefined
    completed += 1
    publishProgress()
    // 强制重译已完成目标时，失败只能视为本次请求未替换旧译文；旧译文仍属于
    // 已完成的成功结果，不能把任务降级为 partial，也不能再次暴露重试入口。
    if (preserveTranslationOnFailure) return
    retryFailedIds.add(segment.target.targetId)
    // 重试流式预览可能已经写入错误语言，失败终态必须恢复原文。
    commitTarget(segment.target, segment.target.text)
  }

  /**
   * 合并批次失败或无法拆回时逐段重试。
   * @param item 需要回退的批次。
   * @returns 无返回值。
   * @author zhenghq
   */
  const fallbackBatch = async (item: DocumentTranslationBatch): Promise<void> => {
    for (const segment of item.segments) {
      throwIfAborted(signal)
      if (segment.target.kind === 'table-row' && (segment.target.cells?.length ?? 0) > 1) {
        try {
          const translated = await translateTableRowCells(
            segment.target,
            signal,
            deps,
            languagePair,
            (text) => requestContextForTarget(segment.target, text)
          )
          if (!translated) {
            failTarget(segment)
            continue
          }
          const completedFallback = completeTableRowFallback(targetStates, segment, translated)
          if (!completedFallback.finished) {
            if (completedFallback.needsTableRowFallback) failTarget(segment)
            continue
          }
          if (completedFallback.translation === undefined) {
            failTarget(segment)
            continue
          }
          if (!isAcceptableDocumentTargetTranslation(
            segment.target,
            completedFallback.translation,
            languagePair,
            languageResolution.targetPreference
          )) {
            failTarget(segment, 'suspect-untranslated')
            continue
          }
          acceptTargetTranslation(targetStates, segment, completedFallback.translation)
          completed += 1
          publishProgress()
          commitTarget(segment.target, completedFallback.translation)
          await persistTargetCache(segment.target, completedFallback.translation)
        } catch (error) {
          if (isAbortError(error, signal)) throw error
          failTarget(segment)
        }
        continue
      }
      try {
        const translated = await deps.translate(
          segment.text,
          signal,
          languagePair,
          undefined,
          requestContextForTarget(segment.target, segment.text)
        )
        throwIfAborted(signal)
        await applyTranslation(segment, translated)
      } catch (error) {
        if (isAbortError(error, signal)) throw error
        failTarget(segment)
      }
    }
  }

  /**
   * 执行单个重试批次；合并结果异常时回退为逐段请求。
   * @param item 当前批次。
   * @returns 批次处理完成的 Promise。
   * @author zhenghq
   */
  const processBatch = async (item: DocumentTranslationBatch): Promise<void> => {
    throwIfAborted(signal)
    if (!item.merged) {
      const segment = item.segments[0]
      if (!segment) return
      let streamed = ''
      try {
        const translated = await deps.translate(segment.text, signal, languagePair, segment.pieceTotal === 1
          ? (delta) => {
              if (signal.aborted || preserveTranslationOnFailure) return
              streamed += delta
              const state = targetStates.get(segment.target.targetId)
              if (!state || state.finished || !streamed.trim()) return
              commitTarget(segment.target, restoreTargetWhitespace(state, streamed))
            }
          : undefined,
        requestContextForTarget(segment.target, segment.text))
        throwIfAborted(signal)
        await applyOrFallbackTranslation(segment, translated)
      } catch (error) {
        if (isAbortError(error, signal)) throw error
        failTarget(segment)
      }
      return
    }
    try {
      let streamed = ''
      const translated = await deps.translate(
        item.batch.text,
        signal,
        languagePair,
        (delta) => {
          if (signal.aborted) return
          streamed += delta
          previewRetriedMergedTranslation(item, streamed)
        },
        requestContextForTarget(item.segments[0]!.target, item.batch.text)
      )
      throwIfAborted(signal)
      const parts = parseMergedTranslation(item.batch, translated)
      if (!parts || parts.length !== item.segments.length || parts.some((part) => !part.trim())) {
        await fallbackBatch(item)
        return
      }
      for (let index = 0; index < item.segments.length; index += 1) {
        await applyOrFallbackTranslation(item.segments[index]!, parts[index]!)
      }
    } catch (error) {
      if (isAbortError(error, signal)) throw error
      await fallbackBatch(item)
    }
  }

  try {
    const concurrency = normalizeTranslationConcurrency(deps.concurrency)
    let nextBatchIndex = 0
    /**
     * 从共享队列领取重试批次，保证请求并发受配置限制。
     * @returns 工作线程完成的 Promise。
     * @author zhenghq
     */
    const worker = async (): Promise<void> => {
      while (!signal.aborted) {
        const index = nextBatchIndex
        nextBatchIndex += 1
        if (index >= batches.length) return
        await processBatch(batches[index]!)
      }
    }
    await Promise.all(Array.from(
      { length: Math.min(concurrency, batches.length) },
      () => worker()
    ))
    throwIfAborted(signal)
    translationPublisher.flush()
    translateState = completeDocumentTaskPhase(translateState)
    emitProgress(translateState, deps)
  } catch (error) {
    if (isAbortError(error, signal)) {
      translationPublisher.cancel()
      return createCancelledResult(
        source,
        { ...translation, pages: translatedPages },
        translateState,
        deps,
        languageResolution,
        [...retryFailedIds],
        targetStates
      )
    }
    translationPublisher.cancel()
    const failed = { ...translateState, status: 'failed' as const, errorCode: 'translation-failed' }
    emitProgress(failed, deps)
    throw Object.assign(new Error('Document translation retry failed'), { task: failed })
  }
  translationPublisher.flush()

  // 强制重译失败的旧译文仍有效；移除本轮失败状态后让完成报告从旧模型读回。
  if (preserveTranslationOnFailure) {
    for (const state of targetStates.values()) {
      if (!state.finished || !state.failed) continue
      targetStates.delete(state.target.targetId)
    }
  }
  const completionReport = buildDocumentCompletionReport(
    source,
    {
      ...translation,
      pages: translatedPages,
      warnings: translation.warnings
    },
    translateState,
    targetStates,
    deps,
    languageResolution
  )
  const hasTranslationFailures = completionReport.failed + completionReport.pending +
    completionReport.suspectUntranslated > 0
  const remainingWarnings = translation.warnings.filter((warning) => warning.code !== 'translation-partial')
  const retriedTranslation: DocumentModel = {
    ...translation,
    pages: translatedPages,
    warnings: hasTranslationFailures
      ? [...remainingWarnings, {
          code: 'translation-partial',
          severity: 'warning' as const,
          message: 'Some content could not be translated and was kept in the source language.'
        }]
      : remainingWarnings
  }
  return finalizeTranslationResult(
    source,
    retriedTranslation,
    translateState,
    completionReport.failedTargetIds,
    0,
    deps,
    languageResolution,
    targetStates,
    [...cachedTargetIds]
  )
}
