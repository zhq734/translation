import { createDocumentBlockId } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type {
  DocumentBlock,
  DocumentModel,
  DocumentTableBlock,
  DocumentTableCell,
  DocumentTableRow,
  DocumentTextBlock,
  DocumentTextRun,
  DocumentTextStyle
} from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import {
  createDocumentModel,
  createMultiRunTextBlock,
  createTableCellId,
  createTableRowId,
  createTextBlock,
  createDocumentWarning,
  decodeDocumentText,
  limitDocumentBlocks,
  sanitizeDocumentText,
  type DocumentParseInput
} from '../documentParserShared.ts'
import { finishTextDocument } from './parseText.ts'
import { SAFE_MARKDOWN_COLOR } from './htmlSanitize.ts'

/** 受保护片段在文本 run 中的稳定前缀。 */
export const PROTECTED_TOKEN_PREFIX = 'DOC_PROTECTED_'

/** 需要在 Markdown 预览中隐藏的块级 HTML 标签。 */
const MARKDOWN_HIDDEN_BLOCK_TAGS = new Set([
  'script', 'style', 'iframe', 'object', 'embed', 'form', 'button', 'input', 'textarea', 'select', 'svg', 'canvas'
])

/** 不渲染内容但需要中断段落的 HTML 标签。 */
const MARKDOWN_BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'div', 'dl', 'dt', 'dd', 'fieldset', 'figcaption', 'figure',
  'footer', 'form', 'header', 'hr', 'main', 'nav', 'ol', 'p', 'section', 'table', 'tbody',
  'thead', 'tfoot', 'tr', 'ul'
])

/** 不声明语言时允许识别的行注释标记。 */
const DEFAULT_CODE_COMMENT_MARKERS = ['#', '//'] as const

/** 使用 # 作为行注释的常见语言。 */
const HASH_COMMENT_LANGUAGES = new Set([
  'bash', 'console', 'elixir', 'fish', 'makefile', 'perl', 'powershell', 'ps1', 'python', 'py',
  'r', 'ruby', 'rb', 'sh', 'shell', 'toml', 'yaml', 'yml', 'zsh'
])

/** 使用 // 作为行注释的常见语言。 */
const SLASH_COMMENT_LANGUAGES = new Set([
  'c', 'cc', 'cpp', 'cs', 'csharp', 'dart', 'go', 'groovy', 'java', 'js', 'jsx', 'kt', 'kotlin',
  'php', 'rust', 'rs', 'scala', 'swift', 'ts', 'tsx'
])

/** 使用 -- 作为行注释的常见语言。 */
const DASH_COMMENT_LANGUAGES = new Set(['lua', 'sql'])

/**
 * 生成不暴露原文的受保护占位符。
 * @param kind 受保护内容类型。
 * @param index 序号。
 * @returns 保护标记文本。
 * @author zhenghq
 */
function protectedToken(kind: string, index: number): string {
  return `{{${PROTECTED_TOKEN_PREFIX}${kind}_${index}}}`
}

/**
 * 提取受控 HTML 标签中的颜色；非颜色属性一律忽略。
 * @param attributes 标签属性文本。
 * @returns 可安全写入模型样式的 CSS 颜色。
 * @author zhenghq
 */
function markdownTagColor(attributes: string): string | undefined {
  const style = /\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/iu.exec(attributes)
  const color = /\bcolor\s*:\s*([^;]+)/iu.exec(style?.[1] ?? style?.[2] ?? '')?.[1]?.trim()
  return color && SAFE_MARKDOWN_COLOR.test(color) ? color : undefined
}

/**
 * 解析行内 Markdown 与受控 HTML，保护代码、链接目标、邮箱和路径。
 * HTML 注释不进入可见文本；font/span 标签转换为受控颜色样式，br 转换为换行，
 * 其余未知标签保持原有受保护行为，避免把任意 HTML 交给 Renderer 执行。
 * @param line Markdown 行。
 * @returns 文本 run 数组。
 * @author zhenghq
 */
