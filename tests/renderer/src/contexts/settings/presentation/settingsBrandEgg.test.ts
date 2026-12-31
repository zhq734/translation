import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { setupSettingsBrandEgg } from '../../../../../../src/renderer/src/contexts/settings/presentation/settingsBrandEgg'

class MotionPreference extends EventTarget {
  matches = false

  /** 切换减少动态偏好；参数为新偏好，无返回值。@author zhenghq */
  setReduced(matches: boolean): void {
    this.matches = matches
    this.dispatchEvent(new Event('change'))
  }
}

class BrandWindow extends EventTarget {
  private clock = 0
  private nextTimer = 0
  private timers = new Map<number, { at: number; run: () => void }>()
  motion = new MotionPreference()
  performance = {
    /** 读取模拟单调时钟；无参数，返回当前毫秒数。@author zhenghq */
    now: () => this.clock
  }

  /** 提供可切换的媒体查询；参数为查询字符串，返回模拟偏好。@author zhenghq */
  matchMedia(query: string): MotionPreference {
    assert.equal(query, '(prefers-reduced-motion: reduce)')
    return this.motion
  }

  /** 安排模拟计时器；参数为回调与等待时长，返回计时器编号。@author zhenghq */
  setTimeout(run: () => void, delay: number): number {
    const timer = ++this.nextTimer
    this.timers.set(timer, { at: this.clock + delay, run })
    return timer
  }

  /** 取消模拟计时器；参数为计时器编号，无返回值。@author zhenghq */
  clearTimeout(timer: number): void { this.timers.delete(timer) }

  /** 按到期顺序运行计时器；参数为前进毫秒数，无返回值。@author zhenghq */
  advance(duration: number): void {
    const next = this.clock + duration
    for (;;) {
      const entry = [...this.timers].sort((a, b) => a[1].at - b[1].at)[0]
      if (!entry || entry[1].at > next) break
      this.timers.delete(entry[0])
      this.clock = entry[1].at
      entry[1].run()
    }
    this.clock = next
  }

  /** 获取尚未运行的计时器数量；无参数，返回计数。@author zhenghq */
  get pending(): number { return this.timers.size }
}

class BrandElement extends EventTarget {
  attributes = new Map<string, string>()
  childNodes: BrandElement[] = []
  dataset: Record<string, string> = {}
  properties = new Map<string, string>()
  offsetWidth = 12
  style = {
    /** 保存行内样式；参数为属性名和值，无返回值。@author zhenghq */
    setProperty: (name: string, value: string) => { this.properties.set(name, value) },
    /** 移除行内样式；参数为属性名，无返回值。@author zhenghq */
    removeProperty: (name: string) => { this.properties.delete(name) }
  }

  /** 创建可派发事件的节点；参数为文档、标签和文本。@author zhenghq */
  constructor(readonly ownerDocument: BrandDocument, readonly tag: string, private text = '') { super() }

  /** 读取文本及所有后代文本；无参数，返回文本。@author zhenghq */
  get textContent(): string { return this.text + this.childNodes.map((node) => node.textContent).join('') }

  /** 设置原生文字；参数为字面内容，无返回值。@author zhenghq */
  set textContent(value: string) { this.text = value }

  /** 保存节点属性；参数为属性名和值，无返回值。@author zhenghq */
  setAttribute(name: string, value: string): void { this.attributes.set(name, value) }

  /** 追加模拟节点；参数为子节点列表，无返回值。@author zhenghq */
  append(...nodes: BrandElement[]): void { this.childNodes.push(...nodes) }

  /** 替换模拟子节点；参数为子节点列表，无返回值。@author zhenghq */
  replaceChildren(...nodes: BrandElement[]): void { this.childNodes = nodes }
}

class BrandDocument extends EventTarget {
  defaultView = new BrandWindow()
  hidden = false
  focused = true

  /** 查询窗口焦点；无参数，返回是否聚焦。@author zhenghq */
  hasFocus(): boolean { return this.focused }

