/**
 * 文档工作台 layout 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentOcrFlowRect } from '../../../../../shared/contexts/document/domain/documentOcrLayout'
import {
  resolveDocumentImageContentBox,
  resolveDocumentOcrRegionFlowTop
} from '../../../../../shared/contexts/document/domain/documentOcrLayout'
import type {
  DocumentBlock,
  DocumentContentArea,
  DocumentImageBlock,
  DocumentModel,
  DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes'
import {
  documentColumns,
  documentZoomValue,
  sourceContent,
  translationContent
} from '../infrastructure/documentElements'
import { normalizeImageOverlayLayout } from '../domain/documentImageOverlayLayout'
import {
  normalizeImageStackLayout,
  setCssPixelPropertyIfChanged,
  setInlinePixelPropertyIfChanged
} from '../domain/documentImageStackLayout'
import type {
  DocumentFlowDecorationAnchor,
  DocumentFlowObstacle
} from '../domain/documentPdfLayout'
import {
  resolveTranslationFlowBlockGap,
  resolveTranslationFlowDecorationTop,
  resolveTranslationImageFlowGap
} from '../domain/documentPdfLayout'
import {
  effectiveTextStyle,
  styleProperties
} from '../domain/documentTextStyle'
import type { DocumentRenderSide } from '../domain/documentUiModel'
import { clampDocumentZoom } from './documentViewer'
import { scheduleTranslationPageLayout } from './documentWorkspaceTranslationLayout.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 计算文档预览栏扣除页面留白后的统一可用宽度。
 * 源文 PDF Canvas 与译文流式页面必须共用该值，避免两栏缩放比例不一致。
 * @param container 当前预览滚动容器。
 * @returns 可用于页面布局的 CSS 像素宽度。
 * @author zhenghq
 */
export function documentPageAvailableWidth(container: HTMLElement): number {
  const style = getComputedStyle(container)
  const padding = Number.parseFloat(style.paddingLeft || '0') + Number.parseFloat(style.paddingRight || '0')
  const borderWidth = Number.parseFloat(style.getPropertyValue('--border-width')) || 0
  // Canvas 与译文内容都位于页面边框内部，必须扣除左右边框后再计算缩放比例。
  return Math.max(1, container.clientWidth - padding - borderWidth * 2)
}

/**
 * 计算 PDF 页面实际可绘制内容宽度。
 * 原文 Canvas 与译文页面统一使用该值，避免双栏因边框或滚动区留白产生比例偏差。
 * @param container 当前预览滚动容器。
 * @returns 页面边框内部的 CSS 像素宽度。
 * @author zhenghq
 */
export function documentPageContentWidth(container: HTMLElement): number {
  // 内容宽度与可用宽度必须来自同一公式，避免两侧各自扣除留白后出现比例漂移。
  return documentPageAvailableWidth(container)
}

/**
 * 计算文档预览栏扣除上下留白与边框后的可用高度。
 * @param container 当前预览滚动容器。
 * @returns 可用于单页高度适配的 CSS 像素高度。
 * @author zhenghq
 */
export function documentPageAvailableHeight(container: HTMLElement): number {
  const style = getComputedStyle(container)
  const padding = Number.parseFloat(style.paddingTop || '0') + Number.parseFloat(style.paddingBottom || '0')
  const borderWidth = Number.parseFloat(style.getPropertyValue('--border-width')) || 0
  return Math.max(1, container.clientHeight - padding - borderWidth * 2)
}

/**
 * 计算译文页面首次挂载时的缩放比例，避免先以 1 倍尺寸排版再跳到真实宽度。
 * @param container 译文滚动容器。
 * @param sourceWidth PDF 原始页面宽度。
 * @returns 与页面宽度观察器一致的缩放比例；无法测量时回退为 1。
 * @author zhenghq
 */
