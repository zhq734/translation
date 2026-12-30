import {
  createDocumentBlockId,
  createDocumentPageId,
  type DocumentBlock,
  type DocumentImageBlock,
  type DocumentListInfo,
  type DocumentModel,
  type DocumentPage,
  type DocumentTableCell,
  type DocumentTextRole,
  type DocumentTextStyle,
  type DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  createDocumentModel,
  createTableCellId,
  createTableRowId,
  createTextBlock,
  decodeDocumentText,
  limitDocumentBlocks,
  type DocumentParseInput
} from '../documentParserShared.ts'
import { findHtmlNodes, htmlText, parseHtmlTree, type HtmlNode } from './htmlTree.ts'
import { sanitizeDocumentCss, sanitizeHtmlPreview } from './htmlSanitize.ts'
import {
  documentTextAlignFromCss,
  documentTextStyleFromCss,
  matchedCssStyle,
  mergeDocumentTextStyles,
  parseDocumentCssRules,
  type HtmlCssRule
} from './htmlStyles.ts'
import { extractSvgTextLines, findHtmlPageContainers, htmlPageDimensions, parseHtmlSvgBlocks } from './svgDocument.ts'

/** EPUB 章节图片解析结果。 */
export interface HtmlDocumentImage {
  /** 已登记资源的稳定标识。 */
  assetId: string
  /** 图片替代文本。 */
  alt?: string
}

/** HTML/EPUB 语义解析的受控扩展选项。 */
export interface HtmlDocumentParseOptions {
  /** 额外样式表；仅接受已净化且不含资源型规则的普通声明。 */
  css?: string[]
  /** 将包内相对图片解析为已登记资源；返回 undefined 时忽略该图片。 */
  resolveImage?: (source: string) => HtmlDocumentImage | undefined
}

/**
 * 递归解析 HTML 语义内容，生成文本、表格和图片区块。
 * 源文栏由隔离 webview 原样展示文件，此模型只服务翻译与导出，不执行或加载原始资源。
 * @param node 当前节点。
 * @param context HTML 解析上下文。
 * @returns 区块数组。
 * @author zhenghq
 */