  /** 创建普通节点；参数为标签，返回模拟节点。@author zhenghq */
  createElement(tag: string): BrandElement { return new BrandElement(this, tag) }

  /** 创建 SVG 节点并检查命名空间；参数为命名空间和标签，返回模拟节点。@author zhenghq */
  createElementNS(namespace: string, tag: string): BrandElement {
    assert.equal(namespace, 'http://www.w3.org/2000/svg')
    return this.createElement(tag)
  }
}

/** 建立独立按钮和可控事件时钟；参数为初始减少动态偏好，返回按钮、宿主及操作入口。@author zhenghq */
function fixture(reducedMotion = false) {
  const document = new BrandDocument()
  document.defaultView.motion.matches = reducedMotion
  const mark = document.createElement('button')
  mark.append(new BrandElement(document, '#text', '译'))
  const button = mark as unknown as HTMLButtonElement
  setupSettingsBrandEgg(button)
  return {
    document, mark, window: document.defaultView, button,
    /** 模拟文档捕获及目标点击；参数为节点和指针类型，返回点击事件。@author zhenghq */
    click: (target = mark, pointerType = 'mouse') => {
      const event = Object.assign(new Event('click', { bubbles: true, cancelable: true }), {
        pointerType,
        /** 返回模拟传播路径；无参数，返回目标、文档和窗口。@author zhenghq */
        composedPath: () => [target, document, document.defaultView]
      })
      document.dispatchEvent(event)
      target.dispatchEvent(event)
      return event
    },
    /** 模拟指针进出按钮；参数为事件类型与指针类型，无返回值。@author zhenghq */
    pointer: (type: 'pointerenter' | 'pointerleave', pointerType = 'mouse') => {
      mark.dispatchEvent(Object.assign(new Event(type), { pointerType }))
    },
    /** 查询当前视觉状态；无参数，返回状态名或未定义。@author zhenghq */
    effect: () => mark.dataset.brandEggEffect,
    /** 读取当前阶段与 CSS 共享的时长；无参数，返回毫秒。@author zhenghq */
    duration: () => Number.parseInt(mark.properties.get('--settings-brand-egg-duration') ?? '')
  }
}

