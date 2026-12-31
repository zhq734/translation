import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { DEFAULT_SETTINGS } from '../../../../../../src/shared/contexts/settings/domain/settingsDefaults'
import type { PronunciationResult, TranslateDeltaPayload, TranslatePayload, TranslationHistoryEntry } from '../../../../../../src/shared/types'

const require = createRequire(`${process.cwd()}/package.json`)
const { buildSync } = require('esbuild') as typeof import('esbuild')
const renderer = buildSync({ entryPoints: ['src/renderer/src/popup.ts'], bundle: true, write: false, format: 'iife' }).outputFiles[0].text

class Node extends EventTarget {
  parentElement: Node | null = null
  children: Node[] = []
  attributes = new Map<string, string>()
  dataset: Record<string, string> = {}
  style: Record<string, string> = {}
  className = ''
  value = ''
  disabled = false
  offsetHeight = 220
  clientHeight = 220
  clientWidth = 420
  clientTop = 0
  clientLeft = 0
  scrollHeight = 220
  private text = ''
  classList = {
    // 检查类名；参数为类名，返回是否存在。@author zhenghq
    contains: (name: string) => this.className.split(' ').includes(name),
    // 更新类名；参数为类名和目标状态，返回目标状态。@author zhenghq
    toggle: (name: string, state = !this.classList.contains(name)) => {
      this.className = this.className.split(' ').filter((item) => item && item !== name).concat(state ? [name] : []).join(' ')
      return state
    },
    // 添加类名；参数为类名，无返回值。@author zhenghq
    add: (...names: string[]) => names.forEach((name) => this.classList.toggle(name, true)),
    // 移除类名；参数为类名，无返回值。@author zhenghq
    remove: (...names: string[]) => names.forEach((name) => this.classList.toggle(name, false))
  }

  /** 创建节点；参数为 ID、标签和所属文档。@author zhenghq */
  constructor(public id = '', public tag = 'div', public ownerDocument?: DocumentMock) { super() }
  /** 返回节点及子节点纯文本；无参数。@author zhenghq */
  get textContent(): string { return this.text + this.children.map((child) => child.textContent).join('') }
  /** 替换节点文本；参数为新文本，无返回值。@author zhenghq */
  set textContent(value: string) { this.replaceChildren(); this.text = value }
  /** 返回隐藏状态；无参数。@author zhenghq */
  get hidden(): boolean { return this.attributes.has('hidden') }
  /** 设置隐藏状态；参数为新状态，无返回值。@author zhenghq */
  set hidden(value: boolean) { this.toggleAttribute('hidden', value) }
  /** 读取属性；参数为名称，返回属性值或 null。@author zhenghq */
  getAttribute(name: string) { return this.attributes.get(name) ?? null }
  /** 设置属性；参数为名称和值，无返回值。@author zhenghq */
  setAttribute(name: string, value: string) { this.attributes.set(name, value) }
  /** 移除属性；参数为名称，无返回值。@author zhenghq */
  removeAttribute(name: string) { this.attributes.delete(name) }
  /** 设置布尔属性；参数为名称和状态，无返回值。@author zhenghq */
  toggleAttribute(name: string, value: boolean) { if (value) this.setAttribute(name, ''); else this.removeAttribute(name) }
  /** 挂载或移动节点；参数为节点，无返回值。@author zhenghq */
  append(...nodes: Node[]) { for (const node of nodes) this.insertBefore(node, null) }
  /** 在目标前插入或移动节点；参数为节点及锚点，返回节点。@author zhenghq */
  insertBefore(node: Node, anchor: Node | null) {
    if (node.tag === '#fragment') { for (const child of [...node.children]) this.insertBefore(child, anchor); return node }
    node.remove()
    node.parentElement = this
    this.children.splice(anchor ? this.children.indexOf(anchor) : this.children.length, 0, node)
    return node
  }
  /** 替换子节点；参数为新子节点，无返回值。@author zhenghq */
  replaceChildren(...nodes: Node[]) { this.text = ''; this.children.forEach((child) => { child.parentElement = null }); this.children = []; this.append(...nodes) }
  /** 脱离父节点；无参数，无返回值。@author zhenghq */
  remove() { if (this.parentElement) this.parentElement.children.splice(this.parentElement.children.indexOf(this), 1); this.parentElement = null }
  /** 匹配测试所用选择器；参数为选择器，返回是否匹配。@author zhenghq */
  matches(selector: string): boolean {
    return selector.split(/,\s*/u).some((part) => {
      if (part === 'button[data-tooltip]') return this.tag === 'button' && this.attributes.has('data-tooltip')
      if (part.startsWith('.')) return this.classList.contains(part.slice(1))
      return part === this.tag || part === `#${this.id}`
    })
  }
  /** 查找后代节点；参数为选择器，返回符合条件的节点数组。@author zhenghq */
  querySelectorAll(selector: string): Node[] { return this.children.flatMap((node) => [...(node.matches(selector) ? [node] : []), ...node.querySelectorAll(selector)]) }
  /** 查找首个后代；参数为选择器，返回节点或 null。@author zhenghq */
  querySelector(selector: string) { return this.querySelectorAll(selector)[0] ?? null }
  /** 查找匹配祖先；参数为选择器，返回节点或 null。@author zhenghq */
  closest(selector: string): Node | null { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null }
  /** 判断节点是否在当前子树；参数为节点，返回布尔值。@author zhenghq */
  contains(node: Node | null): boolean { return node === this || Boolean(node && this.children.some((child) => child.contains(node))) }
  /** 检查节点是否仍在文档中；无参数，返回连接状态。@author zhenghq */
  get isConnected(): boolean { return this.ownerDocument?.contains(this) ?? false }
  /** 提供音标卡的定位矩形；无参数，返回测试坐标。@author zhenghq */
  getBoundingClientRect() { return { left: 0, top: 0, right: 100, bottom: 20, width: 100, height: 20 } }
  /** 根据元素禁用和隐藏状态模拟按钮点击；无参数，无返回值。@author zhenghq */
  click() { if (!this.disabled && !this.closestHidden()) this.emit('click') }
  /** 检查祖先是否隐藏；无参数，返回布尔值。@author zhenghq */
  closestHidden(): boolean { return this.hidden || (this.parentElement?.closestHidden() ?? false) }
  /** 派发事件；参数为事件名、目标及单击次数，无返回值。@author zhenghq */
  emit(type: string, target = this, detail = 1) {
    const event = new Event(type)
    Object.defineProperties(event, { target: { value: target }, detail: { value: detail } })
    this.dispatchEvent(event)
  }
  /** 增加下拉选项；参数为选项，无返回值。@author zhenghq */
  add(option: Node) { this.append(option) }
  /** 获取已选选项；无参数，返回选项。@author zhenghq */
  get selectedOptions() { return this.children.filter((child) => child.value === this.value) }
  /** 模拟聚焦；无参数、无返回值。@author zhenghq */
  focus() { this.emit('focus') }
  /** 模拟输入框选区；无参数、无返回值。@author zhenghq */
  setSelectionRange() {}
  /** 禁用测试中的 Canvas 度量；无参数，返回 null。@author zhenghq */
  getContext() { return null }
}

