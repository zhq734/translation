import type { Translator } from '../../../../../shared/i18n/index'
import { langLabel } from '../../../../../shared/contexts/core/domain/langs'
import { filterTranslationHistory } from '../../../../../shared/contexts/translation/domain/translationHistory'
import type { TranslationHistoryEntry } from '../../../../../shared/types'

const iconPaths = {
  chevron: 'm6 9 6 6 6-6',
  star: 'm12 3 2.8 5.7 6.3.9-4.6 4.4 1.1 6.2-5.6-3-5.6 3 1.1-6.2-4.6-4.4 6.3-.9z'
}

/** 创建历史列表装饰图标；参数为图标名称，返回不参与无障碍命名的 SVG。@author zhenghq */
function createHistoryIcon(name: keyof typeof iconPaths): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('class', 'history-icon')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', iconPaths[name])
  svg.append(path)
  return svg
}

/** 获取本地化来源名；参数为记录与翻译器，返回划词、手动或 OCR 的显示名称。@author zhenghq */
function historyOrigin(entry: TranslationHistoryEntry, translator: Translator): string {
  return translator.t(entry.origin === 'ocr' ? 'popup.historyOriginOcr'
    : entry.origin === 'manual' ? 'popup.historyOriginManual' : 'popup.historyOriginSelection')
}

/** 生成语种方向；参数为记录与翻译器，返回本地化的源语言和目标语言。@author zhenghq */
function historyDirection(entry: TranslationHistoryEntry, translator: Translator): string {
  return `${langLabel(entry.sourceLang, translator)} → ${langLabel(entry.targetLang, translator)}`
}

/** 搜索当前分类；参数为分类记录、搜索词和翻译器，返回按原顺序保留的匹配项。@author zhenghq */
export function searchPopupHistory(entries: TranslationHistoryEntry[], query: string, translator: Translator): TranslationHistoryEntry[] {
  const keyword = query.trim().toLocaleLowerCase()
  if (!keyword) return entries
  const matches = new Set(filterTranslationHistory(entries, keyword))
  return entries.filter((entry) => matches.has(entry)
    || historyOrigin(entry, translator).toLocaleLowerCase().includes(keyword)
    || historyDirection(entry, translator).toLocaleLowerCase().includes(keyword))
}

/** 创建文本元素；参数为标签、类名和文本，返回填充纯文本的节点。@author zhenghq */
function historyText<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text: string): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag)
  element.className = className
  element.textContent = text
  return element
}

/** 创建委托操作的按钮；参数为记录 ID、动作、类名和可见文本，返回按钮。@author zhenghq */
function historyButton(id: string, action: string, className: string, text = ''): HTMLButtonElement {
  const button = historyText('button', className, text)
  button.type = 'button'
  button.dataset.action = action
  button.dataset.historyId = id
  return button
}

/** 创建可展开详情；参数为记录、面板 ID、展开状态和翻译器，返回详情节点。@author zhenghq */
function createHistoryDetails(entry: TranslationHistoryEntry, id: string, open: boolean, translator: Translator): HTMLElement {
  const details = document.createElement('div')
  details.className = 'history-details'
  details.id = id
  details.hidden = !open
  if (!open) return details
  const source = document.createElement('div')
  source.append(
    historyText('h4', 'history-detail-label', `${translator.t('popup.translateOriginal')} · ${historyDirection(entry, translator)} · ${historyOrigin(entry, translator)}`),
    historyText('p', 'history-detail-text', entry.sourceText)
  )
  const translation = document.createElement('div')
  translation.append(
    historyText('h4', 'history-detail-label', translator.t('popup.translationResult')),
    historyText('p', 'history-detail-text', entry.translatedText)
  )
  const actions = document.createElement('div')
  actions.className = 'history-actions'
  actions.append(
    historyButton(entry.id, 'copy', 'history-action history-copy', translator.t('popup.copyTranslation')),
    historyButton(entry.id, 'retranslate', 'history-action', translator.t('popup.historyRetranslate')),
    historyButton(entry.id, 'delete', 'history-action history-delete', translator.t('popup.historyDelete'))
  )
  details.append(source, translation, actions)
  return details
}

/** 创建历史摘要行；参数为记录、序号、选中 ID、时间格式器和翻译器，返回列表项。@author zhenghq */
function createHistoryItem(
  entry: TranslationHistoryEntry,
  index: number,
  expandedId: string | null,
  timeFormat: Intl.DateTimeFormat,
  translator: Translator
): HTMLElement {
  const item = document.createElement('article')
  item.className = 'history-item'
  item.setAttribute('role', 'listitem')
  item.dataset.historyId = entry.id
  const detailsId = `history-details-${index}`
  const open = expandedId === entry.id
  const summary = historyButton(entry.id, 'expand', 'history-summary')
  summary.setAttribute('aria-expanded', String(open))
  summary.setAttribute('aria-controls', detailsId)
  const preview = document.createElement('span')
  preview.className = 'history-preview'
  preview.append(
    historyText('span', 'history-translation', entry.translatedText),
    historyText('span', 'history-source', entry.sourceText)
  )
  const meta = document.createElement('span')
  meta.className = 'history-meta'
  const time = historyText('time', 'history-time', timeFormat.format(entry.createdAt))
  time.dateTime = new Date(entry.createdAt).toISOString()
  meta.append(historyText('span', 'history-origin', historyOrigin(entry, translator)), time, createHistoryIcon('chevron'))
  summary.append(preview, meta)

  const favorite = historyButton(entry.id, 'favorite', 'history-icon-button history-favorite')
  favorite.setAttribute('aria-pressed', String(entry.favorite))
  favorite.setAttribute('aria-label', translator.t('popup.historyFavorite'))
  favorite.title = translator.t(entry.favorite ? 'popup.historyUnfavorite' : 'popup.historyFavorite')
  favorite.append(createHistoryIcon('star'))
  item.append(summary, favorite, createHistoryDetails(entry, detailsId, open, translator))
  return item
}

/** 按本地日期生成分组；参数为可见记录、展开 ID 和翻译器，返回供列表挂载的片段。@author zhenghq */
export function createPopupHistoryRows(entries: TranslationHistoryEntry[], expandedId: string | null, translator: Translator): DocumentFragment {
  const fragment = document.createDocumentFragment()
  const timeFormat = new Intl.DateTimeFormat(translator.locale, { hour: '2-digit', minute: '2-digit' })
  const dateFormat = new Intl.DateTimeFormat(translator.locale, { year: 'numeric', month: 'short', day: 'numeric' })
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  const todayKey = today.toDateString()
  const yesterdayKey = yesterday.toDateString()
  const groups = new Map<string, HTMLElement>()
  entries.forEach((entry, index) => {
    const key = new Date(entry.createdAt).toDateString()
    let group = groups.get(key)
    if (!group) {
      group = document.createElement('section')
      group.className = 'history-day'
      group.setAttribute('role', 'group')
      const heading = historyText('h3', 'history-day-label', key === todayKey ? translator.t('popup.historyToday')
        : key === yesterdayKey ? translator.t('popup.historyYesterday') : dateFormat.format(entry.createdAt))
      heading.id = `history-day-${index}`
      group.setAttribute('aria-labelledby', heading.id)
      group.append(heading)
      fragment.append(group)
      groups.set(key, group)
    }
    group.append(createHistoryItem(entry, index, expandedId, timeFormat, translator))
  })
  return fragment
}
