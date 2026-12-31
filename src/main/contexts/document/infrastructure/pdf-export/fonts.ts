import type { PDFDocument as PdfDocumentType, PDFFont } from 'pdf-lib'
import type { DocumentBlock, DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  CJK_TEXT_PATTERN,
  DocumentPdfExportError,
  type DocumentPdfExportDependencies,
  type ResolvedFonts
} from './types.ts'
import { fontkit, StandardFonts, rgb } from './runtime.ts'

/**
 * 判断文本是否包含需要 CJK 字体的字符。
 * @param text 待检查文本。
 * @returns 是否包含 CJK 字符。
 * @author zhenghq
 */
function containsCjk(text: string): boolean {
  return CJK_TEXT_PATTERN.test(text)
}

/**
 * 递归收集文档全部文本。
 * @param blocks 区块列表。
 * @param output 文本收集数组。
 * @returns 无返回值。
 * @author zhenghq
 */
function collectBlockText(blocks: DocumentBlock[], output: string[]): void {
  for (const block of blocks) {
    if (block.kind === 'text') {
      output.push(block.runs.map((run) => run.text).join(''))
    } else if (block.kind === 'image') {
      for (const region of block.ocrRegions ?? []) {
        output.push(region.text)
        if (region.translatedText) output.push(region.translatedText)
      }
    } else if (block.kind === 'table') {
      for (const row of block.rows) {
        for (const cell of row.cells) collectBlockText(cell.blocks, output)
      }
    } else if (block.kind === 'formula') {
      if (block.sourceText) output.push(block.sourceText)
      if (block.latex) output.push(block.latex)
    }
  }
}

/**
 * 判断文档是否需要 CJK 字体。
 * @param model 文档模型。
 * @returns 是否存在中文字符。
 * @author zhenghq
 */
function documentNeedsCjkFont(model: DocumentModel): boolean {
  const texts: string[] = []
  for (const page of model.pages) collectBlockText(page.blocks, texts)
  return texts.some(containsCjk)
}

/**
 * 加载正文字体；文档含 CJK 时只接受可嵌入的 CJK 字体。
 * @param document PDF 文档。
 * @param model 文档模型。
 * @param dependencies 导出依赖。
 * @returns 已嵌入字体。
 * @author zhenghq
 */
export async function resolveFonts(
  document: PdfDocumentType,
  model: DocumentModel,
  dependencies: DocumentPdfExportDependencies
): Promise<ResolvedFonts> {
  const needsCjk = documentNeedsCjkFont(model)
  let fontBytes: Uint8Array | null = null
  try {
    fontBytes = await dependencies.loadFontBytes()
  } catch {
    fontBytes = null
  }
  if (fontBytes && fontBytes.byteLength > 0) {
    try {
      document.registerFontkit(fontkit)
      // 完整嵌入静态 TrueType 字体，避免 CFF/OTF 子集在部分查看器中丢失字形；
      // 禁用 locl，避免 ASCII 被替换为其他字形后导致 ToUnicode 文本层错位。
      const regular = await document.embedFont(fontBytes, {
        subset: false,
        features: { locl: false }
      })
      return { regular, bold: regular, italic: regular, boldItalic: regular }
    } catch {
      if (needsCjk) throw new DocumentPdfExportError('font-missing', 'CJK font cannot be embedded')
    }
  }
  if (needsCjk) throw new DocumentPdfExportError('font-missing', 'CJK font is unavailable')
  const regular = await document.embedFont(StandardFonts.Helvetica, { customName: 'Helvetica' })
  const bold = await document.embedFont(StandardFonts.HelveticaBold, { customName: 'Helvetica-Bold' })
  const italic = await document.embedFont(StandardFonts.HelveticaOblique, { customName: 'Helvetica-Oblique' })
  const boldItalic = await document.embedFont(StandardFonts.HelveticaBoldOblique, { customName: 'Helvetica-BoldOblique' })
  return { regular, bold, italic, boldItalic }
}