test('完整徽标保留原始文字，七块装饰碎片使用同一原生字形', () => {
  const { mark, button } = fixture()
  setupSettingsBrandEgg(button)
  assert.equal(mark.childNodes[0].textContent, '译')
  assert.equal(mark.childNodes.length, 2)
  const [surface, svg] = mark.childNodes
  assert.equal(surface.attributes.get('class'), 'settings-brand-egg-surface')
  const [glyph] = surface.childNodes
  assert.equal(glyph.attributes.get('class'), 'settings-brand-egg-glyph')
  assert.equal(glyph.textContent, '译')
  assert.equal(glyph.attributes.has('aria-hidden'), false)
  assert.equal(svg.tag, 'span')
  assert.equal(svg.attributes.get('aria-hidden'), 'true')
  assert.deepEqual(svg.childNodes.map((group) => group.tag), ['span', 'span'])
  assert.deepEqual(svg.childNodes.map((group) => group.dataset.side), ['left', 'right'])
  assert.deepEqual(svg.childNodes.map((group) => group.childNodes.length), [2, 5])
  const paths = svg.childNodes.flatMap((group) => group.childNodes)
  const shapes = paths.map((path) => {
    assert.equal(path.tag, 'span')
    assert.equal(path.textContent, '译')
    const geometry = path.properties.get('--glyph-clip') ?? ''
    assert.match(geometry, /^inset\(/u)
    return geometry
  })
  assert.equal(new Set(shapes).size, 7)
  const lags = paths.map((path) => Number.parseInt(path.properties.get('--brand-egg-stroke-lag') ?? ''))
  assert.equal(new Set(lags).size, 7)
  assert.ok(Math.max(...lags) - Math.min(...lags) >= 100, '回收应可看出先后')
})

test('前两下轻压，650 毫秒内第三下重组，播放期间额外激活不叠加', () => {
  const { click, effect, window, mark } = fixture()
  click()
  assert.equal(effect(), 'press')
  window.advance(300)
  assert.equal(effect(), undefined)
  click()
  assert.equal(effect(), 'press')
  window.advance(350)
  click()
  assert.equal(effect(), 'burst')
  const duration = Number.parseInt(mark.properties.get('--settings-brand-egg-duration') ?? '')
  assert.ok(duration >= 1650 && duration <= 1850, '碎字应留出足够时间散开、停留及回拢')
  window.advance(1050)
  assert.equal(effect(), 'burst')
  window.advance(duration - 1051)
  click()
  click()
  assert.equal(effect(), 'burst')
  assert.equal(window.pending, 1)
  window.advance(1)
  assert.equal(effect(), undefined)
  click()
  assert.equal(effect(), 'press')
})

test('超出三击总时长、离开命中区或点击别处不会触发重组，标题栏双击不被误触', () => {
  const { click, effect, window, mark, pointer, document } = fixture()
  pointer('pointerenter')
  click()
  window.advance(300)
  click()
  window.advance(351)
  click()
  assert.equal(effect(), 'press')
  pointer('pointerleave')
  assert.equal(effect(), undefined)
  click()
  document.dispatchEvent(new Event('click'))
  window.dispatchEvent(new Event('click'))
  window.dispatchEvent(new Event('keydown'))
  click()
  assert.equal(effect(), 'press')
  const doubleClick = new Event('dblclick', { bubbles: true, cancelable: true })
  mark.dispatchEvent(doubleClick)
  assert.equal(doubleClick.cancelBubble, true)
  assert.equal(doubleClick.defaultPrevented, false)
})

test('触屏连击只计算连续点击品牌；按钮外的触屏点击重置序列但照常生效', () => {
  const { click, effect, window, mark, pointer, document } = fixture()
  const other = document.createElement('button')
  for (const target of [mark, mark, other, mark]) {
    pointer('pointerleave', 'touch')
    const event = click(target, 'touch')
    assert.equal(event.defaultPrevented, false)
    assert.equal(effect(), 'press')
    window.advance(100)
  }
  click(mark, 'touch')
  pointer('pointerleave', 'touch')
  assert.equal(effect(), 'press')
  window.advance(100)
  click(mark, 'touch')
  assert.equal(effect(), 'burst')
})

test('主键按下不夺取正在编辑的设置焦点，仍可正常激活品牌按钮', () => {
  const { mark, click, effect } = fixture()
  const primary = Object.assign(new Event('mousedown', { cancelable: true }), { button: 0 })
  const secondary = Object.assign(new Event('mousedown', { cancelable: true }), { button: 2 })
  mark.dispatchEvent(primary)
  mark.dispatchEvent(secondary)
  assert.equal(primary.defaultPrevented, true)
  assert.equal(secondary.defaultPrevented, false)
  click()
  assert.equal(effect(), 'press')
})

test('鼠标悬停满 1500ms 后才起跳，连续两轮均先三跳再炸裂，移开立即复位', () => {
  const { pointer, effect, window, duration, mark } = fixture()
  pointer('pointerenter', 'touch')
  window.advance(1500)
  assert.equal(effect(), undefined)
  pointer('pointerenter')
  window.advance(1499)
  assert.equal(effect(), undefined)
  pointer('pointerleave')
  window.advance(1)
  assert.equal(effect(), undefined)
  pointer('pointerenter')
  window.advance(1499)
  assert.equal(effect(), undefined)
  window.advance(1)
  for (let round = 0; round < 2; round++) {
    assert.equal(effect(), 'bounce')
    const bouncing = duration()
    assert.ok(bouncing >= 1400 && bouncing <= 1800)
    assert.equal(window.pending, 1, '每阶段只安排一次切换')
    window.advance(bouncing - 1)
    assert.equal(effect(), 'bounce')
    window.advance(1)
    assert.equal(effect(), 'burst')
    assert.equal(mark.dataset.brandEggSource, 'auto')
    const bursting = duration()
    assert.ok(bursting >= 1450 && bursting <= 1850)
    assert.equal(window.pending, 1)
    window.advance(bursting - 1)
    assert.equal(effect(), 'burst')
    window.advance(1)
  }
  assert.equal(effect(), 'bounce')
  pointer('pointerleave')
  assert.equal(effect(), undefined)
  assert.equal(window.pending, 0)
})

test('三击可抢占等待、三跳和自动炸裂，手动炸裂不会叠加，悬停时完成后再起跳', () => {
  for (const stage of [undefined, 'bounce', 'burst']) {
    const { pointer, effect, click, window, duration, mark } = fixture()
    pointer('pointerenter')
    window.advance(stage ? 1500 : 600)
    if (stage === 'burst') window.advance(duration())
    assert.equal(effect(), stage)

    click()
    assert.equal(effect(), 'press')
    window.advance(100)
    click()
    assert.equal(effect(), 'press')
    window.advance(100)
    click()
    assert.equal(effect(), 'burst')
    assert.equal(mark.dataset.brandEggSource, 'manual')
    const bursting = duration()
    window.advance(bursting - 1)
    click()
    click()
    click()
    assert.equal(effect(), 'burst', '达到悬停门槛不能打断碎字')
    assert.equal(window.pending, 1)
    window.advance(1)
    assert.equal(effect(), 'bounce')
    click()
    assert.equal(effect(), 'press', '被忽略的手动点击不得累计到下一次序列')
  }
})

test('悬停到期不打断第二击轻压，轻压播完可起跳，第三击仍触发重组', () => {
  const { pointer, click, effect, window, duration } = fixture()
  pointer('pointerenter')
  window.advance(1200)
  click()
  window.advance(299)
  click()
  const pressDuration = duration()
  window.advance(1)
  assert.equal(effect(), 'press')
  window.advance(pressDuration - 2)
  assert.equal(effect(), 'press')
  window.advance(1)
  assert.equal(effect(), 'bounce')
  window.advance(201 - pressDuration)
  click()
  assert.equal(effect(), 'burst')
  window.advance(2500)
  assert.equal(effect(), 'bounce')
})

test('轻压或碎字期间移开、失焦后不再恢复悬停，移开不截断碎字', () => {
  for (const end of ['burst-leave', 'leave', 'blur']) {
    const { pointer, click, effect, window } = fixture()
    pointer('pointerenter')
    window.advance(1200)
    click()
    window.advance(299)
    click()
    window.advance(1)
    if (end === 'burst-leave') click()
    if (end !== 'blur') pointer('pointerleave')
    else window.dispatchEvent(new Event('blur'))
    assert.equal(effect(), end === 'burst-leave' ? 'burst' : undefined)
    window.advance(2500)
    assert.equal(effect(), undefined)
    assert.equal(window.pending, 0)
  }
})

test('手动炸裂期间离开再移入，需要在新位置停满 1500ms 才继续自动循环', () => {
  const { pointer, click, effect, window, duration } = fixture()
  pointer('pointerenter')
  window.advance(1500)
  click()
  click()
  click()
  assert.equal(effect(), 'burst')
  const bursting = duration()
  pointer('pointerleave')
  window.advance(bursting - 300)
  pointer('pointerenter')
  assert.equal(effect(), 'burst')
  window.advance(300)
  assert.equal(effect(), undefined)
  window.advance(1199)
  assert.equal(effect(), undefined)
  window.advance(1)
  assert.equal(effect(), 'bounce')
})

test('指针离开、窗口隐藏、失焦或离页均取消自动炸裂和后续循环', () => {
  for (const end of ['pointerleave', 'visibilitychange', 'blur', 'pagehide']) {
    const { pointer, document, window, effect, duration, mark } = fixture()
    pointer('pointerenter')
    window.advance(1500)
    window.advance(duration())
    assert.equal(effect(), 'burst')
    if (end === 'visibilitychange') {
      document.hidden = true
      document.dispatchEvent(new Event(end))
      document.hidden = false
      document.dispatchEvent(new Event(end))
    } else if (end === 'pointerleave') pointer(end)
    else {
      if (end === 'blur') document.focused = false
      window.dispatchEvent(new Event(end))
    }
    assert.equal(effect(), undefined, end)
    assert.equal(mark.dataset.brandEggSource, undefined, end)
    assert.equal(window.pending, 0, end)
    window.advance(5000)
    assert.equal(effect(), undefined, end)
    if (end === 'blur') {
      pointer('pointerenter')
      assert.equal(window.pending, 0, '未聚焦窗口不得后台启动循环')
      document.focused = true
    }
    if (end !== 'pagehide') {
      pointer('pointerenter')
      window.advance(1499)
      assert.equal(effect(), undefined, end)
      window.advance(1)
      assert.equal(effect(), 'bounce', end)
    }
  }
})

test('隐藏、失焦、离页清除计时器和点击序列；终止卸载后移除监听', () => {
  const { pointer, effect, click, document, window } = fixture()
  for (const event of ['blur', 'visibilitychange', 'pagehide']) {
    pointer('pointerenter')
    click()
    click()
    assert.equal(effect(), 'press')
    if (event === 'visibilitychange') {
      document.hidden = true
      document.dispatchEvent(new Event(event))
      click()
      pointer('pointerenter')
      document.hidden = false
    } else {
      window.dispatchEvent(Object.assign(new Event(event), { persisted: true }))
    }
    assert.equal(effect(), undefined)
    assert.equal(window.pending, 0)
    click()
    assert.equal(effect(), 'press')
    window.dispatchEvent(new Event('blur'))
  }
  click()
  click()
  click()
  assert.equal(effect(), 'burst')
  window.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: false }))
  assert.equal(effect(), undefined)
  assert.equal(window.pending, 0)
  click()
  pointer('pointerenter')
  assert.equal(window.pending, 0)
})