export function initialTranslationPageScale(container: HTMLElement, sourceWidth: number): number {
  if (!Number.isFinite(sourceWidth) || sourceWidth <= 0) return 1
  const availableWidth = documentPageContentWidth(container)
  return clampDocumentZoom(availableWidth / sourceWidth) * documentState.documentZoom
}

/**
 * 将用户缩放比例应用到已渲染页面。
 * @param nextZoom 待应用的缩放比例；会自动限制在 50% 到 200%。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyDocumentZoom(nextZoom: number): void {
  documentState.documentZoom = nextZoom
  documentColumns.style.setProperty('--document-user-zoom', String(documentState.documentZoom))
  documentZoomValue.textContent = `${Math.round(documentState.documentZoom * 100)}%`
  for (const page of sourceContent.querySelectorAll<HTMLElement>('.document-page, .document-pdf-page')) {
    page.style.setProperty('--document-user-zoom', String(documentState.documentZoom))
  }
  for (const page of translationContent.querySelectorAll<HTMLElement>('.document-page, .document-pdf-page')) {
    page.style.setProperty('--document-user-zoom', String(documentState.documentZoom))
  }
  // 流式译文的页面缩放变量由布局观察器维护，显式缩放变化后必须重新排版。
  scheduleTranslationPageLayout(true)
}

/**
 * 计算 PDF 译文文本块相对上一条已排版区块的段前距离。
 * PDF 文本层已按段落合并；同字号、同左边线的相邻段落使用原始基线推进，
 * 其余情况才使用 bbox 间距，避免行盒高度与坐标距离重复叠加。
 * @param block 当前区块；仅文本区块参与基线推进计算。
 * @param previousBlock 上一条已排版区块。
 * @param previousBottom 上一条区块的原始底边。
 * @returns 以页面点为单位的段前距离。
 * @author zhenghq
 */
export function pdfFlowGapBefore(
  block: DocumentBlock,
  previousBlock: DocumentBlock | undefined,
  previousBottom: number
): number {
  if (!block.bbox) return 0
  if (block.kind !== 'text') return Math.max(0, block.bbox.y - previousBottom)
  const previousText = previousBlock?.kind === 'text' ? previousBlock : undefined
  const currentStyle = block.runs[0] ? effectiveTextStyle(block, block.runs[0]) : block.style
  const previousStyle = previousText?.runs[0]
    ? effectiveTextStyle(previousText, previousText.runs[0])
    : previousText?.style
  const currentSize = currentStyle?.fontSize ?? 0
  const previousSize = previousStyle?.fontSize ?? 0
  const currentLineHeight = currentStyle?.lineHeight
  const previousLineHeight = previousStyle?.lineHeight
  const sameLineStyle = previousText !== undefined &&
    Math.abs(currentSize - previousSize) <= Math.max(0.5, currentSize * 0.05) &&
    Math.abs((currentLineHeight ?? 0) - (previousLineHeight ?? 0)) <= 0.5 &&
    Math.abs(block.bbox.x - previousText.bbox!.x) <= Math.max(2, currentSize * 0.25)
  if (sameLineStyle && currentLineHeight !== undefined) {
    const baselineAdvance = block.bbox.y - previousText.bbox!.y
    if (baselineAdvance >= currentSize * 1.02 && baselineAdvance <= currentSize * 3) {
      return Math.max(0, baselineAdvance - currentLineHeight)
    }
  }
  return Math.max(0, block.bbox.y - previousBottom)
}

/**
 * 测量译文流式区块在页面中的真实底边，供图片纵向锚定与后续内容避让使用。
 * @param element 已挂载的译文区块。
 * @returns 区块相对视口的底边坐标；尚未布局时返回 0。
 * @author zhenghq
 */
export function measureTranslationFlowBottom(element: HTMLElement): number {
  return element.getBoundingClientRect().bottom
}

