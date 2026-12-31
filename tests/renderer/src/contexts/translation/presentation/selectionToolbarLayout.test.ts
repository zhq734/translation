import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { enUSBase } from '../../../../../../src/shared/i18n/catalog.en-US.base'
import { zhCNBase } from '../../../../../../src/shared/i18n/catalog.zh-CN.base'

const html = readFileSync('src/renderer/index.html', 'utf8')
const css = readFileSync('src/renderer/src/style.css', 'utf8')

/** 提取包含指定 ID 的按钮；参数为按钮 ID，返回完整标记。@author zhenghq */
function button(id: string): string {
  const markup = html.match(new RegExp(`<button id="${id}"[^>]*>[\\s\\S]*?</button>`, 'u'))?.[0]
  assert.ok(markup, `缺少按钮 ${id}`)
  return markup
}

/** 提取片段内的按钮顺序；参数为 HTML 片段，返回按钮 ID 列表。@author zhenghq */
function buttonIds(markup: string): string[] {
  return Array.from(markup.matchAll(/<button id="([^"]+)"/gu), ([, id]) => id)
}

/** 验证划词操作顺序和模式移动插槽；无参数、无返回值。@author zhenghq */
test('划词布局：原文标题栏右侧操作组，译文标题栏左侧 API、右侧四个操作', () => {
  const sourceHead = html.match(/<div id="source-section-head"[^>]*>[\s\S]*?<\/div>/u)?.[0] ?? ''
  assert.match(sourceHead, /popup\.translateOriginal/u)
  assert.match(sourceHead, /<div id="selection-source-actions"/u)
  assert.match(html, /<div id="source-section-head"[^>]*>[\s\S]*?id="selection-source-actions"[\s\S]*?<\/div>\s*<div id="ocr-source"/u)
  assert.match(html, /<div id="original"[^>]*><\/div>/u)
  const source = html.match(/<div id="selection-source-actions"[^>]*>\s*<div[^>]*>([\s\S]*?)<\/div>\s*(<button[\s\S]*?<\/button>)\s*<\/div>/u)
  assert.ok(source, '原文工具栏须有左操作组和右收藏按钮')
  assert.deepEqual(buttonIds(source[1]), ['read-original', 'copy-original', 'clear-selection'])
  assert.deepEqual(buttonIds(source[2]), ['favorite-selection'])

  const result = html.match(/<div id="selection-result-head"[^>]*>([\s\S]*?)<div id="selection-result-actions"[^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<div id="result"/u)
  assert.ok(result, '译文标题栏应独立位于译文正文之前')
  assert.match(result[1], /id="result-section-label"[^>]*\bhidden\b/u)
  assert.match(result[1], /id="selection-provider-slot"[^>]*>\s*<div id="popup-provider-bar" class="provider-bar">\s*<select id="translation-provider"/u)
  assert.deepEqual(buttonIds(result[2]), ['speak', 'copy', 'retranslate-selection', 'toggle-translation'])

  const footer = html.slice(html.indexOf('class="footer '), html.indexOf('id="popup-tooltip"'))
  assert.match(footer, /id="footer-provider-slot"[^>]*>\s*<\/div>/u)
  assert.match(footer, /id="footer-actions"[^>]*>\s*<\/div>/u)
  assert.match(footer, /id="status"[^>]*role="status"[^>]*aria-live="polite"/u)
  assert.deepEqual(buttonIds(footer), [])
})

/** 验证全部图标按钮的名称、提示、键盘入口和状态属性；无参数、无返回值。@author zhenghq */
test('划词布局：图标可通过键盘获得本地化提示，播放、收藏与折叠状态可读', () => {
  for (const [id, key] of [
    ['read-original', 'readOriginal'], ['copy-original', 'copyOriginal'],
    ['clear-selection', 'clearSelection'], ['favorite-selection', 'favoriteSelection'],
    ['speak', 'speakUnavailable'], ['copy', 'copy'],
    ['retranslate-selection', 'retranslateSelection'], ['toggle-translation', 'collapseTranslation']
  ]) {
    const markup = button(id)
    assert.match(markup, /\btype="button"/u)
    assert.match(markup, /\bdata-tooltip\b/u)
    assert.match(markup, new RegExp(`aria-label:popup\\.${key}`, 'u'))
    assert.match(markup, /\baria-label="[^"]+"/u)
    assert.doesNotMatch(markup, /\btitle=|tabindex="-1"/u)
    assert.match(markup, /<svg[^>]*aria-hidden="true"[^>]*focusable="false"/u)
    if (id !== 'speak' && id !== 'copy') {
      assert.match(markup.replace(/<svg[\s\S]*?<\/svg>/gu, ''), /^<button[^>]*>\s*<\/button>$/u)
    }
  }
  for (const id of ['read-original', 'favorite-selection', 'speak']) {
    assert.match(button(id), /aria-pressed="false"/u)
  }
  assert.match(button('toggle-translation'), /aria-controls="result"[^>]*aria-expanded="true"/u)
  assert.match(button('speak'), /id="speak-label"/u)
  assert.match(css, /\.result-toolbar \.toolbar-action-label\s*\{\s*display: none;/u)
  assert.match(css, /#read-original\[aria-pressed='true'\] \.source-speech-play-icon\s*\{\s*display: none;/u)
})

/** 验证按钮不参与宽度压缩，且译文隐藏不影响标题栏；无参数、无返回值。@author zhenghq */
test('划词布局：容器可换行、操作组不压缩，折叠只让译文正文退出布局', () => {
  assert.match(css, /#selection-source-actions\s*\{[^}]*margin-inline-start: auto;/u)
  assert.match(css, /\.result-toolbar\s*\{[^}]*margin-inline-start: auto;/u)
  assert.match(css, /\.selection-action-group\s*\{[^}]*flex: 0 0 auto;/u)
  assert.match(css, /\.result-provider-slot\s*\{[^}]*min-width: 0;/u)
  assert.match(css, /\.translation-section-target:has\(> #result\[hidden\]\)\s*\{[^}]*min-height: 0;/u)
})

/** 验证新增名称、反向状态及失败提示完整翻译；无参数、无返回值。@author zhenghq */
test('划词布局：新增 i18n 词条在中英文均完整', () => {
  const catalogs: ReadonlyArray<Readonly<Record<string, string>>> = [zhCNBase, enUSBase]
  const expected = [
    ['copyOriginal', '复制原文', 'Copy source text'],
    ['clearSelection', '清空当前翻译', 'Clear current translation'],
    ['favoriteSelection', '收藏当前翻译', 'Star current translation'],
    ['unfavoriteSelection', '取消收藏', 'Unstar current translation'],
    ['retranslateSelection', '重新翻译', 'Retranslate'],
    ['collapseTranslation', '收起译文', 'Collapse translation'],
    ['expandTranslation', '展开译文', 'Expand translation'],
    ['favoriteFailed', '收藏操作失败', 'Failed to update favorite'],
    ['selectionCleared', '已清空', 'Cleared'],
    ['clearSelectionFailed', '清空请求失败', 'Failed to clear translation']
  ]
  for (const [key, zh, en] of expected) {
    assert.deepEqual(catalogs.map((catalog) => catalog[`popup.${key}`]), [zh, en], key)
  }
})
