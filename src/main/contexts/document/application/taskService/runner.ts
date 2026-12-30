import type { DocumentAsset, DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  failDocumentTask,
  requestDocumentTaskCancellation,
  type DocumentTaskState
} from '../../../../../shared/contexts/document/domain/documentTask.ts'
import {
  retryFailedDocumentTranslationPipeline,
  runDocumentTranslationPipeline,
  type DocumentPipelineResult
} from '../../../../documentTranslationPipeline.ts'
import {
  errorCode,
  isTerminalDocumentTaskStatus,
  type ActiveDocumentJob,
  type DocumentWorkspaceTaskServiceDependencies
} from './types.ts'

/** 文档任务运行的内部流程上下文；由任务服务提供依赖与事件发射能力。 */
export interface DocumentWorkspaceTaskRunnerContext {
  /** 任务服务依赖。 */
  dependencies: DocumentWorkspaceTaskServiceDependencies
  /** 读取任务资源字节。 */
  loadAsset(job: ActiveDocumentJob, asset: DocumentAsset): Promise<Uint8Array | null>
  /** 推送运行中进度。 */
  emitProgress(job: ActiveDocumentJob, task: DocumentTaskState): void
  /** 推送译文顶层区块增量更新。 */
  emitTranslationUpdates(
    job: ActiveDocumentJob,
    previous: DocumentModel,
    current: DocumentModel,
    completed: number,
    total: number
  ): void
  /** 推送终态事件。 */
  emitCompleted(job: ActiveDocumentJob, task: DocumentTaskState): void
}