test('减少动态时悬停仅保持静态反馈，不跑循环；运行中切换也会清除循环', () => {
  const { pointer, click, effect, window, duration } = fixture(true)
  pointer('pointerenter')
  window.advance(1499)
  assert.equal(effect(), undefined)
  window.advance(1)
  assert.equal(effect(), 'hover-static')
  assert.equal(window.pending, 0)
  window.advance(10_000)
  assert.equal(effect(), 'hover-static')
  click()
  click()
  click()
  assert.equal(effect(), 'burst')
  window.advance(duration())
  assert.equal(effect(), 'hover-static')
  assert.equal(window.pending, 0)

  window.motion.setReduced(false)
  assert.equal(effect(), 'bounce')
  window.advance(duration())
  assert.equal(effect(), 'burst')
  window.motion.setReduced(true)
  assert.equal(effect(), 'hover-static')
  assert.equal(window.pending, 0)
  pointer('pointerleave')
  assert.equal(effect(), undefined)
})

test('键盘激活可计入三击，键盘焦点离开后不延续旧的点击序列', () => {
  const { click, effect, mark } = fixture()
  click(mark, '')
  click(mark, '')
  assert.equal(effect(), 'press')
  mark.dispatchEvent(new Event('blur'))
  click(mark, '')
  assert.equal(effect(), 'press')
  click(mark, '')
  click(mark, '')
  assert.equal(effect(), 'burst')
})

