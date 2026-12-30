/**
 * 文档工作台 assets 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentImageBlock } from '../../../../../shared/contexts/document/domain/documentTypes'
import type { DocumentAssetResult } from '../../../../../shared/types'
import { resolveDocumentPdfImageAssetLocation } from '../infrastructure/documentAssetRequest'
import {
  approvedDocumentSourceRequest,
  isReadOnlyDocumentTab
} from '../infrastructure/documentSourceAccess'
import type { DocumentWorkspaceTab } from '../domain/documentUiModel'
import { t } from '../application/documentWorkspaceLanguage.ts'
import { findDocumentAssetMetadata } from '../application/documentWorkspaceTabs.ts'
import { applyTranslationImageContentGeometry } from './documentWorkspaceLayout.ts'
import { scheduleTranslationPageLayout } from './documentWorkspaceTranslationLayout.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 释放当前所有文档图片 Blob URL，避免切换文件或重绘后泄漏内存。
 * @returns 无返回值。
 * @author zhenghq
 */
export function revokeAssetUrls(): void {
  documentState.assetRequests.clear()
  // 仍被译文 DOM 缓存引用的 Blob URL 必须保留，否则 Tab 切回时缓存图片全部失效。
  const keepTabIds = new Set(documentState.translationDomCache.cachedTabIds())
  for (const [key, url] of documentState.assetUrls) {
    if (keepTabIds.has(key.split(':')[0] ?? '')) continue
    URL.revokeObjectURL(url)
    documentState.assetUrls.delete(key)
  }
}

/**
 * 释放指定 Tab 的全部图片 Blob URL；译文 DOM 缓存淘汰或关闭 Tab 时调用。
 * @param tabId 待释放的 Tab 标识。
 * @returns 无返回值。
 * @author zhenghq
 */
export function revokeAssetUrlsForTab(tabId: string): void {
  for (const [key, url] of documentState.assetUrls) {
    if (!key.startsWith(`${tabId}:`)) continue
    URL.revokeObjectURL(url)
    documentState.assetUrls.delete(key)
  }
}

/**
 * 释放当前 HTML 源文预览 Blob URL，并清空请求身份。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseHtmlPreviewUrl(): void {
  if (documentState.htmlPreviewUrl) URL.revokeObjectURL(documentState.htmlPreviewUrl)
  documentState.htmlPreviewUrl = null
  documentState.htmlPreviewRequestIdentity = ''
}

/**
 * 读取图片资源并缓存 Blob URL；同一资源在单次任务内只读取一次。
 * @param block 待加载的图片区块。
 * @param tab 资源所属的文档 Tab。
 * @param pageIndex 图片所在页面索引。
 * @returns 可用于 img.src 的 Blob URL；资源不可用时返回 null。
 * @author zhenghq
 */
export async function resolveAssetUrl(
  jobId: string,
  block: DocumentImageBlock,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): Promise<string | null> {
  const assetId = block.assetId
  // 恢复态共用固定 jobId；缓存键同时包含 Tab、源文件 SHA 与页面，避免多 Tab 或跨页串图。
  const sourceSha256 = tab.selection.sha256
  const cacheKey = `${tab.id}:${sourceSha256}:${assetId}:${pageIndex}`
  const cached = documentState.assetUrls.get(cacheKey)
  if (cached) return cached
  const pending = documentState.assetRequests.get(cacheKey)
  if (pending) return pending
  const requestEpoch = documentState.assetUrlEpoch
  const request = (async (): Promise<string | null> => {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const approvedSource = isReadOnlyDocumentTab(tab)
          ? approvedDocumentSourceRequest(tab)
          : null
        const asset: DocumentAssetResult = isReadOnlyDocumentTab(tab)
          ? approvedSource
            ? await (async (): Promise<DocumentAssetResult> => {
                const metadata = findDocumentAssetMetadata(tab, assetId)
                const pdfLocation = resolveDocumentPdfImageAssetLocation(
                  tab.snapshot?.source ?? tab.snapshot?.translation,
                  block,
                  pageIndex
                )
                return window.api.getApprovedDocumentAsset({
                  ...approvedSource,
                  assetId,
                  assetSha256: metadata?.sha256 ?? '',
                  assetByteLength: metadata?.byteLength ?? 0,
                  ...(metadata?.storageKey ? { storageKey: metadata.storageKey } : {}),
                  ...(metadata?.mimeType ? { mimeType: metadata.mimeType } : {}),
                  ...(pdfLocation
                    ? { pageIndex: pdfLocation.pageIndex, bbox: pdfLocation.bbox }
                    : block.bbox && approvedSource.format === 'pdf'
                      ? { bbox: block.bbox }
                      : {})
                })
              })()
            : { ok: false, code: 'asset-not-found' }
          : await window.api.getDocumentAsset(jobId, assetId)
        if (requestEpoch !== documentState.assetUrlEpoch) return null
        if (!asset.ok || !asset.bytes) return null
        const bytes = new Uint8Array(asset.bytes)
        const url = URL.createObjectURL(new Blob([bytes], {
          type: asset.mimeType ?? 'application/octet-stream'
        }))
        if (requestEpoch !== documentState.assetUrlEpoch) {
          URL.revokeObjectURL(url)
          return null
        }
        documentState.assetUrls.set(cacheKey, url)
        return url
      } catch {
        if (requestEpoch !== documentState.assetUrlEpoch) return null
        if (attempt < 2) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 80 * (attempt + 1)))
        }
      }
    }
    return null
  })()
  documentState.assetRequests.set(cacheKey, request)
  try {
    return await request
  } finally {
    if (documentState.assetRequests.get(cacheKey) === request) documentState.assetRequests.delete(cacheKey)
  }
}

