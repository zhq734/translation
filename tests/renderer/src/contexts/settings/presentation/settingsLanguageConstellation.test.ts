import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createSettingsLanguageConstellation } from '../../../../../../src/renderer/src/contexts/settings/presentation/settingsLanguageConstellation'
import { createTranslator } from '../../../../../../src/shared/i18n'

/** 测试用元素，保留真实 EventTarget 派发行为及星图使用的 DOM 属性。@author zhenghq */
class TestElement extends EventTarget {
  hidden = true
  textContent = ''
  dataset: Record<string, string> = {}
  attributes = new Map<string, string>()
  classes = new Set<string>()
  children: TestElement[] = []
  scrollRequests: ScrollIntoViewOptions[] = []
  styles = new Map<string, string>()
  style = {
    /** 记录动画用的 CSS 变量；参数为变量名和值；无返回值。@author zhenghq */
    setProperty: (name: string, value: string): void => { this.styles.set(name, value) }
  }
  classList = {
    add: (...names: string[]) => names.forEach((name) => this.classes.add(name)),
    remove: (...names: string[]) => names.forEach((name) => this.classes.delete(name)),
    contains: (name: string) => this.classes.has(name)
  }

  /** 设置测试属性；参数为属性名和值；无返回值。@author zhenghq */
  setAttribute(name: string, value: string): void { this.attributes.set(name, value) }

  /** 记录卡片可见后的最小滚动请求；参数为滚动选项；无返回值。@author zhenghq */
  scrollIntoView(options: ScrollIntoViewOptions): void {
    assert.equal(this.hidden, false)
    this.scrollRequests.push(options)
  }

  /** 判断节点归属；参数为候选事件目标；返回是否属于当前元素。@author zhenghq */
  contains(target: unknown): boolean { return target === this || this.children.includes(target as TestElement) }

  /** 查询带数据属性的星图后代；参数为属性选择器；返回匹配节点集合。@author zhenghq */
  querySelectorAll(selector: string): TestElement[] {
    if (selector === 'path') return this.children.filter((child) => 'constellationLink' in child.dataset)
    const key = selector.slice(6, -1).replace(/-([a-z])/gu, (_, letter) => letter.toUpperCase())
    return this.children.flatMap((child) => [
      ...(key in child.dataset ? [child] : []), ...child.querySelectorAll(selector)
    ])
  }
}

const languages = ['Zh', 'En', 'Ja', 'Fr', 'Es', 'Ar'] as const
const timeline = { intro: 400, beat: 410, line: 260, build: 220, climax: 420, finale: 360, read: 4000, fade: 620 }
const climaxAt = timeline.intro + 5 * timeline.beat + timeline.build
const readingAt = climaxAt + timeline.climax
const fadeAt = readingAt + timeline.finale + timeline.read

