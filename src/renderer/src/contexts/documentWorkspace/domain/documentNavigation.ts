import {
  type DocumentBlock,
  type DocumentModel,
  type DocumentPage,
  type DocumentTextBlock
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'

/** 页码或目录跳转结果。 */
export interface DocumentNavigationTarget {
  /** 目标页面稳定标识。 */
  pageId: string
  /** 从零开始的页面索引。 */
  pageIndex: number
  /** 从一开始显示的页码。 */
  pageNumber: number
  /** 可选的区块稳定标识。 */
  blockId: string | null
}

/** 目录中的可跳转章节项。 */
export interface DocumentTocItem {
  /** 面向用户的章节标题。 */
  title: string
  /** 跳转目标页面与可选区块。 */
  target: DocumentNavigationTarget
}

/** 区块高亮定位结果。 */
export interface DocumentBlockHighlight {
  /** 区块所属页面标识。 */
  pageId: string
  /** 区块所属页面索引。 */
  pageIndex: number
  /** 区块稳定标识。 */
  blockId: string
  /** 区块是否位于表格单元格等嵌套容器内。 */
  isNested: boolean
}
export function parseDocumentPageNumber(value: string, pageCount: number): number | null {
  const normalized = value.trim()
  if (!/^\d+$/u.test(normalized) || !Number.isSafeInteger(pageCount) || pageCount < 1) return null
  const pageNumber = Number(normalized)
  return pageNumber >= 1 && pageNumber <= pageCount ? pageNumber : null
}

/**
 * 将页码输入解析为可滚动定位的页面。
 * @param model 当前文档模型。
 * @param value 用户输入页码。
 * @returns 目标页面；输入无效时返回 null。
 * @author zhenghq
 */
export function resolveDocumentPageJump(
  model: DocumentModel,
  value: string
): DocumentNavigationTarget | null {
  const pageNumber = parseDocumentPageNumber(value, model.pages.length)
  if (pageNumber === null) return null
  const page = model.pages[pageNumber - 1]
  if (!page) return null
  return {
    pageId: page.pageId,
    pageIndex: pageNumber - 1,
    pageNumber,
    blockId: null
  }
}

/**
 * 递归查找区块是否位于给定页面中。
 * @param blocks 待遍历区块列表。
 * @param blockId 目标区块标识。
 * @returns 找到时返回是否为嵌套区块；否则返回 null。
 * @author zhenghq
 */
function findDocumentBlock(blocks: readonly DocumentBlock[], blockId: string): boolean | null {
  for (const block of blocks) {
    if (block.blockId === blockId) return false
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) {
        const nested = findDocumentBlock(cell.blocks, blockId)
        if (nested !== null) return true
      }
    }
  }
  return null
}

/**
 * 解析块级高亮定位，支持表格单元格中的嵌套区块。
 * @param model 当前文档模型。
 * @param pageId 目标页面标识。
 * @param blockId 目标区块标识。
 * @returns 高亮定位；页面或区块不存在时返回 null。
 * @author zhenghq
 */
export function resolveDocumentBlockHighlight(
  model: DocumentModel,
  pageId: string,
  blockId: string
): DocumentBlockHighlight | null {
  const pageIndex = model.pages.findIndex((page) => page.pageId === pageId)
  const page = model.pages[pageIndex]
  if (!page) return null
  const nested = findDocumentBlock(page.blocks, blockId)
  if (nested === null) return null
  return { pageId, pageIndex, blockId, isNested: nested }
}

/**
 * 查找页面标题或标题区块对应的目录目标。
 * @param model 当前文档模型。
 * @param title 目录标题。
 * @param pageNumber 目录中记录的页码文本。
 * @returns 目录目标；无法定位时返回 null。
 * @author zhenghq
 */
export function resolveDocumentTocTarget(
  model: DocumentModel,
  title: string,
  pageNumber?: string
): DocumentNavigationTarget | null {
  const normalizedTitle = title.trim().toLocaleLowerCase()
  if (!normalizedTitle) return null
  if (pageNumber !== undefined) {
    const pageTarget = resolveDocumentPageJump(model, pageNumber)
    if (pageTarget) {
      const heading = findHeadingOnPage(model.pages[pageTarget.pageIndex], normalizedTitle)
      if (heading) return { ...pageTarget, blockId: heading }
      // PDF 目录页码可能带封面偏移或罗马页码，不能因为记录页码不准确就停在页首继续找。
      const resolvedHeading = findHeadingTargetByTitle(model, normalizedTitle)
      return resolvedHeading ?? pageTarget
    }
  }
  const headingTarget = findHeadingTargetByTitle(model, normalizedTitle)
  if (headingTarget) return headingTarget
  for (const page of model.pages) {
    if (page.title?.trim().toLocaleLowerCase() === normalizedTitle) {
      return {
        pageId: page.pageId,
        pageIndex: page.index,
        pageNumber: page.index + 1,
        blockId: null
      }
    }
  }
  return null
}

