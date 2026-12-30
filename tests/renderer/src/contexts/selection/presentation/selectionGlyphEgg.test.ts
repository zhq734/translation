import { readPreloadSource } from '../../../../../helpers/preloadSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { bindSelectionGlyphEgg } from '../../../../../../src/renderer/src/contexts/selection/presentation/selectionGlyphEgg'
import { readSelectionSource } from '../../../../../helpers/selectionSource.ts'

class SelectionNode extends EventTarget {
  className = ''
  textContent = ''
  children: SelectionNode[] = []
  attributes = new Map<string, string>()
  dataset: Record<string, string> = {}

  /** 创建模拟节点；参数为元素标签，无返回值。@author zhenghq */
  constructor(readonly tag: string) { super() }

  /** 写入指定名称和值的属性；无返回值。@author zhenghq */
  setAttribute(name: string, value: string): void { this.attributes.set(name, value) }

  /** 删除指定名称的属性；无返回值。@author zhenghq */
  removeAttribute(name: string): void { this.attributes.delete(name) }

  /** 追加指定子节点；无返回值。@author zhenghq */
  append(...nodes: SelectionNode[]): void { this.children.push(...nodes) }
}

/** 创建可控时钟与浮标节点；参数为是否减少动态，返回绑定、目标和推进时钟的方法。@author zhenghq */
function fixture(reduced = false) {
  let now = 0
  let nextId = 0
  const timers = new Map<number, { due: number; action: () => void }>()
  const media = Object.assign(new EventTarget(), { matches: reduced })
  const window = Object.assign(new EventTarget(), {
    /** 查询减少动态偏好；参数为媒体查询，返回可更改的查询结果。@author zhenghq */
    matchMedia(query: string) {
      assert.equal(query, '(prefers-reduced-motion: reduce)')
      return media
    },
    /** 排入动作；参数为回调和延时，返回计时器 ID。@author zhenghq */
    setTimeout(action: () => void, delay: number): number {
      const id = ++nextId
      timers.set(id, { due: now + delay, action })
      return id
    },
    /** 撤销指定 ID 的动作；无返回值。@author zhenghq */
    clearTimeout(id: number): void {
      timers.delete(id)
    }
  })
  const document = Object.assign(new EventTarget(), {
    defaultView: window,
    hidden: false,
    /** 创建常规节点；参数为元素标签，返回节点。@author zhenghq */
    createElement(tag: string) { return new SelectionNode(tag) },
    /** 创建 SVG 节点；参数为命名空间和标签，返回节点。@author zhenghq */
    createElementNS(namespace: string, tag: string) {
      assert.equal(namespace, 'http://www.w3.org/2000/svg')
      return new SelectionNode(tag)
    }
  })
  const buttonNode = new SelectionNode('button')
  buttonNode.setAttribute('aria-label', '翻译选中文本')
  const button = Object.assign(buttonNode, {
    ownerDocument: document,
    textContent: '译',
    hidden: false,
    /** 验证仅替换按钮的内容；参数为内部节点，无返回值。@author zhenghq */
    replaceChildren(...nodes: SelectionNode[]): void { buttonNode.children = nodes }
  })
  const reset = bindSelectionGlyphEgg(button as unknown as HTMLButtonElement)

  /** 推进指定毫秒数，按到期顺序执行待定动作；无返回值。@author zhenghq */
  function advance(ms: number): void {
    const end = now + ms
    while (timers.size) {
      const [id, timer] = [...timers].sort((left, right) => left[1].due - right[1].due)[0]
      if (timer.due > end) break
      now = timer.due
      timers.delete(id)
      timer.action()
    }
    now = end
  }

  const [surface] = button.children

  /** 查询视觉阶段；无参数，返回阶段名或未定义。@author zhenghq */
  function phase(): string | undefined { return surface.dataset.phase }

  /** 模拟完成指定动画；参数为动画名和可选冒泡来源，无返回值。@author zhenghq */
  function finish(animationName: string, target = surface): void {
    const event = Object.assign(new Event('animationend'), { animationName })
    Object.defineProperty(event, 'target', { value: target })
    surface.dispatchEvent(event)
  }

  /** 修改系统动态偏好并派发变化事件；参数为是否减少动态，无返回值。@author zhenghq */
  function preferReduced(matches: boolean): void {
    media.matches = matches
    media.dispatchEvent(new Event('change'))
  }

  return { button, document, window, surface, reset, advance, phase, finish, preferReduced, timers }
}

const BOUNCE = 'selection-plate-bounce'
const BURST = 'selection-plate-burst'

