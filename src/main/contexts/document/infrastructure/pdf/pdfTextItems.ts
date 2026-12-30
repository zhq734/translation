/**
 * PDF 文本项分组与字体样式处理。
 * @author zhenghq
 */

import type { DocumentBoundingBox, DocumentTextRun, DocumentTextStyle } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { createTextRunId, sanitizeDocumentText } from '../documentParserShared.ts'
import type { PdfTextItem, PdfTextStyle, PdfPage, PdfLine, PdfDetectedGrid } from './pdfTypes.ts'
import { fontSizeFromTransform } from './pdfRuntime.ts'
import { pdfLineCenterInsideGrid } from './pdfCodeFrameDetection.ts'
import { parsePdfTableOfContentsLine } from './pdfParagraphs.ts'

/**
 * 给文本项添加布局空白，同时同步颜色分段，避免换行合并时丢字或粘连。
 * @param item 原始文本项。
 * @param prefix 需要补齐的空格、缩进或换行。
 * @returns 保留原几何信息的文本项副本。
 * @author zhenghq
 */
export function prependPdfItemText(item: PdfTextItem, prefix: string): PdfTextItem {
  return {
    ...item,
    str: prefix + item.str,
    ...(item.colorRuns ? {
      colorRuns: item.colorRuns.map((run, index) => index === 0 ? { ...run, text: prefix + run.text } : run)
    } : {})
  }
}

/**
 * 将 PDF 文本项的颜色分段转换成模型片段，同时保留整项的字号和几何排版。
 * @param item 原始文本项。
 * @param style 基础样式。
 * @param blockId 所属区块。
 * @param startIndex 片段起始序号。
 * @returns 带稳定标识的文本片段。
 * @author zhenghq
 */
export function createPdfItemRuns(
  item: PdfTextItem, style: DocumentTextStyle, blockId: string, startIndex: number
): DocumentTextRun[] {
  return (item.colorRuns ?? [{ text: item.str, color: item.color }]).map((run, index) => ({
    runId: createTextRunId(blockId, startIndex + index),
    text: sanitizeDocumentText(run.text),
    style: { ...style, ...(run.color ? { color: run.color } : {}) }
  }))
}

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
function pdfFontStyleFlags(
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
    const baseline = textItemBaseline(item, pageHeight)
    const last = lines[lines.length - 1]
    const lastFontSize = fontSizeFromTransform(last?.items[0]?.transform, last?.items[0]?.height)
    const currentFontSize = fontSizeFromTransform(item.transform, item.height)
    // bbox 顶部接近并不代表处于同一视觉行；上下相邻的侧栏标签也会产生这种假象。
    // 基线是 PDF 文本排版的真实行锚点，必须同时满足 bbox 与基线容差才能合并。
    const sameLine = last &&
      Math.abs(last.bbox.y - bbox.y) <= Math.max(2, Math.min(last.bbox.height, bbox.height) * 0.5) &&
      Math.abs(last.baseline - baseline) <= Math.max(2, Math.min(lastFontSize, currentFontSize) * 0.5)
    if (sameLine) {
      // 此处只按原始片段顺序合并。表格单元格不能凭空获得前导空格；
      // 代码框会在识别后根据片段几何间距单独恢复源码空格。双栏行必须
      // 等表格、目录和代码框完成识别后再拆分，否则会破坏这些结构的几何证据。
      last.items.push(item)
      const right = Math.max(last.bbox.x + last.bbox.width, bbox.x + bbox.width)
      const top = Math.min(last.bbox.y, bbox.y)
      const bottom = Math.max(last.bbox.y + last.bbox.height, bbox.y + bbox.height)
      last.bbox = { x: Math.min(last.bbox.x, bbox.x), y: top, width: right - Math.min(last.bbox.x, bbox.x), height: bottom - top }
      last.baseline = Math.min(last.baseline, baseline)
    } else {
      lines.push({ items: [item], bbox, baseline })
    }
  }
  return lines
}