/** 创建可控时间及真实事件的测试装置；参数控制静态模式；返回控制器和操作辅助方法。@author zhenghq */
function fixture(reducedMotion = false) {
  const target = new TestElement()
  target.textContent = 'v1.2.3'
  const host = new TestElement()
  const nodes = languages.map((language, index) => {
    const node = new TestElement()
    node.dataset.constellationNode = String(index + 1)
    const greeting = new TestElement()
    greeting.dataset.constellationMessage = `settings.about.constellation.greeting${language}`
    node.children.push(greeting)
    return node
  })
  const links = nodes.slice(1).map((_, index) => {
    const link = Object.assign(new TestElement(), {
      ownerSVGElement: { clientWidth: 720, clientHeight: 50, viewBox: { baseVal: { width: 360, height: 100 } } },
      /** 返回测试用曲线长度；无参数，返回长度。@author zhenghq */
      getTotalLength: () => 100,
      /** 返回测试线段上的位置；参数为长度，返回二维坐标。@author zhenghq */
      getPointAtLength: (length: number) => ({ x: length * 0.6, y: length * 0.8 })
    })
    link.dataset.constellationLink = String(index + 2)
    return link
  })
  const finale = new TestElement()
  finale.dataset.constellationMessage = 'settings.about.constellation.finale'
  host.children.push(...links, ...nodes, finale)
  const document = new TestElement()
  document.hidden = false
  const window = new EventTarget()
  const media = Object.assign(new EventTarget(), { matches: reducedMotion })
  Object.assign(window, { matchMedia: () => media })
  let time = 0
  let nextId = 1
  let ready = true
  let aboutActive = true
  let locale: 'zh-CN' | 'en-US' = 'zh-CN'
  const timers = new Map<number, { at: number; callback: () => void }>()
  const controller = createSettingsLanguageConstellation({
    target: target as unknown as HTMLElement,
    host: host as unknown as HTMLElement,
    document: document as unknown as Document,
    window: window as unknown as Window,
    isAvailable: () => ready && aboutActive && !document.hidden,
    getMessage: (key) => createTranslator(locale).t(key),
    now: () => time,
    setTimer: (callback, delay) => {
      const id = nextId++
      timers.set(id, { at: time + delay, callback })
      return id
    },
    clearTimer: (id) => { timers.delete(id) }
  })

  /** 推进虚拟时钟并执行到期计时器；参数为毫秒增量；无返回值。@author zhenghq */
  function advance(ms: number): void {
    const end = time + ms
    while (true) {
      const next = [...timers.entries()].filter(([, timer]) => timer.at <= end)
        .sort((left, right) => left[1].at - right[1].at)[0]
      if (!next) break
      time = next[1].at
      timers.delete(next[0])
      next[1].callback()
    }
    time = end
  }

  /** 派发可取消事件；参数为目标、事件类型和附加属性；返回事件。@author zhenghq */
  function fire(element: EventTarget, type: string, properties: Record<string, unknown> = {}): Event {
    const event = new Event(type, { cancelable: true })
    for (const [key, value] of Object.entries(properties)) Object.defineProperty(event, key, { value })
    element.dispatchEvent(event)
    return event
  }

  /** 模拟快速七击中的任意击数；参数为击数；无返回值。@author zhenghq */
  function clicks(count: number): void {
    for (let index = 0; index < count; index++) {
      fire(target, 'click', { button: 0 })
      advance(100)
    }
  }
  return {
    target, host, nodes, links, finale, document, window, media, controller, advance, fire, clicks, timers,
    setReady: (value: boolean) => { ready = value },
    setAboutActive: (value: boolean) => { aboutActive = value },
    setLocale: (value: 'zh-CN' | 'en-US') => { locale = value }
  }
}

test('真实点击六击不触发，第七击出现且不改写版本或阻止复制选择', () => {
  const f = fixture()
  f.clicks(6)
  assert.equal(f.host.hidden, true)
  assert.equal(f.host.scrollRequests.length, 0)
  const seventh = f.fire(f.target, 'click', { button: 0 })
  assert.equal(seventh.defaultPrevented, false)
  assert.equal(f.host.hidden, false)
  assert.equal(f.target.textContent, 'v1.2.3')
  assert.equal(f.host.classList.contains('is-playing'), true)
  assert.deepEqual(f.host.scrollRequests, [{ block: 'nearest', inline: 'nearest', behavior: 'instant' }])
  f.controller.dispose()
})

test('整个七击序列必须在 2400ms 内，边界之外及缓慢续击重新计数', () => {
  const f = fixture()
  f.clicks(6)
  f.advance(1801)
  f.clicks(1)
  assert.equal(f.host.hidden, true)
  f.clicks(6)
  assert.equal(f.host.hidden, false)
  f.controller.cancel()
  f.fire(f.target, 'click', { button: 0 })
  f.advance(2400)
  for (let index = 0; index < 6; index++) f.fire(f.target, 'click', { button: 0 })
  assert.equal(f.host.hidden, false, '2400ms 边界仍可触发')
  f.controller.dispose()
})

test('版本未读到、非关于页和隐藏窗口不能计数', () => {
  const f = fixture()
  f.setReady(false)
  f.clicks(7)
  f.setReady(true)
  f.clicks(1)
  assert.equal(f.host.hidden, true)
  f.controller.cancel()
  f.setAboutActive(false)
  f.clicks(7)
  f.setAboutActive(true)
  f.document.hidden = true
  f.clicks(7)
  f.document.hidden = false
  f.clicks(1)
  assert.equal(f.host.hidden, true)
  f.controller.dispose()
})

