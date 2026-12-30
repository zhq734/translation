import { readPopupSource } from '../../../../../helpers/popupSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { bindPopupTooltips } from '../../../../../../src/renderer/src/contexts/translation/presentation/popupTooltip'

/** 提供带属性和边界的事件节点；参数由测试赋值，无返回值。@author zhenghq */
class Control extends EventTarget {
  attributes = new Map<string, string>()
  hidden = false
  disabled = false
  clientWidth = 100
  scrollWidth = 100
  textContent = ''
  id = 'popup-tooltip'
  style = { left: '', top: '' }
  box = { left: 280, right: 312, top: 40, bottom: 72, width: 32, height: 32 }
  /** 读取属性；参数为名称，返回值或 null。@author zhenghq */
  getAttribute(name: string): string | null { return this.attributes.get(name) ?? null }
  /** 写入属性；参数为名称和值，无返回值。@author zhenghq */
  setAttribute(name: string, value: string): void { this.attributes.set(name, value) }
  /** 删除属性；参数为名称，无返回值。@author zhenghq */
  removeAttribute(name: string): void { this.attributes.delete(name) }
  /** 返回测试边界；无参数，返回矩形。@author zhenghq */
  getBoundingClientRect() { return this.box }
}

/** 创建隔离 Tooltip 夹具；无参数，返回控件、文档和绑定器。@author zhenghq */
function fixture() {
  const button = new Control(), status = new Control(), tooltip = new Control()
  const document = new EventTarget(), window = Object.assign(new EventTarget(), { innerWidth: 320, innerHeight: 240 })
  tooltip.box = { left: 0, right: 120, top: 0, bottom: 28, width: 120, height: 28 }
  button.setAttribute('aria-label', '手动翻译')
  status.setAttribute('data-tooltip', 'overflow-text')
  status.box = { left: 12, right: 308, top: 204, bottom: 224, width: 296, height: 20 }
  const root = { ownerDocument: Object.assign(document, { defaultView: window }), querySelectorAll: () => [button, status] }
  const binding = bindPopupTooltips(root as unknown as HTMLElement, tooltip as unknown as HTMLElement)
  return { button, status, tooltip, document, window, binding }
}

/** 验证鼠标和键盘提示使用实时名称、屏内定位并恢复原描述；无参数、无返回值。@author zhenghq */
test('弹窗 Tooltip：悬浮及聚焦展示自定义提示，离开后清理且保留既有描述', () => {
  const { button, tooltip, binding } = fixture()
  button.setAttribute('aria-describedby', 'existing-description')
  button.dispatchEvent(new Event('pointerenter'))
  assert.equal(tooltip.hidden, false)
  assert.equal(tooltip.textContent, '手动翻译')
  assert.equal(button.getAttribute('aria-describedby'), 'existing-description popup-tooltip')
  assert.equal(tooltip.style.left, '192px')
  assert.equal(tooltip.style.top, '78px')
  button.dispatchEvent(new Event('pointerleave'))
  assert.equal(tooltip.hidden, true)
  assert.equal(button.getAttribute('aria-describedby'), 'existing-description')
  button.setAttribute('aria-label', '返回划词翻译')
  button.dispatchEvent(new Event('focus'))
  assert.equal(tooltip.textContent, '返回划词翻译')
  button.dispatchEvent(new Event('blur'))
  assert.equal(tooltip.hidden, true)
  binding.destroy()
})

/** 验证关闭与释放路径不残留浮层、不拦截按钮功能；无参数、无返回值。@author zhenghq */
test('弹窗 Tooltip：点击、Escape、窗口失焦及缩放时隐藏，解绑后不再显示', () => {
  const { button, tooltip, document, window, binding } = fixture()
  for (const [target, type] of [[button, 'click'], [window, 'blur'], [window, 'resize'], [document, 'scroll'], [document, 'keydown']] as const) {
    button.dispatchEvent(new Event('focus'))
    const event = new Event(type, { cancelable: true })
    if (type === 'keydown') Object.defineProperty(event, 'key', { value: 'Escape' })
    target.dispatchEvent(event)
    assert.equal(tooltip.hidden, true, type)
    assert.equal(event.defaultPrevented, false, '不得拦截原按钮、菜单或窗口快捷键')
    assert.equal(button.getAttribute('aria-describedby'), null)
  }
  button.disabled = true
  button.dispatchEvent(new Event('pointerenter'))
  assert.equal(tooltip.hidden, true)
  button.disabled = false
  binding.destroy()
  button.dispatchEvent(new Event('pointerenter'))
  assert.equal(tooltip.hidden, true)
})

/** 验证顶部按钮不用原生 title，浮层复用全局主题；无参数、无返回值。@author zhenghq */
test('弹窗 Tooltip：状态文本仅在截断时展示完整实时内容，并在底栏上方定位', () => {
  const { status, tooltip, binding } = fixture()
  status.textContent = '简短状态'
  status.dispatchEvent(new Event('pointerenter'))
  assert.equal(tooltip.hidden, true)
  status.scrollWidth = 280
  status.textContent = 'Edge 在线语音暂不可用：Edge 语音服务连接失败，已切换到系统语音'
  status.dispatchEvent(new Event('pointerenter'))
  assert.equal(tooltip.hidden, false)
  assert.equal(tooltip.textContent, status.textContent)
  assert.equal(tooltip.style.top, '170px')
  status.dispatchEvent(new Event('pointerleave'))
  assert.equal(tooltip.hidden, true)
  status.textContent = '新的完整状态'
  status.dispatchEvent(new Event('focus'))
  assert.equal(tooltip.textContent, '新的完整状态')
  binding.destroy()
})

/** 验证顶部按钮不用原生 title，浮层复用全局主题；无参数、无返回值。@author zhenghq */
test('弹窗 Tooltip：所有顶部操作使用自定义提示并保留无障碍名称', () => {
  const html = readFileSync('src/renderer/index.html', 'utf8')
  for (const id of ['pin', 'manual-mode', 'open-history', 'popup-menu-toggle', 'open-web-reader', 'open-document-translation', 'open-settings', 'close']) {
    const tag = html.match(new RegExp(`<button id="${id}"[^>]*>`, 'u'))?.[0] ?? ''
    assert.match(tag, /data-tooltip/u)
    assert.match(tag, /aria-label=/u)
    assert.doesNotMatch(tag, /\btitle=|title:/u)
  }
  assert.match(html, /id="popup-tooltip"[^>]*role="tooltip"[^>]*hidden/u)
  const css = readFileSync('src/renderer/src/style.css', 'utf8')
  const rule = css.match(/\.popup-tooltip\s*\{[^}]*\}/u)?.[0] ?? ''
  assert.match(rule, /pointer-events: none/u)
  assert.match(rule, /background: var\(--overlay-bg\)/u)
  assert.doesNotMatch(rule, /#[0-9a-f]{3,8}\b|rgba?\(/iu)
  const renderer = readPopupSource()
  assert.doesNotMatch(renderer, /(?:manualModeBtn|pinBtn|documentTranslationBtn)\.title\s*=/u, '动态状态刷新不得恢复原生 title')
})
