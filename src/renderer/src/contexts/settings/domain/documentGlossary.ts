/**
 * 设置页术语表解析职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentGlossary, DocumentGlossaryEntry } from '../../../../../shared/contexts/document/domain/documentTranslation'
import { normalizeDocumentGlossary } from '../../../../../shared/contexts/settings/domain/settingsDefaults'

/**
 * 将术语条目格式化为设置页可编辑的逐行文本。
 * @param entries 当前术语条目。
 * @returns 每行一条的术语文本。
 * @author zhenghq
 */
function formatDocumentGlossaryEntries(entries: readonly DocumentGlossaryEntry[]): string {
  return entries.map((entry) => {
    const columns = [entry.source, entry.target, entry.sourceLang ?? '', entry.targetLang ?? '']
    while (columns.length > 2 && !columns[columns.length - 1]) columns.pop()
    return columns.join(' => ')
  }).join('\n')
}

/**
 * 解析设置页术语文本，支持 =>、制表符、逗号与 JSON 数组导入内容。
 * @param text 逐行术语文本。
 * @param defaultSourceLang 未在条目中声明时使用的源语言。
 * @param defaultTargetLang 未在条目中声明时使用的目标语言。
 * @returns 规范化后的术语表；条目为空时保留稳定空版本。
 * @author zhenghq
 */
function parseDocumentGlossaryTextarea(
  text: string,
  defaultSourceLang: string,
  defaultTargetLang: string
): DocumentGlossary {
  const entries: unknown[] = []
  let parsedJson: unknown
  const trimmed = text.trim()
  if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
    try {
      parsedJson = JSON.parse(trimmed)
    } catch {
      parsedJson = undefined
    }
  }
  const rawEntries = Array.isArray(parsedJson)
    ? parsedJson
    : parsedJson && typeof parsedJson === 'object' && Array.isArray((parsedJson as { entries?: unknown }).entries)
      ? (parsedJson as { entries: unknown[] }).entries
      : trimmed.split(/\r?\n/gu)
  for (const rawEntry of rawEntries) {
    if (entries.length >= 500) break
    const candidate = typeof rawEntry === 'string'
      ? parseDocumentGlossaryLine(rawEntry)
      : parseDocumentGlossaryObject(rawEntry)
    if (!candidate) continue
    entries.push({
      source: candidate.source,
      target: candidate.target,
      sourceLang: candidate.sourceLang || defaultSourceLang,
      targetLang: candidate.targetLang || defaultTargetLang
    })
  }
  return normalizeDocumentGlossary({ entries })
}

/**
 * 将单行术语文本解析为条目；支持箭头、制表符和逗号分隔，支持可选语言列。
 * @param line 术语文本行。
 * @returns 原始术语条目或 null。
 * @author zhenghq
 */
function parseDocumentGlossaryLine(line: string): DocumentGlossaryEntry | null {
  const trimmed = line.trim()
  if (!trimmed || trimmed.startsWith('#')) return null
  const arrow = trimmed.split(/\s*=>\s*/u)
  if (arrow.length >= 2 && arrow[0]?.trim() && arrow[1]?.trim()) {
    return {
      source: arrow[0].trim(),
      target: arrow[1].trim(),
      ...(arrow[2]?.trim() ? { sourceLang: arrow[2].trim() } : {}),
      ...(arrow[3]?.trim() ? { targetLang: arrow[3].trim() } : {})
    }
  }
  const columns = trimmed.split(/\t+|,\s*/u).map((part) => part.trim())
  if (columns.length >= 2 && columns[0] && columns[1]) {
    return {
      source: columns[0],
      target: columns[1],
      ...(columns[2] ? { sourceLang: columns[2] } : {}),
      ...(columns[3] ? { targetLang: columns[3] } : {})
    }
  }
  return null
}

/**
 * 将 JSON 术语对象解析为条目。
 * @param value 未知 JSON 值。
 * @returns 原始术语条目或 null。
 * @author zhenghq
 */
function parseDocumentGlossaryObject(value: unknown): DocumentGlossaryEntry | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const source = typeof record.source === 'string' ? record.source.trim() : ''
  const target = typeof record.target === 'string' ? record.target.trim() : ''
  if (!source || !target) return null
  return {
    source,
    target,
    ...(typeof record.sourceLang === 'string' && record.sourceLang.trim()
      ? { sourceLang: record.sourceLang.trim() }
      : {}),
    ...(typeof record.targetLang === 'string' && record.targetLang.trim()
      ? { targetLang: record.targetLang.trim() }
      : {})
  }
}

export { formatDocumentGlossaryEntries, parseDocumentGlossaryTextarea, parseDocumentGlossaryLine, parseDocumentGlossaryObject }
