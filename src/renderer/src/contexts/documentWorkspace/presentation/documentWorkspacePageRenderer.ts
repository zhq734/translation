/**
 * 文档工作台 pageRenderer 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type {
  DocumentBlock,
  DocumentImageBlock,
  DocumentModel,
  DocumentPage,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes'
import { TRANSLATION_WATERMARK_LOGO_PATH } from '../../../../../shared/translationWatermark'
import type { DocumentSourceResult } from '../../../../../shared/types'
import {
  createDocumentImageOverlayGroup,
  resolveDocumentImageOverlayBounds
} from '../domain/documentImageOverlayLayout'
import { resolveDocumentImageStackBounds } from '../domain/documentImageStackLayout'
import {
  occupiesDocumentTranslationFlow,
  resolveTranslationFlowGroupGeometry,
  resolveTranslationWatermarkHorizontalOffset
} from '../domain/documentPdfLayout'
import {
  approvedDocumentSourceRequest,
  isReadOnlyDocumentTab
} from '../infrastructure/documentSourceAccess'
import {
  applyScalableTextStyle,
  effectiveTextStyle
} from '../domain/documentTextStyle'
import type {
  DocumentRenderSide,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import { t } from '../application/documentWorkspaceLanguage.ts'
import { releaseHtmlPreviewUrl } from './documentWorkspaceAssets.ts'
import {
  renderBlock,
  renderImageBlock,
  renderImageStackBlock,
  renderTextBlock
} from './documentWorkspaceBlockRenderer.ts'
import {
  appendTranslationFlowBlock,
  hasPageGeometry,
  hasVisibleFlowContent,
  pdfFlowGapBefore
} from './documentWorkspaceLayout.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 创建单页容器并渲染全部区块。
 * @param page 文档页面。
 * @param side 当前渲染侧。
 * @param translationInitialScale 译文页初始缩放比例。
 * @param jobId 页面所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param layoutOverride 可选的页面布局覆盖；独立图片必须让原文和译文共用绝对布局。
 * @returns 页面元素。
 * @author zhenghq
 */
