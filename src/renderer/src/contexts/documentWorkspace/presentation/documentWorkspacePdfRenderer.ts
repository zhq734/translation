/**
 * 文档工作台 pdfRenderer 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import * as pdfjsModule from 'pdfjs-dist/legacy/build/pdf.js'
import type { DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes'
import type { DocumentSourceResult } from '../../../../../shared/types'
import { runAfterNextPaint } from '../application/documentDeferredTranslationRender'
import { sourcePageCount } from '../infrastructure/documentElements'
import {
  approvedDocumentSourceRequest,
  isReadOnlyDocumentTab,
  resolveAuthorizedDocumentSourceRequest
} from '../infrastructure/documentSourceAccess'
import type { DocumentWorkspaceTab } from '../domain/documentUiModel'
import { t } from '../application/documentWorkspaceLanguage.ts'
import { cleanupPdfPreview } from '../application/documentWorkspaceTabLifecycle.ts'
import { markDocumentTargetStatuses } from '../application/documentWorkspaceTaskStatus.ts'
import { documentPageContentWidth } from './documentWorkspaceLayout.ts'
import { createPdfOcrTextLayer } from './documentWorkspaceOcrRenderer.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 使用 PDF.js 将 PDF 逐页绘制到 Canvas，保留原始字体、公式与版面。
 * 只有原文侧使用该渲染器；译文侧始终由结构化流式 DOM 承载。
 * @param container 源文预览滚动容器。
 * @param model 当前文档模型，用于同步页面占位尺寸。
 * @param jobId 文档所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param onFirstPageReady 首张 Canvas 完成绘制后的可选回调。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function renderPdfPages(
  container: HTMLElement,
  model: DocumentModel | undefined,
  jobId: string,
  tab: DocumentWorkspaceTab,
  onFirstPageReady?: () => void
): Promise<void> {
  cleanupPdfPreview(container)
  const renderToken = Symbol('pdf-preview')
  documentState.pdfRenderTokens.set(container, renderToken)
  container.replaceChildren()
  container.dataset.previewKind = 'paged'
  const loading = document.createElement('p')
  loading.className = 'document-empty-state'
  loading.textContent = t('document.waitingSource')
  container.append(loading)

  const sha256 = tab.selection.sha256
  // Tab 切换重渲染时按文件指纹复用已解析文档，避免重新读取 44MB 源字节并重新解析。
  let pdfDocument: Awaited<ReturnType<typeof pdfjsModule.getDocument>['promise']> | null =
    documentState.documentPdfDocumentCache.get(sha256)
  // 缓存命中的文档归缓存所有；渲染器只销毁自己新解析、尚未写入缓存的文档。
  let ownsPdfDocument = pdfDocument === null
  let firstPageReadyNotified = false
  let firstPageReadyFallbackTimer: number | null = null
  // 清理首屏兜底计时器，避免已绘制页面后再次触发译文构建。
  const clearFirstPageReadyFallback = (): void => {
    if (firstPageReadyFallbackTimer === null) return
    window.clearTimeout(firstPageReadyFallbackTimer)
    firstPageReadyFallbackTimer = null
  }
  // IntersectionObserver 的 root 必须是真正的滚动容器；previewHost 自身随内容增长，
  // 以它为 root 会让所有页面永远相交，Tab 切换时几十页并发绘制会挤占当前页首帧。
  const pdfScrollRoot = container.closest<HTMLElement>('#document-source-content, #document-translation-content')
  const observer = new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue
      const article = entry.target as HTMLElement
      observer.unobserve(article)
      void renderVisiblePage(article)
    }
  }, { root: pdfScrollRoot ?? container, rootMargin: '600px 0px' })
  const renderTasks = new Set<{ cancel(): void; promise: Promise<void> }>()
  let disposed = false
  const cleanup = (): void => {
    if (disposed) return
    disposed = true
    clearFirstPageReadyFallback()
    observer.disconnect()
    for (const renderTask of renderTasks) renderTask.cancel()
    renderTasks.clear()
    if (documentState.pdfRenderTokens.get(container) === renderToken) documentState.pdfRenderTokens.delete(container)
    if (documentState.pdfPreviewCleanups.get(container) === cleanup) documentState.pdfPreviewCleanups.delete(container)
    if (pdfDocument && ownsPdfDocument) void pdfDocument.destroy().catch(() => undefined)
    pdfDocument = null
  }
  documentState.pdfPreviewCleanups.set(container, cleanup)
  const isCurrentRender = (): boolean => !disposed &&
    container.isConnected &&
    documentState.pdfRenderTokens.get(container) === renderToken
  // 在首张可见 PDF 页面完成后放行译文构建；隐藏或加载失败时由兜底计时器放行。
  const notifyFirstPageReady = (): void => {
    if (firstPageReadyNotified || !onFirstPageReady || !isCurrentRender()) return
    firstPageReadyNotified = true
    clearFirstPageReadyFallback()
    runAfterNextPaint(() => {
      if (!isCurrentRender()) return
      try {
        onFirstPageReady()
      } catch (error) {
        console.error('document-pdf-first-page-ready-failed', error instanceof Error ? error.name : 'unknown')
      }
    })
  }
  const renderVisiblePage = async (article: HTMLElement): Promise<void> => {
    if (!pdfDocument || !isCurrentRender() || article.dataset.pdfRendered === 'true') return
    article.dataset.pdfRendered = 'true'
    const pageNumber = Number(article.dataset.pageNumber)
    const canvas = article.querySelector<HTMLCanvasElement>('.document-pdf-canvas')
    if (!Number.isSafeInteger(pageNumber) || pageNumber <= 0 || !canvas) return
    try {
      const page = await pdfDocument.getPage(pageNumber)
      if (!isCurrentRender()) return
      const baseViewport = page.getViewport({ scale: 1 })
      const width = documentPageContentWidth(container)
      const scale = Math.max(0.25, width / baseViewport.width)
      const viewport = page.getViewport({ scale })
      const maxDeviceScale = Math.min(2, Math.max(1, window.devicePixelRatio || 1))
      canvas.width = Math.max(1, Math.floor(viewport.width * maxDeviceScale))
      canvas.height = Math.max(1, Math.floor(viewport.height * maxDeviceScale))
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      const canvasContext = canvas.getContext('2d', { alpha: false })
      if (!canvasContext) throw new Error('canvas-context-unavailable')
      // PDF.js 的透明页面必须显式铺白底，否则深色主题下空白区域会被合成成黑色。
      canvasContext.fillStyle = '#ffffff'
      canvasContext.fillRect(0, 0, canvas.width, canvas.height)
      const renderTask = page.render({
        canvasContext,
        viewport,
        background: '#ffffff',
        transform: maxDeviceScale === 1 ? undefined : [maxDeviceScale, 0, 0, maxDeviceScale, 0, 0]
      })
      renderTasks.add(renderTask)
      await renderTask.promise
      renderTasks.delete(renderTask)
      if (!isCurrentRender()) return
    } catch (error) {
      article.dataset.pdfRendered = 'false'
      if (!isCurrentRender()) return
      console.error('document-pdf-page-render-failed', error instanceof Error ? error.name : 'unknown')
    } finally {
      notifyFirstPageReady()
    }
  }
  try {
    if (!pdfDocument) {
      // 文件选择阶段已经授权路径与文件指纹，任务接受前也能安全读取原始 PDF。
      const approvedSource = resolveAuthorizedDocumentSourceRequest(
        tab,
        isReadOnlyDocumentTab,
        approvedDocumentSourceRequest
      )
      let source: DocumentSourceResult
      if (approvedSource) {
        source = await window.api.getApprovedDocumentSource(approvedSource)
        // 授权读取失败时，活动任务仍可回退到主进程内存中的受控源字节。
        if (!source.ok && !isReadOnlyDocumentTab(tab) && jobId) {
          source = await window.api.getDocumentSource(jobId)
        }
      } else if (!isReadOnlyDocumentTab(tab) && jobId) {
        source = await window.api.getDocumentSource(jobId)
      } else {
        source = { ok: false, code: 'source-not-approved' }
      }
      if (!source.ok || !source.bytes) throw new Error(source.code ?? 'source-not-found')
      if (!isCurrentRender()) return
      const loadingTask = pdfjsModule.getDocument({
        data: new Uint8Array(source.bytes),
        isEvalSupported: false,
        useSystemFonts: true
      })
      pdfDocument = await loadingTask.promise
      // 内容只与文件指纹相关；即便渲染已过期，解析结果仍可服务同文件的下一次渲染。
      documentState.documentPdfDocumentCache.set(sha256, pdfDocument)
      ownsPdfDocument = false
    }
    if (!isCurrentRender()) return
    container.replaceChildren()
    const contentWidth = documentPageContentWidth(container)
    for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
      // 先使用解析模型中的原始页面尺寸同步建立占位，避免 83 页 PDF 在首屏前
      // 逐页等待 PDF.js getPage。真实页面只在进入视口后加载和绘制。
      const modelPage = model?.pages[pageNumber - 1]
      // 解析模型尚未到达时先按标准 PDF 页面尺寸建立同步占位，保证原始 PDF 可以
      // 在 OCR/翻译完成前显示；可见页加载后再用 PDF.js 的真实 viewport 纠正尺寸。
      const sourceWidth = modelPage?.width ?? 612
      const sourceHeight = modelPage?.height ?? 792
      if (!Number.isFinite(sourceWidth) || !Number.isFinite(sourceHeight) ||
        !sourceWidth || !sourceHeight || sourceWidth <= 0 || sourceHeight <= 0) {
        continue
      }
      const scale = Math.max(0.25, contentWidth / sourceWidth)
      const viewportWidth = sourceWidth * scale
      const viewportHeight = sourceHeight * scale
      const article = document.createElement('article')
      article.className = 'document-pdf-page'
      article.dataset.pageNumber = String(pageNumber)
      article.style.setProperty('--document-pdf-page-width', `${viewportWidth}px`)
      article.style.setProperty('--document-pdf-page-height', `${viewportHeight}px`)
      article.style.setProperty('--document-pdf-source-width', String(sourceWidth))
      article.style.setProperty('--document-pdf-source-height', String(sourceHeight))
      const canvas = document.createElement('canvas')
      canvas.className = 'document-pdf-canvas'
      canvas.style.width = `${viewportWidth}px`
      canvas.style.height = `${viewportHeight}px`
      article.append(canvas)
      // 扫描页的可见文字由 PDF.js Canvas 绘制，透明 DOM 文字层只负责检索和选择。
      if (modelPage) {
        const textLayer = createPdfOcrTextLayer(modelPage)
        if (textLayer) article.append(textLayer)
      }
      container.append(article)
      observer.observe(article)
    }
    // PDF.js 首屏占位完成后重新应用目标状态，避免异步替换 DOM 丢失失败与缓存标记。
    if (tab.id === documentState.activeDocumentTabId && tab.snapshot) markDocumentTargetStatuses(tab.snapshot)
    sourcePageCount.textContent = t('document.pageCount', { count: pdfDocument.numPages })
    // 原文栏可能因单栏阅读模式暂时隐藏，或首屏页绘制异常；不能因此永久阻塞译文构建。
    if (onFirstPageReady && !firstPageReadyNotified) {
      firstPageReadyFallbackTimer = window.setTimeout(notifyFirstPageReady, 1200)
    }
  } catch (error) {
    if (!isCurrentRender()) return
    console.error('document-pdf-preview-failed', error instanceof Error ? error.name : 'unknown')
    container.replaceChildren()
    const failed = document.createElement('p')
    failed.className = 'document-empty-state'
    failed.textContent = t('document.run.failed')
    container.append(failed)
    notifyFirstPageReady()
  }
}

/**
 * 在解析模型到达前直接挂载原始 PDF 预览宿主。
 * @param container 源文预览滚动容器。
 * @param jobId 文档所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderPendingPdfSourcePreview(
  container: HTMLElement,
  jobId: string,
  tab: DocumentWorkspaceTab
): void {
  cleanupPdfPreview(container)
  const previewHost = document.createElement('div')
  previewHost.className = 'document-preview-host'
  previewHost.dataset.previewKind = 'paged'
  previewHost.dataset.documentFormat = 'pdf'
  container.dataset.previewKind = 'paged'
  container.replaceChildren(previewHost)
  documentState.renderedSourcePreviewIdentity = `pdf-pending:${tab.selection.sha256}`
  documentState.renderedSourcePreviewTabId = tab.id
  documentState.renderedSourcePreviewSha256 = tab.selection.sha256
  void renderPdfPages(previewHost, undefined, jobId, tab)
}