test('Enter 和空格支持七次独立激活，长按重复和复制快捷键不计数', () => {
  const f = fixture()
  f.fire(f.target, 'keydown', { key: 'Enter', repeat: false })
  for (let index = 0; index < 15; index++) f.fire(f.target, 'keydown', { key: 'Enter', repeat: true })
  assert.equal(f.host.hidden, true)
  const copy = f.fire(f.target, 'keydown', { key: 'c', ctrlKey: true })
  assert.equal(copy.defaultPrevented, false)
  for (let index = 0; index < 5; index++) f.fire(f.target, 'keydown', { key: ' ', repeat: false })
  assert.equal(f.host.hidden, true)
  const seventh = f.fire(f.target, 'keydown', { key: 'Enter', repeat: false })
  assert.equal(seventh.defaultPrevented, true)
  assert.equal(f.host.hidden, false)
  f.controller.dispose()
})

test('点击其他按钮、失焦或离开版本均不能继续旧点击序列', () => {
  for (const type of ['pointerdown', 'click', 'keydown', 'focusin']) {
    const f = fixture()
    f.clicks(6)
    const other = new TestElement()
    f.fire(f.document, type, { target: other, key: 'Enter' })
    f.clicks(1)
    assert.equal(f.host.hidden, true, type)
    f.controller.dispose()
  }
  for (const type of ['pointerleave', 'blur']) {
    const f = fixture()
    f.clicks(6)
    f.fire(f.target, type)
    f.clicks(1)
    assert.equal(f.host.hidden, true, type)
    f.controller.dispose()
  }
})

test('Esc、切 Tab、窗口隐藏及关闭取消播放与待触发序列，旧定时器不残留', () => {
  const cancelActions = [
    (f: ReturnType<typeof fixture>) => f.fire(f.document, 'keydown', { key: 'Escape' }),
    (f: ReturnType<typeof fixture>) => f.controller.cancel(),
    (f: ReturnType<typeof fixture>) => { f.document.hidden = true; f.fire(f.document, 'visibilitychange') },
    (f: ReturnType<typeof fixture>) => f.fire(f.window, 'pagehide'),
    (f: ReturnType<typeof fixture>) => f.fire(f.window, 'beforeunload'),
    (f: ReturnType<typeof fixture>) => f.fire(f.window, 'blur')
  ]
  for (const cancel of cancelActions) {
    for (const count of [6, 7]) {
      const f = fixture()
      f.clicks(count)
      cancel(f)
      assert.equal(f.host.hidden, true)
      assert.equal(f.timers.size, 0)
      f.document.hidden = false
      f.clicks(1)
      assert.equal(f.host.hidden, true)
      f.controller.dispose()
    }
  }
})

test('引子后先绘入边，再按顺序点亮六星；高潮收网后留足时间阅读寄语', () => {
  const f = fixture()
  f.clicks(7)
  assert.equal(f.timers.size, 1)
  for (const phase of ['intro', 'line', 'climax', 'finale', 'fade'] as const) {
    assert.equal(f.host.styles.get(`--constellation-${phase}-ms`), `${timeline[phase]}ms`)
  }
  f.advance(timeline.intro - 101)
  assert.ok(f.nodes.every((node) => !node.classList.contains('is-lit')))
  assert.ok(f.links.every((link) => !link.classList.contains('is-drawing')))
  f.advance(1)

  for (let i = 0; i < f.nodes.length; i++) {
    assert.deepEqual(f.nodes.map((node) => node.classList.contains('is-lit')), f.nodes.map((_, index) => index <= i))
    assert.deepEqual(f.links.map((link) => link.classList.contains('is-drawing')), f.links.map((_, index) => index < i))
    if (i === f.links.length) break
    f.advance(timeline.beat - timeline.line - 1)
    assert.equal(f.links[i].classList.contains('is-drawing'), false)
    f.advance(1)
    assert.equal(f.links[i].classList.contains('is-drawing'), true)
    f.advance(timeline.line - 1)
    assert.equal(f.nodes[i + 1].classList.contains('is-lit'), false)
    f.advance(1)
  }

  f.advance(timeline.build - 1)
  assert.equal(f.host.classList.contains('is-climax'), false)
  f.advance(1)
  assert.equal(f.host.classList.contains('is-climax'), true)
  assert.equal(f.host.classList.contains('is-reading'), false)
  f.advance(timeline.climax)
  assert.equal(f.host.classList.contains('is-reading'), true)
  assert.equal(f.finale.textContent, '世界很大，读到哪里，译到哪里。')
  for (let i = 0; i < 7; i++) f.fire(f.target, 'click', { button: 0 })
  assert.equal(f.timers.size, 1)
  assert.equal(f.host.scrollRequests.length, 1)
  f.advance(timeline.finale + timeline.read - 1)
  assert.equal(f.host.classList.contains('is-fading'), false)
  f.advance(1)
  assert.equal(f.host.classList.contains('is-fading'), true)
  assert.equal(f.host.hidden, false)
  f.advance(timeline.fade)
  assert.equal(f.host.hidden, true)
  assert.equal(f.host.classes.size, 0)
  assert.ok([...f.nodes, ...f.links].every((element) => element.classes.size === 0))
  f.clicks(7)
  assert.equal(f.host.hidden, false)
  assert.equal(f.nodes[0].classList.contains('is-lit'), false, '重播必须从引子开始')
  f.controller.dispose()
  assert.equal(f.timers.size, 0)
  f.clicks(7)
  assert.equal(f.host.hidden, true, '销毁后移除事件监听')
})