/**
 * 测量流式区块在当前页面内容盒中的横向与纵向范围。
 * 同行分组可能包含弹性空白，因此优先合并组内实际子区块的可见边界，避免整组宽度误判图片碰撞。
 * @param element 已挂载的译文区块或同行分组。
 * @param pageRect 译文页面边界。
 * @returns 相对页面左边缘和视口顶部的二维范围。
 * @author zhenghq
 */
export function measureTranslationFlowObstacle(
  element: HTMLElement,
  pageRect: DOMRect
): DocumentFlowObstacle {
  const measuredElements = element.classList.contains('document-flow-group')
    ? Array.from(element.querySelectorAll<HTMLElement>(':scope > [data-block-id]'))
    : [element]
  const rects = (measuredElements.length > 0 ? measuredElements : [element])
    .map((item) => item.getBoundingClientRect())
    .filter((rect) => rect.width > 0 && rect.height > 0)
  if (rects.length === 0) {
    const rect = element.getBoundingClientRect()
    return {
      left: rect.left - pageRect.left,
      right: rect.right - pageRect.left,
      top: rect.top,
      bottom: rect.bottom
    }
  }
  return {
    left: Math.min(...rects.map((rect) => rect.left)) - pageRect.left,
    right: Math.max(...rects.map((rect) => rect.right)) - pageRect.left,
    top: Math.min(...rects.map((rect) => rect.top)),
    bottom: Math.max(...rects.map((rect) => rect.bottom))
  }
}

/**
 * 按 OCR 原始坐标绝对定位图片译文，并在横向相交时避让实际增高的前序译文。
 * 覆盖层自身同时承担流式占位高度，确保后续页面区块不会压到扩展后的 OCR 译文。
 * @param page 已挂载的译文页面。
 * @returns 无返回值。
 * @author zhenghq
 */
export function normalizeOcrTranslationLayout(page: HTMLElement): void {
  if (!page.isConnected) return
  const scale = Number.parseFloat(page.style.getPropertyValue('--document-page-scale')) || 1
  const layers = page.querySelectorAll<HTMLElement>('.document-ocr-translation-layer')
  for (const layer of layers) {
    const imageBlock = layer.closest<HTMLElement>('.document-image-block')
    if (!imageBlock) continue
    const imageHeight = Math.max(1, Number.parseFloat(
      imageBlock.style.getPropertyValue('--document-image-content-height')
    ) || 1)
    const sourceImageHeight = Math.max(1, Number.parseFloat(
      imageBlock.style.getPropertyValue('--document-image-height')
    ) || 1)
    const contentScale = imageHeight / sourceImageHeight
    const layerRect = layer.getBoundingClientRect()
    const placedRegions: DocumentOcrFlowRect[] = []
    let layerBottom = imageHeight * scale
    for (const region of layer.querySelectorAll<HTMLElement>(':scope > .document-ocr-region')) {
      const sourceTop = Number(region.dataset.sourceTop)
      const sourceHeight = Number(region.dataset.sourceHeight)
      const sourceGap = Number(region.dataset.sourceGapBefore)
      const sourceTopPx = (Number.isFinite(sourceTop) ? Math.max(0, sourceTop) : 0) * imageHeight * scale
      const sourceHeightPx = (Number.isFinite(sourceHeight) ? Math.max(0, sourceHeight) : 0) *
        imageHeight * scale
      const gapPx = (Number.isFinite(sourceGap) ? Math.max(0, sourceGap) : 0) *
        contentScale * scale
      setInlinePixelPropertyIfChanged(region, 'minHeight', sourceHeightPx)
      const regionRect = region.getBoundingClientRect()
      const left = regionRect.left - layerRect.left
      const right = regionRect.right - layerRect.left
      const top = resolveDocumentOcrRegionFlowTop(
        sourceTopPx,
        { left, right },
        placedRegions,
        gapPx
      )
      const height = Math.max(0, regionRect.height)
      setInlinePixelPropertyIfChanged(region, 'top', top)
      placedRegions.push({ left, right, top, bottom: top + height })
      layerBottom = Math.max(layerBottom, top + height)
    }
    setInlinePixelPropertyIfChanged(layer, 'height', layerBottom)
  }
}