class DocumentMock extends Node {
  documentElement = new Node('html', 'html', this)
  body = new Node('body', 'body', this)
  defaultView = new EventTarget()
  /** 创建文档元素；参数为标签，返回新节点。@author zhenghq */
  createElement(tag: string) { return new Node('', tag, this) }
  /** 创建命名空间元素；参数为命名空间和标签，返回新节点。@author zhenghq */
  createElementNS(_namespace: string, tag: string) { return this.createElement(tag) }
  /** 创建文本节点；参数为文本，返回新节点。@author zhenghq */
  createTextNode(text: string) { const node = this.createElement('#text'); node.textContent = text; return node }
  /** 创建临时文档片段；无参数，返回片段节点。@author zhenghq */
  createDocumentFragment() { return this.createElement('#fragment') }
  /** 查找元素；参数为 ID，返回节点。@author zhenghq */
  getElementById(id: string) { return this.body.querySelector(`#${id}`) }
}

/** 创建异步关卡；类型参数为值类型，返回 Promise 与完成/失败入口。@author zhenghq */
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail })
  return { promise, resolve, reject }
}

/** 等待 IPC 模拟微任务；无参数，返回等待完成的 Promise。@author zhenghq */
async function flush() { for (let index = 0; index < 30; index++) await Promise.resolve() }

/** 生成同原文的独立历史项；参数为 ID 和收藏状态，返回历史记录。@author zhenghq */
function historyEntry(id: string, favorite = false): TranslationHistoryEntry {
  return { id, favorite, sourceText: 'hello', translatedText: '你好', sourceLang: 'en', targetLang: 'zh-CN', origin: 'selection', createdAt: 1 }
}

/** 派发可控键盘事件；参数为目标、键名和时间戳，返回事件是否被阻止。@author zhenghq */
function emitKeydown(node: Node, key: string, timeStamp: number): boolean {
  const event = new Event('keydown', { cancelable: true })
  Object.defineProperties(event, {
    target: { value: node },
    key: { value: key },
    timeStamp: { value: timeStamp },
    repeat: { value: false },
    metaKey: { value: false },
    ctrlKey: { value: false },
    shiftKey: { value: false },
    altKey: { value: false }
  })
  node.dispatchEvent(event)
  return event.defaultPrevented
}

/** 生成无释义的查询结果；参数为查询词，返回音标查询负载。@author zhenghq */
function emptyPronunciation(word: string): PronunciationResult {
  return { status: 'unavailable', word, language: 'en', source: 'dictionaryapi', variants: [] }
}