/**
 * 判断 PDF 文本项是否相对页面水平基线发生显著旋转。
 * 仅依据变换矩阵判断，不修改文本内容；旋转文本仍需保留并在解析结果中告警。
 * @param item PDF 文本项。
 * @returns 文本方向偏离水平方向超过约半度时返回 true。
 * @author zhenghq
 */
export function isPdfTextItemRotated(item: PdfTextItem): boolean {
  const transform = item.transform
  if (!transform || transform.length < 4) return false
  const a = transform[0] ?? 0
  const b = transform[1] ?? 0
  if (!Number.isFinite(a) || !Number.isFinite(b)) return false
  const axisLength = Math.hypot(a, b)
  if (axisLength <= 0.000001) return false
  const angle = Math.abs(Math.atan2(b, a))
  return angle > Math.PI / 360
}

/**
 * 判断页面是否包含显著重叠的可见文本项。
 * 只比较有真实交集的文本边界，并要求交集覆盖较小文本项的大部分面积，
 * 避免把同一视觉行的正常相邻文字或表格单元格误判为重叠。
 * @param items PDF 文本项。
 * @param pageHeight 页面高度。
 * @returns 存在显著重叠时返回 true。
 * @author zhenghq
 */
export function hasSignificantPdfTextOverlap(items: readonly PdfTextItem[], pageHeight: number): boolean {
  const boxes = items
    .filter((item) => item.str.trim().length > 0)
    .map((item) => textItemBoundingBox(item, pageHeight))
    .sort((left, right) => left.y - right.y)
  for (let index = 0; index < boxes.length; index += 1) {
    const current = boxes[index]!
    const currentBottom = current.y + current.height
    for (let candidateIndex = index + 1; candidateIndex < boxes.length; candidateIndex += 1) {
      const candidate = boxes[candidateIndex]!
      if (candidate.y >= currentBottom) break
      const overlapWidth = Math.min(current.x + current.width, candidate.x + candidate.width) -
        Math.max(current.x, candidate.x)
      const overlapHeight = Math.min(currentBottom, candidate.y + candidate.height) -
        Math.max(current.y, candidate.y)
      if (overlapWidth <= 0 || overlapHeight <= 0) continue
      const overlapArea = overlapWidth * overlapHeight
      const smallerArea = Math.min(current.width * current.height, candidate.width * candidate.height)
      if (smallerArea <= 0) continue
      const significantWidth = overlapWidth >= Math.min(current.width, candidate.width) * 0.35
      const significantHeight = overlapHeight >= Math.min(current.height, candidate.height) * 0.35
      if (significantWidth && significantHeight && overlapArea / smallerArea >= 0.3) return true
    }
  }
  return false
}

/**
 * 按视觉行内明显的横向空白拆分导航项或并排标签。
 * 普通正文的换行和双栏阅读顺序已在行分组阶段完成；这里只处理同一基线上
 * 间距远大于正常字间距的文本片段，避免把独立控件重新拼成一句话。
 * @param lines 页面内按阅读顺序分组的视觉行。
 * @returns 保留原顺序并补充横向断开边界的视觉行。
 * @author zhenghq
 */
export function splitPdfLinesAtHorizontalGaps(lines: readonly PdfLine[]): PdfLine[] {
  const result: PdfLine[] = []
  for (const line of lines) {
    // 目录行中的引导点和页码依赖整行文本才能识别，必须先于横向拆分保护。
    // 否则标题、点线和页码会变成三个独立文本块，丢失目录语义与受保护片段。
    if (parsePdfTableOfContentsLine(line.items.map((item) => item.str).join(''))) {
      result.push(line)
      continue
    }
    let segmentStart = 0
    for (let index = 1; index < line.items.length; index += 1) {
      const previous = line.items[index - 1]!
      const current = line.items[index]!
      const previousRight = (previous.transform?.[4] ?? 0) + (previous.width ?? 0)
      const currentLeft = current.transform?.[4] ?? 0
      const fontSize = Math.min(
        fontSizeFromTransform(previous.transform, previous.height),
        fontSizeFromTransform(current.transform, current.height)
      )
      if (currentLeft - previousRight <= Math.max(8, fontSize * 1.25)) continue
      result.push(pdfLineSegment(line, segmentStart, index))
      segmentStart = index
    }
    result.push(pdfLineSegment(line, segmentStart, line.items.length))
  }
  return result
}