/**
 * 在图片区块内追加独立占位提示，避免资源异步失败时覆盖已经挂载的 OCR 文字层。
 * @param wrapper 图片区块容器。
 * @param block 图片区块。
 * @param state 占位状态；pending 表示等待 OCR，error 表示原图不可用。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderDocumentImagePlaceholder(
  wrapper: HTMLElement,
  block: DocumentImageBlock,
  state: 'pending' | 'error' = 'pending'
): void {
  wrapper.querySelector<HTMLElement>(':scope > .document-image-placeholder')?.remove()
  const placeholder = document.createElement('span')
  placeholder.className = 'document-image-placeholder'
  placeholder.dataset.state = state
  placeholder.textContent = state === 'error'
    ? t('document.imageUnavailable')
    : block.alt || t('document.ocr.pendingRender')
  wrapper.append(placeholder)
}

/**
 * 加载图片资源并同步占位状态；失败时移除空图片节点并显示可读占位。
 * @param wrapper 图片区块容器。
 * @param image 待加载的图片元素。
 * @param block 图片区块。
 * @param jobId 图片所属任务标识。
 * @param tab 图片所属文档 Tab。
 * @param pageIndex 图片所在页面索引。
 * @returns 无返回值。
 * @author zhenghq
 */
export function loadDocumentImageAsset(
  wrapper: HTMLElement,
  image: HTMLImageElement,
  block: DocumentImageBlock,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): void {
  // 异步资源返回时旧页面可能已被新快照替换；只有仍挂载的当前图片才允许更新状态。
  const isCurrentImage = (): boolean =>
    wrapper.isConnected &&
    image.parentElement === wrapper &&
    wrapper.querySelector(':scope > img.document-page-image') === image
  wrapper.dataset.assetState = 'loading'
  void resolveAssetUrl(jobId, block, tab, pageIndex).then((url) => {
    if (!url) {
      if (!isCurrentImage()) return
      wrapper.dataset.assetState = 'error'
      delete wrapper.dataset.pending
      image.remove()
      renderDocumentImagePlaceholder(wrapper, block, 'error')
      scheduleTranslationPageLayout()
      return
    }
    image.addEventListener('load', () => {
      if (!isCurrentImage()) return
      wrapper.dataset.assetState = 'loaded'
      delete wrapper.dataset.pending
      // 图片加载完成后按自然尺寸计算居中内容框。
      applyTranslationImageContentGeometry(wrapper, image, block)
      scheduleTranslationPageLayout()
    }, { once: true })
    image.addEventListener('error', () => {
      if (!isCurrentImage()) return
      wrapper.dataset.assetState = 'error'
      delete wrapper.dataset.pending
      image.remove()
      renderDocumentImagePlaceholder(wrapper, block, 'error')
      scheduleTranslationPageLayout()
    }, { once: true })
    image.src = url
  })
}
