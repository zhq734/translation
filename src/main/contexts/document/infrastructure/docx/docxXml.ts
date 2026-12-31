import { XMLParser } from 'fast-xml-parser'

/** preserveOrder 模式下带属性的 XML 节点。 */
export type OrderedNode = Record<string, unknown>

/** XML 解析器配置；保留节点顺序用于稳定阅读顺序。 */
export const XML_OPTIONS = {
  ignoreAttributes: false,
  preserveOrder: true,
  removeNSPrefix: true,
  attributeNamePrefix: '',
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: false,
  processEntities: true,
  maxNestedTags: 100
} as const

/**
 * 判断未知值是否为普通对象。
 * @param value 待判断值。
 * @returns 是否为普通对象。
 * @author zhenghq
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * 获取 preserveOrder 节点中除属性和文本外的标签名。
 * @param node 有序节点。
 * @returns 标签名；纯文本节点返回 null。
 * @author zhenghq
 */
export function tagNameOf(node: OrderedNode): string | null {
  return Object.keys(node).find((key) => key !== ':@' && key !== '#text') ?? null
}

/**
 * 获取有序节点的子节点数组。
 * @param node 有序节点。
 * @param tagName 标签名；省略时使用节点自身标签。
 * @returns 子节点数组。
 * @author zhenghq
 */
export function childrenOf(node: OrderedNode, tagName?: string): OrderedNode[] {
  const name = tagName ?? tagNameOf(node)
  if (!name) return []
  const children = node[name]
  return Array.isArray(children) ? children.filter(isRecord) : []
}

/**
 * 获取有序节点的属性。
 * @param node 有序节点。
 * @returns 属性对象。
 * @author zhenghq
 */
export function attributesOf(node: OrderedNode): Record<string, string> {
  const attributes = node[':@']
  if (!isRecord(attributes)) return {}
  return Object.fromEntries(Object.entries(attributes).map(([key, value]) => [key, String(value)]))
}

/**
 * 递归查找第一个指定标签。
 * @param nodes 有序节点数组。
 * @param name 标签名。
 * @returns 匹配节点；不存在时返回 null。
 * @author zhenghq
 */
export function findFirstTag(nodes: OrderedNode[], name: string): OrderedNode | null {
  for (const node of nodes) {
    const tag = tagNameOf(node)
    if (tag === name) return node
    if (tag) {
      const found = findFirstTag(childrenOf(node, tag), name)
      if (found) return found
    }
  }
  return null
}

/**
 * 递归查找所有指定标签。
 * @param nodes 有序节点数组。
 * @param name 标签名。
 * @returns 匹配节点数组。
 * @author zhenghq
 */
export function findAllTags(nodes: OrderedNode[], name: string): OrderedNode[] {
  const result: OrderedNode[] = []
  for (const node of nodes) {
    const tag = tagNameOf(node)
    if (tag === name) result.push(node)
    if (tag) result.push(...findAllTags(childrenOf(node, tag), name))
  }
  return result
}

/**
 * 读取有序节点的直接文本内容。
 * @param node 有序节点。
 * @returns 文本内容。
 * @author zhenghq
 */
export function nodeText(node: OrderedNode): string {
  return childrenOf(node).map((child) => {
    if (typeof child['#text'] === 'string') return child['#text']
    const tag = tagNameOf(child)
    return tag ? nodeText(child) : ''
  }).join('')
}

/**
 * 提取 `w:t` 文本，并保留制表符与换行。
 * @param nodes 当前节点的有序子节点。
 * @returns 文本内容。
 * @author zhenghq
 */
export function textOfRuns(nodes: OrderedNode[]): string {
  let result = ''
  for (const node of nodes) {
    const tag = tagNameOf(node)
    if (tag === 't') {
      result += nodeText(node)
    } else if (tag === 'tab') {
      result += '\t'
    } else if (tag === 'br' || tag === 'cr') {
      result += '\n'
    } else if (tag) {
      result += textOfRuns(childrenOf(node, tag))
    }
  }
  return result
}