function parseMarkdownRuns(line: string): Array<Omit<DocumentTextRun, 'runId'>> {
  const runs: Array<Omit<DocumentTextRun, 'runId'>> = []
  let textBuffer = ''
  const styleStack: Array<{
    tagName: string
    color?: string
    bold: boolean
    italic: boolean
  }> = []
  let boldDepth = 0
  let italicDepth = 0

  /**
   * 提交普通可翻译文本，并应用当前受控行内样式。
   * @returns 无返回值。
   * @author zhenghq
   */
  const flushText = (): void => {
    if (textBuffer.length === 0) return
    const style: DocumentTextStyle = {}
    const activeStyle = styleStack[styleStack.length - 1]
    const activeColor = activeStyle?.color
    if (activeColor) style.color = activeColor
    if (boldDepth > 0 || activeStyle?.bold) style.fontWeight = 700
    if (italicDepth > 0 || activeStyle?.italic) style.italic = true
    runs.push({
      text: textBuffer,
      ...(Object.keys(style).length > 0 ? { style } : {})
    })
    textBuffer = ''
  }

  /**
   * 添加受保护 token；相邻保护 token 会合并以保持输出简洁。
   * @param text 需要原样保留的文本。
   * @returns 无返回值。
   * @author zhenghq
   */
  const pushProtected = (text: string): void => {
    flushText()
    const previous = runs[runs.length - 1]
    if (previous?.protected === true) {
      previous.text += text
    } else {
      runs.push({ text, protected: true })
    }
  }

  /**
   * 添加链接文字或图片替代文字；文字仍允许翻译，但不暴露目标地址。
   * @param label 标签文字。
   * @returns 无返回值。
   * @author zhenghq
   */
  const pushLabel = (label: string): void => {
    flushText()
    runs.push(...parseMarkdownRuns(label))
  }

  let cursor = 0
  // 路径规则只匹配盘符、UNC 或明确的相对路径起点，避免把 5s/10s、真人/动画等普通斜杠文本保护成路径。
  const pattern = /<!--[\s\S]*?-->|`[^`]*`|!\[([^\]]*)\]\(([^)]*)\)|\[([^\]]*)\]\(([^)]*)\)|<\/?([a-z][a-z0-9:-]*)(?:\s[^>]*)?>|https?:\/\/[^\s<>)\]]+|[\w.+-]+@[\w.-]+\.[a-z]{2,}|[a-z]:\\(?:[^\\/:*?"<>|\r\n]+\\)*[^\\/:*?"<>|\r\n]*|\\\\[^\\\s]+\\[^\\\s]+(?:\\[^\\/:*?"<>|\r\n]*)*|(?:\/{1,2}|\.{1,2}\/)[A-Za-z_.~][^\s<>)\]]*|(\*\*|__)(?=\S)|(?<=\S)(\*\*|__)|(?<!\*)\*(?=\S)|(?<=\S)\*(?!\*)/giu
  let match: RegExpExecArray | null
  while ((match = pattern.exec(line)) !== null) {
    if (match.index > cursor) textBuffer += line.slice(cursor, match.index)
    const token = match[0]
    const imageLabel = match[1]
    const imageTarget = match[2]
    const linkLabel = match[3]
    const linkTarget = match[4]
    const tagName = match[5]?.toLowerCase()
    if (token.startsWith('<!--')) {
      // HTML 注释属于编辑器元数据，不作为正文显示或翻译。
    } else if (token.startsWith('`')) {
      pushProtected(token)
    } else if (imageLabel !== undefined) {
      // 首版不加载 Markdown 远程图片，只保留可读的替代文字。
      if (imageLabel.trim().length > 0) pushLabel(imageLabel)
    } else if (linkLabel !== undefined) {
      if (linkLabel.length > 0) pushLabel(linkLabel)
      if (linkTarget) pushProtected(linkTarget)
    } else if (tagName) {
      const isClosing = /^<\//u.test(token)
      const openIndex = isClosing
        ? styleStack.map((entry) => entry.tagName).lastIndexOf(tagName)
        : -1
      if (isClosing && openIndex >= 0) {
        flushText()
        styleStack.length = openIndex
      } else if (tagName === 'font' || tagName === 'span') {
        flushText()
        styleStack.push({ tagName, color: markdownTagColor(token), bold: false, italic: false })
      } else if (tagName === 'strong' || tagName === 'b') {
        flushText()
        if (isClosing) styleStack.length = Math.max(0, styleStack.length - 1)
        else styleStack.push({ tagName, bold: true, italic: false })
      } else if (tagName === 'em' || tagName === 'i') {
        flushText()
        if (isClosing) styleStack.length = Math.max(0, styleStack.length - 1)
        else styleStack.push({ tagName, bold: false, italic: true })
      } else if (tagName === 'br') {
        flushText()
        textBuffer += '\n'
      } else if (!MARKDOWN_HIDDEN_BLOCK_TAGS.has(tagName)) {
        pushProtected(token)
      }
    } else if (token === '**' || token === '__') {
      flushText()
      boldDepth = boldDepth > 0 ? boldDepth - 1 : 1
    } else if (token === '*' || token === '_') {
      flushText()
      italicDepth = italicDepth > 0 ? italicDepth - 1 : 1
    } else {
      pushProtected(token)
    }
    cursor = match.index + token.length
  }
  if (cursor < line.length) textBuffer += line.slice(cursor)
  flushText()
  return runs
}

