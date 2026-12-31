/**
 * 调试版 PDF 文本行分组与段落合并。
 * @author zhenghq
 */

import type { DocumentBoundingBox, DocumentTextStyle } from '../../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { PdfTextItem, PdfTextStyle, PdfLine, PdfParagraph } from './pdfTypes.ts'
import { fontSizeFromTransform } from './pdfRuntime.ts'
import { inferPdfTextAlignment } from './pdfBlocks.ts'

/**
 * 构造 PDF 文本片段样式。
 * @param item 文本项。
 * @param style PDF.js 字体样式。
 * @returns 文本样式。
 * @author zhenghq
 */
export function pdfTextStyle(item: PdfTextItem, style: PdfTextStyle | undefined): DocumentTextStyle {
  const fontFlags = pdfFontStyleFlags(item.fontName, style)
  return {
    fontSize: fontSizeFromTransform(item.transform, item.height),
    ...(item.color ? { color: item.color } : {}),
    ...(style?.fontName
      ? { fontFamily: style.fontName }
      : style?.fontFamily ? { fontFamily: style.fontFamily } : {}),
    ...(fontFlags.fontWeight ? { fontWeight: fontFlags.fontWeight } : {}),
    ...(fontFlags.italic ? { italic: true } : {})
  }
}

/**
 * 从 PDF.js 字体对象或字体名称推断粗体与斜体。
 * @param fontName PDF.js 文本项使用的字体键。
 * @param style PDF.js 字体样式；部分版本会附加字体对象。
 * @returns 可写入统一模型的字重与斜体标记。
 * @author zhenghq
 */
export function pdfFontStyleFlags(
  fontName: string | undefined,
  style: PdfTextStyle | undefined
): { fontWeight?: number; italic?: boolean } {
  const fontObject = style as (PdfTextStyle & {
    bold?: unknown
    italic?: unknown
    name?: unknown
  }) | undefined
  const descriptor = [
    typeof fontObject?.name === 'string' ? fontObject.name : '',
    typeof fontObject?.fontFamily === 'string' ? fontObject.fontFamily : '',
    fontName ?? ''
  ].join(' ')
  const bold = fontObject?.bold === true || style?.fontWeight === 700 ||
    /bold|black|heavy|semibold|demi/iu.test(descriptor)
  const italic = fontObject?.italic === true || /italic|oblique/iu.test(descriptor)
  return {
    ...(bold ? { fontWeight: 700 } : {}),
    ...(italic ? { italic: true } : {})
  }
}

/**
 * 根据文本项变换矩阵计算页面坐标。
 * @param item 文本项。
 * @param pageHeight 页面高度。
 * @returns 页面坐标边界框。
 * @author zhenghq
 */
export function textItemBoundingBox(item: PdfTextItem, pageHeight: number): DocumentBoundingBox {
  const transform = item.transform ?? []
  const x = transform[4] ?? 0
  const baseline = transform[5] ?? pageHeight
  const fontSize = fontSizeFromTransform(transform, item.height)
  return {
    x,
    y: Math.max(0, pageHeight - baseline - fontSize),
    width: Math.max(1, item.width ?? 1),
    height: Math.max(1, item.height ?? fontSize)
  }
}

/**
 * 读取文本项在 PDF 页面坐标系中的原始基线。
 * @param item 文本项。
 * @param pageHeight 页面高度。
 * @returns 自页面顶部向下的基线坐标。
 * @author zhenghq
 */
function textItemBaseline(item: PdfTextItem, pageHeight: number): number {
  const transform = item.transform ?? []
  const baseline = transform[5] ?? pageHeight
  return pageHeight - baseline
}

/**
 * 合并相邻且基线接近的 PDF 文本项，恢复阅读顺序与行边界。
 * @param items PDF 文本项。
 * @param pageHeight 页面高度。
 * @returns 按行分组的文本片段。
 * @author zhenghq
 */
export function groupPdfTextItems(items: PdfTextItem[], pageHeight: number): PdfLine[] {
  const lines: PdfLine[] = []
  for (const item of items) {
    if (!item.str || item.str.trim().length === 0) continue
    const bbox = textItemBoundingBox(item, pageHeight)
    const last = lines[lines.length - 1]
    const sameLine = last && Math.abs(last.bbox.y - bbox.y) <= Math.max(2, Math.min(last.bbox.height, bbox.height) * 0.5)
    if (sameLine) {
      last.items.push(item)
      const right = Math.max(last.bbox.x + last.bbox.width, bbox.x + bbox.width)
      const top = Math.min(last.bbox.y, bbox.y)
      const bottom = Math.max(last.bbox.y + last.bbox.height, bbox.y + bbox.height)
      last.bbox = { x: Math.min(last.bbox.x, bbox.x), y: top, width: right - Math.min(last.bbox.x, bbox.x), height: bottom - top }
      last.baseline = Math.min(last.baseline, textItemBaseline(item, pageHeight))
    } else {
      lines.push({ items: [item], bbox, baseline: textItemBaseline(item, pageHeight) })
    }
  }
  return lines
}

