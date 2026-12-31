import {
  DOCUMENT_TRANSLATION_PUBLISH_INTERVAL_MS,
  type DocumentTranslationPublisher,
  type StreamedMergedSegment
} from './types.ts'

/**
 * 创建译文流式发布器；第一帧立即发送以保证首段可见，之后按固定间隔合并。
 * @param publish 实际发布整份译文快照的回调。
 * @param isAborted 当前任务是否已取消。
 * @param intervalMs 合并窗口毫秒数。
 * @returns 可请求、强制刷新和取消的发布器。
 * @author zhenghq
 */
export function createDocumentTranslationPublisher(
  publish: () => void,
  isAborted: () => boolean,
  intervalMs = DOCUMENT_TRANSLATION_PUBLISH_INTERVAL_MS
): DocumentTranslationPublisher {
  let timer: ReturnType<typeof setTimeout> | null = null
  let pending = false
  let hasPublished = false

  /**
   * 发送当前最新快照，并保留窗口内尚未发送的请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  const flush = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (!pending) return
    pending = false
    if (isAborted()) return
    hasPublished = true
    publish()
  }

  /**
   * 请求一次流式快照发布；首个请求同步发送，后续请求合并到窗口尾沿。
   * @returns 无返回值。
   * @author zhenghq
   */
  const request = (): void => {
    if (isAborted()) return
    pending = true
    if (!hasPublished) {
      flush()
      return
    }
    if (timer !== null) return
    timer = setTimeout(() => {
      timer = null
      flush()
    }, Math.max(1, Math.floor(intervalMs)))
  }

  /**
   * 取消待发送快照，避免任务结束后继续推送流式内容。
   * @returns 无返回值。
   * @author zhenghq
   */
  const cancel = (): void => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    pending = false
  }

  /**
   * 立即发送初始占位快照，并保持首个流式增量仍可同步发布。
   * @returns 无返回值。
   * @author zhenghq
   */
  const publishInitial = (): void => {
    if (isAborted()) return
    pending = true
    flush()
    hasPublished = false
  }

  return { publishInitial, request, flush, cancel }
}

/**
 * 去掉流式响应中尚未接收完整的分段标记，同时保留标记后的正文。
 * @param text 当前累计的合并批次响应。
 * @returns 不含残缺尾部标记的文本。
 * @author zhenghq
 */
export function stripIncompleteSegmentMarker(text: string): string {
  // 仅处理响应尾部仍可能继续增长为 ST-SEG 的片段，正文中的完整方括号不受影响。
  return text.replace(/\[\[\[\s*(?:S(?:T(?:-(?:S(?:E(?:G(?:-\d*)?)?)?)?)?)?)?\s*\]*$/u, '')
}

/**
 * 从合并批次流式响应中读取当前可发布的分段译文。
 * @param translation 当前累计的完整响应。
 * @param segmentCount 批次包含的分段总数。
 * @returns 按分段顺序排列且已可安全展示的译文。
 * @author zhenghq
 */
export function readStreamedMergedSegments(
  translation: string,
  segmentCount: number
): StreamedMergedSegment[] {
  const pattern = /\[\[\[\s*ST-SEG-(\d+)\s*\]\]\]/gu
  const markers: Array<{ index: number; start: number; end: number }> = []
  let match: RegExpExecArray | null
  while ((match = pattern.exec(translation)) !== null) {
    markers.push({ index: Number(match[1]), start: match.index, end: match.index + match[0].length })
  }

  const streamed: StreamedMergedSegment[] = []
  let expectedIndex = 0
  let segmentStart = 0
  for (const marker of markers) {
    if (marker.index !== expectedIndex || expectedIndex >= segmentCount) break
    const part = translation.slice(segmentStart, marker.start).trim()
    if (part) streamed.push({ index: expectedIndex, translation: part })
    expectedIndex += 1
    segmentStart = marker.end
  }
  if (expectedIndex < segmentCount) {
    const current = stripIncompleteSegmentMarker(translation.slice(segmentStart)).trim()
    if (current) streamed.push({ index: expectedIndex, translation: current })
  }
  return streamed
}