/**
 * 拆分 Markdown 代码块中的注释正文，让注释可翻译而代码与注释标记保持原样。
 * 仅处理单行 # 与 // 注释；字符串中的 #、// 以及块注释保持不变。
 * @param line 代码块中的单行文本。
 * @returns 按原文顺序排列的受保护代码片段与可翻译注释片段。
 * @author zhenghq
 */
function parseMarkdownCodeRuns(
  line: string,
  language = ''
): Array<Omit<DocumentTextRun, 'runId'>> {
  const normalizedLanguage = language.toLowerCase()
  const markers = HASH_COMMENT_LANGUAGES.has(normalizedLanguage)
    ? ['#']
    : SLASH_COMMENT_LANGUAGES.has(normalizedLanguage)
      ? ['//']
      : DASH_COMMENT_LANGUAGES.has(normalizedLanguage)
        ? ['--']
        : [...DEFAULT_CODE_COMMENT_MARKERS]
  let quote = ''
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index]!
    if (quote) {
      if (character === '\\') index += 1
      else if (character === quote) quote = ''
      continue
    }
    if (character === '"' || character === "'" || character === '`') {
      quote = character
      continue
    }
    const marker = markers.find((candidate) => line.startsWith(candidate, index))
    if (!marker) continue
    if (marker === '#' && index > 0 && !/\s/u.test(line[index - 1]!)) continue
    if (marker === '//' && index > 0 && (line[index - 1] === ':' || line[index - 1] === '\\')) continue
    if (marker === '--' && index > 0 && !/\s/u.test(line[index - 1]!)) continue
    const commentBody = line.slice(index + marker.length)
    if (!commentBody.trim() || commentBody.startsWith('!')) return [{ text: line, protected: true }]
    return [
      { text: line.slice(0, index + marker.length), protected: true },
      { text: commentBody }
    ]
  }
  return [{ text: line, protected: true }]
}

/**
 * 将围栏块构造为多 run 文本区块；未声明语言时按纯文本翻译，声明语言时仅翻译注释正文。
 * @param input 解析输入。
 * @param pageId 页面标识。
 * @param readingOrder 页面内阅读顺序。
 * @param lines 代码块行。
 * @param language 围栏语言标记；为空表示未声明语言。
 * @returns 代码角色文本区块。
 * @author zhenghq
 */
function createMarkdownCodeBlock(
  input: DocumentParseInput,
  pageId: string,
  readingOrder: number,
  lines: string[],
  language = ''
): DocumentTextBlock {
  // 无语言围栏常被用于提示词、模板和普通文本；整块翻译，避免正文被当成代码而漏译。
  const runs = language.trim().length === 0
    ? parseMarkdownRuns(lines.join('\n'))
    : lines.flatMap((line, index) => [
        ...(index > 0 ? [{ text: '\n', protected: true }] : []),
        ...parseMarkdownCodeRuns(line, language)
      ])
  return createMultiRunTextBlock(input, pageId, readingOrder, runs, 'code')
}