/**
 * 从相邻行基线推进估算正文行高，过滤跨段落的大间距和异常跳跃。
 * @param lines 页面内按阅读顺序分组的文本行。
 * @returns 正文字号到行高的推荐映射。
 * @author zhenghq
 */
export function inferPdfLineHeights(lines: readonly PdfLine[]): Map<PdfLine, number> {
  const result = new Map<PdfLine, number>()
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const size = fontSizeFromTransform(line.items[0]?.transform, line.items[0]?.height)
    let nextBaseline: number | undefined
    const next = lines[index + 1]
    if (next) {
      const nextSize = fontSizeFromTransform(next.items[0]?.transform, next.items[0]?.height)
      const advance = next.baseline - line.baseline
      const sameLeftEdge = Math.abs(next.bbox.x - line.bbox.x) <= Math.max(2, size * 0.25)
      if (sameLeftEdge && Math.abs(nextSize - size) <= Math.max(1.5, size * 0.2) &&
        advance >= size * 1.02 && advance <= size * 3) {
        nextBaseline = advance
      }
    }
    if (nextBaseline !== undefined) {
      result.set(line, Math.round(nextBaseline * 100) / 100)
    }
  }
  return result
}

/**
 * 将 PDF 字体资源名规范化为可比较的基础字体族，忽略子集前缀、样式后缀和标点差异。
 * @param fontFamily PDF.js 提供的字体资源名或字体族。
 * @returns 用于段落样式比较的小写字体族；没有字体信息时返回空字符串。
 * @author zhenghq
 */
function normalizePdfParagraphFontFamily(fontFamily: string | undefined): string {
  if (!fontFamily) return ''
  return fontFamily
    .replace(/^[A-Z]{6}\+/u, '')
    .replace(/[,_+\s-]+/gu, '')
    .replace(/(?:bold|black|heavy|semibold|demi|italic|oblique)$/u, '')
    .toLowerCase()
}

/**
 * 读取 PDF 视觉行的主导文本样式，用于判断相邻行是否属于同一段落。
 * 行首数字、项目符号或短强调片段通常只占少量字符，不能代表整行的正文样式。
 * @param line PDF 视觉行。
 * @param styles PDF.js 字体样式映射。
 * @returns 行内按有效字符数加权后的主导样式；行内没有文本时返回 undefined。
 * @author zhenghq
 */
function pdfLineDominantStyle(
  line: PdfLine,
  styles: Record<string, PdfTextStyle>
): DocumentTextStyle | undefined {
  const candidates = line.items.map((item, index) => {
    const normalized = item.str.replace(/\s/gu, '')
    const marker = /^(?:[•●▪◦·*\uF0B7\uFFFD-]|\d+[.)、．]|[A-Za-z][.)])/u.exec(normalized)?.[0] ?? ''
    const trailingPunctuation = normalized.endsWith('。') || normalized.endsWith('.')
      ? 1
      : 0
    return {
      item,
      index,
      weight: normalized.length - marker.length - trailingPunctuation
    }
  }).filter((candidate) => candidate.weight > 0)
  if (candidates.length === 0) return undefined

  const dominant = candidates.reduce((best, candidate) => {
    const bestStyle = pdfTextStyle(best.item, best.item.fontName ? styles[best.item.fontName] : undefined)
    const candidateStyle = pdfTextStyle(candidate.item, candidate.item.fontName ? styles[candidate.item.fontName] : undefined)
    if (candidate.weight !== best.weight) return candidate.weight > best.weight ? candidate : best
    return samePdfParagraphStyle(candidateStyle, bestStyle) ? best : candidate.index < best.index ? candidate : best
  })
  const fontStyle = dominant.item.fontName ? styles[dominant.item.fontName] : undefined
  return pdfTextStyle(dominant.item, {
    ...fontStyle,
    ...(dominant.item.fontName ? { key: dominant.item.fontName } : {})
  })
}

/**
 * 判断两段 PDF 文本样式是否足够一致，避免把正文与强调、标题或不同颜色内容粘成一段。
 * @param left 前一个文本样式。
 * @param right 后一个文本样式。
 * @returns 可视为同一段落样式时返回 true。
 * @author zhenghq
 */
function samePdfParagraphStyle(
  left: DocumentTextStyle | undefined,
  right: DocumentTextStyle | undefined
): boolean {
  if (!left || !right) return left === right
  const leftSize = left.fontSize ?? 0
  const rightSize = right.fontSize ?? 0
  return Math.abs(leftSize - rightSize) <= Math.max(0.25, leftSize * 0.03) &&
    normalizePdfParagraphFontFamily(left.fontFamily) === normalizePdfParagraphFontFamily(right.fontFamily) &&
    left.fontWeight === right.fontWeight &&
    left.color === right.color &&
    left.italic === right.italic
}