/** 加载完整 renderer 到契约 DOM 与可控 IPC；参数为窗口高度，返回操控入口和请求记录。@author zhenghq */
async function fixture(height = 240) {
  const document = new DocumentMock()
  document.append(document.documentElement)
  document.documentElement.append(document.body)
  const nodes: Record<string, Node> = {}
  /** 添加控件；参数为父 ID、控件 ID 和元素标签，无返回值。@author zhenghq */
  function put(parent: string, ids: string, tag = 'div') {
    for (const id of ids.split(' ')) {
      const node = new Node(id, tag, document)
      nodes[id] = node
      ;(nodes[parent] ?? document.body).append(node)
    }
  }
  put('', 'popup')
  put('popup', 'selection-view manual-view history-view footer popup-tooltip popup-resize-handle pronunciation-card header')
  put('header', 'language-picker history-title popup-menu-anchor history-menu-anchor')
  put('popup-menu-anchor', 'popup-menu')
  put('popup-menu-anchor', 'popup-menu-toggle', 'button')
  put('history-menu-anchor', 'history-menu')
  put('history-menu-anchor', 'history-menu-toggle', 'button')
  put('language-picker', 'source-lang target-lang', 'select')
  put('popup-menu', 'open-web-reader open-document-translation open-settings', 'button')
  put('header', 'manual-mode open-history close', 'button')
  put('popup', 'pin', 'button')
  put('selection-view', 'source-section-head original ocr-source target-section')
  put('source-section-head', 'source-section-label selection-source-actions')
  put('selection-source-actions', 'read-original copy-original clear-selection favorite-selection', 'button')
  put('ocr-source', 'ocr-source-label ocr-source-text ocr-engine-badge')
  put('target-section', 'selection-result-head result')
  nodes['target-section'].className = 'translation-section-target'
  put('selection-result-head', 'result-section-label selection-provider-slot selection-result-actions')
  put('selection-result-actions', 'speak copy retranslate-selection toggle-translation', 'button')
  put('speak', 'speak-label')
  for (const [id, prefix] of [['speak', 'speak'], ['read-original', 'source-speech']]) {
    for (const name of ['play', 'stop']) {
      const icon = document.createElement('path')
      icon.className = `${prefix}-${name}-icon`
      icon.hidden = name === 'stop'
      nodes[id].append(icon)
    }
  }
  put('selection-provider-slot', 'popup-provider-bar')
  put('popup-provider-bar', 'translation-provider', 'select')
  put('footer', 'footer-provider-slot footer-actions status')
  put('manual-view', 'manual-source manual-count manual-result manual-stale manual-clear manual-submit')
  put('manual-view', 'manual-source-footer manual-result-header')
  put('manual-source-footer', 'manual-source-actions manual-source-end')
  nodes['manual-source-actions'].append(nodes['manual-clear'])
  nodes['manual-source-end'].append(nodes['manual-count'], nodes['manual-submit'])
  put('manual-result-header', 'manual-provider-slot manual-result-actions')
  put('selection-source-actions', 'selection-source-group')
  nodes['selection-source-group'].append(nodes['read-original'], nodes['copy-original'], nodes['clear-selection'])
  nodes['selection-source-actions'].append(nodes['favorite-selection'])
  put('history-view', 'history-list history-search history-empty history-status history-confirm')
  put('history-view', 'history-unstarred history-starred', 'button')
  put('history-unstarred', 'history-unstarred-count')
  put('history-starred', 'history-starred-count')
  put('history-menu', 'history-clear-unfavorited', 'button')
  put('history-confirm', 'history-confirm-message')
  put('history-confirm', 'history-confirm-cancel history-confirm-remove', 'button')
  put('pronunciation-card', 'pronunciation-word pronunciation-variants pronunciation-close')
  const callbacks: Record<string, Array<(value?: any) => void>> = {}
  const timers = new Map<number, () => void>()
  const copies: string[] = [], favoriteWrites: Array<[string, boolean]> = [], retranslateCalls: unknown[][] = []
  const speeches: string[] = []
  const cancelledLookups: string[] = []
  let cancelSpeechCount = 0, hideCount = 0, historyDeletes = 0, nextTimer = 0
  let records = [historyEntry('same-text-other', true), historyEntry('exact')]
  const api = {
    getSettings: async () => ({ ...DEFAULT_SETTINGS, uiLocale: 'zh-CN', speechProvider: 'system' }),
    setSettings: async (patch: object) => ({ ...await api.getSettings(), ...patch }),
    getDocumentPlatformCapability: async () => ({ supported: true }),
    copy: (value: string) => copies.push(value),
    hide: () => { hideCount++ },
    setPronunciationInteraction: () => {},
    setPopupLanguageInteraction: () => {},
    openManualTranslate: () => {},
    cancelPronunciationRequest: (id: string) => { cancelledLookups.push(id) },
    lookupPronunciation: async (word: string, _id: string): Promise<PronunciationResult> => emptyPronunciation(word),
    resizePopup: () => {},
    listTranslationHistory: async () => records,
    setTranslationHistoryFavorite: async (id: string, value: boolean) => {
      favoriteWrites.push([id, value]); records = records.map((entry) => entry.id === id ? { ...entry, favorite: value } : entry); return records
    },
    deleteTranslationHistory: async (id: string) => { historyDeletes++; records = records.filter((entry) => entry.id !== id); return records },
    clearUnfavoritedTranslationHistory: async () => { historyDeletes++; records = records.filter((entry) => entry.favorite); return records },
    clearSelectionTranslation: async () => 20,
    retranslate: async (...args: unknown[]) => { retranslateCalls.push(args) },
    translateManual: async (_request: { text: string }) => {}
  }
  /** 登记测试计时器；参数为回调，返回计时器编号。@author zhenghq */
  function setTimer(callback: () => void) { timers.set(++nextTimer, callback); return nextTimer }
  /** 清除测试计时器；参数为编号，无返回值。@author zhenghq */
  function clearTimer(id: number) { timers.delete(id) }
  const window = Object.assign(document.defaultView, {
    api: new Proxy(api, { get(target, name: string) {
      if (name.startsWith('on')) return (callback: (value?: unknown) => void) => { (callbacks[name] ??= []).push(callback); return () => {} }
      return target[name as keyof typeof target]
    } }),
    innerWidth: 420, innerHeight: height, setTimeout: setTimer, clearTimeout: clearTimer, setInterval: setTimer, clearInterval: clearTimer,
    matchMedia: () => new EventTarget(),
    getSelection: () => null,
    speechSynthesis: Object.assign(new EventTarget(), {
      speak: (utterance: { text: string }) => speeches.push(utterance.text),
      cancel: () => { cancelSpeechCount++ },
      getVoices: () => ['en-US', 'zh-CN'].map((lang) => ({ lang, name: lang, localService: true }))
    }),
    SpeechSynthesisUtterance: class { constructor(public text: string) {} }
  })
  runInNewContext(renderer, {
    window, document, Element: Node, HTMLElement: Node,
    Option: class extends Node { constructor(label: string, value: string) { super('', 'option'); this.textContent = label; this.value = value } },
    SpeechSynthesisUtterance: window.SpeechSynthesisUtterance,
    setTimeout: setTimer, clearTimeout: clearTimer, getComputedStyle: () => ({}), Event, CustomEvent: Event
  })
  await flush()
  /** 推送一个真实 IPC 监听事件；参数为事件名和负载，无返回值。@author zhenghq */
  function push(name: string, payload?: unknown) { assert.ok(callbacks[name], name); callbacks[name].forEach((callback) => callback(payload)) }
  return {
    nodes, api, copies, speeches, cancelledLookups, favoriteWrites, retranslateCalls, push,
    cancels: () => cancelSpeechCount, hides: () => hideCount, deletes: () => historyDeletes,
    records: () => records,
    advance: (steps: number) => { for (let index = 0; index < steps; index++) for (const [id, callback] of [...timers]) { if (timers.delete(id)) callback() } },
    loading: (requestId: number, extra: Partial<TranslatePayload> = {}) => push('onResult', { requestId, origin: 'selection', original: 'hello', ok: true, loading: true, ...extra }),
    result: (requestId: number, extra: Partial<TranslatePayload> & { historyId?: string } = {}) => push('onResult', { requestId, origin: 'selection', original: 'hello', translation: '你好', ok: true, progressive: false, sourceLang: 'en', targetLang: 'zh-CN', ...extra }),
    delta: (requestId: number, delta: string, origin: TranslateDeltaPayload['origin'] = 'selection') => push('onTranslateDelta', { requestId, delta, origin, sequence: 0, final: false }),
    clickHistory: (id: string, selector: string) => {
      const button = nodes['history-list'].querySelectorAll('.history-item').find((item) => item.dataset.historyId === id)?.querySelector(selector)
      assert.ok(button, `${id} ${selector}`)
      nodes['history-list'].emit('click', button)
    }
  }
}

