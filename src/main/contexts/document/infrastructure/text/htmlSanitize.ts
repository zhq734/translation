import type { DocumentWarning } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createDocumentWarning } from '../documentParserShared.ts'
import { htmlText, parseHtmlTree, type HtmlNode } from './htmlTree.ts'

/** Markdown 受控行内标签允许保留的 CSS 颜色格式。 */
export const SAFE_MARKDOWN_COLOR = /^(?:#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|[a-z]+)$/iu

/** HTML 源文预览允许保留的标签白名单。 */
const HTML_PREVIEW_ALLOWED_TAGS = new Set([
  'html', 'head', 'body', 'title', 'style', 'article', 'section', 'main', 'header', 'footer', 'a',
  'div', 'span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'dl', 'dt',
  'dd', 'blockquote', 'pre', 'code', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'ins',
  'mark', 'small', 'sub', 'sup', 'br', 'hr', 'table', 'caption', 'thead', 'tbody', 'tfoot',
  'tr', 'th', 'td', 'colgroup', 'col', 'figure', 'figcaption', 'picture', 'img', 'video',
  'audio', 'source', 'track', 'svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line',
  'polyline', 'polygon', 'text', 'tspan', 'defs', 'clipPath', 'use', 'symbol', 'title',
  'desc', 'details', 'summary'
])

/** HTML 源文预览中必须丢弃整个子树的高风险标签。 */
const HTML_PREVIEW_DROPPED_TAGS = new Set([
  'script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'link',
  'meta', 'form', 'input', 'button', 'textarea', 'select', 'option', 'optgroup', 'canvas',
  'template', 'noscript', 'portal', 'math', 'foreignObject'
])

/** 可保留的普通 HTML 属性白名单。 */
const HTML_PREVIEW_ALLOWED_ATTRIBUTES = new Set([
  'class', 'id', 'title', 'lang', 'dir', 'role', 'aria-label', 'aria-hidden', 'aria-describedby',
  'alt', 'width', 'height', 'colspan', 'rowspan', 'scope', 'headers', 'start', 'reversed',
  'datetime', 'cite', 'open', 'viewbox', 'preserveaspectratio', 'fill', 'stroke',
  'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'x', 'y', 'x1', 'x2', 'y1', 'y2',
  'cx', 'cy', 'r', 'rx', 'ry', 'points', 'transform', 'opacity', 'fill-opacity',
  'stroke-opacity', 'font-family', 'font-size', 'font-weight', 'text-anchor', 'dominant-baseline'
])

/** 需要按 URL 规则净化的资源与链接属性。 */
const HTML_PREVIEW_URL_ATTRIBUTES = new Set([
  'href', 'src', 'poster', 'xlink:href', 'action', 'formaction'
])

/** CSS 属性白名单；只允许排版、颜色、边框和受控背景。 */
const HTML_PREVIEW_CSS_PROPERTIES = new Set([
  'color', 'background', 'background-color', 'font-family', 'font-size', 'font-style',
  'font-weight', 'font-variant', 'line-height', 'letter-spacing', 'word-spacing',
  'text-align', 'text-indent', 'text-transform', 'text-decoration', 'text-shadow',
  'vertical-align', 'white-space', 'word-break', 'overflow-wrap', 'direction', 'unicode-bidi',
  'margin', 'margin-top', 'margin-right', 'margin-bottom', 'margin-left', 'padding',
  'padding-top', 'padding-right', 'padding-bottom', 'padding-left', 'border', 'border-top',
  'border-right', 'border-bottom', 'border-left', 'border-color', 'border-style',
  'border-width', 'border-radius', 'border-collapse', 'border-spacing', 'background-clip',
  'background-origin', 'background-position', 'background-repeat', 'background-size',
  'list-style', 'list-style-type', 'list-style-position', 'table-layout', 'caption-side',
  'empty-cells', 'display', 'flex-direction', 'flex-wrap', 'justify-content', 'align-items',
  'align-content', 'align-self', 'gap', 'row-gap', 'column-gap', 'grid-template-columns',
  'grid-template-rows', 'grid-column', 'grid-row', 'width', 'min-width', 'max-width', 'height',
  'min-height', 'max-height', 'box-sizing', 'object-fit', 'object-position', 'page-break-before',
  'page-break-after', 'page-break-inside', 'break-before', 'break-after', 'break-inside'
])

/** CSS 属性值中明确禁止的危险表达式与网络资源。 */
const HTML_PREVIEW_UNSAFE_CSS = /(?:expression\s*\(|@import|url\s*\(|javascript\s*:|vbscript\s*:|-moz-binding|behavior\s*:)/iu

/** 资源 URL 中的危险协议。 */
const HTML_PREVIEW_UNSAFE_URL_SCHEME = /^(?:javascript|vbscript|data|file|filesystem|blob|about):/iu

/**
 * 将文本转义为可安全写入 HTML 正文的内容。
 * @param value 原始文本。
 * @returns 转义后的文本。
 * @author zhenghq
 */
function escapeHtmlText(value: string): string {
  return value.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;')
}

/**
 * 将文本转义为可安全写入双引号 HTML 属性的值。
 * @param value 原始属性值。
 * @returns 转义后的属性值。
 * @author zhenghq
 */
function escapeHtmlAttribute(value: string): string {
  return escapeHtmlText(value).replace(/"/gu, '&quot;')
}

/**
 * 归一化 URL 中的空白和控制字符，避免通过字符夹带绕过协议检查。
 * @param value 原始 URL。
 * @returns 去除首尾空白及内部控制字符后的 URL。
 * @author zhenghq
 */
function normalizeHtmlUrl(value: string): string {
  return value
    .replace(/[\u0000-\u0020\u007f]+/gu, '')
    .trim()
}

/**
 * 判断资源 URL 是否为允许的包内相对路径。
 * @param value 已归一化的 URL。
 * @returns 不含协议、网络定位或脚本伪协议时返回 true。
 * @author zhenghq
 */
function isSafeRelativeResourceUrl(value: string): boolean {
  if (!value || value.startsWith('//') || value.startsWith('\\\\')) return false
  if (value.startsWith('#') || value.startsWith('?')) return true
  return !/^[a-z][a-z0-9+.-]*:/iu.test(value)
}

/**
 * 判断普通链接 URL 是否安全；允许 HTTP(S)、邮件、电话、锚点和相对链接。
 * @param value 已归一化的 URL。
 * @returns 可安全写入 href 时返回 true。
 * @author zhenghq
 */
function isSafeLinkUrl(value: string): boolean {
  if (isSafeRelativeResourceUrl(value)) return true
  return /^(?:https?:|mailto:|tel:)/iu.test(value)
}

/**
 * 判断 URL 是否为远程网络资源。
 * @param value 已归一化的 URL。
 * @returns 使用 HTTP(S) 或协议相对地址时返回 true。
 * @author zhenghq
 */
function isRemoteResourceUrl(value: string): boolean {
  return /^(?:https?:)?\/\//iu.test(value)
}

/**
 * 按声明边界拆分 CSS，避免引号或函数中的分号被错误截断。
 * @param value CSS 声明文本。
 * @returns 去除空项后的声明数组。
 * @author zhenghq
 */
function splitCssDeclarations(value: string): string[] {
  const declarations: string[] = []
  let start = 0
  let quote = ''
  let depth = 0
  for (let index = 0; index < value.length; index += 1) {
    const character = value[index]!
    if (quote) {
      if (character === '\\') index += 1
      else if (character === quote) quote = ''
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
      continue
    }
    if (character === '(') depth += 1
    else if (character === ')' && depth > 0) depth -= 1
    else if (character === ';' && depth === 0) {
      const declaration = value.slice(start, index).trim()
      if (declaration) declarations.push(declaration)
      start = index + 1
    }
  }
  const tail = value.slice(start).trim()
  if (tail) declarations.push(tail)
  return declarations
}

/**
 * 判断 CSS 值是否含有可加载资源、执行脚本或逃逸样式块的危险内容。
 * @param value 已去除首尾空白的 CSS 值。
 * @returns 可安全保留时返回 true。
 * @author zhenghq
 */
function isSafeCssValue(value: string): boolean {
  if (!value || value.length > 2000) return false
  if (HTML_PREVIEW_UNSAFE_CSS.test(value)) return false
  // 反斜杠可把 url、expression 等关键字拆开，受控预览不接受 CSS 转义。
  if (/[\\<>{}@]/u.test(value)) return false
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) return false
  return true
}

/**
 * 按属性白名单净化 CSS 声明，并保留安全的排版与颜色规则。
 * @param css 内联或样式表中的声明文本。
 * @param warnings 告警收集数组。
 * @returns 只包含白名单属性的声明文本。
 * @author zhenghq
 */
export function sanitizeCssDeclarations(css: string, warnings: DocumentWarning[]): string {
  const safe: string[] = []
  for (const declaration of splitCssDeclarations(css.replace(/\/\*[\s\S]*?\*\//gu, ''))) {
    const separator = declaration.indexOf(':')
    if (separator <= 0) {
      if (declaration.trim()) addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      continue
    }
    const property = declaration.slice(0, separator).trim().toLowerCase()
    const value = declaration.slice(separator + 1).trim()
    if (!HTML_PREVIEW_CSS_PROPERTIES.has(property) || !isSafeCssValue(value)) {
      addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      if (HTML_PREVIEW_UNSAFE_CSS.test(value) && /url\s*\(/iu.test(value)) {
        addHtmlSanitizeWarning(warnings, 'remote-resource-removed')
      }
      continue
    }
    safe.push(`${property}: ${value}`)
  }
  return safe.join('; ')
}

/**
 * 删除样式表中的全部 at-rule。
 * 支持分号结尾与块结尾两类规则，并在跳过块时感知引号和括号，
 * 避免 `@import` 后的首个普通规则被错误吞掉。
 * @param css 已移除注释的样式表。
 * @param warnings 告警收集数组。
 * @returns 仅含普通规则候选的样式表。
 * @author zhenghq
 */
function removeCssAtRules(css: string, warnings: DocumentWarning[]): string {
  let result = ''
  let cursor = 0
  while (cursor < css.length) {
    const atIndex = css.indexOf('@', cursor)
    if (atIndex < 0) {
      result += css.slice(cursor)
      break
    }
    result += css.slice(cursor, atIndex)
    addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
    let quote = ''
    let parentheses = 0
    let braces = 0
    let index = atIndex + 1
    for (; index < css.length; index += 1) {
      const character = css[index]!
      if (quote) {
        if (character === '\\') index += 1
        else if (character === quote) quote = ''
        continue
      }
      if (character === '"' || character === "'") {
        quote = character
      } else if (character === '(') {
        parentheses += 1
      } else if (character === ')' && parentheses > 0) {
        parentheses -= 1
      } else if (character === '{' && parentheses === 0) {
        braces += 1
      } else if (character === '}' && parentheses === 0 && braces > 0) {
        braces -= 1
        if (braces === 0) {
          index += 1
          break
        }
      } else if (character === ';' && parentheses === 0 && braces === 0) {
        index += 1
        break
      }
    }
    cursor = index
  }
  return result
}

/**
 * 将普通 CSS 样式表拆分为选择器与声明块。
 * 只接受顶层花括号规则；嵌套结构、未闭合规则和规则外垃圾均不会进入输出。
 * @param css 已移除 at-rule 的样式表。
 * @returns 选择器与声明块数组。
 * @author zhenghq
 */
export function parseCssStyleRules(css: string): Array<{ selector: string; body: string }> {
  const rules: Array<{ selector: string; body: string }> = []
  let cursor = 0
  while (cursor < css.length) {
    const openBrace = css.indexOf('{', cursor)
    if (openBrace < 0) break
    const selector = css.slice(cursor, openBrace).trim()
    let quote = ''
    let parentheses = 0
    let depth = 1
    let closeBrace = -1
    for (let index = openBrace + 1; index < css.length; index += 1) {
      const character = css[index]!
      if (quote) {
        if (character === '\\') index += 1
        else if (character === quote) quote = ''
        continue
      }
      if (character === '"' || character === "'") {
        quote = character
      } else if (character === '(') {
        parentheses += 1
      } else if (character === ')' && parentheses > 0) {
        parentheses -= 1
      } else if (parentheses === 0 && character === '{') {
        depth += 1
      } else if (parentheses === 0 && character === '}') {
        depth -= 1
        if (depth === 0) {
          closeBrace = index
          break
        }
      }
    }
    if (closeBrace < 0) break
    rules.push({ selector, body: css.slice(openBrace + 1, closeBrace) })
    cursor = closeBrace + 1
  }
  return rules
}

/**
 * 净化样式表，删除资源型 at-rule 并逐条过滤声明。
 * @param css 样式表文本。
 * @param warnings 告警收集数组。
 * @returns 可安全放入 style 标签的样式表。
 * @author zhenghq
 */
function sanitizeCssStylesheet(css: string, warnings: DocumentWarning[]): string {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//gu, '')
  // 所有 at-rule 都可能引入字体、资源、动画或嵌套逃逸；首版预览只保留普通样式规则。
  const withoutAtRules = removeCssAtRules(withoutComments, warnings)
  return parseCssStyleRules(withoutAtRules).map(({ selector, body }) => {
    const safeSelector = selector.trim()
    if (!safeSelector || safeSelector.length > 1000 || /[<>{}@\\\u0000-\u001f\u007f]/u.test(safeSelector)) {
      addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      return ''
    }
    const declarations = sanitizeCssDeclarations(body, warnings)
    return declarations ? `${safeSelector}{${declarations}}` : ''
  }).join('')
}

/**
 * 净化 EPUB 章节样式表，保留普通排版规则并移除资源型 at-rule。
 * @param css 样式表文本。
 * @returns 可安全解析的样式表与去重告警。
 * @author zhenghq
 */
export function sanitizeDocumentCss(css: string): { css: string; warnings: DocumentWarning[] } {
  const warnings: DocumentWarning[] = []
  return { css: sanitizeCssStylesheet(css, warnings), warnings }
}

/**
 * 添加去重后的 HTML 净化告警。
 * @param warnings 告警收集数组。
 * @param code 稳定告警码。
 * @author zhenghq
 */
function addHtmlSanitizeWarning(warnings: DocumentWarning[], code: 'remote-resource-removed' | 'unsafe-html-removed'): void {
  if (warnings.some((warning) => warning.code === code)) return
  warnings.push(createDocumentWarning(
    code,
    code === 'remote-resource-removed'
      ? 'Remote resources were removed from the HTML preview.'
      : 'Unsafe HTML or CSS was removed from the preview.'
  ))
}

/**
 * 净化 srcset 候选列表，只保留安全的包内相对资源。
 * @param value 原始 srcset。
 * @param warnings 告警收集数组。
 * @returns 安全的 srcset；没有候选时返回 undefined。
 * @author zhenghq
 */
function sanitizeSrcset(value: string, warnings: DocumentWarning[]): string | undefined {
  const candidates: string[] = []
  for (const candidate of value.split(',')) {
    const parts = candidate.trim().split(/\s+/u)
    const url = normalizeHtmlUrl(parts[0] ?? '')
    if (!url) continue
    if (isRemoteResourceUrl(url)) {
      addHtmlSanitizeWarning(warnings, 'remote-resource-removed')
      continue
    }
    if (HTML_PREVIEW_UNSAFE_URL_SCHEME.test(url) || !isSafeRelativeResourceUrl(url)) {
      addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      continue
    }
    candidates.push([url, ...parts.slice(1)].join(' '))
  }
  return candidates.length > 0 ? candidates.join(', ') : undefined
}

/**
 * 按元素类型净化单个属性值。
 * @param tagName 小写标签名。
 * @param name 小写属性名。
 * @param value 已解码的属性值。
 * @param warnings 告警收集数组。
 * @returns 可保留的属性值；应删除属性时返回 undefined。
 * @author zhenghq
 */
function sanitizeHtmlAttribute(
  tagName: string,
  name: string,
  value: string,
  warnings: DocumentWarning[]
): string | undefined {
  if (name.startsWith('on') || name === 'srcdoc' || name === 'formaction' || name === 'action') {
    addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
    return undefined
  }
  if (name === 'style') {
    const style = sanitizeCssDeclarations(value, warnings)
    return style || undefined
  }
  if (name === 'srcset' || name === 'imagesrcset') return sanitizeSrcset(value, warnings)
  if (HTML_PREVIEW_URL_ATTRIBUTES.has(name)) {
    const normalized = normalizeHtmlUrl(value)
    if (!normalized) return undefined
    if (HTML_PREVIEW_UNSAFE_URL_SCHEME.test(normalized) || normalized.startsWith('//')) {
      addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      return undefined
    }
    if (tagName === 'a' && name === 'href') {
      if (!isSafeLinkUrl(normalized)) {
        addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
        return undefined
      }
      return normalized
    }
    if (isRemoteResourceUrl(normalized)) {
      addHtmlSanitizeWarning(warnings, 'remote-resource-removed')
      return undefined
    }
    if (!isSafeRelativeResourceUrl(normalized)) {
      addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      return undefined
    }
    return normalized
  }
  if (name === 'fill' || name === 'stroke') {
    const normalized = value.trim().toLowerCase()
    if (normalized === 'none' || normalized === 'currentcolor' || SAFE_MARKDOWN_COLOR.test(normalized)) return value.trim()
    addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
    return undefined
  }
  if (HTML_PREVIEW_ALLOWED_ATTRIBUTES.has(name)) {
    if (/[\u0000-\u001f\u007f]/u.test(value)) {
      addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
      return undefined
    }
    return value
  }
  // data-* 只用于受控布局标记，不接收任意自定义属性。
  if (name.startsWith('data-') && /^[a-z0-9_-]+$/iu.test(name) && !/[\u0000-\u001f\u007f]/u.test(value)) {
    return value
  }
  return undefined
}

/**
 * 递归序列化受控 HTML 节点，未知标签仅保留子内容。
 * @param node 当前节点。
 * @param warnings 告警收集数组。
 * @returns 安全 HTML 片段。
 * @author zhenghq
 */
function serializeSafeHtmlNode(node: HtmlNode, warnings: DocumentWarning[]): string {
  if (node.name === '#text') return escapeHtmlText(node.text ?? '')
  if (HTML_PREVIEW_DROPPED_TAGS.has(node.name)) {
    addHtmlSanitizeWarning(warnings, 'unsafe-html-removed')
    return ''
  }
  if (!HTML_PREVIEW_ALLOWED_TAGS.has(node.name)) {
    return node.children.map((child) => serializeSafeHtmlNode(child, warnings)).join('')
  }
  const attributes: string[] = []
  for (const [name, value] of Object.entries(node.attributes)) {
    const safeValue = sanitizeHtmlAttribute(node.name, name, value, warnings)
    if (safeValue !== undefined) attributes.push(`${name}="${escapeHtmlAttribute(safeValue)}"`)
  }
  if (node.name === 'style') {
    const css = sanitizeCssStylesheet(htmlText(node), warnings)
    return css ? `<style>${css}</style>` : ''
  }
  const attributeText = attributes.length > 0 ? ` ${attributes.join(' ')}` : ''
  if (['area', 'br', 'col', 'hr', 'img', 'source', 'track', 'wbr', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'use'].includes(node.name)) {
    return `<${node.name}${attributeText}>`
  }
  const children = node.children.map((child) => serializeSafeHtmlNode(child, warnings)).join('')
  return `<${node.name}${attributeText}>${children}</${node.name}>`
}

/**
 * 将任意 HTML 文档净化成可交给隔离 webview 的受控预览。
 * 脚本、框架、表单、远程资源、事件属性与危险 URL 均不会进入输出。
 * @param html 原始 HTML 文本。
 * @returns 净化后的完整 HTML 与去重告警。
 * @author zhenghq
 */
export function sanitizeHtmlPreview(html: string): { html: string; warnings: DocumentWarning[] } {
  const root = parseHtmlTree(html)
  const warnings: DocumentWarning[] = []
  const htmlNode = root.children.find((node) => node.name === 'html')
  const htmlAttributes = htmlNode
    ? Object.entries(htmlNode.attributes)
      .map(([name, value]) => sanitizeHtmlAttribute('html', name, value, warnings))
      .filter((value): value is string => value !== undefined)
    : []
  const headNode = (htmlNode ?? root).children.find((node) => node.name === 'head')
  const bodyNode = (htmlNode ?? root).children.find((node) => node.name === 'body')
  const headNodes = headNode?.children ?? []
  const bodyNodes = bodyNode?.children ?? (htmlNode
    ? htmlNode.children.filter((node) => node.name !== 'head' && node.name !== 'body')
    : root.children.filter((node) => node.name !== 'head'))
  const head = headNodes.map((node) => serializeSafeHtmlNode(node, warnings)).join('')
  const body = bodyNodes.map((node) => serializeSafeHtmlNode(node, warnings)).join('')
  const bodyAttributes = bodyNode
    ? Object.entries(bodyNode.attributes)
      .map(([name, value]) => sanitizeHtmlAttribute('body', name, value, warnings))
      .filter((value): value is string => value !== undefined)
    : []
  const htmlAttributeText = htmlAttributes.length > 0 ? ` ${htmlAttributes.join(' ')}` : ''
  const bodyAttributeText = bodyAttributes.length > 0 ? ` ${bodyAttributes.join(' ')}` : ''
  return {
    html: `<!doctype html><html${htmlAttributeText}><head>${head}</head><body${bodyAttributeText}>${body}</body></html>`,
    warnings
  }
}