export function renderPage(
  page: DocumentPage,
  side: DocumentRenderSide,
  translationInitialScale: number,
  jobId: string,
  tab: DocumentWorkspaceTab,
  layoutOverride?: 'absolute' | 'translation-flow' | 'flow'
): HTMLElement {
  const element = document.createElement('article')
  element.className = 'document-page'
  element.dataset.pageId = page.pageId
  element.dataset.sourceWidth = String(Math.max(1, page.width))
  element.style.width = `${Math.max(1, page.width)}px`
  element.style.height = `${Math.max(1, page.height)}px`
  element.style.setProperty('--document-page-width', `${Math.max(1, page.width)}px`)
  element.style.setProperty('--document-page-height', `${Math.max(1, page.height)}px`)
  // aspect-ratio 只接受无单位数字，单独写入比例变量，避免页面宽高带 px 后整条规则失效。
  element.style.setProperty(
    '--document-page-aspect-ratio',
    `${Math.max(1, page.width)} / ${Math.max(1, page.height)}`
  )
  if (page.background?.kind === 'solid') {
    element.style.backgroundColor = page.background.color
  }
  const hasGeometry = page.blocks.some(hasPageGeometry)
  if (side === 'translation' && hasGeometry) {
    // PDF 译文页统一使用纸张主题兜底；显式页面底色已在前面覆盖，空白页也不能露出深色容器。
    element.style.backgroundColor = 'var(--document-paper-bg)'
  }
  // 独立图片的原文和译文都使用绝对布局与统一 zoom，避免两侧适配按钮采用不同缩放路径。
  const layout = layoutOverride ?? (side === 'translation' && hasGeometry
    ? 'translation-flow'
    : hasGeometry ? 'absolute' : 'flow')
  element.dataset.layout = layout
  let previousBottom = 0
  let previousBlock: DocumentBlock | undefined
  let activeFlowGroup: HTMLElement | undefined
  let activeFlowGroupId: string | undefined
  const flowGroupBlocks = new Map<string, DocumentBlock[]>()
  for (const block of page.blocks) {
    if (!block.flowGroupId) continue
    const groupBlocks = flowGroupBlocks.get(block.flowGroupId) ?? []
    groupBlocks.push(block)
    flowGroupBlocks.set(block.flowGroupId, groupBlocks)
  }
  const imageStackBlocks = new Map<string, DocumentImageBlock[]>()
  const imageOverlayImages = new Map<string, DocumentImageBlock[]>()
  const imageOverlayTexts = new Map<string, DocumentTextBlock[]>()
  // stackGroupId 会在译文侧聚合为 .document-image-stack，外层只占一次普通流空间。
  for (const block of page.blocks) {
    if (block.kind === 'image') {
      if (block.stackGroupId) {
        const stackBlocks = imageStackBlocks.get(block.stackGroupId) ?? []
        stackBlocks.push(block)
        imageStackBlocks.set(block.stackGroupId, stackBlocks)
      }
      if (block.overlayGroupId) {
        const overlayImages = imageOverlayImages.get(block.overlayGroupId) ?? []
        overlayImages.push(block)
        imageOverlayImages.set(block.overlayGroupId, overlayImages)
      }
      continue
    }
    if (block.kind === 'text' && block.overlayGroupId) {
      const overlayTexts = imageOverlayTexts.get(block.overlayGroupId) ?? []
      overlayTexts.push(block)
      imageOverlayTexts.set(block.overlayGroupId, overlayTexts)
    }
  }
  const renderedImageStackIds = new Set<string>()
  const renderedImageOverlayIds = new Set<string>()
  if (element.dataset.layout === 'translation-flow') {
    // 译文页面用原始 PDF 页面宽度作为缩放基准，字号、间距和页边距随双栏宽度等比变化。
    const geometryBlocks = page.blocks.filter((block) => block.bbox)
    const minY = geometryBlocks.length > 0
      ? Math.max(0, Math.min(...geometryBlocks.map((block) => block.bbox!.y)))
      : 0
    element.style.setProperty('--document-page-margin-top', `${minY}px`)
    element.style.setProperty('--document-page-width', `${Math.max(1, page.width)}px`)
    element.style.setProperty('--document-page-scale', String(translationInitialScale))
    previousBottom = minY
  }
  for (const block of page.blocks) {
    const imageBlock = block.kind === 'image' ? block : undefined
    const overlayGroupId = element.dataset.layout === 'translation-flow'
      ? block.overlayGroupId
      : undefined
    const overlayImages = overlayGroupId ? imageOverlayImages.get(overlayGroupId) ?? [] : []
    const overlayTexts = overlayGroupId ? imageOverlayTexts.get(overlayGroupId) ?? [] : []
    const hasOverlay = overlayGroupId !== undefined && overlayImages.length > 0
    if (hasOverlay) {
      if (renderedImageOverlayIds.has(overlayGroupId)) continue
      renderedImageOverlayIds.add(overlayGroupId)
    }
    const stackGroupId = hasOverlay ? undefined : imageBlock?.stackGroupId
    const stackBlocks = element.dataset.layout === 'translation-flow' && imageBlock && stackGroupId
      ? imageStackBlocks.get(stackGroupId) ?? [imageBlock]
      : undefined
    if (stackBlocks && stackGroupId) {
      if (renderedImageStackIds.has(stackGroupId)) continue
      renderedImageStackIds.add(stackGroupId)
    }
    const stackBounds = stackBlocks ? resolveDocumentImageStackBounds(stackBlocks) : undefined
    const overlayBounds = hasOverlay
      ? resolveDocumentImageOverlayBounds(overlayImages, overlayTexts)
      : undefined
    const flowBlock: DocumentBlock = overlayBounds
      ? { ...block, bbox: overlayBounds }
      : stackBounds && block.kind === 'image' ? { ...block, bbox: stackBounds } : block
    const rendered = hasOverlay
      ? createDocumentImageOverlayGroup(
          overlayImages,
          overlayTexts,
          page.width,
          (imageBlock) => renderImageBlock(imageBlock, side, page.width, jobId, tab, page.index),
          (textBlock) => renderTextBlock(textBlock, side, page.width)
        )
      : stackBlocks
      ? renderImageStackBlock(stackBlocks, side, page.width, jobId, tab, page.index)
      : renderBlock(block, side, page.width, page.contentArea, jobId, tab, page.index)
    const occupiesFlow = hasOverlay || occupiesDocumentTranslationFlow(block)
    rendered.dataset.flowOccupiesSpace = String(occupiesFlow)
    const continuesFlowGroup = element.dataset.layout === 'translation-flow' &&
      block.flowGroupId !== undefined &&
      block.flowGroupId === activeFlowGroupId
    const blockGapBefore = element.dataset.layout === 'translation-flow' && flowBlock.bbox
      ? pdfFlowGapBefore(block, previousBlock, previousBottom)
      : 0
    if (element.dataset.layout === 'translation-flow' && flowBlock.bbox) {
      // 译文仍按阅读顺序流式换行，但段前距离来自原文坐标，避免统一 gap 破坏标题和正文节奏。
      rendered.style.setProperty('--document-flow-gap-before', `${blockGapBefore}px`)
      // 图片需要优先回到原文纵向锚点；保留原始 y 与段前距离供挂载后的真实 DOM 测量使用。
      rendered.dataset.sourceY = String(flowBlock.bbox.y)
      rendered.dataset.sourceTop = String(flowBlock.bbox.y)
      rendered.dataset.sourceBottom = String(flowBlock.bbox.y + flowBlock.bbox.height)
      rendered.dataset.sourceGapBefore = String(blockGapBefore)
      // 装饰线虽然保留原文底边信息，但不占普通流高度；后续文本应继续以最后一个流式区块为基准。
      if (occupiesFlow) {
        previousBottom = Math.max(previousBottom, flowBlock.bbox.y + flowBlock.bbox.height)
      }
    }
    previousBlock = hasOverlay
      ? overlayTexts[overlayTexts.length - 1] ?? overlayImages[overlayImages.length - 1] ?? block
      : stackBlocks?.[stackBlocks.length - 1] ?? block
    if (element.dataset.layout !== 'translation-flow') {
      element.append(rendered)
      continue
    }
    if (!continuesFlowGroup && activeFlowGroup) {
      activeFlowGroup = undefined
      activeFlowGroupId = undefined
    }
    const nextGroup = appendTranslationFlowBlock(
      element,
      block,
      rendered,
      'document-flow-group',
      activeFlowGroup
    )
    if (nextGroup && block.flowGroupId) {
      if (!activeFlowGroup) {
        // 分组容器继承首块的原文坐标与段前距离，供挂载后的真实 DOM 测量使用。
        const groupGeometry = resolveTranslationFlowGroupGeometry(
          flowGroupBlocks.get(block.flowGroupId) ?? [block],
          page.blocks,
          page.width,
          page.contentArea
        )
        nextGroup.style.setProperty('--document-flow-group-left', `${groupGeometry.left}px`)
        nextGroup.style.setProperty('--document-flow-group-width', `${groupGeometry.width}px`)
        nextGroup.style.setProperty('--document-flow-group-height', `${groupGeometry.height}px`)
        nextGroup.style.setProperty('--document-flow-group-gap', `${groupGeometry.textGap}px`)
        nextGroup.style.setProperty('--document-flow-group-text-top', `${groupGeometry.textTop}px`)
        nextGroup.style.setProperty('--document-flow-gap-before', `${blockGapBefore}px`)
        nextGroup.dataset.flowOccupiesSpace = String(
          (flowGroupBlocks.get(block.flowGroupId) ?? [block]).some(occupiesDocumentTranslationFlow)
        )
        if (block.bbox) {
          nextGroup.dataset.sourceY = String(block.bbox.y)
          nextGroup.dataset.sourceGapBefore = String(blockGapBefore)
          const groupBlocks = flowGroupBlocks.get(block.flowGroupId) ?? [block]
          const groupBounds = groupBlocks.filter((groupBlock) => groupBlock.bbox)
          if (groupBounds.length > 0) {
            nextGroup.dataset.sourceTop = String(Math.min(
              ...groupBounds.map((groupBlock) => groupBlock.bbox!.y)
            ))
            nextGroup.dataset.sourceBottom = String(Math.max(
              ...groupBounds.map((groupBlock) => groupBlock.bbox!.y + groupBlock.bbox!.height)
            ))
          }
        }
        rendered.style.setProperty('--document-flow-gap-before', '0px')
        rendered.dataset.sourceGapBefore = '0'
      }
      activeFlowGroup = nextGroup
      activeFlowGroupId = block.flowGroupId
    } else {
      activeFlowGroup = undefined
      activeFlowGroupId = undefined
    }
  }
  return element
}