/**
 * 判断视觉行是否以条款、章节或列表编号开头，这些行必须开启新的翻译段落。
 * @param text 视觉行文本。
 * @returns 是语义段落起始行时返回 true。
 * @author zhenghq
 */
function startsPdfSemanticParagraph(text: string): boolean {
  const normalized = text.trim()
  return /^(?:第[〇零一二三四五六七八九十百千万两\d]+(?:条|章|节|款|项)|[（(][〇零一二三四五六七八九十百千万两\d]+[）)]|[〇零一二三四五六七八九十百千万两\d]+[、.．]|[•●▪◦·*\uF0B7\uFFFD-]\s*|\d+[.)、．]\s*|[A-Za-z][.)]\s*)/u
    .test(normalized)
}

/**
 * 移除 PDF 列表标记，返回列表正文起始位置，用于判断悬挂缩进是否属于正文列。
 * @param text 视觉行文本。
 * @returns 列表正文起始字符索引；不是列表行时返回 undefined。
 * @author zhenghq
 */
function pdfSemanticParagraphContentStart(text: string): number | undefined {
  const match = /^(?:[•●▪◦·*\uF0B7\uFFFD-]|\d+[.)、．]|[A-Za-z][.)])\s*/u.exec(text)
  return match ? match[0].length : undefined
}

/**
 * 判断视觉行是否以完整句末标点结束，用于识别悬挂缩进位置上的新自然段。
 * @param text 视觉行文本。
 * @returns 去除句末引号或右括号后仍以句末标点结束时返回 true。
 * @author zhenghq
 */
function endsPdfSemanticSentence(text: string): boolean {
  const normalized = text.trimEnd().replace(/[”’」』】）)\]]+$/u, '')
  return /[。！？!?…]$/u.test(normalized) || /\.$/u.test(normalized)
}

/**
 * 判断两行在水平方向是否有足够重叠，避免把双栏或左右并排内容合并为一段。
 * @param previous 前一视觉行。
 * @param current 当前视觉行。
 * @returns 水平重叠达到较短行宽四分之一时返回 true。
 * @author zhenghq
 */
function pdfLinesHaveHorizontalOverlap(previous: PdfLine, current: PdfLine): boolean {
  const overlap = Math.min(
    previous.bbox.x + previous.bbox.width,
    current.bbox.x + current.bbox.width
  ) - Math.max(previous.bbox.x, current.bbox.x)
  const shorterWidth = Math.min(previous.bbox.width, current.bbox.width)
  return overlap > 0 && overlap >= Math.max(2, shorterWidth * 0.25)
}

/**
 * 判断相邻视觉行之间是否需要补空格，英文单词换行补空格，中文换行直接拼接。
 * @param previousText 前一视觉行文本。
 * @param currentText 当前视觉行文本。
 * @returns 需要插入一个空格时返回 true。
 * @author zhenghq
 */