/** 验证历史页两个导航入口的独立含义及草稿复用；无参数、无返回值。@author zhenghq */
test('历史顶栏：键盘按钮始终打开手动翻译，历史按钮返回原视图', async () => {
  const h = await fixture(), n = h.nodes
  let focused = 0, opened = 0
  n['manual-source'].addEventListener('focus', () => { focused++ })
  h.api.openManualTranslate = () => { opened++; h.push('onManualTranslateOpen') }

  n['open-history'].click()
  assert.equal(n['manual-mode'].hidden, false)
  assert.equal(n['manual-mode'].getAttribute('aria-pressed'), 'false')
  n['open-history'].click()
  assert.equal(n['selection-view'].hidden, false)
  n['open-history'].click()
  n['manual-mode'].click()
  assert.equal(n['history-view'].hidden, true)
  assert.equal(n['manual-view'].hidden, false)
  n['manual-source'].value = '保留草稿'
  n['manual-source'].emit('input')

  n['open-history'].click()
  assert.equal(n['manual-mode'].getAttribute('aria-pressed'), 'false')
  n['open-history'].click()
  assert.equal(n['manual-view'].hidden, false)
  n['open-history'].click()
  n['manual-mode'].click()
  assert.equal(n['manual-view'].hidden, false)
  assert.equal(n['manual-source'].value, '保留草稿')
  assert.equal(focused, 2)
  assert.equal(opened, 2)
  n['manual-mode'].click()
  assert.equal(n['selection-view'].hidden, false)
})

/** 验证手动原译文控件复用、有效译文门槛、精确收藏和清空隔离；无参数、无返回值。@author zhenghq */
test('手动工具栏：使用草稿朗读和复制，只允许对当前有效译文操作', async () => {
  const h = await fixture(), n = h.nodes
  h.result(9, { historyId: 'same-text-other' })
  await flush()
  h.push('onManualTranslateOpen')
  assert.deepEqual(n['manual-source-actions'].children.map((node) => node.id), ['read-original', 'copy-original', 'manual-clear'])
  assert.deepEqual(n['manual-result-actions'].children.map((node) => node.id), ['speak', 'copy'])
  assert.deepEqual(n['manual-source-end'].children.map((node) => node.id), ['favorite-selection', 'manual-count', 'manual-submit'])
  assert.equal(n['popup-provider-bar'].parentElement?.id, 'manual-provider-slot')
  for (const id of ['read-original', 'copy-original', 'manual-clear', 'favorite-selection', 'copy', 'speak']) {
    assert.equal(n[id].disabled, true, `${id} 空态禁用`)
  }
  n['manual-source'].value = 'hello'
  n['manual-source'].emit('input')
  n['copy-original'].click()
  n['read-original'].click()
  assert.deepEqual(h.copies, ['hello'])
  assert.deepEqual(h.speeches, ['hello'])
  h.api.translateManual = async () => {
    h.loading(10, { origin: 'manual' })
    assert.equal(n.speak.disabled, true)
    assert.equal(n.copy.disabled, true)
    assert.equal(n['favorite-selection'].disabled, true)
    h.result(10, { origin: 'manual', translation: '手动译文', historyId: 'exact' })
  }
  n['manual-submit'].click()
  await flush()
  n.copy.click()
  n.speak.click()
  n['favorite-selection'].click()
  await flush()
  assert.deepEqual(h.copies, ['hello', '手动译文'])
  assert.deepEqual(h.speeches, ['hello', '手动译文'])
  assert.deepEqual(h.favoriteWrites, [['exact', true]])
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'true')

  n['open-history'].click()
  await flush()
  n['history-starred'].click()
  h.clickHistory('exact', '.history-favorite')
  await flush()
  n['open-history'].click()
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'false')
  n['manual-source'].value = '修改原文'
  n['manual-source'].emit('input')
  for (const id of ['favorite-selection', 'copy', 'speak']) assert.equal(n[id].disabled, true, `${id} 过期禁用`)
  n['read-original'].click()
  n['manual-clear'].click()
  assert.equal(n['manual-source'].value, '')
  assert.equal(n['read-original'].getAttribute('aria-pressed'), 'false')
  assert.equal(h.deletes(), 0)
  h.push('onSelectionMode')
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'true', '划词自身的收藏状态仍保留')
  assert.equal(n.result.textContent, '你好')
})

/** 验证手动输入框三击空格自动翻译，并用最终译文替换输入框内容；无参数，返回无。@author zhenghq */
test('手动输入框：三击空格自动翻译并替换原文', async () => {
  const h = await fixture(), input = h.nodes['manual-source']
  const requests: string[] = []
  h.push('onManualTranslateOpen')
  h.api.translateManual = async ({ text }) => {
    requests.push(text)
    h.loading(10, { origin: 'manual', original: text })
  }
  input.value = 'hello'
  input.emit('input')
  for (const timeStamp of [10, 100]) {
    assert.equal(emitKeydown(input, ' ', timeStamp), false)
    input.value += ' '
    input.emit('input')
  }
  assert.equal(emitKeydown(input, ' ', 180), true)
  assert.deepEqual(requests, ['hello'])
  h.result(10, { origin: 'manual', original: 'hello', translation: '你好' })
  await flush()
  assert.equal(input.value, '你好')
})