/**
 * 依据真实 DOM 高度修正 PDF 译文流式排版。
 * 图片优先锚定原文纵向坐标；只有横向相交的前序译文变高并越过该坐标时才继续下推，
 * 横向错开的内容不会把图片错误挤到页面下方。后续文本再从图片实际底边继续排列。
 * 文本与其他区块仍按原文段前距离跟随实际底边，避免使用原始 bbox 底边造成图片被重复下推。
 * @param page 已挂载的译文页面。
 * @returns 无返回值。
 * @author zhenghq
 */
export function normalizeTranslationFlowLayout(page: HTMLElement): void {
  if (!page.isConnected || page.dataset.layout !== 'translation-flow') return
  // OCR 覆盖层必须先完成自身锚定，图片区块的实际高度才能参与后续流式避让。
  normalizeOcrTranslationLayout(page)
  normalizeImageStackLayout(page)
  normalizeImageOverlayLayout(page)
  const scale = Number.parseFloat(page.style.getPropertyValue('--document-page-scale')) || 1
  const pageMarginTop = Number.parseFloat(page.style.getPropertyValue('--document-page-margin-top')) || 0
  const computed = getComputedStyle(page)
  const borderTop = Number.parseFloat(computed.borderTopWidth) || 0
  const paddingTop = Number.parseFloat(computed.paddingTop) || 0
  const pageRect = page.getBoundingClientRect()
  // 页面 padding 已承载首个区块之前的原文留白，子元素坐标从这里开始计算，避免重复叠加。
  const flowOrigin = pageRect.top + borderTop + paddingTop
  let previousBottom = flowOrigin
  const flowDecorationAnchors: DocumentFlowDecorationAnchor[] = []
  const flowObstacles: DocumentFlowObstacle[] = []
  let alignedImageRow: { sourceTop: number; actualTop: number } | undefined

  for (const directChild of page.children) {
    if (!(directChild instanceof HTMLElement)) continue
    // 同行分组作为一个整体参与纵向排版，组内子区块不能再次叠加段前距离。
    const child = directChild
    // 绝对定位装饰线不占据普通流，不能参与实际底边测量，否则后续正文会被重复下推。
    if (child.dataset.flowOccupiesSpace === 'false') {
      const shapeSourceTop = Number(child.dataset.sourceTop)
      const desiredTop = resolveTranslationFlowDecorationTop(
        shapeSourceTop,
        flowDecorationAnchors,
        scale
      )
      if (desiredTop !== undefined) {
        const oldOffset = Number.parseFloat(
          child.style.getPropertyValue('--document-shape-flow-offset')
        ) || 0
        // 装饰线使用绝对定位，其 top 基准是页面内边距盒；先扣除上一次偏移，才能得到稳定基准。
        const baseTop = child.getBoundingClientRect().top - oldOffset
        setCssPixelPropertyIfChanged(child, '--document-shape-flow-offset', desiredTop - baseTop)
      } else {
        child.style.removeProperty('--document-shape-flow-offset')
      }
      continue
    }
    const sourceY = Number(child.dataset.sourceY)
    const sourceGap = Math.max(0, Number(child.dataset.sourceGapBefore) || 0)
    let gapPx = sourceGap * scale
    // 先记录调整前的二维范围；应用段前后重新测量，避免后续区块读到本轮布局之前的旧坐标。
    const currentObstacle = measureTranslationFlowObstacle(child, pageRect)
    const imageContainer = child.classList.contains('document-image-overlay') ||
      child.classList.contains('document-image-stack')
      ? child
      : child.classList.contains('document-image-block')
        ? child
        : child.querySelector<HTMLElement>(
          ':scope > .document-image-overlay, :scope > .document-image-stack, :scope > .document-image-block'
        )
    if (imageContainer && Number.isFinite(sourceY)) {
      const anchoredTop = flowOrigin + Math.max(0, sourceY - pageMarginTop) * scale
      const imageRect = imageContainer.getBoundingClientRect()
      const imageHeight = Number.parseFloat(
        imageContainer.style.getPropertyValue('--document-image-overlay-height')
      ) || Number.parseFloat(
        imageContainer.style.getPropertyValue('--document-image-stack-height')
      ) || imageRect.height / scale
      // 只有横向相交的前序内容才阻挡图片回填；同行分组使用子元素并集，避免弹性空白误判。
      gapPx = resolveTranslationImageFlowGap({
        anchoredTop,
        previousBottom,
        baseTop: child.getBoundingClientRect().top - (Number.parseFloat(child.style.getPropertyValue('--document-image-flow-gap-before')) || 0) * scale, // 扣除已应用负边距，得到稳定自然顶部。
        flowOrigin,
        imageRange: {
          left: imageRect.left - pageRect.left,
          right: imageRect.right - pageRect.left
        },
        imageHeight: imageHeight * scale,
        alignedImageRow,
        obstacles: flowObstacles
      })
      setCssPixelPropertyIfChanged(child, '--document-image-flow-gap-before', gapPx / scale)
      alignedImageRow = { sourceTop: anchoredTop, actualTop: imageContainer.getBoundingClientRect().top }
    } else {
      const currentGapPx = (Number.parseFloat(
        child.style.getPropertyValue('--document-flow-gap-before')
      ) || 0) * scale
      // 从当前顶部扣除已应用的段前距离，得到稳定的前序内容底边，避免重复叠加历次布局结果。
      const baseTop = child.getBoundingClientRect().top - currentGapPx
      gapPx = resolveTranslationFlowBlockGap({
        sourceGap: sourceGap * scale,
        baseTop,
        blockHeight: currentObstacle.bottom - currentObstacle.top,
        flowOrigin,
        blockRange: currentObstacle,
        obstacles: flowObstacles
      })
      setCssPixelPropertyIfChanged(child, '--document-flow-gap-before', gapPx / scale)
    }
    previousBottom = Math.max(previousBottom, measureTranslationFlowBottom(child))
    // 段前距离写入后再登记当前二维占位，供后续区块和图片判断是否需要避让。
    flowObstacles.push(measureTranslationFlowObstacle(child, pageRect))
    const sourceTop = Number(child.dataset.sourceTop)
    const sourceBottom = Number(child.dataset.sourceBottom)
    if (Number.isFinite(sourceTop) && Number.isFinite(sourceBottom)) {
      const childRect = child.getBoundingClientRect()
      flowDecorationAnchors.push({
        sourceTop,
        sourceBottom,
        actualTop: childRect.top,
        actualBottom: childRect.bottom
      })
    }
  }
}

