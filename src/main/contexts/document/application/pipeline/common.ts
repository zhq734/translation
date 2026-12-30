import type { DocumentTaskState } from '../../../../../shared/contexts/document/domain/documentTask.ts'
import {
  DOCUMENT_OCR_DEFAULT_CONCURRENCY,
  DOCUMENT_OCR_MAX_CONCURRENCY,
  DOCUMENT_TRANSLATION_DEFAULT_CONCURRENCY,
  DOCUMENT_TRANSLATION_MAX_CONCURRENCY,
  type DocumentPipelineDeps,
  type TargetTranslationState
} from './types.ts'

/**
 * 判断异常是否由主动取消引起。
 * @param error 待判断异常。
 * @param signal 当前取消信号。
 * @returns 是否属于取消。
 * @author zhenghq
 */
export function isAbortError(error: unknown, signal: AbortSignal): boolean {
  return signal.aborted || (error instanceof Error && error.name === 'AbortError')
}

/**
 * 发送当前任务进度。
 * @param state 当前任务状态。
 * @param deps 流水线依赖。
 * @returns 无返回值。
 * @author zhenghq
 */
export function emitProgress(state: DocumentTaskState, deps: DocumentPipelineDeps): void {
  deps.onProgress({ ...state, progress: { ...state.progress } })
}

/**
 * 提取文本首尾空白，供合并翻译拆回后恢复原有排版。
 * @param text 原始文本。
 * @returns 首部与尾部空白。
 * @author zhenghq
 */
export function splitBoundaryWhitespace(text: string): { leading: string; trailing: string } {
  const leading = text.match(/^\s*/u)?.[0] ?? ''
  const trailing = text.match(/\s*$/u)?.[0] ?? ''
  return {
    leading,
    trailing: text.length > leading.length ? trailing : ''
  }
}

/**
 * 在异步翻译返回后确认任务仍可继续，主动取消时抛出标准 AbortError。
 * @param signal 当前取消信号。
 * @returns 无返回值。
 * @author zhenghq
 */
export function throwIfAborted(signal: AbortSignal): void {
  if (!signal.aborted) return
  const error = new Error('Document translation aborted')
  error.name = 'AbortError'
  throw error
}

/**
 * 规范化文档翻译并发数。
 * @param concurrency 可选并发数。
 * @returns 1 到 8 之间的整数。
 * @author zhenghq
 */
export function normalizeTranslationConcurrency(concurrency: number | undefined): number {
  if (!Number.isFinite(concurrency)) return DOCUMENT_TRANSLATION_DEFAULT_CONCURRENCY
  return Math.min(
    DOCUMENT_TRANSLATION_MAX_CONCURRENCY,
    Math.max(1, Math.floor(concurrency as number))
  )
}

/**
 * 规范化文档 OCR 并发数。
 * @param concurrency 可选并发数。
 * @returns 1 到 4 之间的整数。
 * @author zhenghq
 */
export function normalizeOcrConcurrency(concurrency: number | undefined): number {
  if (!Number.isFinite(concurrency)) return DOCUMENT_OCR_DEFAULT_CONCURRENCY
  return Math.min(
    DOCUMENT_OCR_MAX_CONCURRENCY,
    Math.max(1, Math.floor(concurrency as number))
  )
}

/** 限制实际 OCR 调用数量的轻量信号量。 */
export interface OcrSemaphore {
  /**
   * 在并发名额可用时执行识别任务。
   * @param task 实际识别任务。
   * @returns 识别任务结果。
   * @author zhenghq
   */
  run<T>(task: () => Promise<T>): Promise<T>
}

/**
 * 创建带等待队列的 OCR 信号量；只包裹识别调用，不阻塞资源读取和页面渲染。
 * @param concurrency 已规范化的最大并发数。
 * @returns OCR 信号量。
 * @author zhenghq
 */
export function createOcrSemaphore(concurrency: number): OcrSemaphore {
  let active = 0
  const waiters: Array<() => void> = []

  /**
   * 释放一个 OCR 并发名额并唤醒最早等待者。
   * @returns 无返回值。
   * @author zhenghq
   */
  const release = (): void => {
    active -= 1
    waiters.shift()?.()
  }

  return {
    async run<T>(task: () => Promise<T>): Promise<T> {
      if (active >= concurrency) {
        await new Promise<void>((resolve) => waiters.push(resolve))
      }
      active += 1
      try {
        return await task()
      } finally {
        release()
      }
    }
  }
}

/**
 * 还原目标译文的首尾空白；空译文回退为原文。
 * @param state 目标翻译状态。
 * @param translated 合并后的译文。
 * @returns 可写回模型的最终译文。
 * @author zhenghq
 */
export function restoreTargetWhitespace(state: TargetTranslationState, translated: string): string {
  if (!translated.trim()) return state.target.text
  if (state.target.kind === 'table-row') return translated
  return `${state.target.leadingWhitespace}${translated.trim()}${state.target.trailingWhitespace}`
}