test('1.5 秒后先跳再炸裂，须等本阶段动画结束才切换，连续两轮且不重复安排悬停', () => {
  const { button, surface, advance, phase, finish, timers } = fixture()
  button.dispatchEvent(new Event('mouseenter'))
  advance(1499)
  assert.equal(phase(), undefined)
  button.dispatchEvent(new Event('mouseenter'))
  advance(1)
  assert.equal(phase(), 'bounce')
  for (let round = 0; round < 2; round += 1) {
    finish(BURST)
    finish(BOUNCE, surface.children[0])
    assert.equal(phase(), 'bounce', '未结束三跳，不得开始炸裂')
    finish(BOUNCE)
    assert.equal(phase(), 'burst')
    finish(BOUNCE)
    assert.equal(phase(), 'burst', '未结束回拢，不得开始下一轮三跳')
    finish(BURST)
    assert.equal(phase(), 'bounce')
  }
  assert.equal(timers.size, 0)
})

test('等待、跳跃与炸裂期间原有点击都即时生效，且不会触发新的动效', () => {
  const { button, advance, phase, finish } = fixture()
  let translations = 0
  // 模拟既有翻译监听；无参数，无返回值。@author zhenghq
  button.addEventListener('click', () => { translations += 1 })
  button.dispatchEvent(new Event('mouseenter'))
  advance(1499)
  assert.equal(translations, 0)
  assert.equal(button.dispatchEvent(new Event('click', { cancelable: true })), true)
  assert.equal(translations, 1)
  assert.equal(phase(), undefined)
  advance(1)
  assert.equal(button.dispatchEvent(new Event('click', { cancelable: true })), true)
  assert.equal(translations, 2)
  assert.equal(phase(), 'bounce')
  finish(BOUNCE)
  assert.equal(button.dispatchEvent(new Event('click', { cancelable: true })), true)
  assert.equal(translations, 3)
  assert.equal(phase(), 'burst')
})

test('移出、OCR、文档隐藏和离页均清理等待及两类动效，恢复可见不会自行重播', () => {
  for (const lifecycle of ['mouseleave', 'ocr', 'visibilitychange', 'pagehide']) {
    for (const active of ['waiting', 'bounce', 'burst']) {
      const { button, document, window, reset, advance, phase, finish, timers } = fixture()
      button.dispatchEvent(new Event('mouseenter'))
      advance(active === 'waiting' ? 500 : 1500)
      if (active === 'burst') finish(BOUNCE)
      assert.equal(phase(), active === 'waiting' ? undefined : active)
      if (lifecycle === 'mouseleave') {
        button.dispatchEvent(new Event('mouseleave'))
      } else if (lifecycle === 'ocr') {
        reset()
        button.hidden = true
      } else if (lifecycle === 'visibilitychange') {
        document.hidden = true
        document.dispatchEvent(new Event('visibilitychange'))
      } else {
        window.dispatchEvent(new Event('pagehide'))
      }
      assert.equal(timers.size, 0, lifecycle)
      finish(BOUNCE)
      finish(BURST)
      assert.equal(phase(), undefined, lifecycle)
      if (lifecycle === 'ocr' || lifecycle === 'visibilitychange') {
        button.dispatchEvent(new Event('mouseenter'))
        assert.equal(timers.size, 0, '隐藏时不应接受悬停')
      }
      button.hidden = false
      document.hidden = false
      document.dispatchEvent(new Event('visibilitychange'))
      advance(2000)
      assert.equal(phase(), undefined, lifecycle)
      button.dispatchEvent(new Event('mouseenter'))
      advance(1499)
      assert.equal(phase(), undefined, lifecycle)
      advance(1)
      assert.equal(phase(), 'bounce', lifecycle)
    }
  }
})

test('减少动态只维持静态反馈，不响应动画结束，播放中开启也立即停止循环', () => {
  const { button, advance, phase, finish, preferReduced, timers } = fixture(true)
  button.dispatchEvent(new Event('mouseenter'))
  advance(1499)
  assert.equal(phase(), undefined)
  advance(1)
  assert.equal(phase(), 'static')
  finish(BOUNCE)
  finish(BURST)
  advance(10000)
  assert.equal(phase(), 'static')
  assert.equal(timers.size, 0)
  button.dispatchEvent(new Event('mouseleave'))
  assert.equal(phase(), undefined)
  preferReduced(false)
  button.dispatchEvent(new Event('mouseenter'))
  advance(1500)
  finish(BOUNCE)
  assert.equal(phase(), 'burst')
  preferReduced(true)
  finish(BURST)
  assert.equal(phase(), 'static')
  preferReduced(false)
  assert.equal(phase(), 'static', '本次悬停内恢复偏好也不突兀重播')
  assert.equal(timers.size, 0)
})