/** 验证清空后丢弃迟到的成功、流式片段和请求异常，并允许下一次翻译；无参数、无返回值。@author zhenghq */
test('手动清空隔离未完成的请求，之后仍可翻译并复制无历史记录的结果', async () => {
  const h = await fixture(), n = h.nodes
  h.push('onManualTranslateOpen')
  n['manual-source'].value = 'hello'
  n['manual-source'].emit('input')
  const request = deferred<void>()
  h.api.translateManual = () => {
    h.loading(10, { origin: 'manual' })
    return request.promise
  }
  n['manual-submit'].click()
  n['manual-clear'].click()
  const empty = n['manual-result'].textContent
  h.delta(10, '迟到片段', 'manual')
  h.result(10, { origin: 'manual', translation: '迟到译文', historyId: 'exact' })
  n['manual-source'].value = 'hello'
  n['manual-source'].emit('input')
  assert.equal(n['manual-submit'].disabled, true, '旧请求未退出时不能提交相同文本')
  request.reject(new Error('迟到异常'))
  await flush()
  assert.equal(n['manual-result'].textContent, empty)
  assert.equal(n.status.textContent, '')
  for (const id of ['copy', 'speak', 'favorite-selection']) assert.equal(n[id].disabled, true)
  assert.equal(h.deletes(), 0)

  assert.equal(n['manual-source'].value, 'hello', '迟到的失败不能清空新草稿')
  assert.equal(n['manual-submit'].disabled, false)
  h.api.translateManual = async () => {
    h.loading(11, { origin: 'manual' })
    h.result(11, { origin: 'manual', ok: false, error: '翻译失败', historyId: 'exact' })
  }
  n['manual-submit'].click()
  await flush()
  for (const id of ['copy', 'speak', 'favorite-selection']) assert.equal(n[id].disabled, true)

  h.api.translateManual = async () => {
    h.loading(12, { origin: 'manual' })
    h.result(12, { origin: 'manual', translation: '新译文' })
  }
  n['manual-submit'].click()
  await flush()
  assert.equal(n['favorite-selection'].disabled, true)
  n.copy.click()
  assert.deepEqual(h.copies, ['新译文'])
})

test('原文复制、原译文朗读与折叠：空态常驻，折叠不影响完整内容操作', async () => {
  const h = await fixture(), n = h.nodes
  for (const id of ['read-original', 'copy-original', 'clear-selection', 'favorite-selection', 'speak', 'copy', 'retranslate-selection', 'toggle-translation']) {
    assert.equal(n[id].hidden, false, `${id} 常驻`)
    assert.equal(n[id].disabled, true, `${id} 空态禁用`)
  }
  h.loading(10)
  assert.equal(n['retranslate-selection'].disabled, true)
  h.result(10)
  n['copy-original'].click()
  n['toggle-translation'].click()
  assert.equal(n.result.hidden, true)
  assert.equal(n['selection-result-head'].hidden, false)
  assert.equal(n['toggle-translation'].getAttribute('aria-expanded'), 'false')
  n.copy.click()
  assert.deepEqual(h.copies, ['hello', '你好'])
  n['read-original'].click()
  assert.equal(n['read-original'].getAttribute('aria-pressed'), 'true')
  assert.equal(n['read-original'].querySelector('.source-speech-stop-icon')?.hidden, false)
  n.speak.click()
  assert.equal(n['read-original'].getAttribute('aria-pressed'), 'false')
  assert.equal(n['read-original'].querySelector('.source-speech-stop-icon')?.hidden, true)
  assert.equal(n.speak.querySelector('.speak-stop-icon')?.hidden, false)
  assert.deepEqual(h.speeches, ['hello', '你好'])
  n['toggle-translation'].click()
  assert.equal(n.result.hidden, false)
  assert.equal(n.result.textContent, '你好')
})

test('清空停止朗读与流式揭示，并以 IPC 分界隔离旧 loading/delta/result、恢复新划词', async () => {
  const h = await fixture(), n = h.nodes
  const barrier = deferred<number>()
  let clears = 0
  h.api.clearSelectionTranslation = () => { clears++; return barrier.promise }
  h.loading(10)
  n['read-original'].click()
  h.delta(10, '旧片段')
  h.advance(1)
  const before = h.cancels()
  n['clear-selection'].click()
  assert.equal(clears, 1)
  assert.ok(h.cancels() > before)
  assert.equal(n['read-original'].getAttribute('aria-pressed'), 'false')
  h.loading(19, { original: '迟到加载' })
  h.delta(19, '迟到增量')
  h.result(19, { translation: '迟到结果', historyId: 'exact' })
  h.advance(10)
  assert.equal(n.original.textContent, '')
  assert.equal(n.result.textContent, '')
  assert.equal(n['favorite-selection'].disabled, true)
  h.loading(21, { original: '新原文' })
  h.delta(21, '新增量')
  assert.equal(n.original.textContent, '', '分界返回前不能提前恢复')
  barrier.resolve(20)
  await flush()
  h.advance(8)
  assert.equal(n.original.textContent, '新原文')
  assert.equal(n.result.textContent, '新增量')
  h.result(20, { translation: '过期结果' })
  h.result(21, { original: '新原文', translation: '新译文' })
  assert.equal(n.result.textContent, '新译文')
  assert.equal(h.hides(), 0)
  assert.equal(h.deletes(), 0)
})

test('已发出的重译迟到结束时不能解锁或覆盖新划词请求', async () => {
  const h = await fixture(), n = h.nodes
  const pendingRetranslation = deferred<void>()
  h.api.retranslate = () => pendingRetranslation.promise
  h.result(10)
  n['retranslate-selection'].click()
  await flush()
  h.loading(11)
  n['clear-selection'].click()
  await flush()
  h.loading(21, { original: '新划词' })
  h.loading(11, { original: '旧重译' })
  h.delta(11, '旧增量')
  h.result(11, { translation: '旧结果', historyId: 'exact' })
  pendingRetranslation.reject(new Error('旧重译失败'))
  await flush()
  assert.equal(n.original.textContent, '新划词')
  assert.equal(n.result.classList.contains('loading'), true)
  assert.equal(n['retranslate-selection'].disabled, true)
  assert.equal(n['favorite-selection'].disabled, true)
  h.result(21, { original: '新划词', translation: '新结果' })
  assert.equal(n.result.textContent, '新结果')
  assert.equal(n['retranslate-selection'].disabled, false)
})