/**
 * 在表格、代码框和目录项完成识别后，拆分稳定双栏页面中共享基线的左右文本。
 * 只在至少两个视觉行出现跨页面中线的相同大间距时拆行，避免把普通导航项、
 * 表格单元格或单个并排标签误判为双栏正文。
 * @param lines 已完成结构识别的剩余视觉行。
 * @param pageWidth 页面宽度。
 * @param excludedFrames 不应参与双栏拆分的代码框区域。
 * @returns 拆分后的视觉行；未检测到稳定双栏结构时原样返回。
 * @author zhenghq
 */
export function splitPdfTwoColumnLines(
  lines: readonly PdfLine[],
  pageWidth: number,
  excludedFrames: readonly PdfDetectedGrid[] = []
): PdfLine[] {
  if (lines.length < 4 || !Number.isFinite(pageWidth) || pageWidth <= 0) return [...lines]
  const middle = pageWidth / 2
  const candidates: Array<{ line: PdfLine; splitIndex: number; gapCenter: number }> = []
  for (const line of lines) {
    if (parsePdfTableOfContentsLine(line.items.map((item) => item.str).join(''))) continue
    if (excludedFrames.some((frame) => pdfLineCenterInsideGrid(line, frame))) continue
    const orderedItems = line.items
      .map((item, index) => ({
        item,
        index,
        bbox: {
          x: item.transform?.[4] ?? 0,
          width: Math.max(1, item.width ?? 1)
        }
      }))
      .sort((left, right) => left.bbox.x - right.bbox.x)
    let selected: { splitIndex: number; gapCenter: number; gap: number } | undefined
    for (let index = 1; index < orderedItems.length; index += 1) {
      const previous = orderedItems[index - 1]!
      const current = orderedItems[index]!
      const previousRight = previous.bbox.x + previous.bbox.width
      const gap = current.bbox.x - previousRight
      const gapCenter = previousRight + gap / 2
      const crossesMiddle = previousRight <= middle + pageWidth * 0.03 &&
        current.bbox.x >= middle - pageWidth * 0.03
      const minimumGap = Math.max(18, pageWidth * 0.035)
      if (!crossesMiddle || gap < minimumGap) continue
      if (!selected || gap > selected.gap) {
        selected = { splitIndex: current.index, gapCenter, gap }
      }
    }
    if (selected) candidates.push({ line, splitIndex: selected.splitIndex, gapCenter: selected.gapCenter })
  }
  if (candidates.length < 2) return [...lines]
  // 多个共享基线的左右栏行必须具有接近的栏间空白位置；只出现一次或位置漂移的
  // 大间距更可能是目录、表单或独立控件，不应触发阅读顺序重排。
  const gapCenters = candidates.map((candidate) => candidate.gapCenter).sort((left, right) => left - right)
  const reference = gapCenters[Math.floor(gapCenters.length / 2)]!
  const stable = candidates.filter((candidate) =>
    Math.abs(candidate.gapCenter - reference) <= Math.max(12, pageWidth * 0.04))
  if (stable.length < 2) return [...lines]
  const splitIndexes = new Map(stable.map((candidate) => [candidate.line, candidate.splitIndex]))
  const result: PdfLine[] = []
  for (const line of lines) {
    const splitIndex = splitIndexes.get(line)
    if (splitIndex === undefined) {
      result.push(line)
      continue
    }
    result.push(pdfLineSegment(line, 0, splitIndex), pdfLineSegment(line, splitIndex, line.items.length))
  }
  return result
}