/**
 * 拆分 GFM 表格行，支持首尾竖线和反斜杠转义的单元格内竖线。
 * @param line 表格行文本。
 * @returns 去除首尾空白的单元格文本。
 * @author zhenghq
 */
function splitMarkdownTableRow(line: string): string[] {
  const cells: string[] = []
  let cell = ''
  const trimmed = line.trim()
  for (let index = 0; index < trimmed.length; index += 1) {
    const character = trimmed[index]!
    if (character === '\\' && trimmed[index + 1] === '|') {
      cell += '|'
      index += 1
    } else if (character === '|') {
      cells.push(cell.trim())
      cell = ''
    } else {
      cell += character
    }
  }
  cells.push(cell.trim())
  if (trimmed.startsWith('|')) cells.shift()
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) cells.pop()
  return cells
}

/**
 * 判断一行是否为 GFM 表格分隔行。
 * @param line 待判断行。
 * @param columnCount 表头列数。
 * @returns 是否为匹配列数的分隔行。
 * @author zhenghq
 */
function isMarkdownTableDelimiter(line: string, columnCount: number): boolean {
  if (!line.includes('|')) return false
  const cells = splitMarkdownTableRow(line)
  return cells.length === columnCount && cells.every((cell) => /^:?-{3,}:?$/u.test(cell))
}

/**
 * 将 GFM 表格文本转换为文档表格区块。
 * @param input 解析输入。
 * @param pageId 页面标识。
 * @param readingOrder 表格在页面中的阅读顺序。
 * @param rawRows 表头与数据行。
 * @returns 表格区块。
 * @author zhenghq
 */
function createMarkdownTableBlock(
  input: DocumentParseInput,
  pageId: string,
  readingOrder: number,
  rawRows: string[][]
): DocumentTableBlock {
  const tableId = createDocumentBlockId(input.sha256, pageId, readingOrder, 'table')
  const columnCount = Math.max(1, rawRows[0]?.length ?? 1)
  const rows: DocumentTableRow[] = rawRows.map((rawRow, rowIndex) => ({
    rowId: createTableRowId(tableId, rowIndex),
    cells: Array.from({ length: columnCount }, (_, cellIndex): DocumentTableCell => {
      const cellText = rawRow[cellIndex] ?? ''
      const childReadingOrder = readingOrder * 100000 + rowIndex * columnCount + cellIndex
      return {
        cellId: createTableCellId(input.sha256, pageId, tableId, rowIndex, cellIndex),
        rowSpan: 1,
        colSpan: 1,
        blocks: cellText.length > 0
          ? [createMultiRunTextBlock(
              input,
              pageId,
              childReadingOrder,
              parseMarkdownRuns(cellText),
              'paragraph'
            )]
          : []
      }
    })
  }))
  return {
    kind: 'table',
    blockId: tableId,
    readingOrder,
    translatable: true,
    rows,
    headerRows: 1
  }
}

/**
 * 解析 Markdown 文档，保护代码与注释标记、行内代码、链接目标、邮箱和路径。
 * 代码块中的行注释正文会作为可翻译片段保留，避免代码结构和标识符被改写。
 * @param input 解析输入。
 * @returns Markdown 文档模型。
 * @author zhenghq
 */