/**
 * 在全部页面中查找标题区块对应的目录目标。
 * @param model 当前文档模型。
 * @param normalizedTitle 已转小写并去空白的标题。
 * @returns 标题目标；不存在时返回 null。
 * @author zhenghq
 */
function findHeadingTargetByTitle(
  model: DocumentModel,
  normalizedTitle: string
): DocumentNavigationTarget | null {
  for (const page of model.pages) {
    const heading = findHeadingOnPage(page, normalizedTitle)
    if (!heading) continue
    return {
      pageId: page.pageId,
      pageIndex: page.index,
      pageNumber: page.index + 1,
      blockId: heading
    }
  }
  return null
}

/**
 * 提取文本区块面向目录的标题，显式目录项会排除点线和页码等保护片段。
 * @param block 文本区块。
 * @returns 清理后的标题文本。
 * @author zhenghq
 */
function resolveDocumentTocTitle(block: DocumentTextBlock): string {
  return block.runs
    .filter((run) => !block.toc || run.protected !== true)
    .map((run) => run.text)
    .join('')
    .trim()
    .replace(/\s+/gu, ' ')
}

/**
 * 递归收集页面中的文本区块，表格单元格内的标题也应进入目录。
 * @param blocks 当前层级区块。
 * @returns 按阅读顺序展开的文本区块。
 * @author zhenghq
 */
function collectDocumentTextBlocks(blocks: readonly DocumentBlock[]): DocumentTextBlock[] {
  const result: DocumentTextBlock[] = []
  for (const block of blocks) {
    if (block.kind === 'text') {
      result.push(block)
      continue
    }
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) result.push(...collectDocumentTextBlocks(cell.blocks))
    }
  }
  return result
}

/**
 * 读取文本区块的主样式，用于 PDF、DOCX 缺少语义角色时推断标题层级。
 * @param block 文本区块。
 * @returns 首个有内容片段的样式；不存在时回退到区块样式。
 * @author zhenghq
 */
function resolveDocumentTextBlockStyle(block: DocumentTextBlock) {
  return block.runs.find((run) => run.text.trim())?.style ?? block.runs[0]?.style ?? block.style
}

/**
 * 按字符数估算单页正文主字号。
 * @param page 文档页面。
 * @returns 正文主字号；无法可靠估算时返回 undefined。
 * @author zhenghq
 */
function inferDocumentBodyFontSize(page: DocumentPage): number | undefined {
  const weights = new Map<number, number>()
  for (const block of collectDocumentTextBlocks(page.blocks)) {
    if (block.toc || block.role === 'heading' || block.role === 'subtitle' || block.role === 'code') continue
    const fontSize = resolveDocumentTextBlockStyle(block)?.fontSize
    if (!fontSize || !Number.isFinite(fontSize) || fontSize <= 0) continue
    const key = Math.round(fontSize * 2) / 2
    weights.set(key, (weights.get(key) ?? 0) + Math.max(1, block.runs.map((run) => run.text).join('').length))
  }
  let bodyFontSize: number | undefined
  let bodyWeight = -1
  for (const [fontSize, weight] of weights) {
    if (weight > bodyWeight || (weight === bodyWeight && fontSize < (bodyFontSize ?? Number.POSITIVE_INFINITY))) {
      bodyFontSize = fontSize
      bodyWeight = weight
    }
  }
  return bodyFontSize
}

/**
 * 判断 PDF、DOCX 普通段落是否具有标题层级特征。
 * @param block 文本区块。
 * @param bodyFontSize 当前页正文主字号。
 * @returns 可视为标题时返回 true。
 * @author zhenghq
 */
function isInferredDocumentHeading(
  block: DocumentTextBlock,
  bodyFontSize: number | undefined
): boolean {
  if (block.toc || (block.role !== 'paragraph' && block.role !== 'other')) return false
  const title = resolveDocumentTocTitle(block)
  if (title.length < 2 || title.length > 120) return false
  if (/(?:[.．…·]\s*){8,}\d{1,4}$/u.test(title)) return false
  if (/^(?:图|表|Figure|Table)\s*\d+/iu.test(title)) return false
  const style = resolveDocumentTextBlockStyle(block)
  const fontSize = style?.fontSize ?? 0
  const fontWeight = style?.fontWeight ?? 400
  const largeHeading = bodyFontSize
    ? fontSize >= bodyFontSize * 1.18
    : fontSize >= 15
  const boldHeading = fontWeight >= 600 &&
    (!bodyFontSize || fontSize >= bodyFontSize * 1.04) &&
    (title.length <= 48 || !/[。！？!?;；:：]$/u.test(title))
  const centeredHeading = block.textAlign === 'center' &&
    (!bodyFontSize || fontSize >= bodyFontSize * 1.12)
  return largeHeading || boldHeading || centeredHeading
}

/**
 * 从文档模型中生成目录项，兼容显式目录、语义标题及 PDF、DOCX 的标题层级回退。
 * @param model 当前文档模型。
 * @returns 去重后的目录项。
 * @author zhenghq
 */