/**
 * 将 CSS 颜色转换为 PDF 颜色；无法识别时使用安全默认色。
 * @param value CSS 颜色字符串。
 * @param fallback 默认 RGB 分量。
 * @returns PDF RGB 颜色。
 * @author zhenghq
 */
export function parseColor(value: string | undefined, fallback: [number, number, number] = [0.1, 0.12, 0.16]) {
  if (!value) return rgb(...fallback)
  const normalized = value.trim().toLowerCase()
  const hex = normalized.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/iu)?.[1]
  if (hex) {
    const expanded = hex.length === 3 ? hex.split('').map((part) => part + part).join('') : hex
    return rgb(
      Number.parseInt(expanded.slice(0, 2), 16) / 255,
      Number.parseInt(expanded.slice(2, 4), 16) / 255,
      Number.parseInt(expanded.slice(4, 6), 16) / 255
    )
  }
  const rgbMatch = normalized.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/u)
  if (rgbMatch) {
    return rgb(
      Math.min(255, Number(rgbMatch[1])) / 255,
      Math.min(255, Number(rgbMatch[2])) / 255,
      Math.min(255, Number(rgbMatch[3])) / 255
    )
  }
  return rgb(...fallback)
}

/**
 * 根据页面坐标计算 PDF 左下角 Y 坐标。
 * @param pageHeight 页面高度。
 * @param top 元素顶部坐标。
 * @param height 元素高度。
 * @returns PDF 坐标。
 * @author zhenghq
 */
export function pdfY(pageHeight: number, top: number, height: number): number {
  return pageHeight - top - height
}

/**
 * 将文本安全地编码为当前字体支持的字符；无法编码字符替换为问号。
 * @param text 原始文本。
 * @param font 目标字体。
 * @returns 可绘制文本。
 * @author zhenghq
 */
export function safeFontText(text: string, font: PDFFont): string {
  try {
    font.encodeText(text)
    return text
  } catch {
    let result = ''
    for (const char of text) {
      try {
        font.encodeText(char)
        result += char
      } catch {
        result += '?'
      }
    }
    return result
  }
}

/**
 * 按可用宽度换行文本，同时保留显式换行。
 * @param text 原始文本。
 * @param font 字体。
 * @param fontSize 字号。
 * @param maxWidth 最大宽度。
 * @returns 行数组。
 * @author zhenghq
 */
export function wrapText(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const lines: string[] = []
  for (const paragraph of safeFontText(text, font).split('\n')) {
    if (!paragraph) {
      lines.push('')
      continue
    }
    let current = ''
    // 英文单词作为不可拆分单元，只有单词本身超宽时才退化为字符换行；中文仍按字符换行。
    const tokens = paragraph.match(/[\p{Script=Latin}\p{N}_'’-]+|\s+|./gu) ?? [paragraph]
    for (const token of tokens) {
      if (font.widthOfTextAtSize(current + token, fontSize) <= maxWidth) {
        current += token
        continue
      }
      if (current) {
        lines.push(current)
        current = ''
      }
      const trimmedToken = token.trimStart()
      if (!trimmedToken) continue
      if (font.widthOfTextAtSize(trimmedToken, fontSize) <= maxWidth) {
        current = trimmedToken
        continue
      }
      for (const char of trimmedToken) {
        if (current && font.widthOfTextAtSize(current + char, fontSize) > maxWidth) {
          lines.push(current)
          current = char
        } else {
          current += char
        }
      }
    }
    if (current) lines.push(current)
  }
  return lines.length > 0 ? lines : ['']
}

/**
 * 计算页面内容区的上下边距；短页面使用比例边距，正常页面使用固定留白。
 * @param height 页面高度。
 * @returns 内容区上下边距。
 * @author zhenghq
 */
export function pageContentInsets(height: number): { top: number; bottom: number } {
  const inset = Math.max(12, Math.min(48, height * 0.06))
  return { top: inset, bottom: inset }
}