test('浮标保留原生译字，碎片裁剪相同字体而不是重画字形', () => {
  const { button, surface } = fixture()
  assert.equal(button.children.length, 1)
  assert.equal(button.attributes.get('aria-label'), '翻译选中文本')
  assert.equal(surface.className, 'selection-surface')
  assert.equal(surface.attributes.get('aria-hidden'), 'true')
  const [glyph, svg, fragments] = surface.children
  assert.equal(glyph.className, 'selection-glyph')
  assert.equal(glyph.textContent, '译')
  assert.equal(svg.tag, 'svg')
  assert.equal(svg.attributes.get('focusable'), 'false')
  assert.equal(svg.attributes.get('viewBox'), '0 0 32 32')
  assert.deepEqual(svg.children.map((node) => node.attributes.get('class')), ['selection-ring', 'selection-sparks'])
  assert.equal(fragments.className, 'selection-strokes')
  assert.equal(fragments.children.length, 7)
  assert.ok(fragments.children.every((fragment) => fragment.tag === 'span' && fragment.textContent === '译'))
  assert.equal(new Set(fragments.children.map((fragment) => fragment.attributes.get('style'))).size, 7)
  const css = readFileSync('src/renderer/src/selection.css', 'utf8')
  assert.match(css, /\.selection-glyph,\s*\.selection-strokes > span\s*\{[^}]*font:\s*inherit/u)
  assert.match(css, /\.selection-strokes > span\s*\{[^}]*clip-path:\s*var\(--glyph-clip\)/u)
})

test('有三次完整起落且表面始终处于 36px 视窗；按钮命中区、焦点与 Win7 底色固定', () => {
  const css = readFileSync('src/renderer/src/selection.css', 'utf8')
  const buttonRules = [...css.matchAll(/(?:^|\n)#translate(?:\s*|:[\w-]+\s*)\{([^}]+)\}/gu)]
  assert.ok(buttonRules.length > 0)
  assert.match(buttonRules[0][1], /width:\s*32px;\s*height:\s*32px/u)
  assert.match(buttonRules[0][1], /isolation:\s*isolate;[^}]*background:\s*transparent/u)
  for (const [, declarations] of buttonRules) {
    assert.doesNotMatch(declarations, /\b(?:transform|animation)\s*:/u)
  }
  assert.match(css, /#translate:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--focus-outline\)/u)
  assert.match(css, /\[data-win7-compatibility='true'\] \.selection-surface\s*\{[^}]*background:\s*var\(--panel-bg\)/u)
  assert.match(css, /\.selection-surface\s*\{[^}]*position:\s*absolute;[^}]*inset:\s*0;[^}]*z-index:\s*-1;[^}]*pointer-events:\s*none;[^}]*transform-origin:\s*center bottom/u)
  assert.match(css, /\.selection-surface svg\s*\{[^}]*overflow:\s*hidden/u)
  assert.match(css, /\.selection-surface\[data-phase='bounce'\]\s*\{[^}]*animation:\s*selection-plate-bounce 1650ms [^;]+ both;/u)
  assert.match(css, /\.selection-surface\[data-phase='burst'\]\s*\{[^}]*animation:\s*selection-plate-burst var\(--selection-burst-duration\) [^;]+ both;/u)
  assert.match(css, /--selection-burst-duration:\s*1650ms;/u)
  const keyframes = css.split('@keyframes selection-plate-bounce {')[1]?.split('\n}')[0] ?? ''
  const poses = [...keyframes.matchAll(/([\d%, ]+)%\s*\{[^}]*translateY\((-?[\d.]+)px\)\s+scale\(([\d.]+),\s*([\d.]+)\)/gu)]
    .flatMap(([, offsets, y, sx, sy]) => offsets.split(',').map((at) => ({
      at: Number.parseInt(at, 10), y: Number(y), sx: Number(sx), sy: Number(sy)
    })))
    .sort((left, right) => left.at - right.at)
  const peaks: number[] = []
  let rising = false
  for (const [index, { at, y, sx, sy }] of poses.entries()) {
    assert.ok(18 - 16 * sx >= 0 && 18 + 16 * sx <= 36, `${at}% 超出横向边界`)
    assert.ok(34 + y - 32 * sy >= 0 && 34 + y <= 36, `${at}% 超出纵向边界`)
    if (y < 0 && !rising) {
      rising = true
      assert.ok(poses[index - 1].sy < 1, '每跳都先压缩')
    }
    if (y === 0 && rising) {
      rising = false
      assert.ok(sy < 1, '每跳都应回到基线并压缩')
      const airborne = poses.slice(0, index).filter((pose) => pose.at > (peaks.at(-1) ?? -1))
      assert.ok(airborne.some((pose) => pose.y <= -4), '每跳都有明显腾空')
      peaks.push(at)
    }
  }
  assert.equal(rising, false, '末跳必须落地')
  assert.equal(peaks.length, 3)
  assert.match(css, /\.selection-surface\[data-phase='burst'\] \.selection-strokes > span\s*\{[^}]*animation:\s*selection-stroke-burst var\(--selection-burst-duration\)/u)
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\)\s*\{\s*\.selection-surface\[data-phase='bounce'\]/u)
  assert.match(css, /\.selection-surface\[data-phase='static'\]\s*\{[^}]*outline:\s*1px solid var\(--focus-outline\)/u)
})