export function parseMarkdownDocument(input: DocumentParseInput): DocumentModel {
  const content = sanitizeDocumentText(decodeDocumentText(input.bytes))
  const model = createDocumentModel(input)
  const pageId = model.pages[0]!.pageId
  const blocks: DocumentBlock[] = []
  const lines = content.split('\n')
  let paragraphLines: string[] = []
  let inFence = false
  let fenceLines: string[] = []
  let fenceLanguage = ''
  let inHtmlComment = false

  /**
   * 提交累计的普通段落。
   * @returns 无返回值。
   * @author zhenghq
   */
  const flushParagraph = (): void => {
    if (paragraphLines.length === 0) return
    const text = paragraphLines.join('\n')
    blocks.push(createMultiRunTextBlock(input, pageId, blocks.length, parseMarkdownRuns(text), 'paragraph'))
    paragraphLines = []
  }

  for (let lineIndex = 0; lineIndex < lines.length; lineIndex += 1) {
    const line = lines[lineIndex]!
    const fence = /^```\s*([^\s`]*)\s*$/u.exec(line)
    if (fence) {
      if (inFence) {
        blocks.push(createMarkdownCodeBlock(input, pageId, blocks.length, fenceLines, fenceLanguage))
        fenceLines = []
        fenceLanguage = ''
        inFence = false
      } else {
        flushParagraph()
        inFence = true
        fenceLanguage = fence[1] ?? ''
      }
      continue
    }
    if (inFence) {
      fenceLines.push(line)
      continue
    }
    if (inHtmlComment) {
      if (line.includes('-->')) inHtmlComment = false
      continue
    }
    if (/^\s*<!--/u.test(line)) {
      flushParagraph()
      if (!line.includes('-->')) inHtmlComment = true
      continue
    }
    if (line.trim().length === 0) {
      flushParagraph()
      continue
    }
    const headerCells = splitMarkdownTableRow(line)
    const delimiterLine = lines[lineIndex + 1]
    if (headerCells.length > 1 && delimiterLine !== undefined && isMarkdownTableDelimiter(delimiterLine, headerCells.length)) {
      flushParagraph()
      const tableRows = [headerCells]
      let rowIndex = lineIndex + 2
      while (rowIndex < lines.length) {
        const rowLine = lines[rowIndex]!
        if (rowLine.trim().length === 0 || !rowLine.includes('|')) break
        const rowCells = splitMarkdownTableRow(rowLine)
        tableRows.push(Array.from({ length: headerCells.length }, (_, cellIndex) => rowCells[cellIndex] ?? ''))
        rowIndex += 1
      }
      blocks.push(createMarkdownTableBlock(input, pageId, blocks.length, tableRows))
      lineIndex = rowIndex - 1
      continue
    }
    const heading = /^(#{1,6})\s+(.+)$/u.exec(line)
    if (heading) {
      flushParagraph()
      const block = createMultiRunTextBlock(input, pageId, blocks.length, parseMarkdownRuns(heading[2]!), 'heading')
      block.style = { fontSize: Math.max(14, 30 - (heading[1]!.length - 1) * 3), fontWeight: 700 }
      blocks.push(block)
      continue
    }
    const listItem = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/u.exec(line)
    if (listItem) {
      flushParagraph()
      blocks.push(createMultiRunTextBlock(input, pageId, blocks.length, parseMarkdownRuns(listItem[1]!), 'list-item'))
      continue
    }
    if (/^\s*>/u.test(line)) {
      flushParagraph()
      blocks.push(createMultiRunTextBlock(
        input,
        pageId,
        blocks.length,
        parseMarkdownRuns(line.replace(/^\s*>\s?/u, '')),
        'quote'
      ))
      continue
    }
    paragraphLines.push(line)
  }
  flushParagraph()
  if (inFence || fenceLines.length > 0) {
    blocks.push(createMarkdownCodeBlock(input, pageId, blocks.length, fenceLines, fenceLanguage))
    model.warnings.push(createDocumentWarning('unclosed-code-fence', 'The Markdown code fence was not closed and was preserved as protected code.'))
  }
  return finishTextDocument(input, blocks)
}

/**
 * 导出 Markdown 行内受保护片段，供后续翻译流水线复用的稳定约定。
 * @param block 文本区块。
 * @returns 可翻译文本与保护片段。
 * @author zhenghq
 */
export function getMarkdownProtectedRuns(block: DocumentTextBlock): DocumentTextRun[] {
  return block.runs.filter((run) => run.protected === true)
}
