import type { DocumentTextBlock } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  createTextBlock,
  type DocumentParseInput
} from '../documentParserShared.ts'
import { findHtmlNodes, htmlText, type HtmlNode } from './htmlTree.ts'
import {
  htmlNumberAttribute,
  inlineStyleColor,
  inlineStylePixels,
  svgTextStyle
} from './htmlStyles.ts'
import { mergeSvgTextLinesIntoParagraphs, type SvgTextLine } from './svgLayout.ts'

/**
 * 从 SVG 节点中提取按视觉顺序排列的文本行。
 * 扫描件 HTML 常把每行正文拆成多个 text 节点，图形 path 不包含可翻译文本。
 * @param svg 当前 SVG 节点。
 * @returns 带坐标与样式的文本行数组。
 * @author zhenghq
 */
export function extractSvgTextLines(svg: HtmlNode): SvgTextLine[] {
  const lines = new Map<string, SvgTextLine>()
  const width = inlineStylePixels(svg.attributes.style, 'width')
  const height = inlineStylePixels(svg.attributes.style, 'height')
  const left = inlineStylePixels(svg.attributes.style, 'left') ?? 0
  const top = inlineStylePixels(svg.attributes.style, 'top') ?? 0
  const bbox = width !== undefined && height !== undefined
    ? { x: left, y: top, width, height }
    : undefined
  const textNodes = findHtmlNodes(svg, new Set(['text']))
  for (let index = 0; index < textNodes.length; index += 1) {
    const node = textNodes[index]!
    const y = htmlNumberAttribute(node, 'y')
    // 同一视觉行通常共享 y 坐标；缺少坐标时按节点顺序各自成行。
    const lineKey = y === undefined ? `line-${index}` : String(y)
    const text = htmlText(node)
    if (!text) continue
    const current = lines.get(lineKey)
    lines.set(lineKey, {
      text: `${current?.text ?? ''}${text}`,
      ...(bbox ? { bbox } : {}),
      ...(current?.style ?? svgTextStyle(node) ? { style: current?.style ?? svgTextStyle(node) } : {})
    })
  }
  return [...lines.values()]
    .map((line) => ({ ...line, text: line.text.replace(/\s+/gu, ' ').trim() }))
    .filter((line) => line.text.length > 0)
}

/**
 * 判断 HTML 节点是否是可分页的扫描件页面容器。
 * 固定宽高且包含 SVG 或白色背景的 div 视为页面，避免把普通布局卡片拆成页面。
 * @param node HTML 节点。
 * @returns 页面尺寸；不是页面容器时返回 undefined。
 * @author zhenghq
 */
export function htmlPageDimensions(node: HtmlNode): { width: number; height: number; background?: string } | undefined {
  if (node.name !== 'div') return undefined
  const style = node.attributes.style
  const width = inlineStylePixels(style, 'width')
  const height = inlineStylePixels(style, 'height')
  if (width === undefined || height === undefined || width <= 0 || height <= 0) return undefined
  const background = inlineStyleColor(style, 'background') ?? inlineStyleColor(style, 'background-color')
  const containsSvg = findHtmlNodes(node, new Set(['svg'])).length > 0
  if (!background && !containsSvg) return undefined
  return { width, height, ...(background ? { background } : {}) }
}

/**
 * 按文档顺序查找最外层扫描件页面容器，并停止深入已识别页面。
 * @param node 当前节点。
 * @returns 页面节点数组。
 * @author zhenghq
 */
export function findHtmlPageContainers(node: HtmlNode): HtmlNode[] {
  const pages: HtmlNode[] = []
  const visit = (current: HtmlNode): void => {
    for (const child of current.children) {
      if (htmlPageDimensions(child)) {
        pages.push(child)
        continue
      }
      visit(child)
    }
  }
  visit(node)
  return pages
}

/**
 * 解析单个扫描件页面中的 SVG 文本区块。
 * @param page 页面节点。
 * @param input 解析输入。
 * @param pageId 页面标识。
 * @param startOrder 起始阅读顺序。
 * @returns 文本区块数组。
 * @author zhenghq
 */
export function parseHtmlSvgBlocks(
  page: HtmlNode,
  input: DocumentParseInput,
  pageId: string,
  startOrder: number,
  pageWidth?: number
): DocumentTextBlock[] {
  const blocks: DocumentTextBlock[] = []
  const lines: SvgTextLine[] = []
  for (const svg of findHtmlNodes(page, new Set(['svg']))) {
    lines.push(...extractSvgTextLines(svg))
  }
  for (const paragraph of mergeSvgTextLinesIntoParagraphs(lines, pageWidth)) {
    const block = createTextBlock(
      input,
      pageId,
      startOrder + blocks.length,
      paragraph.text,
      'paragraph',
      paragraph.style ? { style: paragraph.style } : {}
    )
    if (paragraph.bbox) block.bbox = paragraph.bbox
    blocks.push(block)
  }
  return blocks
}
