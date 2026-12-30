/**
 * PDF 文本颜色抽取与对比度修正。
 * @author zhenghq
 */

import type { DocumentBlock } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import { resolveDocumentImageStackContainedTexts, resolveDocumentImageStackGroups } from '../../../../../shared/contexts/document/domain/documentImageStacks.ts'
import type { PdfTextItem, PdfJsRuntime } from './pdfTypes.ts'

/**
 * 将 PDF 颜色通道值规范化为 0 到 255 的整数；兼容 0-1 与 0-255 两种输入。
 * @param value 原始通道值。
 * @returns 规范化后的颜色通道值。
 * @author zhenghq
 */
function normalizePdfColorChannel(value: number): number {
  const scaled = value <= 1 ? value * 255 : value
  return Math.max(0, Math.min(255, Math.round(scaled)))
}

/**
 * 将规范化通道转换为 CSS 十六进制颜色。
 * @param channels 三个 RGB 通道值。
 * @returns 小写十六进制颜色。
 * @author zhenghq
 */
function pdfRgbColor(channels: readonly number[]): string {
  return `#${channels.map((value) => normalizePdfColorChannel(value).toString(16).padStart(2, '0')).join('')}`
}

/**
 * 读取 PDF.js 已转换成字节的 RGB，避免把深色通道 1 当成归一化白色。
 * @param channels PDF.js 的 RGB 字节通道。
 * @returns CSS 十六进制颜色。
 * @author zhenghq
 */
function pdfByteRgbColor(channels: readonly number[]): string {
  return `#${channels.map(value => Math.max(0, Math.min(255, Math.round(value)))
    .toString(16).padStart(2, '0')).join('')}`
}

/**
 * 从操作符参数中递归提取数字颜色通道，忽略颜色空间名称等非数值参数。
 * @param args 操作符参数。
 * @returns 按原始顺序排列的有限数字数组。
 * @author zhenghq
 */
export function pdfColorComponents(args: readonly unknown[]): number[] {
  const components: number[] = []
  const visit = (value: unknown): void => {
    if (typeof value === 'number' && Number.isFinite(value)) {
      components.push(value)
      return
    }
    if (Array.isArray(value) || ArrayBuffer.isView(value)) {
      for (const item of Array.from(value as ArrayLike<unknown>)) visit(item)
    }
  }
  for (const arg of args) visit(arg)
  return components
}

/**
 * 将 PDF 填充色操作符参数转换为 CSS 颜色。
 * @param operation PDF.js 操作符编号。
 * @param args 操作符参数。
 * @param runtime PDF.js 运行时。
 * @returns 可识别的纯色；图案、渐变或无效参数返回 undefined。
 * @author zhenghq
 */
export function pdfFillColorFromOperator(
  operation: number,
  args: readonly unknown[],
  runtime: PdfJsRuntime
): string | undefined {
  const components = pdfColorComponents(args)
  if (operation === runtime.OPS['setFillGray'] && components.length >= 1) {
    return pdfRgbColor([components[0]!, components[0]!, components[0]!])
  }
  if (operation === runtime.OPS['setFillRGBColor'] && components.length >= 3) {
    return pdfByteRgbColor(components.slice(0, 3))
  }
  if (operation === runtime.OPS['setFillCMYKColor'] && components.length >= 4) {
    const [cyan = 0, magenta = 0, yellow = 0, black = 0] = components
    return pdfRgbColor([
      (1 - cyan) * (1 - black),
      (1 - magenta) * (1 - black),
      (1 - yellow) * (1 - black)
    ])
  }
  if ((operation === runtime.OPS['setFillColor'] || operation === runtime.OPS['setFillColorN']) &&
    (components.length === 1 || components.length === 3 || components.length === 4)) {
    return components.length === 1
      ? pdfRgbColor([components[0]!, components[0]!, components[0]!])
      : pdfRgbColor(components.slice(0, 3))
  }
  return undefined
}

/**
 * 将 PDF 描边色操作符参数转换为 CSS 颜色。
 * @param operation PDF.js 操作符编号。
 * @param args 操作符参数。
 * @param runtime PDF.js 运行时。
 * @returns 可识别的纯色；图案或无效参数返回 undefined。
 * @author zhenghq
 */
export function pdfStrokeColorFromOperator(
  operation: number,
  args: readonly unknown[],
  runtime: PdfJsRuntime
): string | undefined {
  const components = pdfColorComponents(args)
  if (operation === runtime.OPS['setStrokeGray'] && components.length >= 1) {
    return pdfRgbColor([components[0]!, components[0]!, components[0]!])
  }
  if (operation === runtime.OPS['setStrokeRGBColor'] && components.length >= 3) {
    return pdfByteRgbColor(components.slice(0, 3))
  }
  if (operation === runtime.OPS['setStrokeCMYKColor'] && components.length >= 4) {
    const [cyan = 0, magenta = 0, yellow = 0, black = 0] = components
    return pdfRgbColor([
      (1 - cyan) * (1 - black),
      (1 - magenta) * (1 - black),
      (1 - yellow) * (1 - black)
    ])
  }
  if ((operation === runtime.OPS['setStrokeColor'] || operation === runtime.OPS['setStrokeColorN']) &&
    (components.length === 1 || components.length === 3 || components.length === 4)) {
    return components.length === 1
      ? pdfRgbColor([components[0]!, components[0]!, components[0]!])
      : pdfRgbColor(components.slice(0, 3))
  }
  return undefined
}

