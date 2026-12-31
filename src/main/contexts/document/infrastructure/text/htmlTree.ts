import { decodeHtmlEntities } from '../documentParserShared.ts'

/** HTML 解析树节点。 */
export interface HtmlNode {
  /** 标签名；纯文本节点使用 #text。 */
  name: string
  /** 文本节点内容。 */
  text?: string
  /** 标签属性。 */
  attributes: Record<string, string>
  /** 子节点。 */
  children: HtmlNode[]
}

/**
 * 查找下一个可能开始 HTML 标签的位置。
 * @param html 原始 HTML。
 * @param start 搜索起点。
 * @returns 下一个标签起始位置；不存在时返回 -1。
 * @author zhenghq
 */
function findNextHtmlTagStart(html: string, start: number): number {
  for (let index = start; index < html.length; index += 1) {
    if (html[index] !== '<') continue
    const next = html[index + 1] ?? ''
    if (/[a-z!?]/iu.test(next) || (next === '/' && /[a-z]/iu.test(html[index + 2] ?? ''))) return index
  }
  return -1
}

/**
 * 查找 HTML 标签的结束尖括号。
 * 合法属性引号中的 `<` 与 `>` 会被跳过；遇到下一个标签起始位置时，
 * 将未闭合的畸形属性视为在上一个 `>` 结束，防止其吞并后续真实节点。
 * @param html 原始 HTML。
 * @param start 标签起始位置。
 * @returns 结束尖括号位置；未闭合时返回 -1。
 * @author zhenghq
 */
function findHtmlTagEnd(html: string, start: number): number {
  let quote = ''
  let lastTagEnd = -1
  for (let index = start + 1; index < html.length; index += 1) {
    const character = html[index]!
    if (quote) {
      if (character === quote) {
        quote = ''
      } else if (character === '>') {
        // 记录引号内的 `>` 作为畸形未闭合属性的回退边界，但继续等待合法闭合引号。
        lastTagEnd = index
      } else if (character === '<' && findNextHtmlTagStart(html, index) === index) {
        const closingQuote = html.indexOf(quote, index + 1)
        const nextTag = findNextHtmlTagStart(html, index + 1)
        if (closingQuote < 0 || (nextTag >= 0 && nextTag < closingQuote)) {
          return lastTagEnd >= 0 ? lastTagEnd : index - 1
        }
      }
      continue
    }
    if (character === '"' || character === "'") {
      quote = character
    } else if (character === '>') {
      lastTagEnd = index
      return index
    }
  }
  return lastTagEnd
}

/**
 * 安全解析 HTML 为简化节点树，不执行脚本，也不创建 DOM。
 * 解析器按引号感知方式读取标签，避免属性值中的 `<svg>` 被误识别为真实节点。
 * @param html HTML 文本。
 * @returns 根节点。
 * @author zhenghq
 */
export function parseHtmlTree(html: string): HtmlNode {
  const root: HtmlNode = { name: '#root', attributes: {}, children: [] }
  const stack: HtmlNode[] = [root]
  let cursor = 0
  while (cursor < html.length) {
    const tagStart = findNextHtmlTagStart(html, cursor)
    if (tagStart < 0) {
      const text = decodeHtmlEntities(html.slice(cursor))
      // 保留空白文本节点，源文预览才能维持 inline 元素之间的自然间距；
      // 翻译模型仍会在提取区块时自行 trim，不会把纯空白送去翻译。
      stack[stack.length - 1]!.children.push({ name: '#text', text, attributes: {}, children: [] })
      break
    }
    if (tagStart > cursor) {
      const text = decodeHtmlEntities(html.slice(cursor, tagStart))
      stack[stack.length - 1]!.children.push({ name: '#text', text, attributes: {}, children: [] })
    }
    if (html.startsWith('<!--', tagStart)) {
      const commentEnd = html.indexOf('-->', tagStart + 4)
      cursor = commentEnd < 0 ? html.length : commentEnd + 3
      continue
    }
    const tagEnd = findHtmlTagEnd(html, tagStart)
    if (tagEnd < 0) {
      const text = decodeHtmlEntities(html.slice(tagStart))
      stack[stack.length - 1]!.children.push({ name: '#text', text, attributes: {}, children: [] })
      break
    }
    const token = html.slice(tagStart, tagEnd + 1)
    cursor = tagEnd + 1
    // XML 声明、处理指令和 DOCTYPE 都只属于文档元数据，不能作为可见正文进入翻译模型。
    if (token.startsWith('<!') || token.startsWith('<?')) continue
    if (token.startsWith('</')) {
      const closing = token.slice(2, -1).trim().toLowerCase()
      for (let index = stack.length - 1; index > 0; index -= 1) {
        if (stack[index]!.name === closing) {
          stack.length = index
          break
        }
      }
      continue
    }
    const tagMatch = /^<([a-z][a-z0-9:-]*)([\s\S]*)$/iu.exec(token.slice(0, -1))
    if (!tagMatch) continue
    const isSelfClosing = /\/\s*>$/u.test(token)
    const rawAttributes = tagMatch[2] ?? ''
    const hasUnclosedAttributeQuote = (() => {
      let quote = ''
      for (let index = 0; index < rawAttributes.length; index += 1) {
        const character = rawAttributes[index]!
        if (quote) {
          if (character === quote) quote = ''
        } else if (character === '"' || character === "'") {
          quote = character
        }
      }
      return quote.length > 0
    })()
    // 未闭合属性属于畸形输入；丢弃该标签及其属性残片，避免属性内容被当作真实节点。
    if (hasUnclosedAttributeQuote) continue
    const name = tagMatch[1]!.toLowerCase()
    const attributes: Record<string, string> = {}
    const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/gu
    let attribute: RegExpExecArray | null
    while ((attribute = attributePattern.exec(rawAttributes)) !== null) {
      attributes[attribute[1]!.toLowerCase()] = decodeHtmlEntities(
        attribute[2] ?? attribute[3] ?? attribute[4] ?? ''
      )
    }
    const node: HtmlNode = { name, attributes, children: [] }
    stack[stack.length - 1]!.children.push(node)
    if (!isSelfClosing && !['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'].includes(name)) {
      stack.push(node)
    }
  }
  return root
}

/**
 * 递归查找指定标签节点。
 * @param node 当前节点。
 * @param names 标签集合。
 * @returns 匹配节点数组。
 * @author zhenghq
 */
export function findHtmlNodes(node: HtmlNode, names: ReadonlySet<string>): HtmlNode[] {
  const result: HtmlNode[] = []
  for (const child of node.children) {
    if (names.has(child.name)) result.push(child)
    result.push(...findHtmlNodes(child, names))
  }
  return result
}

/**
 * 提取 HTML 节点下的纯文本。
 * @param node 当前节点。
 * @returns 纯文本。
 * @author zhenghq
 */
export function htmlText(node: HtmlNode): string {
  if (node.name === '#text') return node.text ?? ''
  return node.children.map(htmlText).join('')
}
