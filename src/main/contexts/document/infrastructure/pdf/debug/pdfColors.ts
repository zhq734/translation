/**
 * 调试版 PDF 文本颜色抽取。
 * @author zhenghq
 */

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
    return pdfRgbColor(components.slice(0, 3))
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
    return pdfRgbColor(components.slice(0, 3))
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
 * 按 PDF 绘制顺序提取每次文本显示操作对应的填充色。
 * @param operatorList PDF.js 页面操作符列表。
 * @param runtime PDF.js 运行时。
 * @returns 与 showText 类操作一一对应的颜色数组。
 * @author zhenghq
 */
export function extractPdfTextColors(
  operatorList: { fnArray: number[]; argsArray: unknown[][] },
  runtime: PdfJsRuntime
): Array<string | undefined> {
  const colors: Array<string | undefined> = []
  const colorStack: Array<string | undefined> = []
  let currentColor: string | undefined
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
    if (operation === saveOperation) {
      colorStack.push(currentColor)
      continue
    }
    if (operation === restoreOperation) {
      currentColor = colorStack.pop()
      continue
    }
    const fillColor = pdfFillColorFromOperator(operation, args, runtime)
    if (fillColor) {
      currentColor = fillColor
      continue
    }
    if (showTextOperations.has(operation)) colors.push(currentColor)
  }
  return colors
}

/**
 * 过滤空文本项后，将绘制颜色按顺序绑定到实际可见的文本项。
 * @param items PDF.js 文本项。
 * @param colors 文本显示操作对应的颜色。
 * @returns 无返回值。
 * @author zhenghq
 */
export function applyPdfTextColors(items: PdfTextItem[], colors: readonly (string | undefined)[]): void {
  let colorIndex = 0
  for (const item of items) {
    if (!item.str || item.str.trim().length === 0) continue
    const color = colors[colorIndex]
    colorIndex += 1
    if (color) item.color = color
  }
}