function parseHtmlBlocks(node: HtmlNode, context: {
  input: DocumentParseInput
  pageId: string
  cssRules?: HtmlCssRule[]
  resolveImage?: HtmlDocumentParseOptions['resolveImage']
  ancestors?: HtmlNode[]
  inheritedStyle?: DocumentTextStyle
  list?: {
    level: number
    ordered: boolean
    counters: Map<number, number>
    itemCount: number
    nestedItemCounts: Map<number, number>
  }
}): DocumentBlock[] {
  const blocks: DocumentBlock[] = []
  const blockTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'li', 'blockquote', 'pre', 'caption'])
  const ignoredTags = new Set(['script', 'style', 'iframe', 'object', 'embed', 'form', 'button', 'input', 'textarea', 'select', 'canvas'])
  const ancestors = [...(context.ancestors ?? []), node]
  for (const child of node.children) {
    if (child.name === '#text') {
      const text = child.text?.trim() ?? ''
      if (text) {
        blocks.push(createTextBlock(context.input, context.pageId, blocks.length, text, 'paragraph', {
          ...(context.inheritedStyle ? { style: context.inheritedStyle } : {})
        }))
      }
      continue
    }
    if (ignoredTags.has(child.name)) continue
    if (child.name === 'svg') continue
    const cssStyle = context.cssRules ? matchedCssStyle(child, ancestors, context.cssRules) : {}
    const inlineStyle = documentTextStyleFromCss(child.attributes.style)
    const childStyle = mergeDocumentTextStyles(context.inheritedStyle, cssStyle.style, inlineStyle)
    const childTextAlign = documentTextAlignFromCss(child.attributes.style) ?? cssStyle.textAlign
    if (child.name === 'img') {
      const source = child.attributes.src?.trim()
      const image = source && context.resolveImage ? context.resolveImage(source) : undefined
      if (image) {
        const readingOrder = blocks.length
        const block: DocumentImageBlock = {
          kind: 'image',
          blockId: createDocumentBlockId(context.input.sha256, context.pageId, readingOrder, 'image'),
          readingOrder,
          translatable: false,
          assetId: image.assetId,
          ...(image.alt ? { alt: image.alt } : {})
        }
        blocks.push(block)
      }
      continue
    }
    if (child.name === 'table') {
      const rows = findHtmlNodes(child, new Set(['tr'])).map((rowNode, rowIndex) => ({
        rowId: createTableRowId(`table-${rowIndex}`, rowIndex),
        cells: rowNode.children
          .filter((cell) => cell.name === 'td' || cell.name === 'th')
          .map((cell, cellIndex): DocumentTableCell => {
            const text = htmlText(cell).replace(/\s+/gu, ' ').trim()
            const cellCssStyle = context.cssRules
              ? matchedCssStyle(cell, [...ancestors, child], context.cssRules)
              : {}
            const cellStyle = mergeDocumentTextStyles(
              childStyle,
              cellCssStyle.style,
              documentTextStyleFromCss(cell.attributes.style)
            )
            return {
              cellId: createTableCellId(context.input.sha256, context.pageId, `table-${rowIndex}`, rowIndex, cellIndex),
              rowSpan: Number.parseInt(cell.attributes['rowspan'] ?? '1', 10) || 1,
              colSpan: Number.parseInt(cell.attributes['colspan'] ?? '1', 10) || 1,
              blocks: text ? [createTextBlock(context.input, context.pageId, 0, text, 'paragraph', {
                ...(cellStyle ? { style: cellStyle } : {})
              })] : []
            }
          })
      }))
      blocks.push({
        kind: 'table',
        blockId: `table-${context.input.sha256.slice(0, 12)}-${context.pageId}`,
        readingOrder: 0,
        translatable: true,
        rows
      })
      continue
    }
    if (child.name === 'br') continue
    if (child.name === 'ul' || child.name === 'ol') {
      const level = context.list ? context.list.level + 1 : 0
      const ordered = child.name === 'ol'
      const start = Number.parseInt(child.attributes.start ?? '1', 10)
      const counters = new Map(context.list?.counters ?? [])
      if (!counters.has(level)) counters.set(level, Number.isFinite(start) ? start : 1)
      blocks.push(...parseHtmlBlocks(child, {
        ...context,
        ancestors,
        ...(childStyle ? { inheritedStyle: childStyle } : {}),
        list: { level, ordered, counters, itemCount: 0, nestedItemCounts: new Map() }
      }))
      continue
    }
    const listInfo: DocumentListInfo | undefined = child.name === 'li' && context.list
      ? (() => {
          const level = context.list.level
          const current = (context.list.counters.get(level) ?? 1) + context.list.itemCount
          // 列表上下文在同级子节点之间共享；在生成当前项后立即递增，保证后续项序号连续。
          context.list.itemCount += 1
          return {
            level,
            marker: context.list.ordered ? `${current}.` : '•',
            ordered: context.list.ordered
          }
        })()
      : undefined
    if (blockTags.has(child.name) && !(child.name === 'li' && child.children.some((item) => item.name === 'ul' || item.name === 'ol'))) {
      const text = htmlText(child).replace(/[ \t]+/gu, ' ').replace(/\n{3,}/gu, '\n\n').trim()
      if (text) {
        const role: DocumentTextRole = /^h[1-6]$/u.test(child.name)
          ? 'heading'
          : child.name === 'li'
            ? 'list-item'
            : child.name === 'pre'
              ? 'code'
              : child.name === 'caption'
                ? 'caption'
                : 'paragraph'
        blocks.push(createTextBlock(
          context.input,
          context.pageId,
          blocks.length,
          text,
          role,
          {
            ...(childStyle ? { style: childStyle } : {}),
            ...(childTextAlign ? { textAlign: childTextAlign } : {}),
            ...(listInfo ? { list: listInfo } : {}),
            protected: child.name === 'pre'
          }
        ))
      }
      continue
    }
    blocks.push(...parseHtmlBlocks(child, {
      ...context,
      ancestors,
      ...(childStyle ? { inheritedStyle: childStyle } : {}),
      ...(context.list && child.name === 'li'
        ? {
            list: {
              ...context.list,
              nestedItemCounts: new Map(context.list.nestedItemCounts).set(
                context.list.level,
                (context.list.nestedItemCounts.get(context.list.level) ?? 0) + 1
              )
            }
          }
        : {})
    }))
  }
  return blocks
}

