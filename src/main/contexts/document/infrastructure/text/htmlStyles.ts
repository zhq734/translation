import type {
  DocumentTextBlock,
  DocumentTextStyle,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { HtmlNode } from './htmlTree.ts'
import {
  SAFE_MARKDOWN_COLOR,
  parseCssStyleRules,
  sanitizeCssDeclarations
} from './htmlSanitize.ts'

/**
 * 解析内联样式中的像素长度。
 * @param style 内联样式。
 * @param property CSS 属性名。
 * @returns 像素数值；缺失或无法解析时返回 undefined。
 * @author zhenghq
 */
export function inlineStylePixels(style: string | undefined, property: string): number | undefined {
  if (!style) return undefined
  for (const declaration of style.split(';')) {
    const separator = declaration.indexOf(':')
    if (separator < 0 || declaration.slice(0, separator).trim().toLowerCase() !== property) continue
    const value = declaration.slice(separator + 1).trim()
    const match = /^(-?\d+(?:\.\d+)?)px$/iu.exec(value)
    if (!match) return undefined
    const number = Number.parseFloat(match[1]!)
    return Number.isFinite(number) ? number : undefined
  }
  return undefined
}

/**
 * 解析内联样式中的受控颜色值，避免把 URL 或任意 CSS 写入模型。
 * @param style 内联样式。
 * @param property CSS 属性名。
 * @returns 安全的 CSS 颜色；无法识别时返回 undefined。
 * @author zhenghq
 */
export function inlineStyleColor(style: string | undefined, property: string): string | undefined {
  if (!style) return undefined
  for (const declaration of style.split(';')) {
    const separator = declaration.indexOf(':')
    if (separator < 0 || declaration.slice(0, separator).trim().toLowerCase() !== property) continue
    const value = declaration.slice(separator + 1).trim().toLowerCase()
    return value !== 'transparent' && SAFE_MARKDOWN_COLOR.test(value) ? value : undefined
  }
  return undefined
}

/**
 * 规范化受控 CSS 字体族，去除字体名称外层引号并保留逗号分隔的回退顺序。
 * @param value 原始 font-family 属性值。
 * @returns 适合写入文档模型的字体族；无有效内容时返回 undefined。
 * @author zhenghq
 */
function normalizeCssFontFamily(value: string | undefined): string | undefined {
  if (!value) return undefined
  const sanitized = value.replace(/[;{}<>]/gu, '').trim()
  if (!sanitized) return undefined
  const families: string[] = []
  let current = ''
  let quote = ''
  for (const character of sanitized) {
    if ((character === '"' || character === "'") && (!quote || quote === character)) {
      quote = quote ? '' : character
      current += character
      continue
    }
    if (character === ',' && !quote) {
      families.push(current.trim())
      current = ''
      continue
    }
    current += character
  }
  families.push(current.trim())
  const normalized = families
    .map((family) => family.replace(/^(["'])([\s\S]*)\1$/u, '$2').trim())
    .filter(Boolean)
    .join(', ')
  return normalized ? normalized.slice(0, 200) : undefined
}

/**
 * 将受控 CSS 声明转换为文档样式。
 * @param style CSS 声明文本。
 * @returns 仅包含白名单字段的样式。
 * @author zhenghq
 */
export function documentTextStyleFromCss(style: string | undefined): DocumentTextStyle | undefined {
  if (!style) return undefined
  const fontSize = inlineStylePixels(style, 'font-size')
  const color = inlineStyleColor(style, 'color')
  const backgroundColor = inlineStyleColor(style, 'background-color')
  const rawFontFamily = normalizeCssFontFamily(cssDeclarationValue(style, 'font-family'))
  const rawFontWeight = cssDeclarationValue(style, 'font-weight')?.toLowerCase()
  const numericWeight = Number.parseInt(rawFontWeight ?? '', 10)
  const fontWeight = Number.isFinite(numericWeight)
    ? numericWeight
    : rawFontWeight === 'bold'
      ? 700
      : rawFontWeight === 'normal'
        ? 400
        : undefined
  const fontStyle = cssDeclarationValue(style, 'font-style')?.toLowerCase()
  const textDecoration = cssDeclarationValue(style, 'text-decoration')?.toLowerCase()
  const result: DocumentTextStyle = {
    ...(rawFontFamily ? { fontFamily: rawFontFamily } : {}),
    ...(fontSize === undefined ? {} : { fontSize }),
    ...(fontWeight === undefined ? {} : { fontWeight }),
    ...(color ? { color } : {}),
    ...(backgroundColor ? { backgroundColor } : {}),
    ...(fontStyle === 'italic' || fontStyle === 'oblique' ? { italic: true } : {}),
    ...(textDecoration?.includes('underline') ? { underline: true } : {}),
    ...(textDecoration?.includes('line-through') ? { strikethrough: true } : {})
  }
  return Object.keys(result).length > 0 ? result : undefined
}

/**
 * 读取 CSS 声明中的单个属性值。
 * @param style CSS 声明文本。
 * @param property 小写属性名。
 * @returns 原始属性值。
 * @author zhenghq
 */
function cssDeclarationValue(style: string | undefined, property: string): string | undefined {
  if (!style) return undefined
  for (const declaration of style.split(';')) {
    const separator = declaration.indexOf(':')
    if (separator < 0 || declaration.slice(0, separator).trim().toLowerCase() !== property) continue
    return declaration.slice(separator + 1).trim()
  }
  return undefined
}

/**
 * 合并继承、样式表与内联样式；后者覆盖前者。
 * @param styles 按优先级从低到高的样式。
 * @returns 合并后的样式。
 * @author zhenghq
 */
export function mergeDocumentTextStyles(...styles: Array<DocumentTextStyle | undefined>): DocumentTextStyle | undefined {
  const merged = Object.assign({}, ...styles.filter((style): style is DocumentTextStyle => Boolean(style))) as DocumentTextStyle
  return Object.keys(merged).length > 0 ? merged : undefined
}

/** 已解析的受控 HTML CSS 规则。 */
export interface HtmlCssRule {
  /** 逗号分隔后的单个选择器，按空格拆成后代匹配片段。 */
  selectorParts: string[]
  /** 规则中的受控文本样式。 */
  style?: DocumentTextStyle
  /** 规则中的文本对齐方式。 */
  textAlign?: DocumentTextBlock['textAlign']
  /** CSS 优先级，用于稳定覆盖。 */
  specificity: number
  /** 原始规则顺序。 */
  order: number
}

/**
 * 解析受控 CSS 文本对齐值。
 * @param style CSS 声明文本。
 * @returns 文档模型支持的文本对齐方式。
 * @author zhenghq
 */
export function documentTextAlignFromCss(style: string | undefined): DocumentTextBlock['textAlign'] | undefined {
  const value = cssDeclarationValue(style, 'text-align')?.toLowerCase()
  return value === 'left' || value === 'center' || value === 'right' || value === 'justify'
    ? value
    : undefined
}

/**
 * 计算简单选择器的 CSS 优先级。
 * @param selector 选择器文本。
 * @returns 数值优先级。
 * @author zhenghq
 */
function cssSelectorSpecificity(selector: string): number {
  const ids = selector.match(/#[a-z0-9_-]+/giu)?.length ?? 0
  const classes = selector.match(/\.[a-z0-9_-]+/giu)?.length ?? 0
  const tags = selector.match(/(?:^|\s)([a-z][a-z0-9-]*)/giu)?.length ?? 0
  return ids * 100 + classes * 10 + tags
}

/**
 * 判断选择器片段是否只包含受支持的类型、类、ID 与通配符。
 * @param selector 单个选择器片段。
 * @returns 可安全匹配时返回 true。
 * @author zhenghq
 */
function isSupportedCssSelector(selector: string): boolean {
  return /^(?:(?:[a-z][a-z0-9-]*|\*)?(?:[.#][a-z0-9_-]+)*)$/iu.test(selector) &&
    selector !== '' && selector !== '.'
}

/**
 * 解析样式表中的普通规则，并丢弃无法安全匹配的选择器。
 * @param css 已净化样式表。
 * @returns 受控规则数组。
 * @author zhenghq
 */
export function parseDocumentCssRules(css: string): HtmlCssRule[] {
  const warnings: DocumentWarning[] = []
  const rules: HtmlCssRule[] = []
  let order = 0
  for (const rule of parseCssStyleRules(css.replace(/\/\*[\s\S]*?\*\//gu, ''))) {
    const declarations = sanitizeCssDeclarations(rule.body, warnings)
    const style = documentTextStyleFromCss(declarations)
    const textAlign = documentTextAlignFromCss(declarations)
    if (!style && !textAlign) continue
    for (const selector of rule.selector.split(',')) {
      const parts = selector.trim().split(/\s+/u).filter(Boolean)
      if (parts.length === 0 || parts.some((part) => !isSupportedCssSelector(part))) continue
      rules.push({
        selectorParts: parts,
        ...(style ? { style } : {}),
        ...(textAlign ? { textAlign } : {}),
        specificity: cssSelectorSpecificity(selector),
        order
      })
      order += 1
    }
  }
  return rules
}

/**
 * 判断节点是否匹配单个简单选择器。
 * @param node HTML 节点。
 * @param selector 简单选择器。
 * @returns 匹配时返回 true。
 * @author zhenghq
 */
function matchesSimpleCssSelector(node: HtmlNode, selector: string): boolean {
  const tag = /^([a-z][a-z0-9-]*|\*)/iu.exec(selector)?.[1]?.toLowerCase()
  if (tag && tag !== '*' && node.name !== tag) return false
  const ids = selector.match(/#([a-z0-9_-]+)/giu)?.map((value) => value.slice(1)) ?? []
  if (ids.some((id) => node.attributes.id !== id)) return false
  const classes = new Set((node.attributes.class ?? '').split(/\s+/u).filter(Boolean))
  const requiredClasses = selector.match(/\.([a-z0-9_-]+)/giu)?.map((value) => value.slice(1)) ?? []
  return requiredClasses.every((className) => classes.has(className))
}

/**
 * 判断节点是否匹配支持的后代选择器。
 * @param node 待匹配节点。
 * @param ancestors 从根到父节点的祖先链。
 * @param selectorParts 选择器片段。
 * @returns 匹配时返回 true。
 * @author zhenghq
 */
function matchesCssSelector(node: HtmlNode, ancestors: HtmlNode[], selectorParts: string[]): boolean {
  let ancestorIndex = ancestors.length - 1
  for (let index = selectorParts.length - 1; index >= 0; index -= 1) {
    const part = selectorParts[index]!
    if (index === selectorParts.length - 1) {
      if (!matchesSimpleCssSelector(node, part)) return false
      continue
    }
    while (ancestorIndex >= 0 && !matchesSimpleCssSelector(ancestors[ancestorIndex]!, part)) {
      ancestorIndex -= 1
    }
    if (ancestorIndex < 0) return false
    ancestorIndex -= 1
  }
  return true
}

/**
 * 计算节点自身命中的样式表规则。
 * @param node HTML 节点。
 * @param ancestors 祖先链。
 * @param rules 已解析 CSS 规则。
 * @returns 合并后的样式与对齐方式。
 * @author zhenghq
 */
export function matchedCssStyle(
  node: HtmlNode,
  ancestors: HtmlNode[],
  rules: HtmlCssRule[]
): { style?: DocumentTextStyle; textAlign?: DocumentTextBlock['textAlign'] } {
  const matched = rules
    .filter((rule) => matchesCssSelector(node, ancestors, rule.selectorParts))
    .sort((left, right) => left.specificity - right.specificity || left.order - right.order)
  const style = mergeDocumentTextStyles(...matched.map((rule) => rule.style))
  const textAlign = [...matched].reverse().find((rule) => rule.textAlign)?.textAlign
  return { ...(style ? { style } : {}), ...(textAlign ? { textAlign } : {}) }
}

/**
 * 读取 SVG 文本节点的数字属性。
 * @param node SVG 节点。
 * @param name 属性名。
 * @returns 有限数值；缺失时返回 undefined。
 * @author zhenghq
 */
export function htmlNumberAttribute(node: HtmlNode, name: string): number | undefined {
  const value = Number.parseFloat(node.attributes[name] ?? '')
  return Number.isFinite(value) ? value : undefined
}

/**
 * 提取 SVG 文本节点的字体、字号和颜色样式。
 * @param node text 节点。
 * @returns 受控文本样式。
 * @author zhenghq
 */
export function svgTextStyle(node: HtmlNode): DocumentTextStyle | undefined {
  const style = node.attributes.style
  const fontSize = inlineStylePixels(style, 'font-size')
  const fontWeightValue = style
    ?.split(';')
    .map((declaration) => declaration.split(':', 2))
    .find(([property]) => property?.trim().toLowerCase() === 'font-weight')?.[1]
    ?.trim()
    .toLowerCase()
  const numericWeight = Number.parseInt(fontWeightValue ?? '', 10)
  const fontWeight = Number.isFinite(numericWeight)
    ? numericWeight
    : fontWeightValue === 'bold' ? 700 : undefined
  const rawFontFamily = style
    ?.split(';')
    .map((declaration) => declaration.split(':', 2))
    .find(([property]) => property?.trim().toLowerCase() === 'font-family')?.[1]
    ?.trim()
  const fontFamily = normalizeCssFontFamily(rawFontFamily)
  const fill = node.attributes.fill?.trim().toLowerCase()
  const color = fill && fill !== 'transparent' && SAFE_MARKDOWN_COLOR.test(fill)
    ? fill
    : inlineStyleColor(style, 'color')
  const result: DocumentTextStyle = {
    ...(fontFamily ? { fontFamily } : {}),
    ...(fontSize === undefined ? {} : { fontSize }),
    ...(fontWeight === undefined ? {} : { fontWeight }),
    ...(color ? { color } : {})
  }
  return Object.keys(result).length > 0 ? result : undefined
}