/**
 * 将同行区块追加到页面；连续相同 flowGroupId 的区块共享一个横向 flex 容器。
 * 组容器承载首块的原点、段前距离与测量信息，组内区块只负责自身横向几何。
 * @param page 译文页面容器。
 * @param block 当前区块模型。
 * @param rendered 已渲染的区块元素。
 * @param groupClassName 分组容器使用的样式类名。
 * @param flowGroup 当前仍在延续的同组容器。
 * @returns 当前区块所属的同组容器；不属于分组时返回 undefined。
 * @author zhenghq
 */
export function appendTranslationFlowBlock(
  page: HTMLElement,
  block: DocumentBlock,
  rendered: HTMLElement,
  groupClassName: string,
  flowGroup?: HTMLElement
): HTMLElement | undefined {
  if (!block.flowGroupId) {
    page.append(rendered)
    return undefined
  }
  if (flowGroup) {
    flowGroup.append(rendered)
    return flowGroup
  }
  const group = document.createElement('div')
  group.className = groupClassName
  group.dataset.flowGroupId = block.flowGroupId
  group.append(rendered)
  page.append(group)
  return group
}

/**
 * 为译文文本块写入独立的对齐锚点和可用宽度，避免所有段落共用整页边界。
 * 左对齐固定原左边界；居中固定原中心线；右对齐固定原右边界。
 * @param element 译文文本块。
 * @param block 文本区块。
 * @param pageWidth 原始页面宽度。
 * @param contentArea 原文正文内容区；用于保留左右页边距并扩展短标题译文。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyTranslationBlockGeometry(
  element: HTMLElement,
  block: DocumentTextBlock,
  pageWidth: number,
  contentArea?: DocumentContentArea
): void {
  if (!block.bbox) return
  const left = Math.max(0, Math.min(pageWidth, block.bbox.x))
  const right = Math.max(left, Math.min(pageWidth, block.bbox.x + block.bbox.width))
  const blockWidth = Math.max(1, right - left)
  // 左对齐正文使用页面正文区右边界，既避免缩在原文短行内，也保留原文右侧页边距。
  // 居中标题围绕原中心线向正文区两侧扩展，避免中文短标题的 bbox 把英文译文过早折行。
  // 右对齐仍沿用原 bbox 宽度，防止扩大宽度后改变其右边缘。
  // 旧模型没有正文区信息时沿用原 bbox 宽度，不能退回物理页宽而重新铺满页面。
  const contentRight = Math.max(
    right,
    Math.min(pageWidth, contentArea?.right ?? right)
  )
  const contentLeft = Math.min(
    left,
    Math.max(0, contentArea?.left ?? left)
  )
  const blockCenter = block.bbox.x + block.bbox.width / 2
  const centeredWidth = Math.max(blockWidth, Math.min(
    contentRight - contentLeft,
    Math.min(blockCenter - contentLeft, contentRight - blockCenter) * 2
  ))
  const flowWidth = block.textAlign === 'center'
    ? centeredWidth
    : block.textAlign === 'right'
      ? blockWidth
      : block.role === 'code'
        ? blockWidth
        : Math.max(blockWidth, contentRight - left)
  const flowLeft = block.textAlign === 'center'
    ? blockCenter - flowWidth / 2
    : block.textAlign === 'right' ? right - flowWidth : left
  element.style.setProperty('--document-block-left', `${flowLeft}px`)
  element.style.setProperty('--document-block-width', `${flowWidth}px`)
  element.style.setProperty('--document-block-right', `${Math.max(0, pageWidth - right)}px`)
  element.dataset.blockWidth = String(blockWidth)
  if (block.textAlign) element.dataset.align = block.textAlign
}

/**
 * 为译文图片写入原文中的横向位置与尺寸，确保图片不被流式布局拉伸。
 * @param element 译文图片区块。
 * @param block 图片区块。
 * @param pageWidth 原始页面宽度。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyTranslationImageGeometry(
  element: HTMLElement,
  block: DocumentImageBlock,
  pageWidth: number
): void {
  if (!block.bbox) return
  const left = Math.max(0, Math.min(pageWidth, block.bbox.x))
  const right = Math.max(left, Math.min(pageWidth, block.bbox.x + block.bbox.width))
  element.style.setProperty('--document-image-left', `${left}px`)
  element.style.setProperty('--document-image-width', `${Math.max(1, right - left)}px`)
  element.style.setProperty('--document-image-height', `${Math.max(1, block.bbox.height)}px`)
  element.style.setProperty('--document-image-content-left', '0px')
  element.style.setProperty('--document-image-content-top', '0px')
  element.style.setProperty('--document-image-content-width', `${Math.max(1, right - left)}px`)
  element.style.setProperty('--document-image-content-height', `${Math.max(1, block.bbox.height)}px`)
  element.dataset.geometry = 'source'
}

/**
 * 按图片自然宽高比计算 bbox 内的居中内容框，并写入底图和 OCR 层共享的 CSS 变量。
 * @param element 译文图片区块。
 * @param image 已加载的图片元素。
 * @param block 图片区块。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyTranslationImageContentGeometry(
  element: HTMLElement,
  image: HTMLImageElement,
  block: DocumentImageBlock
): void {
  if (!block.bbox || element.dataset.geometry !== 'source') return
  const targetWidth = Math.max(1, Number.parseFloat(
    element.style.getPropertyValue('--document-image-width')
  ) || block.bbox.width)
  const targetHeight = Math.max(1, Number.parseFloat(
    element.style.getPropertyValue('--document-image-height')
  ) || block.bbox.height)
  const contentBox = resolveDocumentImageContentBox(
    image.naturalWidth,
    image.naturalHeight,
    targetWidth,
    targetHeight
  )
  element.style.setProperty('--document-image-content-left', `${contentBox.x}px`)
  element.style.setProperty('--document-image-content-top', `${contentBox.y}px`)
  element.style.setProperty('--document-image-content-width', `${contentBox.width}px`)
  element.style.setProperty('--document-image-content-height', `${contentBox.height}px`)
}

/**
 * 应用模型中的通用区块位置和样式。
 * @param element 目标元素。
 * @param block 文档区块。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyBlockGeometry(element: HTMLElement, block: DocumentBlock): void {
  if (block.bbox) {
    element.style.left = `${block.bbox.x}px`
    element.style.top = `${block.bbox.y}px`
    element.style.width = `${Math.max(1, block.bbox.width)}px`
    element.style.minHeight = `${Math.max(1, block.bbox.height)}px`
  }
  Object.assign(element.style, styleProperties(block.style))
}

/**
 * 判断文本区块是否需要绝对页面定位；流式格式由 CSS 自动排版。
 * @param block 文本区块。
 * @returns 是否具有版面坐标。
 * @author zhenghq
 */