test('任一阶段的外部操作均不被拦截，且不会残留动画状态或定时器', () => {
  for (const time of [timeline.intro, 2 * timeline.beat + timeline.intro, climaxAt, readingAt, fadeAt]) {
    const f = fixture()
    f.clicks(7)
    f.advance(time - 100)
    const outside = f.fire(f.document, 'pointerdown', { target: new TestElement() })
    assert.equal(outside.defaultPrevented, false)
    assert.equal(f.host.hidden, true)
    assert.equal(f.timers.size, 0)
    assert.ok([f.host, ...f.nodes, ...f.links].every((element) => element.classes.size === 0))
    f.advance(fadeAt + timeline.fade)
    f.clicks(6)
    assert.equal(f.host.hidden, true)
    f.controller.dispose()
  }
})

test('减少动态使用静态星图并自动收起，收尾寄语随当前语言解析', () => {
  const f = fixture(true)
  f.clicks(7)
  assert.equal(f.host.classList.contains('is-static'), true)
  assert.equal(f.host.classList.contains('is-playing'), false)
  assert.equal(f.finale.textContent, '世界很大，读到哪里，译到哪里。')
  assert.deepEqual(f.nodes.map((node) => node.children[0].textContent), ['你好', 'Hello', 'こんにちは', 'Bonjour', 'Hola', 'مرحبا'])
  f.advance(timeline.read - 101)
  assert.equal(f.host.hidden, false)
  f.advance(1)
  assert.equal(f.host.hidden, true)
  assert.equal(f.host.classList.contains('is-fading'), false)
  f.setLocale('en-US')
  f.clicks(7)
  assert.equal(f.finale.textContent, 'The world is wide. Wherever you read, translate along the way.')
  f.controller.dispose()
})

test('播放中打开减少动态立即改为完整静态星图，之后不补播', () => {
  const f = fixture()
  f.clicks(7)
  f.advance(timeline.intro + timeline.beat - 100)
  assert.equal(f.nodes[1].classList.contains('is-lit'), true)
  f.media.matches = true
  f.fire(f.media, 'change')
  assert.equal(f.host.classList.contains('is-static'), true)
  assert.equal(f.host.classList.contains('is-playing'), false)
  assert.equal(f.host.hidden, false)
  assert.equal(f.finale.textContent, '世界很大，读到哪里，译到哪里。')
  assert.ok([...f.nodes, ...f.links].every((element) => element.classes.size === 0))
  f.media.matches = false
  f.fire(f.media, 'change')
  assert.equal(f.host.classList.contains('is-static'), true)
  f.advance(timeline.read)
  assert.equal(f.host.hidden, true)
  assert.equal(f.timers.size, 0)
  f.controller.dispose()
})

test('非等比缩放后的描线长度覆盖完整曲线，窗口改变尺寸会重新测量', () => {
  const f = fixture()
  assert.ok(f.links.every((link) => !link.styles.has('--constellation-path-length')))
  f.clicks(7)
  // 屏幕线段为 (120, 40)，而不是原始长度 100；另留两像素避免取整缺口。@author zhenghq
  assert.ok(f.links.every((link) => link.styles.get('--constellation-path-length') === '129px'))
  for (const link of f.links) link.ownerSVGElement.clientWidth = 360
  f.fire(f.window, 'resize')
  assert.ok(f.links.every((link) => link.styles.get('--constellation-path-length') === '75px'))
  f.controller.dispose()
  for (const link of f.links) link.ownerSVGElement.clientWidth = 720
  f.fire(f.window, 'resize')
  assert.ok(f.links.every((link) => link.styles.get('--constellation-path-length') === '75px'))
})

