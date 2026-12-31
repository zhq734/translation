/**
 * PDF 段落合并与阅读顺序排序。
 * @author zhenghq
 */

import type { DocumentTextStyle } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { PdfTextStyle, PdfLine, PdfParagraph, PdfDetectedGrid, PdfLineStyleCandidate, PdfTableOfContentsEntry, PdfColumnLayout } from './pdfTypes.ts'
import { pdfLineCenterInsideGrid, restorePdfCodeLineSpacing } from './pdfCodeFrameDetection.ts'
import { prependPdfItemText, pdfTextStyle } from './pdfTextItems.ts'
import { isPdfStandaloneFormulaText, inferPdfTextAlignment } from './pdfPageAnalysis.ts'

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

/**
 * 读取 PDF 视觉行内可用于样式比较的文本片段，过滤行首标记与句末标点等干扰。
 * @param line PDF 视觉行。
 * @param styles PDF.js 字体样式映射。
 * @returns 按有效字符数加权的候选列表。
 * @author zhenghq
 */
function pdfLineStyleCandidates(
  line: PdfLine,
  styles: Record<string, PdfTextStyle>
): PdfLineStyleCandidate[] {
  return line.items.map((item, index) => {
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
}

function pdfLineDominantStyle(
  line: PdfLine,
  styles: Record<string, PdfTextStyle>
): DocumentTextStyle | undefined {
  const candidates = pdfLineStyleCandidates(line, styles)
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
 * 比较两个正文视觉行的样式是否足够一致，供 PDF 网页/长文段落合并使用。
 * 与 `samePdfParagraphStyle` 相比，这里刻意忽略颜色差异：网页导出或印刷 PDF
 * 常把同一段落内强调、链接等片段渲染成不同颜色，视觉上仍是同一条自然段。
 * 由于主导样式会因行内颜色碎片交错而在相邻行选中不同主色，继续要求颜色相等
 * 会把正常换行误判成新段落。这里仍保留字号、斜体与「有无字重」的对齐检查，
 * 字体族与具体字重则改为按交集判定，允许子集前缀或中英文回退字体不同。
 * @param left 前一行的主导样式。
 * @param right 当前行的主导样式。
 * @param previous 前一视觉行。
 * @param current 当前视觉行。
 * @param styles PDF.js 字体样式映射。
 * @param bodyFontSize 页面正文主字号。
 * @returns 可视为同一正文段落时返回 true。
 * @author zhenghq
 */
function samePdfParagraphBodyStyle(
  left: DocumentTextStyle | undefined,
  right: DocumentTextStyle | undefined,
  previous: PdfLine,
  current: PdfLine,
  styles: Record<string, PdfTextStyle>,
  bodyFontSize: number
): boolean {
  if (!left || !right) return false
  const leftSize = left.fontSize ?? 0
  const rightSize = right.fontSize ?? 0
  if (leftSize <= 0 || rightSize <= 0) return false
  // 只对真正的正文行放宽颜色与字体差异；标题、副标题等较大字号仍走严格比较。
  const bodySizeThreshold = Math.max(1, bodyFontSize * 1.25)
  if (leftSize > bodySizeThreshold || rightSize > bodySizeThreshold) return false
  if (Math.abs(leftSize - rightSize) > Math.max(0.25, Math.max(leftSize, rightSize) * 0.03)) {
    return false
  }
  if (left.italic !== right.italic) return false
  const leftWeight = left.fontWeight ?? 0
  const rightWeight = right.fontWeight ?? 0
  if (leftWeight >= 700 !== rightWeight >= 700) return false
  const previousFamilies = new Set(pdfLineStyleCandidates(previous, styles).map((candidate) => {
    const style = pdfTextStyle(candidate.item, candidate.item.fontName ? styles[candidate.item.fontName] : undefined)
    const weight = style.fontWeight ?? 0
    return `${normalizePdfParagraphFontFamily(style.fontFamily)}:${weight >= 700 ? 700 : 400}`
  }))
  const currentFamilies = new Set(pdfLineStyleCandidates(current, styles).map((candidate) => {
    const style = pdfTextStyle(candidate.item, candidate.item.fontName ? styles[candidate.item.fontName] : undefined)
    const weight = style.fontWeight ?? 0
    return `${normalizePdfParagraphFontFamily(style.fontFamily)}:${weight >= 700 ? 700 : 400}`
  }))
  return [...previousFamilies].some((family) => currentFamilies.has(family))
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
 * 识别 PDF 目录行并拆分标题、引导点和页码。
 * 引导点至少连续八个，避免把正文中的普通省略号误判成目录。
 * @param text 同一视觉行的完整文本。
 * @returns 目录项信息；不是目录行时返回 undefined。
 * @author zhenghq
 */
export function parsePdfTableOfContentsLine(text: string): PdfTableOfContentsEntry | undefined {
  const match = /^(.+?)(\s*(?:[.…·]\s*){8,})(\d{1,4})\s*$/u.exec(text)
  if (!match) return undefined
  const title = match[1]?.trim() ?? ''
  const leader = match[2]?.replace(/\s/gu, '') ?? ''
  const pageNumber = match[3]?.trim() ?? ''
  if (!title || !pageNumber || !/^[.…·]{8,}$/u.test(leader)) return undefined
  return { title, leader, pageNumber }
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
 * 判断视觉行是否像侧栏中的独立短标签。
 * 该判定只用于阻止高行距的相邻单行标签被合并，不参与普通段落的首行识别。
 * @param line PDF 视觉行。
 * @param pageWidth 页面宽度。
 * @returns 行宽较窄、最多三个词且没有句末标点时返回 true。
 * @author zhenghq
 */
function isPdfStandaloneShortLabelLine(line: PdfLine, pageWidth: number): boolean {
  const text = line.items.map((item) => item.str).join('').trim()
  if (!text || text.length > 32 || endsPdfSemanticSentence(text)) return false
  const words = text.split(/\s+/u).filter(Boolean)
  if (words.length > 3) return false
  return line.bbox.width <= pageWidth * 0.12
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
export function needsPdfLineSeparator(previousText: string, currentText: string): boolean {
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
  if (!samePdfParagraphStyle(previousStyle, currentStyle) &&
    !samePdfParagraphBodyStyle(previousStyle, currentStyle, previous, current, styles, bodyFontSize)) {
    return false
  }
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
  // 侧栏标签通常短小、左对齐，并采用明显大于正文行距的纵向间距。
  // 这类相邻行是并列导航项而不是续行，不能因为 bbox 接近或行高一致而合并。
  const sameLeftEdge = Math.abs(current.bbox.x - previous.bbox.x) <=
    Math.max(1.5, currentSize * 0.2)
  if (sameLeftEdge &&
    baselineAdvance >= Math.max(previousSize, currentSize) * 1.5 &&
    isPdfStandaloneShortLabelLine(previous, pageWidth) &&
    isPdfStandaloneShortLabelLine(current, pageWidth)) {
    return false
  }
  if (paragraph.lineHeight !== undefined &&
    Math.abs(baselineAdvance - paragraph.lineHeight) > Math.max(1, currentSize * 0.25)) return false
  if (!pdfLinesHaveHorizontalOverlap(previous, current)) return false
  const previousText = previous.items.map((item) => item.str).join('')
  const currentText = current.items.map((item) => item.str).join('')
  // 独立公式必须保持为单独区块；若允许前后正文合并，公式会被送进普通翻译，
  // 也会丢失原始数学表达边界。
  if (isPdfStandaloneFormulaText(previousText) || isPdfStandaloneFormulaText(currentText)) {
    return false
  }
  // 目录项必须逐行独立翻译，否则相邻条目或后续正文会被并进同一个目录块。
  if (parsePdfTableOfContentsLine(previousText) || parsePdfTableOfContentsLine(currentText)) {
    return false
  }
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
 * @param codeFrames 已识别代码框；框内文本需保持代码行边界。
 * @returns 按阅读顺序排列的段落。
 * @author zhenghq
 */
export function groupPdfParagraphs(
  lines: readonly PdfLine[],
  pageWidth: number,
  bodyFontSize: number,
  styles: Record<string, PdfTextStyle>,
  lineHeights: ReadonlyMap<PdfLine, number>,
  contentArea?: { left: number; right: number; center: number },
  codeFrames: readonly PdfDetectedGrid[] = []
): PdfParagraph[] {
  const paragraphs: PdfParagraph[] = []
  let previousLine: PdfLine | undefined
  const codeContentLefts = codeFrames.map((frame) => {
    const frameLines = lines.filter((line) => pdfLineCenterInsideGrid(line, frame))
    return frameLines.length > 0
      ? Math.min(...frameLines.map((line) => line.bbox.x))
      : frame.bbox.x
  })
  for (const line of lines) {
    const current = paragraphs[paragraphs.length - 1]
    const codeFrameIndex = codeFrames.findIndex((frame) =>
      pdfLineCenterInsideGrid(line, frame))
    const insideCodeFrame = codeFrameIndex >= 0
    const codeContentLeft = codeFrameIndex >= 0
      ? codeContentLefts[codeFrameIndex]
      : undefined
    const continuesCodeFrame = insideCodeFrame &&
      current?.codeFrameIndex === codeFrameIndex
    // 同一代码框内的连续视觉行都属于源码正文，不能再用自然段、缩进或
    // 标点规则拆开；只有跨代码框或离开代码框时才需要重新分段。
    const cannotContinue = insideCodeFrame
      ? !continuesCodeFrame
      : Boolean(current?.codeFrame) || (previousLine !== undefined && !canMergePdfParagraphLine(
        current!,
        previousLine,
        line,
        pageWidth,
        bodyFontSize,
        styles,
        contentArea
      ))
    if (!current || !previousLine || cannotContinue) {
      const lineHeight = lineHeights.get(line)
      paragraphs.push({
        items: insideCodeFrame
          ? restorePdfCodeLineSpacing(line, codeContentLeft)
          : [...line.items],
        bbox: { ...line.bbox },
        baseline: line.baseline,
        ...(lineHeight === undefined ? {} : { lineHeight }),
        ...(insideCodeFrame ? { codeFrame: true, codeFrameIndex } : {})
      })
      previousLine = line
      continue
    }

    if (continuesCodeFrame) {
      // 同一代码框的每个视觉行都是独立源码行，不能用段落空格拼接成一行。
      const lineItems = restorePdfCodeLineSpacing({
        ...line,
        items: line.items
      }, codeContentLeft)
      current.items.push(prependPdfItemText(lineItems[0]!, '\n'))
      current.items.push(...lineItems.slice(1))
    } else {
      const previousText = current.items.map((item) => item.str).join('')
      const currentText = line.items.map((item) => item.str).join('')
      const separator = needsPdfLineSeparator(previousText, currentText) ? ' ' : ''
      line.items.forEach((item, index) => {
        current.items.push(index === 0 && separator
          ? prependPdfItemText(item, separator)
          : item)
      })
    }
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

/**
 * 检测页面是否为稳定的双栏版面。
 * 只有左右两侧都有足够正文行、栏间存在明确空白且两栏宽度接近时才启用重排，
 * 避免把普通表格、目录或单栏短行误判为双栏。
 * @param lines 页面视觉行。
 * @param pageWidth 页面宽度。
 * @returns 可靠的栏布局；无法确认时返回 undefined。
 * @author zhenghq
 */
function detectPdfColumnLayout(
  lines: readonly PdfLine[],
  pageWidth: number
): PdfColumnLayout | undefined {
  if (lines.length < 4 || !Number.isFinite(pageWidth) || pageWidth <= 0) return undefined
  const middle = pageWidth / 2
  // 跨栏标题和全宽表格会同时覆盖页面中线，不能参与栏边界估算；
  // 先排除这类宽行，再用两栏内部的窄行确定真实的栏间距。
  const columnCandidates = lines.filter((line) => line.bbox.width < pageWidth * 0.45)
  const leftLines = columnCandidates.filter((line) => line.bbox.x + line.bbox.width / 2 < middle)
  const rightLines = columnCandidates.filter((line) => line.bbox.x + line.bbox.width / 2 >= middle)
  if (leftLines.length < 2 || rightLines.length < 2) return undefined
  const leftTop = Math.min(...leftLines.map((line) => line.bbox.y))
  const leftBottom = Math.max(...leftLines.map((line) => line.bbox.y + line.bbox.height))
  const rightTop = Math.min(...rightLines.map((line) => line.bbox.y))
  const rightBottom = Math.max(...rightLines.map((line) => line.bbox.y + line.bbox.height))
  const verticalOverlap = Math.min(leftBottom, rightBottom) - Math.max(leftTop, rightTop)
  const shorterColumnHeight = Math.min(leftBottom - leftTop, rightBottom - rightTop)
  // 单栏表单常在正文右侧放签名、日期等字段。两侧行数可能都不少，但字段
  // 通常只覆盖正文的一小段纵向范围，不能仅凭左右都有窄行就判成双栏。
  if (shorterColumnHeight <= 0 || verticalOverlap / shorterColumnHeight < 0.6) return undefined
  const leftColumnHeight = leftBottom - leftTop
  const rightColumnHeight = rightBottom - rightTop
  const columnHeightRatio = Math.min(leftColumnHeight, rightColumnHeight) /
    Math.max(leftColumnHeight, rightColumnHeight)
  const shorterColumnLineCount = Math.min(leftLines.length, rightLines.length)
  if (columnHeightRatio < 0.6 && shorterColumnLineCount < 3) {
    return undefined
  }
  const leftRight = Math.max(...leftLines.map((line) => line.bbox.x + line.bbox.width))
  const rightLeft = Math.min(...rightLines.map((line) => line.bbox.x))
  const gap = rightLeft - leftRight
  if (!Number.isFinite(gap) || gap < Math.max(12, pageWidth * 0.025)) return undefined
  const leftWidth = Math.max(...leftLines.map((line) => line.bbox.width))
  const rightWidth = Math.max(...rightLines.map((line) => line.bbox.width))
  // 栏宽不能只看单行文本长度：短栏正文可能每行都明显短于栏宽。
  // 使用同一栏内行首到最远行尾的跨度，仍要求两栏跨度接近且彼此留有空白。
  const leftSpan = leftRight - Math.min(...leftLines.map((line) => line.bbox.x))
  const rightSpan = Math.max(...rightLines.map((line) => line.bbox.x + line.bbox.width)) - rightLeft
  if (leftSpan < pageWidth * 0.12 || rightSpan < pageWidth * 0.12) return undefined
  if (Math.min(leftSpan, rightSpan) / Math.max(leftSpan, rightSpan) < 0.55) return undefined
  return { splitX: (leftRight + rightLeft) / 2, leftRight, rightLeft }
}

/**
 * 判断视觉行是否跨越双栏分隔线，跨栏标题和全宽表格不能被按栏切分。
 * @param line 页面视觉行。
 * @param layout 已检测到的栏布局。
 * @returns 行跨越栏间区域时返回 true。
 * @author zhenghq
 */
function pdfLineSpansColumns(line: PdfLine, layout: PdfColumnLayout): boolean {
  return line.bbox.x < layout.splitX && line.bbox.x + line.bbox.width > layout.splitX
}

/**
 * 按栏恢复 PDF 视觉行阅读顺序。
 * 跨栏行保持在其视觉纵坐标位置，左右栏分别按纵向顺序完整读取；无法确认栏结构时
 * 原样返回内容流顺序，确保不确定场景不会比现有行为更差。
 * @param lines 内容流顺序的视觉行。
 * @param pageWidth 页面宽度。
 * @returns 阅读顺序行及是否成功识别双栏。
 * @author zhenghq
 */
export function orderPdfLinesForReading(
  lines: readonly PdfLine[],
  pageWidth: number
): { lines: PdfLine[]; columnLayout?: PdfColumnLayout; uncertain?: boolean } {
  const layout = detectPdfColumnLayout(lines, pageWidth)
  if (!layout) return { lines: [...lines] }
  const spanning = lines.filter((line) => pdfLineSpansColumns(line, layout))
  const left = lines.filter((line) => !pdfLineSpansColumns(line, layout) &&
    line.bbox.x + line.bbox.width / 2 < layout.splitX)
  const right = lines.filter((line) => !pdfLineSpansColumns(line, layout) &&
    line.bbox.x + line.bbox.width / 2 >= layout.splitX)
  const ordered: PdfLine[] = []
  const topLevelSpanning = spanning.filter((line) =>
    left.every((candidate) => line.bbox.y < candidate.bbox.y) &&
    right.every((candidate) => line.bbox.y < candidate.bbox.y))
  ordered.push(...topLevelSpanning.sort((leftLine, rightLine) => leftLine.bbox.y - rightLine.bbox.y))
  ordered.push(...[...left].sort((leftLine, rightLine) => leftLine.bbox.y - rightLine.bbox.y))
  ordered.push(...[...right].sort((leftLine, rightLine) => leftLine.bbox.y - rightLine.bbox.y))
  // 正文中间的跨栏标题、表格或图片应保留其视觉锚点：位于两栏都尚未读取的位置时，
  // 在左右栏之间插入；其余跨栏内容追加到末尾，避免猜测导致阅读顺序回退。
  for (const line of spanning) {
    if (topLevelSpanning.includes(line)) continue
    const leftBefore = left.filter((candidate) => candidate.bbox.y < line.bbox.y).length
    const rightBefore = right.filter((candidate) => candidate.bbox.y < line.bbox.y).length
    if (leftBefore === 0 && rightBefore === 0) {
      ordered.push(line)
      continue
    }
    // 中间的跨栏内容会打断栏内顺序，无法可靠恢复时保留稳定视觉顺序并让调用方告警。
    return {
      lines: [...lines].sort((leftLine, rightLine) =>
        leftLine.bbox.y === rightLine.bbox.y
          ? leftLine.bbox.x - rightLine.bbox.x
          : leftLine.bbox.y - rightLine.bbox.y),
      columnLayout: layout,
      uncertain: true
    }
  }
  return { lines: ordered, columnLayout: layout }
}