/** 验证炸裂从原位四散、独立落地并完整回拢；无参数，无返回值。@author zhenghq */
test('炸裂不下压底牌，七块从原位沿四个方向散开，再掉落到各自的落点并复原', () => {
  const css = readFileSync('src/renderer/src/selection.css', 'utf8')
  const plate = css.split('@keyframes selection-plate-burst {')[1]?.split('\n}')[0] ?? ''
  assert.ok(plate, '保留推进下一轮的底牌动画')
  assert.doesNotMatch(plate, /\btransform:/u, '炸裂期间底牌不得带着整字移动')

  const { surface } = fixture()
  const paths = surface.children[2].children.map((node) => {
    const style = node.attributes.get('style') ?? ''
    return Object.fromEntries([...style.matchAll(/--selection-([\w-]+):(-?[\d.]+)px/gu)]
      .map(([, key, value]) => [key, Number(value)]))
  })
  const quadrants = new Set(paths.map((path) => `${Math.sign(path['stroke-x'])},${Math.sign(path['stroke-y'])}`))
  assert.equal(quadrants.size, 4, '四个方向都有笔画散出')
  assert.ok(paths.every((path) => path['land-y'] > path['stroke-y']), '落地段中每块都应该向下运动')
  assert.equal(new Set(paths.map((path) => path['land-x'])).size, 7, '笔画不会落到同一个点')

  const frames = css.split('@keyframes selection-stroke-burst {')[1]?.split('\n}')[0] ?? ''
  const poses = [...frames.matchAll(/([\d%, ]+)%\s*\{([^}]+)\}/gu)]
    .flatMap(([, offsets, declarations]) => offsets.split(',').map((offset) => ({
      at: Number.parseInt(offset, 10), declarations
    }))).sort((a, b) => a.at - b.at)
  assert.equal(poses[0]?.at, 0)
  assert.match(poses[0]?.declarations ?? '', /transform:\s*none/u)
  assert.match(poses[1]?.declarations ?? '', /translate\(var\(--selection-stroke-x\),\s*var\(--selection-stroke-y\)\)/u)
  assert.match(poses[2]?.declarations ?? '', /translate\(var\(--selection-land-x\),\s*var\(--selection-land-y\)\)/u)
  assert.equal(poses.at(-1)?.at, 100)
  assert.match(poses.at(-1)?.declarations ?? '', /transform:\s*none/u)
})

/** 验证入口保留一次点击直达 IPC，并在真实 OCR 入口显式复位；无参数，无返回值。@author zhenghq */
test('划词入口保留原有按钮、即时翻译监听和 OCR 生命周期', () => {
  const html = readFileSync('src/renderer/selection.html', 'utf8')
  const selection = readSelectionSource()
  const preload = readPreloadSource()
  assert.match(html, /<button(?=[^>]+id="translate")(?=[^>]+aria-label=")[^>]*>译<\/button>/u)
  assert.match(selection, /translateButton\.addEventListener\('click', translateSelection\)/u)
  assert.match(selection, /function translateSelection\(\): void \{\s*window\.api\.translateSelection\(\)\s*\}/u)
  assert.match(preload, /translateSelection\(\)\s*\{\s*ipcRenderer\.send\('selection:translate'\)\s*\}/u)
  assert.ok(/const resetSelectionGlyphEgg = bindSelectionGlyphEgg\(translateButton\)/u.test(selection), '未绑定原划词按钮')
  assert.match(selection, /function enterOcrSelectionMode\([^)]*\): void \{[^}]*resetSelectionGlyphEgg\(\)[^}]*translateButton\.hidden = true/u)
  assert.match(selection, /window\.api\.onOcrSelectionBegin\(enterOcrSelectionMode\)/u)
})