/**
 * 解析 HTML 文档的可翻译语义内容。
 * 源文预览会经过受控 HTML/CSS 净化，因此这里同时返回远程资源与危险内容清理告警；
 * 翻译模型只提取语义正文，不把脚本、框架和事件属性复制到译文渲染 DOM。
 * @param input 解析输入。
 * @param options 可选的受控 CSS 与包内图片解析扩展。
 * @returns HTML 文档模型。
 * @author zhenghq
 */
export function parseHtmlDocument(input: DocumentParseInput, options: HtmlDocumentParseOptions = {}): DocumentModel {
  const html = decodeDocumentText(input.bytes)
  const tree = parseHtmlTree(html)
  const titleNode = findHtmlNodes(tree, new Set(['title']))[0]
  const title = titleNode ? htmlText(titleNode).trim() : undefined
  const body = findHtmlNodes(tree, new Set(['body']))[0] ?? tree
  const model = createDocumentModel(input, title ? { title } : {})
  const cssWarnings: DocumentWarning[] = []
  const safeCss: string[] = []
  // 源文预览与后续 EPUB 章节共用同一净化规则，解析告警必须随模型返回，
  // 不能只在实际加载预览时才提示用户远程资源或危险内容已被移除。
  const preview = sanitizeHtmlPreview(html)
  for (const css of options.css ?? []) {
    const sanitized = sanitizeDocumentCss(css)
    if (sanitized.css) safeCss.push(sanitized.css)
    cssWarnings.push(...sanitized.warnings)
  }
  const cssRules = parseDocumentCssRules(safeCss.join('\n'))
  for (const warning of [...preview.warnings, ...cssWarnings]) {
    if (!model.warnings.some((existing) => existing.code === warning.code)) model.warnings.push(warning)
  }
  const pageContainers = findHtmlPageContainers(body)
  if (pageContainers.length === 0) {
    const blocks = parseHtmlBlocks(body, {
      input,
      pageId: model.pages[0]!.pageId,
      cssRules,
      ...(options.resolveImage ? { resolveImage: options.resolveImage } : {})
    })
    // 非分页 HTML 没有可靠的页面边界，保留原单页流式行为，仅附加 SVG 文本。
    for (const svg of findHtmlNodes(body, new Set(['svg']))) {
      for (const line of extractSvgTextLines(svg)) {
        const block = createTextBlock(
          input,
          model.pages[0]!.pageId,
          blocks.length,
          line.text,
          'paragraph',
          line.style ? { style: line.style } : {}
        )
        if (line.bbox) block.bbox = line.bbox
        blocks.push(block)
      }
    }
    model.pages[0]!.blocks = limitDocumentBlocks(blocks, model.warnings)
    return model
  }

  const pages: DocumentPage[] = pageContainers.map((container, pageIndex) => {
    const dimensions = htmlPageDimensions(container)!
    const pageId = createDocumentPageId(input.sha256, pageIndex)
    const blocks = parseHtmlSvgBlocks(container, input, pageId, 0, dimensions.width)
    const page: DocumentPage = {
      pageId,
      index: pageIndex,
      width: dimensions.width,
      height: dimensions.height,
      blocks: limitDocumentBlocks(blocks, model.warnings)
    }
    if (dimensions.background) {
      page.background = { kind: 'solid', color: dimensions.background }
    }
    return page
  })
  model.pages = pages
  model.source.pageCount = pages.length
  return model
}
