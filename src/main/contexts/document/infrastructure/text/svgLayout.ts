import type {
  DocumentBoundingBox,
  DocumentTextStyle
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'

/** SVG 中一个文本块的文字、边界和样式；分页扫描件按语义段落聚合视觉行。 */
export interface SvgTextLine {
  /** 合并后的段落文本。 */
  text: string
  /** SVG 在页面中的绝对边界。 */
  bbox?: DocumentBoundingBox
  /** 从 text 节点提取的受控样式。 */
  style?: DocumentTextStyle
}

/** 从 SVG 文本行推断出的页面正文排版基准。 */
export interface SvgParagraphLayout {
  /** 页面正文最常见的左边界。 */
  bodyLeft: number
  /** 页面正文最常见的视觉行高。 */
  bodyLineHeight: number
  /** 页面正文最常见的行距。 */
  bodyLineGap: number
}

/**
 * 根据页面视觉行估算正文排版基准，用于区分段内换行和首行缩进的新段落。
 * 标题、居中行和短行会因出现次数较少而自然排除在基准之外。
 * @param lines 页面内按文档顺序排列的 SVG 文本行。
 * @returns 正文左边界与行底边；没有坐标时返回 undefined。
 * @author zhenghq
 */
function inferSvgParagraphLayout(lines: SvgTextLine[]): SvgParagraphLayout | undefined {
  const leftCounts = new Map<number, number>()
  const lineHeightCounts = new Map<number, number>()
  const lineGapCounts = new Map<number, number>()
  for (const line of lines) {
    if (!line.bbox) continue
    const left = Math.round(line.bbox.x)
    const lineHeight = Math.round(line.bbox.height)
    leftCounts.set(left, (leftCounts.get(left) ?? 0) + 1)
    lineHeightCounts.set(lineHeight, (lineHeightCounts.get(lineHeight) ?? 0) + 1)
  }
  for (let index = 1; index < lines.length; index += 1) {
    const previous = lines[index - 1]?.bbox
    const current = lines[index]?.bbox
    if (!previous || !current) continue
    const gap = Math.round(current.y - (previous.y + previous.height))
    lineGapCounts.set(gap, (lineGapCounts.get(gap) ?? 0) + 1)
  }
  if (lineGapCounts.size === 0) {
    for (let index = 0; index < lines.length; index += 1) {
      const bbox = lines[index]?.bbox
      if (bbox) lineGapCounts.set(Math.max(0, Math.round(bbox.height * 0.5)), 1)
    }
  }
  const mostFrequent = (counts: Map<number, number>): number | undefined => {
    let selected: number | undefined
    let selectedCount = 0
    for (const [value, count] of counts) {
      if (count > selectedCount) {
        selected = value
        selectedCount = count
      }
    }
    return selected
  }
  const bodyLeft = mostFrequent(leftCounts)
  const bodyLineHeight = mostFrequent(lineHeightCounts)
  const bodyLineGap = mostFrequent(lineGapCounts)
  const repeatedBodyLeft = bodyLeft !== undefined && (leftCounts.get(bodyLeft) ?? 0) > 1
  const repeatedBodyLineGap = bodyLineGap !== undefined && (lineGapCounts.get(bodyLineGap) ?? 0) > 1
  return !repeatedBodyLeft || bodyLeft === undefined || bodyLineHeight === undefined ||
      bodyLineGap === undefined || !repeatedBodyLineGap
    ? undefined
    : { bodyLeft, bodyLineHeight, bodyLineGap }
}

/**
 * 判断当前视觉行是否为上一正文行的段尾短行。
 * 段尾通常只有少量字符、宽度明显小于正文行，且不会向左越过正文左边界。
 * @param line 当前视觉行。
 * @param previous 上一视觉行。
 * @param layout 页面正文排版基准。
 * @returns 是段尾短行时返回 true。
 * @author zhenghq
 */
function isSvgParagraphTail(
  line: SvgTextLine,
  previous: SvgTextLine | undefined,
  layout: SvgParagraphLayout | undefined
): boolean {
  if (!layout || !line.bbox || !previous?.bbox) return false
  const lineWidth = line.bbox.width
  const previousWidth = previous.bbox.width
  return line.text.trim().length <= 20 && lineWidth < previousWidth * 0.7 &&
    line.bbox.x >= layout.bodyLeft - Math.max(8, (line.style?.fontSize ?? 12) * 0.5)
}

/**
 * 判断视觉行是否以条款、章节或中文列表编号开头。
 * 这些编号具有明确的语义边界，不能因坐标接近而并入上一段。
 * @param text 视觉行文本。
 * @returns 是语义段落起始行时返回 true。
 * @author zhenghq
 */
function startsSvgSemanticParagraph(text: string): boolean {
  const normalized = text.trim()
  return /^(?:第[〇零一二三四五六七八九十百千万两\d]+(?:条|章|节|款|项)|[（(][〇零一二三四五六七八九十百千万两\d]+[）)]|[〇零一二三四五六七八九十百千万两\d]+[、.．])/u
    .test(normalized)
}

/**
 * 将 SVG 视觉行按语义段落聚合，翻译和换行均以完整段落为单位。
 * 首行缩进、超出常规行距或字号变化会开启新段落；同一段落中的视觉行直接拼接。
 * @param lines 页面内按文档顺序排列的 SVG 文本行。
 * @param pageWidth 页面宽度；用于识别居中标题和居中续行。
 * @returns 按段落聚合后的文本块。
 * @author zhenghq
 */
export function mergeSvgTextLinesIntoParagraphs(lines: SvgTextLine[], pageWidth?: number): SvgTextLine[] {
  const layout = inferSvgParagraphLayout(lines)
  const paragraphs: SvgTextLine[] = []
  let previous: SvgTextLine | undefined
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!
    const current = paragraphs[paragraphs.length - 1]
    const previousBBox = previous?.bbox
    const currentBBox = line.bbox
    const verticalGap = previousBBox && currentBBox
      ? currentBBox.y - (previousBBox.y + previousBBox.height)
      : 0
    const currentFontSize = line.style?.fontSize ?? 12
    const indentation = Math.max(8, currentFontSize * 0.8)
    const currentCenter = currentBBox
      ? currentBBox.x + currentBBox.width / 2
      : undefined
    const previousCenter = previousBBox
      ? previousBBox.x + previousBBox.width / 2
      : undefined
    const previousFontSize = previous?.style?.fontSize ?? 12
    const centerTolerance = Math.max(12, currentFontSize * 0.8)
    const bodyAlignmentTolerance = Math.max(4, currentFontSize * 0.25)
    // 正文续行即使几何中心接近页面中心，只要左边界贴近正文基准线，仍属于左对齐正文。
    const isCentered = layout !== undefined && pageWidth !== undefined && currentCenter !== undefined &&
      Math.abs(currentCenter - pageWidth / 2) <= centerTolerance &&
      currentBBox !== undefined && currentBBox.x > layout.bodyLeft + bodyAlignmentTolerance
    const previousBodyAlignmentTolerance = Math.max(4, previousFontSize * 0.25)
    const previousIsCentered = layout !== undefined && pageWidth !== undefined && previousCenter !== undefined &&
      Math.abs(previousCenter - pageWidth / 2) <= Math.max(12, previousFontSize * 0.8) &&
      previousBBox !== undefined && previousBBox.x > layout.bodyLeft + previousBodyAlignmentTolerance
    const isIndented = layout !== undefined && currentBBox !== undefined &&
      currentBBox.x - layout.bodyLeft > indentation
    const lineHeight = currentBBox?.height ?? currentFontSize
    const exceedsBodyLineGap = layout !== undefined &&
      verticalGap > Math.max(layout.bodyLineGap + lineHeight * 0.5, lineHeight * 0.9)
    const hasComparableGeometry = currentBBox !== undefined && previousBBox !== undefined &&
      layout !== undefined
    // 没有坐标或页面排版基准时无法可靠判断段落，保留视觉行边界，避免错误粘连正文。
    const hasReliableLayout = hasComparableGeometry &&
      layout.bodyLineGap >= Math.max(2, layout.bodyLineHeight * 0.05)
    const startsNewParagraph = current === undefined || !hasReliableLayout ||
      startsSvgSemanticParagraph(line.text) ||
      exceedsBodyLineGap || isCentered !== previousIsCentered ||
      (!isCentered && isIndented && !isSvgParagraphTail(line, previous, layout))
    if (startsNewParagraph || current === undefined) {
      paragraphs.push({ ...line })
    } else {
      current.text = `${current.text}${line.text}`
      if (currentBBox && current.bbox) {
        current.bbox = {
          x: Math.min(current.bbox.x, currentBBox.x),
          y: Math.min(current.bbox.y, currentBBox.y),
          width: Math.max(
            current.bbox.x + current.bbox.width,
            currentBBox.x + currentBBox.width
          ) - Math.min(current.bbox.x, currentBBox.x),
          height: Math.max(
            current.bbox.y + current.bbox.height,
            currentBBox.y + currentBBox.height
          ) - Math.min(current.bbox.y, currentBBox.y)
        }
      }
    }
    previous = line
  }
  return paragraphs
}
