import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readAttributeI18nKey, tForTest } from '../../../../../helpers/i18n.ts'

const selectionHtml = readFileSync('src/renderer/selection.html', 'utf8')

type Div = { tag: string; parent: Div | undefined; content: string }

/**
 * 提取截图页面 div 的嵌套关系和内容，用于区分同级与内嵌元素。
 * @param html 截图页面 HTML 源码。
 * @returns 按开始标签顺序排列的 div。
 * @author zhenghq
 */
function readDivs(html: string): Div[] {
  const divs: Div[] = []
  const open: { div: Div; contentStart: number }[] = []
  for (const { 0: tag, index } of html.matchAll(/<div\b[^>]*>|<\/div>/gu)) {
    if (tag === '</div>') {
      const entry = open.pop()
      assert.ok(entry, 'div 缺少开始标签')
      entry.div.content = html.slice(entry.contentStart, index)
    } else {
      const div = { tag, parent: open[open.length - 1]?.div, content: '' }
      divs.push(div)
      open.push({ div, contentStart: index + tag.length })
    }
  }
  assert.equal(open.length, 0, 'div 缺少结束标签')
  return divs
}

const divs = readDivs(selectionHtml)

/**
 * 按开始标签上的指定属性定位唯一的 div。
 * @param attribute 属性名。
 * @param value 属性值。
 * @returns 匹配的 div。
 * @author zhenghq
 */
function divBy(attribute: string, value: string): Div {
  const matches = divs.filter(({ tag }) => tag.includes(` ${attribute}="${value}"`))
  assert.equal(matches.length, 1, `应有且仅有一个 div 的 ${attribute} 为 ${value}`)
  return matches[0]
}

/**
 * 校验标注岛、截图动作岛与独立样式栏的层级，并保留各组控件。
 * @returns 无返回值。
 * @author zhenghq
 */
test('截图工具栏分成标注岛和动作岛，样式栏独立于两个岛', () => {
  const toolbar = divBy('id', 'ocr-toolbar')
  assert.doesNotMatch(toolbar.tag, /\bflat-overlay\b/u)
  const drawing = divBy('class', 'ocr-toolbar-island ocr-toolbar-drawing')
  const actions = divBy('class', 'ocr-toolbar-island ocr-toolbar-actions')
  const tools = divBy('data-group', 'annotation-tools')
  const history = divBy('data-group', 'annotation-history')
  const screenshotActions = divBy('data-group', 'screenshot-actions')
  const style = divBy('data-group', 'annotation-style')

  assert.equal(drawing.parent, toolbar)
  assert.equal(actions.parent, toolbar)
  assert.equal(tools.parent, drawing)
  assert.equal(history.parent, drawing)
  assert.equal(screenshotActions.parent, actions)
  assert.equal(style.parent, toolbar)
  assert.match(drawing.content, /<button\b[^>]*\bid="ocr-reselect"/u)
  assert.equal([...tools.content.matchAll(/\bdata-annotation-tool="[^"]+"/gu)].length, 9)
  for (const id of ['ocr-undo', 'ocr-redo', 'ocr-clear-annotations']) {
    assert.ok(history.content.includes(` id="${id}"`), `历史分组缺少 ${id}`)
  }
  for (const group of [tools, history, screenshotActions, style]) {
    assert.match(group.tag, /\bclass="ocr-toolbar-group"/u)
  }
})

/**
 * 校验尺寸提示与截图选区同级，初始为空且对辅助技术隐藏。
 * @returns 无返回值。
 * @author zhenghq
 */
test('尺寸提示是选区的独立同级节点', () => {
  const selection = divBy('id', 'ocr-selection-box')
  const badge = divBy('id', 'ocr-selection-size')
  assert.equal(badge.parent, selection.parent)
  assert.match(badge.tag, /\bclass="ocr-selection-size"/u)
  assert.match(badge.tag, /\baria-hidden="true"/u)
  assert.match(badge.tag, /\shidden(?=[\s>])/u)
  assert.equal(badge.content.trim(), '')
})

/**
 * 校验工具栏 SVG 使用一致的尺寸、描边和无障碍属性。
 * @returns 无返回值。
 * @author zhenghq
 */
test('工具栏图标统一使用 20px 线性 SVG', () => {
  const icons = divBy('id', 'ocr-toolbar').content.match(/<svg\b[^>]*>/gu) ?? []
  assert.ok(icons.length > 0, '工具栏缺少 SVG 图标')
  for (const icon of icons) {
    for (const attribute of [
      'width="20"', 'height="20"', 'viewBox="0 0 20 20"', 'fill="none"',
      'stroke="currentColor"', 'stroke-width="1.6"', 'stroke-linecap="round"',
      'stroke-linejoin="round"', 'aria-hidden="true"'
    ]) {
      assert.ok(icon.includes(` ${attribute}`), `图标缺少 ${attribute}：${icon}`)
    }
  }
})

/**
 * 校验复制主按钮使用勾选图标，同时保留复制提示和无障碍名称。
 * @returns 无返回值。
 * @author zhenghq
 */
test('复制按钮是主操作并以勾选图标呈现', () => {
  const actions = divBy('data-group', 'screenshot-actions')
  const button = actions.content.match(/(<button\b[^>]*\bid="ocr-copy-image"[^>]*>)([\s\S]*?)<\/button>/u)
  assert.ok(button, '截图操作分组缺少复制按钮')
  const [, tag, icon] = button
  assert.match(tag, /\bclass="ocr-toolbar-primary"/u)
  for (const attribute of ['title', 'aria-label']) {
    assert.equal(readAttributeI18nKey(tag, attribute), 'selection.copyImage')
    assert.ok(tag.includes(` ${attribute}="${tForTest('en-US', 'selection.copyImage')}"`))
  }
  assert.match(icon, /^\s*<svg\b[^>]*>\s*<path d="M4 10l4 4 8-8"><\/path>\s*<\/svg>\s*$/u)
})

/** 验证色板独占下方一行，不挤进颜色、粗细及圆角控件之间；无参数，无返回值。@author zhenghq */
test('颜色面板与紧凑样式控件行同级，并声明展开状态', () => {
  const style = divBy('data-group', 'annotation-style')
  const controls = divBy('class', 'ocr-style-panel')
  const palette = divBy('id', 'ocr-color-panel')
  assert.equal(controls.parent, style)
  assert.equal(palette.parent, style)
  assert.ok(controls.content.includes('id="ocr-corner-radius"'))
  assert.ok(controls.content.includes('id="ocr-stroke-width"'))
  const toggle = controls.content.match(/<button\b[^>]*id="ocr-color-toggle"[^>]*>/u)?.[0] ?? ''
  assert.match(toggle, /aria-expanded="false"/u)
  assert.match(toggle, /aria-controls="ocr-color-panel"/u)
})