test('星图走线按六星顺序连接同一网格，闭环与分支也对齐，问候错峰出现', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  const css = readFileSync('src/renderer/src/settingsLanguageConstellation.css', 'utf8')
  const map = html.split('<div class="language-constellation-map">')[1]?.split('</div>')[0] ?? ''
  assert.match(map, /viewBox="0 0 360 100" preserveAspectRatio="none" aria-hidden="true"/u)
  const centers = ['60 0', '180 0', '300 0', '300 100', '180 100', '60 100']
  const paths = [...map.matchAll(/<path\b[^>]*d="M([\d ]+) [QC][\d ]+ (\d+ \d+)"[^>]*>/gu)]
  assert.deepEqual(paths.map(([, start, end]) => [start, end]), [
    ...centers.slice(1).map((end, index) => [centers[index], end]),
    [centers[5], centers[0]], [centers[1], centers[4]]
  ])
  assert.deepEqual(paths.slice(0, 5).map(([tag]) => tag.match(/data-constellation-link="(\d)"/u)?.[1]), ['2', '3', '4', '5', '6'])
  assert.deepEqual([...map.matchAll(/data-constellation-node="(\d)"[\s\S]*?greeting([A-Z][a-z])/gu)]
    .map(([, node, language]) => [node, language]), languages.map((language, index) => [String(index + 1), language]))
  assert.match(map, /lang="ar" dir="rtl"[^>]*greetingAr/u)
  assert.match(css, /grid-template-columns:\s*repeat\(3, minmax\(0, 1fr\)\)/u)
  assert.match(css, /grid-area:\s*2\s*\/\s*1\s*\/\s*3\s*\/\s*-1/u)
  assert.deepEqual([...css.matchAll(/data-constellation-node='(\d)'\]\s*\{\s*grid-area:\s*(\d)\s*\/\s*(\d)/gu)]
    .map(([, , row, column]) => [row, column]), [['1', '1'], ['1', '2'], ['1', '3'], ['3', '3'], ['3', '2'], ['3', '1']])
  assert.match(css, /stroke-dasharray:\s*var\(--constellation-path-length\)/u)
  assert.match(css, /stroke-dashoffset:\s*var\(--constellation-path-length\)/u)
  assert.doesNotMatch(map, /pathLength=/u)
  assert.match(css, /stroke-dashoffset:\s*0\b/u)
  assert.match(css, /is-playing[\s\S]*\.is-drawing[\s\S]*animation:[^;]*var\(--constellation-line-ms\)/u)
  assert.match(css, /is-lit[^\n]*\.language-constellation-greeting\s*\{[^}]*animation:[^;]*80ms/u)
})

test('关于页接线保持更新状态、卡片流式布局及本地化与主题降级', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  const source = readSettingsSource()
  const css = readFileSync('src/renderer/src/settingsLanguageConstellation.css', 'utf8')
  const version = html.match(/<strong\b[^>]*id="current-version"[^>]*>/u)?.[0] ?? ''
  assert.match(version, /tabindex="0"/u)
  assert.match(version, /role="button"/u)
  assert.match(version, /aria-disabled="true"/u)
  assert.match(html, /settingsLanguageConstellation\.css/u)
  assert.ok(html.indexOf('id="language-constellation"') > html.indexOf('id="update-install-hint"'))
  assert.match(source, /createSettingsLanguageConstellation/u)
  assert.match(source, /if \(tabId !== 'about'\) languageConstellation\.cancel\(\)/u)
  assert.match(source, /currentVersion\.removeAttribute\('data-i18n'\)/u)
  assert.match(source, /isAvailable:[\s\S]*latestUpdateStatus\?\.currentVersion/u)
  assert.match(css, /prefers-reduced-motion:\s*no-preference/u)
  assert.match(css, /user-select:\s*text/u)
  assert.match(css, /pointer-events:\s*none/u)
  assert.match(css, /var\(--text-secondary\)/u)
  assert.doesNotMatch(css, /#[\da-f]{3,8}\b|rgba?\(/iu)
  for (const [key, text] of [
    ['greetingZh', '你好'], ['greetingEn', 'Hello'], ['greetingJa', 'こんにちは'],
    ['greetingFr', 'Bonjour'], ['greetingEs', 'Hola'], ['greetingAr', 'مرحبا']
  ]) {
    for (const locale of ['zh-CN', 'en-US'] as const) {
      assert.equal(createTranslator(locale).t(`settings.about.constellation.${key}`), text)
    }
  }
})