/**
 * 按 PDF 字形的 Unicode 内容提取颜色，不能假设显示操作与文本项一一对应。
 * @param operatorList PDF.js 页面操作符列表。
 * @param runtime PDF.js 运行时。
 * @returns 规范化后的字形文字与逐 UTF-16 单元颜色。
 * @author zhenghq
 */
export function extractPdfTextColors(
  operatorList: { fnArray: number[]; argsArray: unknown[][] },
  runtime: PdfJsRuntime
): { text: string; colors: Array<string | undefined> } {
  const texts: string[] = []
  const colors: Array<string | undefined> = []
  const colorStack: Array<string | undefined> = []
  let currentColor: string | undefined = '#000000'
  const saveOperation = runtime.OPS['save']
  const restoreOperation = runtime.OPS['restore']
  const showTextOperations = new Set([
    runtime.OPS['showText'],
    runtime.OPS['showSpacedText'],
    runtime.OPS['nextLineShowText'],
    runtime.OPS['nextLineSetSpacingShowText']
  ].filter((value): value is number => typeof value === 'number'))

  for (let index = 0; index < operatorList.fnArray.length; index += 1) {
    const operation = operatorList.fnArray[index]!
    const args = operatorList.argsArray[index] ?? []
    if (operation === saveOperation || operation === runtime.OPS['paintFormXObjectBegin']) {
      colorStack.push(currentColor)
      continue
    }
    if (operation === restoreOperation || operation === runtime.OPS['paintFormXObjectEnd']) {
      currentColor = colorStack.pop()
      continue
    }
    const fillColor = pdfFillColorFromOperator(operation, args, runtime)
    if (fillColor) {
      currentColor = fillColor
      continue
    }
    if (showTextOperations.has(operation)) {
      // TJ 数组中的数字只是字距；真正字形可能按字符绘制，也可能含连字。
      for (const arg of args) {
        if (!Array.isArray(arg)) continue
        for (const glyph of arg) {
          if (!glyph || typeof glyph !== 'object' || typeof glyph.unicode !== 'string') continue
          const text = normalizePdfPaintText(glyph.unicode)
          texts.push(text)
          for (let offset = 0; offset < text.length; offset += 1) colors.push(currentColor)
        }
      }
    }
  }
  return { text: texts.join(''), colors }
}

/**
 * 规范化颜色匹配文本，兼容连字、人工空格和 PDF.js 的方向控制符清理。
 * @param text 字形或提取文本。
 * @returns 仅用于对齐的字符串，不替换用户原文。
 * @author zhenghq
 */
function normalizePdfPaintText(text: string): string {
  return text.normalize('NFKC').replace(/[\s\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, '')
}

/**
 * 用真实字符流绑定颜色；对齐失败时放弃颜色而不是把错误继续传播到整页。
 * @param items PDF.js 文本项。
 * @param paint 绘制指令中的字形文字及颜色。
 * @returns 是否完整且可靠地对齐。
 * @author zhenghq
 */
export function applyPdfTextColors(
  items: PdfTextItem[],
  paint: { text: string; colors: readonly (string | undefined)[] }
): boolean {
  if (items.map(item => normalizePdfPaintText(item.str)).join('') !== paint.text) return false
  let offset = 0
  for (const item of items) {
    const runs: NonNullable<PdfTextItem['colorRuns']> = []
    for (const character of item.str) {
      const normalized = normalizePdfPaintText(character)
      const color = normalized ? paint.colors[offset] : runs.at(-1)?.color
      offset += normalized.length
      const previous = runs.at(-1)
      if (previous && (!normalized || previous.color === color)) previous.text += character
      else runs.push({ text: character, color })
    }
    const visible = runs.filter(run => run.text.trim())
    item.color = visible.reduce<(typeof visible)[number] | undefined>((best, run) =>
      !best || run.text.length > best.text.length ? run : best, undefined)?.color
    if (visible.length > 1) item.colorRuns = runs
  }
  return true
}

/**
 * 为矢量背景未恢复的 PDF 重排正文修正低对比度颜色，预览与导出共用模型结果。
 * @param blocks 页面或单元格区块。
 * @returns 是否调整了任意文字颜色。
 * @author zhenghq
 */
export function ensurePdfTextContrast(blocks: DocumentBlock[]): boolean {
  let adjusted = false
  // 图片覆盖层确实保留了底图，不能按白纸对比度改色；表格叠图沿用现有分组规则。
  const retainedImageTexts = new Set(resolveDocumentImageStackGroups(blocks)
    .flatMap(group => resolveDocumentImageStackContainedTexts(blocks, group.blocks)))
  for (const block of blocks) {
    if (block.kind === 'table') {
      for (const row of block.rows) {
        for (const cell of row.cells) adjusted = ensurePdfTextContrast(cell.blocks) || adjusted
      }
    } else if (block.kind === 'text') {
      if (block.overlayGroupId || retainedImageTexts.has(block)) continue
      for (const run of block.runs) {
        const color = run.style?.color
        if (!color || !/^#[\da-f]{6}$/iu.test(color)) continue
        const channels = [1, 3, 5].map(index => Number.parseInt(color.slice(index, index + 2), 16) / 255)
          .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4)
        const luminance = channels[0]! * 0.2126 + channels[1]! * 0.7152 + channels[2]! * 0.0722
        if (1.05 / (luminance + 0.05) < 3) {
          run.style = { ...run.style, color: '#1f2937' }
          adjusted = true
        }
      }
    }
  }
  return adjusted
}