function needsPdfLineSeparator(previousText: string, currentText: string): boolean {
  const previous = previousText.trimEnd()
  const current = currentText.trimStart()
  if (!previous || !current) return false
  const previousCharacter = previous.at(-1) ?? ''
  const currentCharacter = current[0] ?? ''
  if (/\s/u.test(previousCharacter) || /\s/u.test(currentCharacter)) return false
  const hasCjkBoundary = /[\u3400-\u9fff]/u.test(previousCharacter) ||
    /[\u3400-\u9fff]/u.test(currentCharacter)
  if (hasCjkBoundary) return false
  if (/[.,;:!?%)\]}]/u.test(currentCharacter)) return false
  return !/[(\[{/-]$/u.test(previousCharacter)
}

/**
 * 判断当前视觉行能否并入上一段落。
 * @param paragraph 当前已聚合段落。
 * @param previous 段落内最后一个视觉行。
 * @param current 当前视觉行。
 * @param pageWidth 页面宽度。
 * @param bodyFontSize 页面正文主字号。
 * @param styles PDF.js 字体样式映射。
 * @param contentArea 页面正文内容区。
 * @returns 可继续合并时返回 true。
 * @author zhenghq
 */
function canMergePdfParagraphLine(
  paragraph: PdfParagraph,
  previous: PdfLine,
  current: PdfLine,
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  contentArea?: { left: number; right: number; center: number }
): boolean {
  const previousStyle = pdfLineDominantStyle(previous, styles)
  const currentStyle = pdfLineDominantStyle(current, styles)
  if (!samePdfParagraphStyle(previousStyle, currentStyle)) return false
  const previousSize = previousStyle?.fontSize ?? 0
  const currentSize = currentStyle?.fontSize ?? 0
  const headingThreshold = Math.max(14, bodyFontSize * 1.2)
  if (previousSize >= headingThreshold || currentSize >= headingThreshold) return false
  const previousAlign = inferPdfTextAlignment(
    previous.bbox,
    pageWidth,
    previousSize,
    bodyFontSize,
    contentArea
  )
  const currentAlign = inferPdfTextAlignment(
    current.bbox,
    pageWidth,
    currentSize,
    bodyFontSize,
    contentArea
  )
  if (previousAlign === 'center' || previousAlign === 'right' ||
    currentAlign === 'center' || currentAlign === 'right') return false
  const baselineAdvance = current.baseline - previous.baseline
  const minimumAdvance = Math.max(1, Math.max(previousSize, currentSize) * 1.02)
  const maximumAdvance = Math.max(previousSize, currentSize) * 3
  if (baselineAdvance < minimumAdvance || baselineAdvance > maximumAdvance) return false
  if (paragraph.lineHeight !== undefined &&
    Math.abs(baselineAdvance - paragraph.lineHeight) > Math.max(1, currentSize * 0.25)) return false
  if (!pdfLinesHaveHorizontalOverlap(previous, current)) return false
  const previousText = previous.items.map((item) => item.str).join('')
  const currentText = current.items.map((item) => item.str).join('')
  // 当前行开启新的列表或条款时必须分段。
  if (startsPdfSemanticParagraph(currentText)) return false
  const indentation = current.bbox.x - previous.bbox.x
  if (indentation > Math.max(8, currentSize * 0.8)) {
    const previousStartsParagraph = startsPdfSemanticParagraph(previousText)
    const markerWidth = previousStartsParagraph ? previous.items[0]?.width : undefined
    const previousBodyX = previous.items[1]?.transform?.[4] ??
      (markerWidth === undefined ? previous.bbox.x : previous.bbox.x + markerWidth)
    if (Math.abs(current.bbox.x - previousBodyX) > Math.max(2, currentSize * 0.25)) return false
    // 悬挂缩进既可能是列表续行，也可能是列表后的新自然段；上一行已经完整结束句时不能继续吞并。
    if (previousStartsParagraph && endsPdfSemanticSentence(previousText)) return false
  }
  return true
}

/**
 * 将 PDF 视觉行聚合为语义段落，供翻译链路按完整段落处理，避免句子被行边界截断。
 * @param lines 表格识别后剩余的视觉行。
 * @param pageWidth 页面宽度。
 * @param bodyFontSize 页面正文主字号。
 * @param styles PDF.js 字体样式映射。
 * @param lineHeights 视觉行行高映射。
 * @param contentArea 页面正文内容区。
 * @returns 按阅读顺序排列的段落。
 * @author zhenghq
 */
export function groupPdfParagraphs(
  lines: readonly PdfLine[],
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  lineHeights: ReadonlyMap<PdfLine, number>,
  contentArea?: { left: number; right: number; center: number }
): PdfParagraph[] {
  const paragraphs: PdfParagraph[] = []
  let previousLine: PdfLine | undefined
  for (const line of lines) {
    const current = paragraphs[paragraphs.length - 1]
    if (!current || !previousLine || !canMergePdfParagraphLine(
      current,
      previousLine,
      line,
      pageWidth,
      bodyFontSize,
      styles,
      contentArea
    )) {
      const lineHeight = lineHeights.get(line)
      paragraphs.push({
        items: [...line.items],
        bbox: { ...line.bbox },
        baseline: line.baseline,
        ...(lineHeight === undefined ? {} : { lineHeight })
      })
      previousLine = line
      continue
    }

    const previousText = current.items.map((item) => item.str).join('')
    const currentText = line.items.map((item) => item.str).join('')
    const separator = needsPdfLineSeparator(previousText, currentText) ? ' ' : ''
    line.items.forEach((item, index) => {
      current.items.push(index === 0 && separator
        ? { ...item, str: `${separator}${item.str}` }
        : item)
    })
    const right = Math.max(current.bbox.x + current.bbox.width, line.bbox.x + line.bbox.width)
    const bottom = Math.max(current.bbox.y + current.bbox.height, line.bbox.y + line.bbox.height)
    current.bbox = {
      x: Math.min(current.bbox.x, line.bbox.x),
      y: Math.min(current.bbox.y, line.bbox.y),
      width: right - Math.min(current.bbox.x, line.bbox.x),
      height: bottom - Math.min(current.bbox.y, line.bbox.y)
    }
    const baselineAdvance = line.baseline - previousLine.baseline
    if (current.lineHeight === undefined) {
      current.lineHeight = Math.round(baselineAdvance * 100) / 100
    }
    previousLine = line
  }
  return paragraphs
}