/**
 * 创建译文水印中的真实品牌图标；直接复用托盘模板的“译”字轮廓，并强制使用当前文字颜色。
 * @returns 无交互的品牌图标元素。
 * @author zhenghq
 */
export function createTranslationWatermarkLogo(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const logo = document.createElementNS(namespace, 'svg')
  logo.classList.add('document-translation-watermark-logo')
  logo.setAttribute('viewBox', '0 0 36 36')
  logo.setAttribute('aria-hidden', 'true')
  const glyph = document.createElementNS(namespace, 'path')
  glyph.setAttribute('id', 'rounded-yi-glyph')
  glyph.setAttribute('data-font-family', 'Wawati SC')
  glyph.setAttribute('fill', 'currentColor')
  glyph.setAttribute('stroke', 'currentColor')
  glyph.setAttribute('stroke-width', '5')
  glyph.setAttribute('stroke-linecap', 'round')
  glyph.setAttribute('stroke-linejoin', 'round')
  glyph.setAttribute('paint-order', 'stroke fill')
  glyph.setAttribute('transform', 'translate(3.2 25.9) scale(0.113)')
  glyph.setAttribute('d', TRANSLATION_WATERMARK_LOGO_PATH)
  logo.append(glyph)
  return logo
}

/**
 * 创建译文水印中的产品名文本，并统一应用当前文字颜色。
 * @param value 水印展示的产品名。
 * @param className 文本节点附加的样式类名。
 * @returns 无交互的 SVG 文本元素。
 * @author zhenghq
 */