test('清空取消正在运行的词典查询与播放，离开划词会话后定时查词不再启动', async () => {
  const h = await fixture(), n = h.nodes
  const lookup = deferred<PronunciationResult>()
  const lookupIds: string[] = []
  h.api.lookupPronunciation = (_word, id) => { lookupIds.push(id); return lookup.promise }
  h.result(10, { original: 'hello world' })
  const [first, second] = n.original.querySelectorAll('.pronunciation-word-token')
  n.original.emit('click', first)
  h.advance(1)
  await flush()
  assert.equal(n['pronunciation-card'].hidden, false)
  assert.deepEqual(h.speeches, ['hello'])
  n.original.emit('click', second)
  n['clear-selection'].click()
  assert.deepEqual(h.cancelledLookups, lookupIds)
  assert.equal(lookupIds.length, 1)
  lookup.resolve(emptyPronunciation('hello'))
  await flush()
  h.advance(3)
  assert.equal(n['pronunciation-card'].hidden, true)
  assert.deepEqual(h.speeches, ['hello'])

  h.loading(21, { original: 'world' })
  h.result(21, { original: 'world' })
  const word = n.original.querySelector('.pronunciation-word-token')
  assert.ok(word)
  n.original.emit('click', word)
  h.push('onManualTranslateOpen')
  h.advance(3)
  await flush()
  assert.equal(n['pronunciation-card'].hidden, true)
  assert.deepEqual(h.speeches, ['hello'])
})

test('收藏精确使用 historyId，历史页双向同步；没有历史记录的译文仍可复制', async () => {
  const h = await fixture(), n = h.nodes
  const lookup = deferred<TranslationHistoryEntry[]>()
  h.api.listTranslationHistory = () => lookup.promise
  h.result(10, { historyId: 'exact' })
  assert.equal(n['favorite-selection'].disabled, true)
  lookup.resolve(h.records())
  await flush()
  assert.equal(n['favorite-selection'].disabled, false)
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'false')
  h.api.listTranslationHistory = async () => h.records()
  n['favorite-selection'].click()
  assert.equal(n['favorite-selection'].disabled, true)
  await flush()
  assert.deepEqual(h.favoriteWrites, [['exact', true]])
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'true')
  n['open-history'].click()
  await flush()
  n['history-starred'].click()
  assert.equal(n['history-list'].querySelectorAll('.history-item').find((item) => item.dataset.historyId === 'exact')?.querySelector('.history-favorite')?.getAttribute('aria-pressed'), 'true')
  h.clickHistory('exact', '.history-favorite')
  await flush()
  n['open-history'].click()
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'false')
  h.result(11)
  assert.equal(n['favorite-selection'].disabled, true)
  n.copy.click()
  assert.deepEqual(h.copies, ['你好'])
})

test('设置保存中的重译与旧收藏完成不得越过清空，即使新划词原文和 historyId 相同', async () => {
  const h = await fixture(), n = h.nodes
  h.result(10, { historyId: 'exact' })
  await flush()
  const mutation = deferred<TranslationHistoryEntry[]>()
  h.api.setTranslationHistoryFavorite = () => mutation.promise
  n['favorite-selection'].click()
  const settings = deferred<Awaited<ReturnType<typeof h.api.setSettings>>>()
  let saves = 0
  h.api.setSettings = () => { saves++; return settings.promise }
  n['retranslate-selection'].click()
  n['retranslate-selection'].click()
  assert.equal(saves, 1)
  assert.equal(n['retranslate-selection'].disabled, true)
  n['clear-selection'].click()
  await flush()
  h.loading(21)
  h.result(21, { historyId: 'exact', translation: '新译文' })
  await flush()
  settings.resolve(await h.api.getSettings())
  mutation.resolve([historyEntry('exact', true)])
  await flush()
  assert.equal(h.retranslateCalls.length, 0)
  assert.equal(n['retranslate-selection'].disabled, false)
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'false')
  assert.equal(n.result.textContent, '新译文')
})

/** 验证跨清空的历史写入不会覆盖新会话已加载的历史和星标；无参数，返回测试完成的 Promise。@author zhenghq */
test('历史页旧写入响应不能回填清空后新会话的历史列表', async () => {
  const h = await fixture(), n = h.nodes
  h.result(10, { historyId: 'exact' })
  await flush()
  n['open-history'].click()
  await flush()
  const write = deferred<TranslationHistoryEntry[]>()
  h.api.setTranslationHistoryFavorite = () => write.promise
  h.clickHistory('exact', '.history-favorite')
  n['open-history'].click()
  n['clear-selection'].click()
  await flush()
  h.api.listTranslationHistory = async () => [historyEntry('exact'), historyEntry('new')]
  h.loading(21)
  h.result(21, { historyId: 'exact' })
  await flush()
  n['open-history'].click()
  await flush()
  write.resolve([historyEntry('exact', true)])
  await flush()
  assert.deepEqual(n['history-list'].querySelectorAll('.history-item').map((entry) => entry.dataset.historyId), ['exact', 'new'])
  n['open-history'].click()
  assert.equal(n['favorite-selection'].getAttribute('aria-pressed'), 'false')
})