/**
 * 从视觉行中截取连续文本项并重新计算 bbox。
 * @param line 原始视觉行。
 * @param start 起始文本项索引，包含。
 * @param end 结束文本项索引，不包含。
 * @returns 保留原始基线的新视觉行。
 * @author zhenghq
 */
function pdfLineSegment(line: PdfLine, start: number, end: number): PdfLine {
  const items = line.items.slice(start, end)
  const left = Math.min(...items.map((item) => item.transform?.[4] ?? 0))
  const right = Math.max(...items.map((item) => (item.transform?.[4] ?? 0) + (item.width ?? 0)))
  const top = Math.min(...items.map((item) => item.transform?.[5] ?? line.baseline))
  const bottom = Math.max(...items.map((item) =>
    (item.transform?.[5] ?? line.baseline) + (item.height ?? fontSizeFromTransform(item.transform))))
  return {
    items,
    bbox: {
      x: left,
      // PDF.js 变换矩阵的 f 分量是自下而上的基线；这里保留原行的页面坐标顶部。
      y: line.bbox.y,
      width: Math.max(1, right - left),
      height: Math.max(1, line.bbox.height, bottom - top)
    },
    baseline: line.baseline
  }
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
 * 读取 PDF.js 已加载字体对象的粗细与斜体信息并合并到文本样式映射。
 * @param page PDF.js 页面。
 * @param items 页面文本项。
 * @param styles PDF.js 返回的字体样式映射。
 * @returns 补齐字体名称、粗细与斜体后的新样式映射。
 * @author zhenghq
 */
export function enrichPdfFontStyles(
  page: PdfPage,
  items: readonly PdfTextItem[],
  styles: Record<string, PdfTextStyle>
): Record<string, PdfTextStyle> {
  const result: Record<string, PdfTextStyle> = {}
  for (const [key, style] of Object.entries(styles)) {
    let font: unknown
    try {
      font = page.commonObjs?.get(key)
    } catch {
      font = undefined
    }
    const candidate = font && typeof font === 'object'
      ? font as {
        name?: unknown
        bold?: unknown
        italic?: unknown
        loadedName?: unknown
        cssFontInfo?: { fontWeight?: unknown; italicAngle?: unknown }
      }
      : undefined
    const fontName = typeof candidate?.name === 'string' && candidate.name.trim()
      ? candidate.name
      : typeof candidate?.loadedName === 'string' && candidate.loadedName.trim()
        ? candidate.loadedName
        : typeof style.fontFamily === 'string' ? style.fontFamily : key
    const cssWeight = candidate?.cssFontInfo?.fontWeight
    const cssItalicAngle = candidate?.cssFontInfo?.italicAngle
    const fontWeight = cssWeight === 'bold' || cssWeight === '700' ||
      (typeof cssWeight === 'number' && cssWeight >= 600) ? 700 : undefined
    const flags = pdfFontStyleFlags(key, {
      ...style,
      fontName,
      ...(fontWeight ? { fontWeight } : {}),
      ...(typeof candidate?.bold === 'boolean' ? { bold: candidate.bold } : {}),
      ...(typeof candidate?.italic === 'boolean' ? { italic: candidate.italic } : {}),
      ...(typeof cssItalicAngle === 'number' && cssItalicAngle !== 0 ? { italic: true } : {})
    } as PdfTextStyle)
    result[key] = {
      ...style,
      key,
      fontName,
      ...(flags.fontWeight ? { fontWeight: flags.fontWeight } : {}),
      ...(flags.italic ? { italic: true } : {})
    }
  }
  // 某些 PDF.js 版本只在文本项中暴露字体键；仍按名称补全，保证粗斜体可恢复。
  for (const item of items) {
    if (!item.fontName || result[item.fontName]) continue
    const flags = pdfFontStyleFlags(item.fontName, undefined)
    result[item.fontName] = {
      key: item.fontName,
      fontName: item.fontName,
      ...(flags.fontWeight ? { fontWeight: flags.fontWeight } : {}),
      ...(flags.italic ? { italic: true } : {})
    }
  }
  return result
}