export function createTranslationWatermarkText(value: string, className?: string): SVGTextElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const text = document.createElementNS(namespace, 'text')
  text.classList.add('document-translation-watermark-text')
  if (className) text.classList.add(className)
  text.setAttribute('fill', 'currentColor')
  text.textContent = value
  return text
}

/**
 * 创建铺满译文预览区域的 SVG 水印图案；图案随内容高度平铺，打印分页时每页都会重复。
 * @returns 包含斜向品牌文字的 SVG 图案元素。
 * @author zhenghq
 */
export function createTranslationWatermarkPattern(): SVGSVGElement {
  const namespace = 'http://www.w3.org/2000/svg'
  const pattern = document.createElementNS(namespace, 'svg')
  pattern.classList.add('document-translation-watermark-pattern')
  pattern.setAttribute('aria-hidden', 'true')
  pattern.setAttribute('preserveAspectRatio', 'none')
  const definitions = document.createElementNS(namespace, 'defs')
  const tile = document.createElementNS(namespace, 'pattern')
  tile.setAttribute('id', 'document-translation-watermark-tile-pattern')
  // 平移图案原点而不是旋转后的内容组，才能保持屏幕与 PDF 中的平铺周期不变。
  tile.setAttribute('x', '0')
  // 中英文上下两行沿用原始瓦片间距，保持与既有译文水印的疏密一致。
  tile.setAttribute('width', '320')
  tile.setAttribute('height', '180')
  tile.setAttribute('patternUnits', 'userSpaceOnUse')
  const content = document.createElementNS(namespace, 'g')
  content.classList.add('document-translation-watermark-tile')
  // Chromium 打印链路会忽略 patternTransform，直接旋转内容组可确保屏幕和 PDF 都是 45 度斜水印。
  content.setAttribute('transform', 'rotate(-45 160 90)')
  const logo = createTranslationWatermarkLogo()
  logo.setAttribute('x', '74')
  logo.setAttribute('y', '96')
  logo.setAttribute('width', '24')
  logo.setAttribute('height', '24')
  const chineseText = createTranslationWatermarkText('划词翻译')
  chineseText.setAttribute('x', '106')
  chineseText.setAttribute('y', '107')
  const englishText = createTranslationWatermarkText(
    'Selection Translator',
    'document-translation-watermark-text--english'
  )
  englishText.setAttribute('x', '108')
  englishText.setAttribute('y', '127')
  content.append(logo, chineseText, englishText)
  tile.append(content)
  definitions.append(tile)
  const surface = document.createElementNS(namespace, 'rect')
  surface.setAttribute('width', '100%')
  surface.setAttribute('height', '100%')
  surface.setAttribute('fill', 'url(#document-translation-watermark-tile-pattern)')
  pattern.append(definitions, surface)
  return pattern
}

