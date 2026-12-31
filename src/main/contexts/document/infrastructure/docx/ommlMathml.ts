import { childrenOf, nodeText, tagNameOf, type OrderedNode } from './docxXml.ts'

/**
 * 将 OMML 公式转换为受控 MathML 子集，保留分式、上下标、根式和普通文本。
 * @param formulaNode `m:oMath` 有序节点。
 * @returns MathML 字符串；结构不可识别时仅保留转义后的公式文本。
 * @author zhenghq
 */
export function ommlToMathml(formulaNode: OrderedNode): string {
  /**
   * 转义 XML 文本，防止公式内容注入标记。
   * @param value 原始文本。
   * @returns 安全文本。
   * @author zhenghq
   */
  const escapeXml = (value: string): string => value
    .replace(/&/gu, '&amp;')
    .replace(/</gu, '&lt;')
    .replace(/>/gu, '&gt;')
    .replace(/"/gu, '&quot;')
    .replace(/'/gu, '&apos;')

  /**
   * 转换单个 OMML 节点。
   * @param node 当前节点。
   * @returns MathML 片段。
   * @author zhenghq
   */
  const convert = (node: OrderedNode): string => {
    const tag = tagNameOf(node)
    if (!tag) return typeof node['#text'] === 'string' ? escapeXml(node['#text']) : ''
    const children = childrenOf(node)
    if (tag === 't') return escapeXml(nodeText(node))
    if (tag === 'r' || tag === 'oMath' || tag === 'oMathPara' || tag === 'e' || tag === 'num' || tag === 'den' ||
      tag === 'sup' || tag === 'sub' || tag === 'deg' || tag === 'fName') {
      return children.map(convert).join('')
    }
    if (tag === 'f') {
      const numerator = children.find((child) => tagNameOf(child) === 'num')
      const denominator = children.find((child) => tagNameOf(child) === 'den')
      return `<mfrac>${numerator ? `<mrow>${convert(numerator)}</mrow>` : '<mrow></mrow>'}` +
        `${denominator ? `<mrow>${convert(denominator)}</mrow>` : '<mrow></mrow>'}</mfrac>`
    }
    if (tag === 'sSup') {
      const base = children.find((child) => tagNameOf(child) === 'e')
      const exponent = children.find((child) => tagNameOf(child) === 'sup')
      return `<msup>${base ? `<mrow>${convert(base)}</mrow>` : '<mrow></mrow>'}` +
        `${exponent ? `<mrow>${convert(exponent)}</mrow>` : '<mrow></mrow>'}</msup>`
    }
    if (tag === 'sSub') {
      const base = children.find((child) => tagNameOf(child) === 'e')
      const subscript = children.find((child) => tagNameOf(child) === 'sub')
      return `<msub>${base ? `<mrow>${convert(base)}</mrow>` : '<mrow></mrow>'}` +
        `${subscript ? `<mrow>${convert(subscript)}</mrow>` : '<mrow></mrow>'}</msub>`
    }
    if (tag === 'rad') {
      const degree = children.find((child) => tagNameOf(child) === 'deg')
      const radicand = children.find((child) => tagNameOf(child) === 'e')
      const degreeMarkup = degree ? `<mrow>${convert(degree)}</mrow>` : ''
      return `<mroot>${radicand ? `<mrow>${convert(radicand)}</mrow>` : '<mrow></mrow>'}` +
        `${degreeMarkup || '<mrow></mrow>'}</mroot>`
    }
    if (tag === 'd') {
      return `<mrow>${children.map(convert).join('')}</mrow>`
    }
    return children.map(convert).join('')
  }

  const body = childrenOf(formulaNode).map(convert).join('')
  return `<math xmlns="http://www.w3.org/1998/Math/MathML"><mrow>${body}</mrow></math>`
}