/**
 * 执行解析、OCR、翻译和版面合成。
 * @param job 当前任务。
 * @param retryableTargetIds 本代际需要重试的目标快照。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function processDocumentWorkspaceJob(
  runtime: DocumentWorkspaceTaskRunnerContext,
  job: ActiveDocumentJob,
  reusedSource?: DocumentModel
): Promise<void> {
  let previousTranslation: DocumentModel | undefined
  let translationCompleted = 0
  let translationTotal = 0
  try {
    const result: DocumentPipelineResult = await runDocumentTranslationPipeline(
      job.input,
      job.task,
      job.controller.signal,
      {
        parse: async (input) => {
          const maxPages = runtime.dependencies.maxPages?.()
          const parsed = await runtime.dependencies.parse(
            input,
            (assetId, bytes) => {
              job.assetBytes.set(assetId, bytes)
            },
            job.controller.signal,
            maxPages !== undefined ? { maxPages } : undefined
          )
          job.source = parsed
          return parsed
        },
        loadAssetBytes: (asset) => runtime.loadAsset(job, asset),
        recognizeImage: (bytes, signal) => runtime.dependencies.recognizeImage(bytes, signal),
        translate: (text, signal, languagePair, onDelta, context) =>
          runtime.dependencies.translate(
            text,
            signal,
            job.request,
            languagePair,
            onDelta,
            context
          ),
        onProgress: (state) => {
          // 流水线会在返回结果前先发出终态；此时源模型与完成报告尚未回填到
          // 任务服务，必须等 result 到达后由 emitCompleted 统一发送权威快照。
          if (job.cancelled || job.settled || isTerminalDocumentTaskStatus(state.status)) return
          if (state.phase === 'translate') {
            translationCompleted = state.progress.completed
            translationTotal = state.progress.total
          }
          job.task = state
          runtime.emitProgress(job, state)
        },
        publishLanguageResolution: (languageResolution) => {
          job.languageResolution = languageResolution
        },
        publishTranslation: (translation) => {
          if (job.cancelled || job.settled || job.controller.signal.aborted) return
          job.translation = translation
          if (previousTranslation) {
            runtime.emitTranslationUpdates(
              job,
              previousTranslation,
              translation,
              translationCompleted,
              translationTotal
            )
          }
          previousTranslation = translation
          runtime.emitProgress(job, job.task)
        },
        concurrency: runtime.dependencies.getTranslationConcurrency?.(),
        ocrConcurrency: runtime.dependencies.getOcrConcurrency?.(),
        getModelFingerprint: runtime.dependencies.getModelFingerprint,
        maxOcrImages: runtime.dependencies.maxOcrImages?.(),
        glossary: runtime.dependencies.glossary?.(),
        readTranslationCache: runtime.dependencies.readTranslationCache,
        writeTranslationCache: runtime.dependencies.writeTranslationCache,
        getParserVersion: runtime.dependencies.getParserVersion,
        // 强制重译必须绕过历史成功缓存；普通失败重试继续沿用原请求设置。
        bypassCache: job.preserveTranslationOnFailure || job.request.bypassCache === true
      },
      {
        sourcePreference: job.request.sourceLang ?? 'auto',
        targetPreference: job.request.targetLang ?? 'auto'
      },
      job.request.mode ?? 'translation',
      reusedSource
        ? {
            reusedSource,
            ...(job.languageResolution
              ? { reusedLanguageResolution: job.languageResolution }
              : {})
          }
        : {}
    )
    if (job.cancelled) {
      runtime.emitCompleted(job, requestDocumentTaskCancellation(job.task))
      return
    }
    job.task = result.task
    job.source = result.source
    job.translation = result.translation
    job.languageResolution = result.languageResolution
    job.completionReport = result.completionReport
    job.failedTargetIds = result.failedTargetIds ?? result.completionReport?.failedTargetIds ?? []
    job.retryableTargetIds = result.retryableTargetIds ?? job.failedTargetIds
    job.cacheHitTargetIds = result.cacheHitTargetIds ?? []
    runtime.emitCompleted(job, result.task)
  } catch (error) {
    if (job.cancelled || job.controller.signal.aborted) {
      runtime.emitCompleted(job, requestDocumentTaskCancellation(job.task))
      return
    }
    const embeddedTask = error && typeof error === 'object' && 'task' in error
      ? (error as { task?: DocumentTaskState }).task
      : undefined
    job.task = embeddedTask ?? failDocumentTask(job.task, errorCode(error, 'run-failed'))
    runtime.emitCompleted(job, job.task)
  }
}

/**
 * 执行失败目标重试，并在完成后推送同一任务的新代际终态。
 * @param job 当前任务。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function retryDocumentWorkspaceJob(
  runtime: DocumentWorkspaceTaskRunnerContext,
  job: ActiveDocumentJob,
  retryableTargetIds: readonly string[]
): Promise<void> {
  const source = job.source
  const translation = job.translation
  const languageResolution = job.languageResolution
  if (!source || !translation || !languageResolution) {
    job.task = failDocumentTask(job.task, 'not-ready')
    runtime.emitCompleted(job, job.task)
    return
  }
  let previousTranslation: DocumentModel | undefined
  let retryCompleted = 0
  let retryTotal = retryableTargetIds.length
  try {
    const result = await retryFailedDocumentTranslationPipeline(
      source,
      translation,
      retryableTargetIds,
      job.task,
      job.controller.signal,
      {
        parse: async () => source,
        loadAssetBytes: (asset) => runtime.loadAsset(job, asset),
        recognizeImage: (bytes, signal) => runtime.dependencies.recognizeImage(bytes, signal),
        translate: (text, signal, languagePair, onDelta, context) =>
          runtime.dependencies.translate(
            text,
            signal,
            job.request,
            languagePair,
            onDelta,
            context
          ),
        onProgress: (state) => {
          // 与首次运行一致，终态只能由 result 驱动的 emitCompleted 发送。
          if (job.cancelled || job.settled || isTerminalDocumentTaskStatus(state.status)) return
          if (state.phase === 'translate') {
            retryCompleted = state.progress.completed
            retryTotal = state.progress.total
          }
          job.task = state
          runtime.emitProgress(job, state)
        },
        publishLanguageResolution: (languageResolution) => {
          job.languageResolution = languageResolution
        },
        publishTranslation: (nextTranslation) => {
          if (job.cancelled || job.settled || job.controller.signal.aborted) return
          job.translation = nextTranslation
          if (previousTranslation) {
            runtime.emitTranslationUpdates(
              job,
              previousTranslation,
              nextTranslation,
              retryCompleted,
              retryTotal
            )
          }
          previousTranslation = nextTranslation
          runtime.emitProgress(job, job.task)
        },
        concurrency: runtime.dependencies.getTranslationConcurrency?.(),
        ocrConcurrency: runtime.dependencies.getOcrConcurrency?.(),
        getModelFingerprint: runtime.dependencies.getModelFingerprint,
        maxOcrImages: runtime.dependencies.maxOcrImages?.(),
        glossary: runtime.dependencies.glossary?.(),
        readTranslationCache: runtime.dependencies.readTranslationCache,
        writeTranslationCache: runtime.dependencies.writeTranslationCache,
        getParserVersion: runtime.dependencies.getParserVersion,
        bypassCache: job.preserveTranslationOnFailure || job.request.bypassCache === true
      },
      languageResolution,
      { preserveTranslationOnFailure: job.preserveTranslationOnFailure }
    )
    if (job.cancelled) {
      runtime.emitCompleted(job, requestDocumentTaskCancellation(job.task))
      return
    }
    job.task = result.task
    job.source = result.source
    job.translation = result.translation
    job.languageResolution = result.languageResolution ?? languageResolution
    job.completionReport = result.completionReport
    job.failedTargetIds = result.failedTargetIds ?? result.completionReport?.failedTargetIds ?? []
    job.retryableTargetIds = result.retryableTargetIds ?? job.failedTargetIds
    job.cacheHitTargetIds = [...new Set([
      ...job.cacheHitTargetIds,
      ...(result.cacheHitTargetIds ?? [])
    ])]
    job.preserveTranslationOnFailure = false
    runtime.emitCompleted(job, result.task)
  } catch (error) {
    if (job.cancelled || job.controller.signal.aborted) {
      runtime.emitCompleted(job, requestDocumentTaskCancellation(job.task))
      return
    }
    const embeddedTask = error && typeof error === 'object' && 'task' in error
      ? (error as { task?: DocumentTaskState }).task
      : undefined
    job.task = embeddedTask ?? failDocumentTask(job.task, errorCode(error, 'run-failed'))
    runtime.emitCompleted(job, job.task)
  }
}
