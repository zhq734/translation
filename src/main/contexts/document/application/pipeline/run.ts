import {
  completeDocumentTask,
  completeDocumentTaskPhase,
  moveDocumentTaskToPhase,
  updateDocumentTaskProgress,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask.ts'
import type {
  DocumentBlock,
  DocumentModel,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { OcrRecognizeResult } from '../../../../../shared/contexts/ocr/domain/ocrEngine.ts'
import {
  resolveDocumentLanguagePair,
  type DocumentLanguagePreference,
  type DocumentLanguageResolution
} from '../../../../../shared/contexts/document/domain/documentLanguageDirection.ts'
import type { DocumentCompletionReport } from '../../../../../shared/contexts/document/domain/documentCompletion.ts'
import type { DocumentRunMode } from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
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
  DOCUMENT_MAX_OCR_IMAGES,
  createDocumentModel,
  type DocumentParseInput
} from '../../infrastructure/documentParserShared.ts'
import {
  createOcrSemaphore,
  emitProgress,
  isAbortError,
  normalizeOcrConcurrency,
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
import {
  collectDecorativeHeaderLayoutKeys,
  collectOcrWarnings,
  countFailedOcrRegions,
  recognizeBlock
} from './ocr.ts'
import { createDocumentTranslationPublisher, readStreamedMergedSegments } from './publisher.ts'
import { replaceTargetInBlocks } from './replacement.ts'
import {
  buildTargetContextSummaries,
  collectTranslationTargets,
  countPipelineUnits,
  createDocumentTranslationRequestContext,
  translateTableRowCells
} from './targets.ts'
import {
  DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT,
  DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS,
  type DocumentBatchSegment,
  type DocumentPipelineDeps,
  type DocumentPipelineResult,
  type DocumentTranslationBatch,
  type TargetTranslationState,
  type TranslationTarget
} from './types.ts'

/**
 * 执行完整的文档解析、OCR、翻译与版面合成流水线。
 * @param input 解析输入。
 * @param initialState 初始任务状态。
 * @param signal 取消信号。
 * @param deps 可注入依赖。
 * @param languagePreference 用户语言偏好。
 * @param mode 运行模式；OCR 原文模式在识别完成后直接结束。
 * @param options 可选的已解析源模型与冻结语言方向；提供时跳过解析和 OCR。
 * @returns 源文档、译文文档和最终状态。
 * @author zhenghq
 */
export async function runDocumentTranslationPipeline(
  input: DocumentParseInput,
  initialState: DocumentTaskState,
  signal: AbortSignal,
  deps: DocumentPipelineDeps,
  languagePreference: DocumentLanguagePreference = {
    sourcePreference: 'auto',
    targetPreference: 'auto'
  },
  mode: DocumentRunMode = 'translation',
  options: {
    reusedSource?: DocumentModel
    reusedLanguageResolution?: DocumentLanguageResolution
  } = {}
): Promise<DocumentPipelineResult> {
  let state = initialState
  emitProgress(state, deps)

  let source: DocumentModel
  let ocrState: DocumentTaskState
  let ocrSource: DocumentModel
  let stats = { completed: 0, total: 0, failed: 0 }
  if (options.reusedSource) {
    source = options.reusedSource
    // 复用路径仍推进阶段状态机，但不调用 parse 或 recognizeImage；任务事件保持
    // 与完整流水线一致，Renderer 无需为模式切换维护另一套状态协议。
    state = moveDocumentTaskToPhase(state, 'parse')
    state = updateDocumentTaskProgress(state, {
      completed: source.pages.length,
      total: source.pages.length
    })
    state = completeDocumentTaskPhase(state)
    emitProgress(state, deps)
    ocrState = moveDocumentTaskToPhase(state, 'ocr')
    ocrState = updateDocumentTaskProgress(ocrState, {
      completed: source.pages.length,
      total: source.pages.length
    })
    ocrState = completeDocumentTaskPhase(ocrState)
    emitProgress(ocrState, deps)
    ocrSource = source
    stats = {
      completed: 0,
      total: countPipelineUnits(source).textRuns,
      failed: countFailedOcrRegions(source)
    }
    if (signal.aborted) {
      return createCancelledResult(
        ocrSource,
        ocrSource,
        ocrState,
        deps,
        options.reusedLanguageResolution ?? resolveDocumentLanguagePair(ocrSource, languagePreference)
      )
    }
  } else {
    try {
      state = moveDocumentTaskToPhase(state, 'parse')
      emitProgress(state, deps)
      source = await deps.parse(input)
      if (signal.aborted) {
        const emptySource = createDocumentModel(input)
        return createCancelledResult(
          emptySource,
          emptySource,
          state,
          deps,
          resolveDocumentLanguagePair(emptySource, languagePreference)
        )
      }
      state = completeDocumentTaskPhase(state)
      state = updateDocumentTaskProgress(state, { completed: source.pages.length, total: source.pages.length })
      emitProgress(state, deps)
    } catch (error) {
      if (isAbortError(error, signal)) {
        const emptySource = createDocumentModel(input)
        return createCancelledResult(
          emptySource,
          emptySource,
          state,
          deps,
          resolveDocumentLanguagePair(emptySource, languagePreference)
        )
      }
      const failed = { ...state, status: 'failed' as const, errorCode: 'parse-failed' }
      emitProgress(failed, deps)
      throw Object.assign(new Error('Document parse failed'), { task: failed })
    }

    const counts = countPipelineUnits(source)
    stats = { completed: 0, total: counts.textRuns, failed: 0 }
    ocrState = moveDocumentTaskToPhase(state, 'ocr')
    emitProgress(ocrState, deps)
    const ocrBlocksByPage: DocumentBlock[][] = []
    const decorativeLayoutKeys = source.source.format === 'pdf'
      ? collectDecorativeHeaderLayoutKeys(source.pages)
      : new Set<string>()
    const ocrResultCache = new Map<string, Promise<OcrRecognizeResult | null>>()
    const ocrBudget = {
      maxImages: Math.max(0, deps.maxOcrImages ?? DOCUMENT_MAX_OCR_IMAGES),
      usedHashes: new Set<string>()
    }
    const ocrSemaphore = createOcrSemaphore(normalizeOcrConcurrency(deps.ocrConcurrency))
    try {
      for (let pageIndex = 0; pageIndex < source.pages.length; pageIndex += 1) {
        const page = source.pages[pageIndex]!
        const blocks = await Promise.all(page.blocks.map((block) => recognizeBlock(
          block,
          source.assets,
          deps,
          signal,
          () => {
            stats.failed += 1
          },
          page,
          decorativeLayoutKeys,
          ocrResultCache,
          ocrBudget,
          ocrSemaphore
        )))
        throwIfAborted(signal)
        ocrBlocksByPage[pageIndex] = blocks
        ocrState = updateDocumentTaskProgress(ocrState, {
          completed: pageIndex + 1,
          total: source.pages.length
        })
        emitProgress(ocrState, deps)
      }
      ocrState = completeDocumentTaskPhase(ocrState)
      emitProgress(ocrState, deps)
    } catch (error) {
      if (isAbortError(error, signal)) {
        const partialSource: DocumentModel = {
          ...source,
          pages: source.pages.map((page, index) => ({
            ...page,
            blocks: ocrBlocksByPage[index] ?? page.blocks
          }))
        }
        return createCancelledResult(
          partialSource,
          partialSource,
          ocrState,
          deps,
          resolveDocumentLanguagePair(partialSource, languagePreference)
        )
      }
      const failed = { ...ocrState, status: 'failed' as const, errorCode: 'ocr-failed' }
      emitProgress(failed, deps)
      throw Object.assign(new Error('Document OCR failed', { cause: error }), { task: failed })
    }

    const ocrWarnings: DocumentWarning[] = []
    const ocrPages: DocumentModel['pages'] = source.pages.map((page, index) => {
      const blocks = ocrBlocksByPage[index] ?? page.blocks
      for (const block of blocks) collectOcrWarnings(block, page.pageId, ocrWarnings)
      return { ...page, blocks }
    })
    ocrSource = {
      ...source,
      pages: ocrPages,
      warnings: [
        ...source.warnings.filter((warning) => warning.code !== 'ocr-required'),
        ...ocrWarnings
      ]
    }
  }
  // 解析和 OCR 全部完成后只解析一次方向，后续所有请求共享同一个冻结语言对。
  const languageResolution = options.reusedLanguageResolution ??
    resolveDocumentLanguagePair(ocrSource, languagePreference)
  const languagePair = languageResolution.languagePair
  deps.publishLanguageResolution?.(languageResolution)
  const ocrFailedCount = stats.failed
  if (mode === 'ocr') {
    // OCR 原文模式不执行翻译，但任务阶段机仍要求按顺序经过 translate/layout，
    // 因此只推进内部状态而不发送 translate 进度，避免界面出现并未执行的翻译阶段。
    let exportState = moveDocumentTaskToPhase(ocrState, 'translate')
    exportState = moveDocumentTaskToPhase(exportState, 'layout')
    exportState = completeDocumentTaskPhase(moveDocumentTaskToPhase(exportState, 'export'))
    emitProgress(exportState, deps)
    const completionReport: DocumentCompletionReport = {
      jobId: exportState.jobId,
      generation: exportState.generation,
      documentId: ocrSource.documentId,
      modelFingerprint: deps.getModelFingerprint?.() ?? DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT,
      status: ocrFailedCount > 0 ? 'failed' : 'completed',
      total: 0,
      translated: 0,
      unchanged: 0,
      failed: ocrFailedCount,
      pending: 0,
      suspectUntranslated: 0,
      failedTargetIds: [],
      pendingTargetIds: [],
      suspectUntranslatedTargetIds: [],
      failureReasons: {},
      sourcePreference: languageResolution.sourcePreference,
      targetPreference: languageResolution.targetPreference,
      languagePair
    }
    const ocrTask = ocrFailedCount > 0
      ? {
          ...exportState,
          status: 'failed' as const,
          errorCode: 'ocr-failed',
          failedBlocks: ocrFailedCount,
          warningCount: ocrSource.warnings.length
        }
      : completeDocumentTask(exportState)
    emitProgress(ocrTask, deps)
    return {
      source: ocrSource,
      translation: ocrSource,
      task: ocrTask,
      completionReport,
      failedTargetIds: [],
      retryableTargetIds: [],
      sourcePreference: languageResolution.sourcePreference,
      targetPreference: languageResolution.targetPreference,
      languagePair,
      languageResolution,
      runMode: 'ocr'
    }
  }
  const targets = collectTranslationTargets(ocrSource)
  const totalTranslationUnits = targets.length
  stats = { completed: 0, total: totalTranslationUnits, failed: 0 }
  const failedTargetIds = new Set<string>()
  let translateState = moveDocumentTaskToPhase(ocrState, 'translate')
  emitProgress(translateState, deps)
  const targetContextSummaries = buildTargetContextSummaries(targets)
  const glossaryVersion = deps.glossary?.version ?? 'none'
  const parserVersion = deps.getParserVersion?.() ?? DOCUMENT_PARSER_VERSION
  const modelFingerprint = deps.getModelFingerprint?.() ??
    DOCUMENT_TRANSLATION_DEFAULT_MODEL_FINGERPRINT
  const cacheContext = {
    fileSha256: ocrSource.source.sha256,
    parserVersion,
    languagePair,
    modelFingerprint,
    glossaryVersion,
    protectionRulesVersion: DOCUMENT_PROTECTION_RULES_VERSION,
    translationProtocolVersion: DOCUMENT_TRANSLATION_PROTOCOL_VERSION
  }
  const cacheBaseKey = buildDocumentTranslationCacheKey(cacheContext)
  /** 读取目标级成功缓存；任何持久化异常都不得阻断翻译主任务。 */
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
  /** 写入目标级成功缓存；失败、取消或校验不通过时调用方不会调用。 */
  const writeTargetCache = async (
    target: TranslationTarget,
    translatedText: string
  ): Promise<void> => {
    if (!deps.writeTranslationCache || signal.aborted) return
    try {
      await deps.writeTranslationCache(`${cacheBaseKey}|target:${target.targetId}`, {
        sourceSha256: ocrSource.source.sha256,
        translationProtocolVersion: DOCUMENT_TRANSLATION_PROTOCOL_VERSION,
        languagePair: { ...languagePair },
        glossaryVersion,
        protectionRulesVersion: DOCUMENT_PROTECTION_RULES_VERSION,
        status: 'completed',
        translation: translatedText
      })
    } catch {
      // 缓存只是加速手段，写入失败不能改变已完成翻译的终态。
    }
  }
  /** 构造目标级请求上下文，确保合并批次与逐段回退复用同一术语约束。 */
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
   * 将成功目标写入缓存；完成报告会把空译文、疑似未翻译和表格映射失败排除在外。
   * @param target 已完成目标。
   * @param translatedText 已完成译文。
   * @returns 无返回值。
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
  const translatedPages: DocumentModel['pages'] = ocrSource.pages.map((page) => ({
    ...page,
    blocks: [...page.blocks]
  }))
  /**
   * 发布当前完整译文快照，未处理目标继续保留原文。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishTranslation = (): void => {
    if (signal.aborted) return
    deps.publishTranslation?.({
      ...ocrSource,
      pages: translatedPages.map((translatedPage) => ({
        ...translatedPage,
        blocks: [...translatedPage.blocks]
      }))
    })
  }
  const translationPublisher = createDocumentTranslationPublisher(
    publishTranslation,
    () => signal.aborted
  )

  // 翻译阶段一开始先发布完整原文占位，避免首个慢请求期间译文栏保持空白。
  translationPublisher.publishInitial()

  /**
   * 将完成目标写回其所属页面，并请求发布最新快照。
   * @param target 已完成翻译的目标。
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

  /**
   * 更新并发布翻译阶段进度；并发任务完成时只做一次状态提交。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishProgress = (): void => {
    if (signal.aborted) return
    translateState = updateDocumentTaskProgress(translateState, {
      completed: stats.completed,
      total: stats.total
    })
    emitProgress(translateState, deps)
  }

  /**
   * 预览合并批次中已完整接收的分段，最终校验前不推进统计。
   * @param item 当前翻译批次。
   * @param translation 当前累计响应。
   * @returns 无返回值。
   * @author zhenghq
   */
  const previewMergedTranslation = (
    item: DocumentTranslationBatch,
    translation: string
  ): void => {
    if (signal.aborted) return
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
  // 在创建批次前完成完整目标缓存预扫描；命中目标不进入提供方请求队列。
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
    stats.completed += 1
    commitTarget(target, cachedTranslation)
  }
  if (cachedTargetIds.size > 0) publishProgress()
  const batches = buildDocumentTranslationBatches(createDocumentBatchSegments(
    targets.filter((target) => !cachedTargetIds.has(target.targetId))
  ))

  /**
   * 应用单个分段译文；目标完成或失败时同步统计与写回。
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
    stats.completed += 1
    publishProgress()
    commitTarget(segment.target, applied.translation)
    await persistTargetCache(segment.target, applied.translation)
  }

  /**
   * 应用一个完整分段译文；表格行结构异常时逐单元格重新翻译。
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
        stats.completed += 1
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
    stats.completed += 1
    publishProgress()
    commitTarget(segment.target, applied.translation)
    await persistTargetCache(segment.target, applied.translation)
  }

  /**
   * 标记目标失败并保留原文；目标已收尾时不重复统计。
   * @param segment 失败分段。
   * @param reason 稳定失败原因。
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
    stats.completed += 1
    stats.failed += 1
    failedTargetIds.add(segment.target.targetId)
    publishProgress()
    // 流式增量可能已经写入错误语言，失败终态必须强制恢复原文。
    commitTarget(segment.target, segment.target.text)
  }

  /**
   * 合并批次失败或无法拆回时逐段翻译；单个分段失败只影响所属目标。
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
          stats.completed += 1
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
   * 处理一个翻译批次；合并结果无效或请求失败时自动逐段回退。
   * @param item 当前翻译批次。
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
              if (signal.aborted) return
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
        previewMergedTranslation(item, streamed)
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
     * 从共享队列领取批次并执行，保证活跃请求数不超过配置上限。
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
    publishProgress()
  } catch (error) {
    if (isAbortError(error, signal)) {
      translationPublisher.cancel()
      return createCancelledResult(
        ocrSource,
        // 取消后 onDelta 已因 signal.aborted 被丢弃；这里只快照取消前已接受的译文，
        // 不能从原始页面重建，否则会抹掉取消前已成功提交的目标。
        { ...ocrSource, pages: translatedPages },
        translateState,
        deps,
        languageResolution,
        undefined,
        targetStates
      )
    }
    translationPublisher.cancel()
    const failed = { ...translateState, status: 'failed' as const, errorCode: 'translation-failed' }
    emitProgress(failed, deps)
    throw Object.assign(new Error('Document translation failed'), { task: failed })
  }
  translationPublisher.flush()

  const completionReport = buildDocumentCompletionReport(
    ocrSource,
    {
      ...ocrSource,
      pages: translatedPages,
      warnings: ocrSource.warnings
    },
    translateState,
    targetStates,
    deps,
    languageResolution
  )
  const hasTranslationFailures = completionReport.failed + completionReport.pending +
    completionReport.suspectUntranslated > 0
  const translation: DocumentModel = {
    ...ocrSource,
    pages: translatedPages,
    warnings: [
      ...ocrSource.warnings,
      ...(hasTranslationFailures ? [{
        code: 'translation-partial',
        severity: 'warning' as const,
        message: 'Some content could not be translated and was kept in the source language.'
      }] : [])
    ]
  }
  return finalizeTranslationResult(
    ocrSource,
    translation,
    translateState,
    [...failedTargetIds],
    ocrFailedCount,
    deps,
    languageResolution,
    targetStates,
    [...cachedTargetIds]
  )
}