export function buildDocumentTocItems(model: DocumentModel): DocumentTocItem[] {
  const items: DocumentTocItem[] = []
  const seen = new Set<string>()

  /**
   * 添加目录项并避免显式目录和标题区块生成重复项。
   * @param title 目录标题。
   * @param target 跳转目标。
   * @returns 无返回值。
   * @author zhenghq
   */
  const add = (title: string, target: DocumentNavigationTarget | null): void => {
    const normalizedTitle = title.trim().replace(/\s+/gu, ' ')
    if (!normalizedTitle || !target) return
    const key = `${normalizedTitle.toLocaleLowerCase()}\0${target.pageId}\0${target.blockId ?? ''}`
    if (seen.has(key)) return
    seen.add(key)
    items.push({ title: normalizedTitle, target })
  }

  const textBlocks = model.pages.flatMap((page) => collectDocumentTextBlocks(page.blocks))
  for (const block of textBlocks) {
    if (!block.toc) continue
    const title = resolveDocumentTocTitle(block)
    add(title, resolveDocumentTocTarget(model, title, block.toc.pageNumber))
  }

  for (const page of model.pages) {
    for (const block of collectDocumentTextBlocks(page.blocks)) {
      if (block.toc || (block.role !== 'heading' && block.role !== 'subtitle')) continue
      add(resolveDocumentTocTitle(block), {
        pageId: page.pageId,
        pageIndex: page.index,
        pageNumber: page.index + 1,
        blockId: block.blockId
      })
    }
  }

  const format = model.source.format.toLowerCase()
  if (format === 'pdf' || format === 'docx') {
    for (const page of model.pages) {
      const bodyFontSize = inferDocumentBodyFontSize(page)
      for (const block of collectDocumentTextBlocks(page.blocks)) {
        if (!isInferredDocumentHeading(block, bodyFontSize)) continue
        add(resolveDocumentTocTitle(block), {
          pageId: page.pageId,
          pageIndex: page.index,
          pageNumber: page.index + 1,
          blockId: block.blockId
        })
      }
    }
  }

  if (items.length === 0) {
    for (const page of model.pages) {
      const title = page.title?.trim()
      if (!title) continue
      add(title, {
        pageId: page.pageId,
        pageIndex: page.index,
        pageNumber: page.index + 1,
        blockId: null
      })
    }
  }
  return items
}

/**
 * 在页面区块中递归查找指定标识的文本区块。
 * @param blocks 待遍历区块列表。
 * @param blockId 目标区块标识。
 * @returns 命中的文本区块；不存在时返回 null。
 * @author zhenghq
 */
function findDocumentTextBlockById(
  blocks: readonly DocumentBlock[],
  blockId: string
): DocumentTextBlock | null {
  for (const block of blocks) {
    if (block.kind === 'text') {
      if (block.blockId === blockId) return block
      continue
    }
    if (block.kind !== 'table') continue
    for (const row of block.rows) {
      for (const cell of row.cells) {
        const nested = findDocumentTextBlockById(cell.blocks, blockId)
        if (nested) return nested
      }
    }
  }
  return null
}

/**
 * 解析 PDF 原文 Canvas 页面内部的区块锚点偏移，使目录点击可定位到章节而非仅到页首。
 * @param model 当前文档模型，必须持有原始 PDF 几何信息。
 * @param target 目录或区块导航目标。
 * @param renderedPageHeight 页面在滚动容器中的实际渲染高度。
 * @returns 区块顶部相对页面顶部的像素偏移；无法换算时返回 null。
 * @author zhenghq
 */
export function resolveDocumentAnchorOffset(
  model: DocumentModel,
  target: DocumentNavigationTarget,
  renderedPageHeight: number
): number | null {
  if (model.source.format.toLowerCase() !== 'pdf') return null
  if (!target.blockId) return null
  if (!Number.isFinite(renderedPageHeight) || renderedPageHeight <= 0) return null
  const page = model.pages[target.pageIndex] ?? model.pages.find((candidate) => candidate.pageId === target.pageId)
  if (!page || !Number.isFinite(page.height) || page.height <= 0) return null
  const block = findDocumentTextBlockById(page.blocks, target.blockId)
  const y = block?.bbox?.y
  if (typeof y !== 'number' || !Number.isFinite(y) || y < 0) return null
  return Math.max(0, y * (renderedPageHeight / page.height))
}

/**
 * 在单页中查找匹配标题的文本区块，优先使用标题角色。
 * @param page 待检查页面。
 * @param normalizedTitle 已转小写并去空白的标题。
 * @returns 匹配的区块标识；不存在时返回 null。
 * @author zhenghq
 */
function findHeadingOnPage(page: DocumentPage, normalizedTitle: string): string | null {
  let fallback: string | null = null
  // 目录项可能与标题分属不同层级，表格单元格内的标题也必须参与匹配。
  for (const block of collectDocumentTextBlocks(page.blocks)) {
    if (block.toc) continue
    const text = block.runs.map((run) => run.text).join('').trim().toLocaleLowerCase()
    if (text !== normalizedTitle) continue
    if (block.role === 'heading' || block.role === 'subtitle') return block.blockId
    fallback ??= block.blockId
  }
  return fallback
}