/**
 * 在译文容器内创建覆盖全部内容的水印层，屏幕预览与打印 PDF 共用同一 DOM。
 * @param container 译文预览宿主；原文侧传入时不创建水印。
 * @param side 当前渲染侧。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function appendTranslationWatermark(
  container: HTMLElement,
  side: DocumentRenderSide,
  tab: DocumentWorkspaceTab
): void {
  if (side !== 'translation' || tab.ocrDisplayMode === 'ocr-text') return
  documentState.watermarkResizeObserver?.disconnect()
  documentState.watermarkResizeObserver = null
  const watermark = document.createElement('div')
  watermark.className = 'document-translation-watermark'
  watermark.setAttribute('aria-hidden', 'true')
  const pattern = createTranslationWatermarkPattern()
  watermark.append(pattern)
  container.append(watermark)
  const tile = pattern.querySelector<SVGPatternElement>('pattern')
  const updateOffset = (): void => {
    if (!tile) return
    tile.setAttribute('x', String(resolveTranslationWatermarkHorizontalOffset(watermark.clientWidth)))
  }
  updateOffset()
  // 首次挂载时容器可能尚未连接 DOM；ResizeObserver 会在布局完成后再次回调。
  const observer = new ResizeObserver(updateOffset)
  documentState.watermarkResizeObserver = observer
  observer.observe(watermark)
}

/**
 * 使用隔离 webview 加载主进程净化后的 HTML Blob，避免暴露本地文件路径或远程资源。
 * 异步请求通过文件指纹令牌隔离，旧请求不能覆盖新文档；切换文件和窗口关闭时释放 Blob URL。
 * @param container 源文滚动容器。
 * @param model 当前 HTML 文档模型。
 * @param jobId 当前任务标识；历史/恢复态仍用于请求身份日志。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderHtmlSourcePreview(
  container: HTMLElement,
  model: DocumentModel,
  jobId: string,
  tab: DocumentWorkspaceTab
): void {
  const requestIdentity = `html:${model.source.sha256}`
  releaseHtmlPreviewUrl()
  // 释放旧 Blob 时会清空请求身份，新身份必须在释放之后登记。
  documentState.htmlPreviewRequestIdentity = requestIdentity
  const webview = document.createElement('webview')
  webview.className = 'document-html-preview'
  webview.setAttribute('partition', 'document-html-preview')
  webview.setAttribute('aria-label', t('document.source'))
  container.append(webview)
  const approvedSource = isReadOnlyDocumentTab(tab)
    ? approvedDocumentSourceRequest(tab)
    : null
  const sourceRequest: Promise<DocumentSourceResult> = isReadOnlyDocumentTab(tab)
    ? approvedSource
      ? window.api.getApprovedDocumentSource(approvedSource)
      : Promise.resolve<DocumentSourceResult>({ ok: false, code: 'source-not-approved' })
    : window.api.getDocumentSource(jobId)
  void sourceRequest.then((source) => {
    if (documentState.htmlPreviewRequestIdentity !== requestIdentity || !webview.isConnected) return
    if (!source.ok || !source.bytes) {
      webview.remove()
      return
    }
    const previewUrl = URL.createObjectURL(new Blob([new Uint8Array(source.bytes)], {
      type: source.mimeType ?? 'text/html; charset=utf-8'
    }))
    documentState.htmlPreviewUrl = previewUrl
    webview.src = previewUrl
  }).catch(() => {
    if (documentState.htmlPreviewRequestIdentity === requestIdentity) webview.remove()
  })
}

/**
 * 渲染文本 run，保持受保护片段原样并通过 textContent 安全写入。
 * @param block 文本区块。
 * @param side 当前渲染侧；译文侧的非受保护 run 会标记为可手改。
 * @returns 包含全部 run 的文档片段。
 * @author zhenghq
 */
export function renderTextRuns(block: DocumentTextBlock, side: DocumentRenderSide): DocumentFragment {
  const fragment = document.createDocumentFragment()
  for (const run of block.runs) {
    const span = document.createElement('span')
    span.className = 'document-text-run'
    span.dataset.runId = run.runId
    span.textContent = run.text
    // Markdown 等语义块没有外层 document-text-block，run 必须继续独立承载手改入口。
    if (side === 'translation' && run.protected !== true) {
      span.dataset.manuallyEditable = 'true'
    }
    applyScalableTextStyle(span, effectiveTextStyle(block, run))
    fragment.append(span)
  }
  return fragment
}

/**
 * 按 Markdown 语义创建单个区块元素。
 * @param block 文档区块。
 * @param side 当前渲染侧。
 * @param jobId 区块所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @param pageIndex 区块所在页面索引。
 * @returns 语义化区块元素。
 * @author zhenghq
 */
