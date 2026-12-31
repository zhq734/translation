import type { WebDomSnapshotNode, WebImageCandidate, WebPageMeta } from '../../../../shared/contexts/webReader/domain/webPageTranslation'
import { translateMain } from '../../core/application/messages'

/** 网页主文档可提取状态。 */
export interface WebDocumentReadiness {
  readyState: 'loading' | 'interactive' | 'complete'
  hasRoot: boolean
  url: string
}

/** 构造读取网页主文档状态的脚本。 */
export function buildWebDocumentReadyScript(): string {
  return `(() => ({
    readyState: document.readyState,
    hasRoot: Boolean(document.body || document.documentElement),
    url: location.href
  }))()`
}

class WebTextExtractionTimeoutError extends Error {}

/** 带超时执行只读提取操作，避免远程页面脚本长期占用翻译流程。 */
export async function executeWebTextExtraction(
  execute: () => Promise<{ snapshot: WebDomSnapshotNode; imageCandidates?: WebImageCandidate[]; pageMeta: WebPageMeta }>,
  timeoutMs = 5000
): Promise<{ snapshot: WebDomSnapshotNode; imageCandidates: WebImageCandidate[]; pageMeta: WebPageMeta }> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const result = await Promise.race([
      execute(),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new WebTextExtractionTimeoutError()), timeoutMs) })
    ])
    return { snapshot: result.snapshot, imageCandidates: Array.isArray(result.imageCandidates) ? result.imageCandidates : [], pageMeta: result.pageMeta }
  } catch (error) {
    throw new Error(translateMain(error instanceof WebTextExtractionTimeoutError
      ? 'webReader.error.extractionTimeout'
      : 'webReader.error.extractionFailed'))
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/** 等待主文档根节点可用，不要求 DOMContentLoaded 或其他资源加载结束。 */
export async function waitForWebDocumentReady(
  execute: () => Promise<WebDocumentReadiness>,
  timeoutMs = 10000,
  intervalMs = 50
): Promise<WebDocumentReadiness> {
  const deadline = Date.now() + Math.max(0, timeoutMs)
  let last: WebDocumentReadiness | undefined
  while (Date.now() <= deadline) {
    try {
      const readiness = await execute()
      last = readiness
      if (readiness.hasRoot) return readiness
    } catch {
      // 页面导航切换期间 executeJavaScript 可能暂时失败，继续等待下一次状态检查。
    }
    const remaining = deadline - Date.now()
    if (remaining <= 0) break
    await new Promise<void>((resolve) => setTimeout(resolve, Math.min(Math.max(0, intervalMs), remaining)))
  }
  throw new Error(translateMain(last?.hasRoot ? 'webReader.error.documentNotReady' : 'webReader.error.rootNotReady'))
}