/** 验证顶栏随历史视图切换，退出后保留语言和原翻译模式；无参数，返回测试完成的 Promise。@author zhenghq */
test('历史顶栏显示标题和历史菜单，退出后恢复语言选择', async () => {
  const h = await fixture(), n = h.nodes
  /** 检查翻译专用控件的显隐；参数为是否打开历史，无返回值。@author zhenghq */
  function assertHeader(history: boolean): void {
    for (const id of ['source-lang', 'target-lang', 'popup-menu-toggle']) {
      assert.equal(n[id].closestHidden(), history, id)
    }
    assert.equal(n['history-title'].closestHidden(), !history)
    assert.equal(n['history-menu-toggle'].closestHidden(), !history)
    assert.equal(n['manual-mode'].closestHidden(), false)
    assert.equal(n['open-history'].closestHidden(), false)
  }
  const languages = [n['source-lang'].value, n['target-lang'].value]
  assertHeader(false)
  n['open-history'].click()
  await flush()
  assertHeader(true)
  n['open-history'].click()
  assertHeader(false)
  assert.equal(n['selection-view'].hidden, false)
  h.push('onManualTranslateOpen')
  n['manual-source'].value = '手动翻译草稿'
  n['manual-source'].emit('input')
  n['open-history'].click()
  assertHeader(true)
  n['open-history'].click()
  assertHeader(false)
  assert.equal(n['manual-view'].hidden, false)
  assert.equal(n['manual-source'].value, '手动翻译草稿')
  assert.deepEqual([n['source-lang'].value, n['target-lang'].value], languages)
})

/** 验证打开历史时采用实际窗口高度并保留列表滚动；无参数，返回测试完成的 Promise。@author zhenghq */
test('历史按实际窗口高度布局并按分类恢复滚动', async () => {
  const h = await fixture(480), n = h.nodes
  // 模拟上一轮测量预计窗口会缩小，但实际窗口尚未变化。
  n.popup.classList.add('compact-height')
  n['open-history'].click()
  await flush()
  assert.equal(n.popup.classList.contains('compact-height'), false)
  const list = n['history-list']
  list.scrollTop = 160
  n['history-starred'].click()
  assert.equal(list.scrollTop, 0)
  list.scrollTop = 75
  n['history-unstarred'].click()
  assert.equal(list.scrollTop, 160)
  n['open-history'].click()
  n['open-history'].click()
  await flush()
  assert.equal(list.scrollTop, 160)
  n['history-starred'].click()
  assert.equal(list.scrollTop, 75)
})

/** 验证历史分类互斥，并保留数量、搜索和展开状态；无参数，返回测试完成的 Promise。@author zhenghq */
test('历史只显示当前分类，收藏即时移动，独立保留搜索及展开状态', async () => {
  const h = await fixture(), n = h.nodes
  const list = n['history-list'], search = n['history-search']
  const unstarred = n['history-unstarred'], starred = n['history-starred']
  n['open-history'].click()
  await flush()
  assert.equal(unstarred.getAttribute('aria-pressed'), 'true')
  assert.equal(n['history-unstarred-count'].textContent, '1')
  assert.equal(n['history-starred-count'].textContent, '1')
  assert.deepEqual(list.querySelectorAll('.history-item').map((entry) => entry.dataset.historyId), ['exact'])
  search.value = '划词'
  search.emit('input')
  assert.equal(list.querySelectorAll('.history-item').length, 1)
  h.clickHistory('exact', '.history-summary')
  assert.equal(list.querySelector('.history-details')?.hidden, false)
  starred.click()
  assert.equal(search.value, '')
  assert.deepEqual(list.querySelectorAll('.history-item').map((entry) => entry.dataset.historyId), ['same-text-other'])
  search.value = '无匹配'
  search.emit('input')
  assert.equal(list.querySelectorAll('.history-item').length, 0)
  assert.equal(n['history-empty'].textContent, '没有匹配的翻译')
  unstarred.click()
  assert.equal(search.value, '划词')
  assert.equal(list.querySelector('.history-details')?.hidden, false)
  n['open-history'].click()
  n['open-history'].click()
  await flush()
  assert.equal(search.value, '划词')
  assert.equal(list.querySelector('.history-details')?.hidden, false)
  h.clickHistory('exact', '.history-favorite')
  await flush()
  assert.equal(list.querySelectorAll('.history-item').length, 0)
  assert.equal(n['history-starred-count'].textContent, '2')
  starred.click()
  assert.equal(search.value, '无匹配')
  search.value = ''
  search.emit('input')
  assert.equal(list.querySelectorAll('.history-item').length, 2)
})

/** 验证详情操作、清空范围和确认取消；无参数，返回测试完成的 Promise。@author zhenghq */
test('历史详情可复制，删除与清空均需确认且不会误删收藏', async () => {
  const h = await fixture(), n = h.nodes
  n['open-history'].click()
  await flush()
  assert.equal(n['history-list'].querySelector('.history-details')?.hidden, true)
  h.clickHistory('exact', '.history-summary')
  h.clickHistory('exact', '.history-copy')
  assert.deepEqual(h.copies, ['你好'])
  h.clickHistory('exact', '.history-delete')
  assert.equal(n['history-confirm'].hidden, false)
  assert.equal(h.deletes(), 0)
  n['history-confirm-cancel'].click()
  assert.equal(n['history-confirm'].hidden, true)
  assert.equal(h.deletes(), 0)
  n['history-menu-toggle'].click()
  n['history-menu'].emit('click', n['history-clear-unfavorited'])
  assert.match(n['history-confirm-message'].textContent, /1 条未收藏/u)
  let focusReturned = false
  n['history-menu-toggle'].addEventListener('focus', () => { focusReturned = true })
  n['history-confirm-cancel'].click()
  assert.equal(focusReturned, true)
  n['history-menu-toggle'].click()
  n['history-menu'].emit('click', n['history-clear-unfavorited'])
  n['history-confirm-remove'].click()
  await flush()
  assert.equal(h.deletes(), 1)
  assert.deepEqual(h.records().map((entry) => entry.id), ['same-text-other'])
  assert.equal(n['history-list'].querySelectorAll('.history-item').length, 0)
  n['history-starred'].click()
  assert.equal(n['history-menu-toggle'].closestHidden(), true)
  assert.equal(n['history-list'].querySelectorAll('.history-item').length, 1)
})

/** 验证渐进揭示严格以最终译文收尾；无参数，返回测试完成的 Promise。@author zhenghq */
test('清空后恢复的流式请求收到最终译文后忽略同序号迟到增量', async () => {
  const h = await fixture(), n = h.nodes
  h.result(10)
  n['clear-selection'].click()
  await flush()
  h.loading(21)
  h.delta(21, '正')
  h.advance(1)
  h.result(21, { translation: '正确译文', progressive: true })
  h.delta(21, '迟到增量')
  h.advance(16)
  assert.equal(n.result.textContent, '正确译文')
})