export function hasPageGeometry(block: DocumentBlock): boolean {
  return Boolean(block.bbox)
}

/**
 * 判断文本区块是否至少包含一个非空可见片段。
 * @param block 文本区块。
 * @returns 是否存在可渲染文本。
 * @author zhenghq
 */
export function hasVisibleText(block: DocumentTextBlock): boolean {
  // 用户清空整块译文后仍要保留占位 DOM，否则双击命中区域会消失且无法再次输入。
  return block.runs.some((run) => run.text.trim().length > 0 || run.manuallyEdited === true)
}

/**
 * 判断区块是否会在流式预览中产生可见内容。
 * 表格需要递归检查单元格，避免只有空结构时误判为可渲染。
 * @param block 文档区块。
 * @param side 当前渲染侧。
 * @returns 是否存在可渲染内容。
 * @author zhenghq
 */
export function hasVisibleBlockContent(block: DocumentBlock, side: DocumentRenderSide): boolean {
  switch (block.kind) {
    case 'text':
      return hasVisibleText(block)
    case 'table':
      return block.rows.some((row) => row.cells.some((cell) =>
        cell.blocks.some((child) => hasVisibleBlockContent(child, side))))
    case 'image':
      return !block.renderPending || Boolean(block.alt?.trim()) ||
        (side === 'translation' && (block.ocrRegions ?? []).some((region) =>
          Boolean(region.translatedText?.trim())))
    case 'formula':
      return Boolean(block.latex?.trim() || block.mathml?.trim() || block.sourceText?.trim())
    case 'shape':
      return Boolean(block.label?.trim() || block.assetId || block.vectorPath)
    case 'break':
      return false
  }
}

/**
 * 判断文档模型是否至少包含一个可渲染区块。
 * @param model 当前文档模型。
 * @param side 当前渲染侧。
 * @returns 是否存在可见内容。
 * @author zhenghq
 */
export function hasVisibleFlowContent(model: DocumentModel, side: DocumentRenderSide): boolean {
  return model.pages.some((page) =>
    page.blocks.some((block) => hasVisibleBlockContent(block, side)))
}