export function renderMarkdownBlock(
  block: DocumentBlock,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab,
  pageIndex: number
): HTMLElement {
  if (block.kind === 'text') {
    if (block.role === 'code') {
      const pre = document.createElement('pre')
      pre.dataset.blockId = block.blockId
      const code = document.createElement('code')
      code.append(renderTextRuns(block, side))
      pre.append(code)
      return pre
    }
    if (block.role === 'heading') {
      const level = Math.max(1, Math.min(6, 7 - Math.round(((block.style?.fontSize ?? 30) - 14) / 3)))
      const heading = document.createElement(`h${level}`)
      heading.dataset.blockId = block.blockId
      heading.append(renderTextRuns(block, side))
      return heading
    }
    if (block.role === 'quote') {
      const quote = document.createElement('blockquote')
      quote.dataset.blockId = block.blockId
      quote.append(renderTextRuns(block, side))
      return quote
    }
    if (block.role === 'list-item') {
      const list = document.createElement('ul')
      const item = document.createElement('li')
      item.dataset.blockId = block.blockId
      item.append(renderTextRuns(block, side))
      list.append(item)
      return list
    }
  }
  return renderBlock(block, side, 1, undefined, jobId, tab, pageIndex)
}

/**
 * 渲染 Markdown 文档为连续语义内容。
 * @param container 目标滚动容器。
 * @param model 当前文档模型。
 * @param side 当前渲染侧。
 * @param jobId 文档所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderMarkdownDocument(
  container: HTMLElement,
  model: DocumentModel,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab
): void {
  const article = document.createElement('article')
  article.className = 'document-markdown-preview'
  for (const page of model.pages) {
    for (const block of page.blocks) {
      article.append(renderMarkdownBlock(block, side, jobId, tab, page.index))
    }
  }
  container.append(article)
}

/**
 * 渲染 CSV 表格文档，并保留单元格中的递归内容。
 * @param container 目标滚动容器。
 * @param model 当前文档模型。
 * @param side 当前渲染侧。
 * @param jobId 文档所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderTableDocument(
  container: HTMLElement,
  model: DocumentModel,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab
): void {
  const article = document.createElement('article')
  article.className = 'document-table-preview'
  for (const page of model.pages) {
    for (const block of page.blocks) {
      article.append(renderBlock(block, side, page.width, undefined, jobId, tab, page.index))
    }
  }
  container.append(article)
}

/**
 * 渲染字幕文档，并显示原始时间轴但不把时间轴送入翻译。
 * @param container 目标滚动容器。
 * @param model 当前文档模型。
 * @param side 当前渲染侧。
 * @param jobId 文档所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderSubtitleDocument(
  container: HTMLElement,
  model: DocumentModel,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab
): void {
  const article = document.createElement('article')
  article.className = 'document-subtitle-preview'
  for (const page of model.pages) {
    for (const block of page.blocks) {
      const item = document.createElement('section')
      item.className = 'document-subtitle-item'
      if (block.kind === 'text' && block.timing) {
        const timing = document.createElement('span')
        timing.className = 'document-subtitle-timing'
        timing.textContent = block.timing
        item.append(timing)
      }
      item.append(renderBlock(block, side, page.width, undefined, jobId, tab, page.index))
      article.append(item)
    }
  }
  container.append(article)
}

/**
 * 渲染 TXT、DOCX、EPUB、HTML 与 JSON 等流式格式。
 * @param container 目标滚动容器。
 * @param model 当前文档模型。
 * @param side 当前渲染侧。
 * @param jobId 文档所属任务标识。
 * @param tab 快照所属的文档 Tab。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderFlowDocument(
  container: HTMLElement,
  model: DocumentModel,
  side: DocumentRenderSide,
  jobId: string,
  tab: DocumentWorkspaceTab
): void {
  if (!hasVisibleFlowContent(model, side)) {
    const empty = document.createElement('p')
    empty.className = 'document-empty-state'
    empty.textContent = t(side === 'translation'
      ? 'document.translationEmpty'
      : 'document.waitingSource')
    container.append(empty)
    return
  }
  const article = document.createElement('article')
  article.className = 'document-flow-preview'
  for (const page of model.pages) {
    // HTML 译文同样使用流式页面：保留原页宽和段落间距，但让译文高度参与后续排版。
    article.append(renderPage(page, side, 1, jobId, tab))
  }
  container.append(article)
}