test('重译未完成时不重入，切换手动/OCR/历史时共享操作移入对应区域并保留会话', async () => {
  const h = await fixture(), n = h.nodes
  h.result(10)
  const gate = deferred<void>()
  let requests = 0
  h.api.retranslate = () => { requests++; h.loading(11); return gate.promise }
  n['retranslate-selection'].click()
  await flush()
  n['retranslate-selection'].click()
  assert.equal(requests, 1)
  h.result(11)
  assert.equal(n['retranslate-selection'].disabled, true)
  gate.resolve()
  await flush()
  assert.equal(n['retranslate-selection'].disabled, false)
  assert.deepEqual(n['selection-result-actions'].children.map((node) => node.id), ['speak', 'copy', 'retranslate-selection', 'toggle-translation'])
  n['toggle-translation'].click()
  h.push('onManualTranslateOpen')
  n['manual-source'].value = '保留草稿'
  n['manual-source'].emit('input')
  for (const mode of ['manual', 'history', 'ocr']) {
    if (mode === 'history') n['open-history'].click()
    if (mode === 'ocr') {
      h.push('onSelectionMode')
      assert.equal(n.result.hidden, true, '模式切回保持原划词折叠')
      h.loading(12, { origin: 'ocr', ocrText: '扫描原文' })
      h.result(12, { origin: 'ocr', ocrText: '扫描原文', translation: '扫描结果' })
      assert.equal(n.result.hidden, false)
      assert.equal(n['result-section-label'].hidden, true)
      assert.equal(n['selection-source-actions'].hidden, false)
      assert.equal(n['popup-provider-bar'].parentElement?.id, 'selection-provider-slot')
      assert.equal(n.speak.parentElement?.id, 'selection-result-actions')
    }
    assert.equal(n['popup-provider-bar'].parentElement?.id, mode === 'manual' ? 'manual-provider-slot' : mode === 'ocr' ? 'selection-provider-slot' : 'footer-provider-slot', mode)
    assert.equal(n.speak.parentElement?.id, mode === 'manual' ? 'manual-result-actions' : mode === 'ocr' ? 'selection-result-actions' : 'footer-actions', mode)
    assert.equal(n.copy.parentElement?.id, mode === 'manual' ? 'manual-result-actions' : mode === 'ocr' ? 'selection-result-actions' : 'footer-actions', mode)
    assert.equal(n['selection-source-actions'].hidden, mode !== 'ocr', mode)
  }
  h.push('onManualTranslateOpen')
  assert.equal(n['manual-source'].value, '保留草稿')
  h.push('onSelectionMode')
  h.loading(13)
  assert.equal(n['popup-provider-bar'].parentElement, n['selection-provider-slot'])
  assert.equal(n['selection-result-actions'].children[0], n.speak)
  assert.equal(n['selection-result-actions'].children[1], n.copy)
})

/** 验证截图翻译复用原文及译文操作且不丢失 OCR 原始空白；无参数，返回验证完成状态。@author zhenghq */
test('OCR 共用工具栏：复制和朗读原文、复制译文、折叠及重译均作用于当前截图', async () => {
  const h = await fixture(), n = h.nodes
  h.result(1, { original: '旧划词' })
  const payload = { origin: 'ocr' as const, original: '清洗后', ocrText: '清洗后', ocrRawText: 'Raw OCR\n  text', ocrEngine: 'system' as const }
  h.loading(2, payload)
  assert.equal(n['copy-original'].disabled, false)
  assert.equal(n['retranslate-selection'].disabled, true)
  h.result(2, { ...payload, translation: '截图译文' })
  assert.equal(n['ocr-source-text'].textContent, payload.ocrRawText)
  assert.equal(n['ocr-engine-badge'].hidden, false)
  assert.equal(n['copy-original'].disabled, false)
  assert.equal(n['read-original'].disabled, false)
  n['copy-original'].click()
  n['read-original'].click()
  n.copy.click()
  await flush()
  assert.deepEqual(h.copies, [payload.ocrRawText, '截图译文'])
  assert.equal(h.speeches.at(-1), payload.ocrRawText)
  n['toggle-translation'].click()
  assert.equal(n.result.hidden, true)
  n['toggle-translation'].click()
  assert.equal(n.result.hidden, false)
  n['retranslate-selection'].click()
  await flush()
  assert.equal(h.retranslateCalls.length, 1)
  assert.equal(h.retranslateCalls[0][2], 'ocr')
})

/** 验证 OCR 清空分界、迟到结果隔离与错误态不可操作；无参数，返回验证完成状态。@author zhenghq */
test('OCR 共用清空：旧结果和流式片段不回填，新截图及识别错误均不会沿用旧原文', async () => {
  const h = await fixture(), n = h.nodes
  h.loading(10, { origin: 'ocr', ocrText: '旧截图' })
  n['clear-selection'].click()
  await flush()
  assert.equal(n['ocr-source'].hidden, true)
  assert.equal(n['copy-original'].disabled, true)
  h.result(10, { origin: 'ocr', ocrText: '迟到截图' })
  h.delta(10, '迟到译文', 'ocr')
  assert.equal(n.result.textContent, '')
  h.loading(21, { origin: 'ocr', original: '识别中' })
  assert.equal(n['copy-original'].disabled, true)
  h.result(21, { origin: 'ocr', ok: false, ocrCode: 'permission' })
  assert.equal(n['ocr-source-text'].classList.contains('ocr-error'), true)
  assert.equal(n['copy-original'].disabled, true)
  assert.equal(n['read-original'].disabled, true)
  assert.equal(n['retranslate-selection'].disabled, true)
  h.loading(22, { origin: 'ocr', ocrText: '新截图' })
  h.result(22, { origin: 'ocr', ocrText: '新截图' })
  assert.equal(n['copy-original'].disabled, false)
  assert.equal(n['ocr-source-text'].textContent, '新截图')
})