test('CSS 仅移动徽标绘制层：有三次不同高度弹跳、单次冲击环、笔画停驻与错峰归位', () => {
  const css = readFileSync('src/renderer/src/settingsBrandEgg.css', 'utf8')
  assert.match(css, /#settings-brand-egg\s*\{[^}]*-webkit-app-region:\s*no-drag/u)
  assert.equal(css.match(/-webkit-app-region\s*:/gu)?.length, 1)
  assert.match(css, /\.settings-brand-egg-surface\s*\{[^}]*position:\s*absolute[^}]*pointer-events:\s*none/u)
  assert.match(css, /\.settings-brand-egg-surface\s*\{[^}]*background:\s*var\(--accent-soft\)/u)
  assert.match(css, /\.settings-brand-egg-splinters\s*\{[^}]*position:\s*absolute[^}]*pointer-events:\s*none/u)
  assert.match(css, /\.settings-brand-egg-splinters\s*\{[^}]*visibility:\s*hidden[^}]*overflow:\s*visible/u)
  assert.match(css, /\.settings-brand-egg-splinters\s*\{[^}]*color:\s*inherit[^}]*font:\s*inherit/u)
  assert.match(css, /\.settings-brand-egg-splinters > span > span\s*\{[^}]*clip-path:\s*var\(--glyph-clip\)/u)
  assert.match(css, /\[data-brand-egg-effect='bounce'\]\s+\.settings-brand-egg-surface\s*\{[^}]*animation:\s*settings-brand-egg-bounce/u)
  const bounce = css.match(/@keyframes settings-brand-egg-bounce\s*\{([\s\S]*?)\n\}/u)?.[1] ?? ''
  const peaks = [...bounce.matchAll(/(\d+)%\s*\{\s*transform:\s*translate\((-?\d+)px, (-?\d+)px\) scale\(1\);/gu)]
  const squashes = [...bounce.matchAll(/(\d+)%\s*\{\s*transform:\s*translate\((-?\d+)px, (var\(--brand-egg-landing\)|\d+px)\) scale\(1\.\d+, 0\.\d+\);/gu)]
  const stretches = [...bounce.matchAll(/(\d+)%\s*\{\s*transform:\s*translate\((-?\d+)px, var\(--brand-egg-landing\)\) scale\(0\.\d+, 1\.\d+\);/gu)]
  assert.equal(peaks.length, 3)
  assert.equal(squashes.length, 4)
  assert.equal(stretches.length, 3)
  assert.equal(new Set(peaks.map((peak) => peak[3])).size, 3)
  assert.ok(Number.parseInt(squashes[3][3]) <= 5, '最后落地应接近徽标原位，避免出现像第四跳的回弹')
  for (let index = 0; index < 3; index++) {
    assert.ok(+squashes[index][1] < +stretches[index][1] && +stretches[index][1] < +peaks[index][1])
    assert.ok(+peaks[index][1] < +squashes[index + 1][1])
    assert.ok(+peaks[index][3] >= -8 && +peaks[index][3] < 20, '跃点应在可视区、并位于落点上方')
    assert.notEqual(peaks[index][2], stretches[index][2], '起跳后应沿弧线微移')
  }
  assert.match(css, /\[data-brand-egg-effect='burst'\]::before\s*\{[^}]*animation:\s*settings-brand-egg-ring/u)
  assert.match(css, /\[data-brand-egg-effect='burst'\]::after\s*\{[^}]*animation:\s*settings-brand-egg-spark/u)
  const expanded = css.match(/@keyframes settings-brand-egg-burst\s*\{[\s\S]*?translate\((\d+)px,\s*([1-9]\d*)px\) scale\((1\.\d+)\)/u)
  assert.ok(expanded)
  const { mark } = fixture()
  const paths = mark.childNodes[1].childNodes.flatMap((group) => group.childNodes)
  const leftmost = Math.min(...paths.map((path) => Number.parseInt(path.properties.get('--brand-egg-stroke-x') ?? '')))
  const badgeCenter = 16 + 11 // 标题栏左内边距和徽标半宽。@author zhenghq
  assert.ok(badgeCenter + +expanded[1] + (leftmost - 6) * +expanded[3] > 0, '最左侧笔画应完整留在可视区')
  assert.match(css, /animation:\s*settings-brand-egg-stroke[^;]*var\(--brand-egg-stroke-lag\)/u)
  const recallDelay = css.match(/settings-brand-egg-recall[^;]*calc\(var\(--settings-brand-egg-duration\) \* (0\.\d+) \+ var\(--brand-egg-stroke-lag\)\)/u)
  const stroke = css.match(/@keyframes settings-brand-egg-stroke\s*\{([\s\S]*?)\n\}/u)?.[1] ?? ''
  const spread = stroke.match(/(\d+)%, 100%\s*\{\s*transform:\s*translate\(var\(--brand-egg-stroke-x\), var\(--brand-egg-stroke-y\)\)/u)
  assert.ok(recallDelay && spread && +recallDelay[1] * 100 - +spread[1] >= 18, '飞散笔画需要明显停驻后再归位')
  assert.doesNotMatch(css, /\binfinite\b/u)
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*?animation:/u)
  const reduced = css.split('@media (prefers-reduced-motion: reduce)')[1] ?? ''
  assert.match(reduced, /\[data-brand-egg-effect\][^}]*box-shadow:\s*inset .*var\(--focus-outline\)/u)
  assert.match(reduced, /\[data-brand-egg-effect='press'\][^}]*box-shadow:\s*inset 0 0 0 2px var\(--focus-outline\)/u)
  assert.doesNotMatch(reduced, /\b(?:animation|transition|transform):\s*(?!none\b)[^;\s]/u)
  assert.doesNotMatch(css, /(?:rgb\(|hsl\(|#[\da-f]{3,8}\b)/iu)
})

/** 使用项目自带的 Electron 验证真实 CSS 结算；无参数，无返回值。@author zhenghq */
test('Chromium：减少动态时悬停无过渡，切换偏好立即隐藏正在飞散的笔画', {
  skip: process.env.SETTINGS_BRAND_BROWSER !== '1'
}, () => {
  const projectRequire = createRequire(join(process.cwd(), 'package.json'))
  const { buildSync } = projectRequire('esbuild') as typeof import('esbuild')
  const root = 'src/renderer/src'
  const styles = ['theme', 'base', 'settings', 'settingsBrandEgg']
    .map((file) => readFileSync(`${root}/${file}.css`, 'utf8')).join('\n')
  const renderer = buildSync({
    entryPoints: [`${root}/settingsBrandEgg.ts`], bundle: true, write: false, format: 'iife', globalName: 'brandEgg'
  }).outputFiles[0].text
  const page = `<!doctype html><meta charset="utf-8"><style>${styles}</style>
    <header class="window-titlebar"><div class="window-titlebar-brand">
      <button id="settings-brand-egg" class="window-titlebar-mark" type="button">译</button>
    </div></header>
    <script>${renderer}
      const mark = document.getElementById('settings-brand-egg');
      /** 隐藏测试窗不争抢桌面焦点；无参数，允许测试悬停逻辑。@author zhenghq */
      document.hasFocus = () => true;
      brandEgg.setupSettingsBrandEgg(mark);
      /** 在状态变更后的同一任务内取样；无参数，返回状态和真实样式。@author zhenghq */
      function sample() {
        return {
          effect: mark.dataset.brandEggEffect,
          source: mark.dataset.brandEggSource,
          visibility: getComputedStyle(mark.querySelector('.settings-brand-egg-splinters')).visibility,
          shadow: getComputedStyle(mark.querySelector('.settings-brand-egg-surface')).boxShadow,
          animations: mark.getAnimations({ subtree: true }).map((item) => item.transitionProperty ?? item.animationName)
        };
      }
      /** 监听目标阶段；参数为阶段名，返回在该阶段到达时完成的 Promise。@author zhenghq */
      function waitForEffect(effect) {
        if (mark.dataset.brandEggEffect === effect) return Promise.resolve();
        return new Promise((resolve, reject) => {
          const timeout = setTimeout(() => {
            observer.disconnect();
            reject(new Error('等待 ' + effect + ' 超时：' + JSON.stringify(sample()) + '，页面可见性：' + document.visibilityState));
          }, 3500);
          const observer = new MutationObserver(() => {
            if (mark.dataset.brandEggEffect !== effect) return;
            observer.disconnect();
            clearTimeout(timeout);
            resolve();
          });
          observer.observe(mark, { attributes: true, attributeFilter: ['data-brand-egg-effect'] });
        });
      }
    </script>`
  const temporary = mkdtempSync(join(tmpdir(), 'settings-brand-browser-'))
  try {
    const harness = join(temporary, 'probe.cjs')
    writeFileSync(harness, `
      const { app, BrowserWindow } = require('electron');
      app.setPath('userData', ${JSON.stringify(temporary)});
      /** 隔离运行真实 Chromium 的媒体与样式检查；无参数，返回测量结果。@author zhenghq */
      async function probe() {
        const window = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
        const contents = window.webContents;
        await window.loadURL(${JSON.stringify(`data:text/html;base64,${Buffer.from(page).toString('base64')}`)});
        contents.debugger.attach('1.3');
        /** 模拟系统动态偏好；参数为偏好值，返回 CDP 响应。@author zhenghq */
        const setMotion = (value) => contents.debugger.sendCommand('Emulation.setEmulatedMedia', {
          features: [{ name: 'prefers-reduced-motion', value }]
        });
        await setMotion('reduce');
        const staticHover = await contents.executeJavaScript(\`
          if (!matchMedia('(prefers-reduced-motion: reduce)').matches) throw new Error('减少动态模拟未生效');
          sample();
          const ready = waitForEffect('hover-static');
          mark.dispatchEvent(new PointerEvent('pointerenter', { pointerType: 'mouse' }));
          ready.then(sample);
        \`);
        await setMotion('no-preference');
        const beforeSwitch = await contents.executeJavaScript(\`
          waitForEffect('burst').then(() => new Promise((resolve) => setTimeout(() => resolve(sample()), 600)));
        \`);
        await contents.executeJavaScript(\`
          window.afterSwitch = new Promise((resolve) => {
            matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => resolve(sample()), { once: true });
          });
          true;
        \`);
        await setMotion('reduce');
        const afterSwitch = await contents.executeJavaScript('window.afterSwitch');
        return { staticHover, beforeSwitch, afterSwitch };
      }
      app.whenReady().then(probe).then((samples) => {
        console.log(JSON.stringify(samples));
        app.exit(0);
      }, (error) => { console.error(error); app.exit(1); });
    `)
    const result = spawnSync(projectRequire('electron') as string, [harness], { encoding: 'utf8', timeout: 15000 })
    assert.equal(result.status, 0, [result.error?.message, result.signal, result.stderr].filter(Boolean).join('\n'))
    const { staticHover, beforeSwitch, afterSwitch } = JSON.parse(result.stdout)
    assert.equal(beforeSwitch.effect, 'burst')
    assert.equal(beforeSwitch.source, 'auto')
    assert.equal(beforeSwitch.visibility, 'visible')
    assert.ok(beforeSwitch.animations.includes('settings-brand-egg-burst'))
    assert.equal(afterSwitch.effect, 'hover-static')
    assert.deepEqual({
      hoverAnimations: staticHover.animations,
      switchedVisibility: afterSwitch.visibility,
      switchedAnimations: afterSwitch.animations
    }, { hoverAnimations: [], switchedVisibility: 'hidden', switchedAnimations: [] })
    assert.notEqual(staticHover.shadow, 'none', '静态描边应立即生效')
  } finally {
    rmSync(temporary, { recursive: true, force: true })
  }
})
