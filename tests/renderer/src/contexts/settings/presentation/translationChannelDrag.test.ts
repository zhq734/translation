import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { setImmediate } from 'node:timers/promises'
import { createContext, runInContext } from 'node:vm'
import { normalizeSettings } from '../../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import { getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel } from '../../../../../../src/shared/contexts/translation/domain/translationProviders.ts'
import type { Settings } from '../../../../../../src/shared/types.ts'
import { translatorForTest } from '../../../../../helpers/i18n.ts'

const ts: typeof import('typescript') = createRequire(`${process.cwd()}/package.json`)('typescript')
const source = ts.createSourceFile('settings.ts', readSettingsSource(), ts.ScriptTarget.Latest, true)
const renderer = source.statements.filter((node) =>
  (ts.isFunctionDeclaration(node) && /TranslationChannel/u.test(node.name?.text ?? ''))
  || (ts.isVariableStatement(node) && node.declarationList.declarations.some(({ name }) => /^translationChannel(?:OrderBusy|Drag|Drop)/u.test(name.getText(source))))
).map((node) => node.getText(source)).join('\n')
const program = ts.transpileModule(renderer, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

/** 模拟原生拖放相关的最小元素行为。 @author zhenghq */
class Element extends EventTarget {
  children: Element[] = []
  parentElement: Element | null = null
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  className = ''
  disabled = false
  draggable = false

  /** 追加子节点并记录父元素。 @param children 子节点。 @returns 无返回值。 @author zhenghq */
  append(...children: Element[]): void {
    for (const child of children) child.parentElement = this
    this.children.push(...children)
  }

  /** 模拟重绘移除旧节点。 @param children 新子节点。 @returns 无返回值。 @author zhenghq */
  replaceChildren(...children: Element[]): void {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...children)
  }

  /** 更新属性。 @param key 属性名。 @param value 属性值。 @returns 无返回值。 @author zhenghq */
  setAttribute(key: string, value: string): void { this.attributes[key] = value }

  /** 检查目标是否仍在本行内。 @param target 事件目标。 @returns 是否包含目标。 @author zhenghq */
  contains(target: Element | null): boolean { return this === target || this.children.some((child) => child.contains(target)) }

  /** 模拟行边界。 @returns 用于区分行上半和下半的矩形数据。 @author zhenghq */
  getBoundingClientRect() { return { top: 10, height: 40 } }
}

/** 创建原生传输数据的替身。 @returns MIME 类型、数据和拖放效果接口。 @author zhenghq */
function transfer() {
  const data = new Map<string, string>()
  return {
    effectAllowed: 'uninitialized', dropEffect: 'none',
    /** 读取传输数据类型。 @returns 已设置的 MIME 类型。 @author zhenghq */
    get types() { return [...data.keys()] },
    /** 写入拖动数据。 @param type MIME 类型。 @param value 数据值。 @returns 无返回值。 @author zhenghq */
    setData(type: string, value: string) { data.set(type, value) },
    /** 读取拖动数据。 @param type MIME 类型。 @returns 数据值。 @author zhenghq */
    getData(type: string) { return data.get(type) ?? '' }
  }
}

/** 直接派发给 Renderer 注册的原生事件监听器。 @param target 事件节点。 @param type 事件名。 @param dataTransfer 传输数据。 @param clientY 鼠标纵坐标。 @param relatedTarget 离开行时的目标。 @returns 已派发的事件。 @author zhenghq */
function dragEvent(target: Element, type: string, dataTransfer: ReturnType<typeof transfer>, clientY = 15, relatedTarget: Element | null = null) {
  const event = Object.assign(new Event(type, { cancelable: true }), { dataTransfer, clientY, relatedTarget })
  target.dispatchEvent(event)
  return event
}

const initial = normalizeSettings({
  aiTranslationModels: [{ id: 'a', name: 'A', model: 'model-a' }, { id: 'b', name: 'B', model: 'model-b' }],
  translationChannelOrder: ['ai:a', 'microsoft', 'ai:b', 'google']
})
const initialOrder = getTranslationChannels(initial).map(({ id }) => id)

/** 装载实际 Renderer 通道函数和事件接线。 @param settings 初始设置。 @param beforeSave IPC 写入前的可控等待。 @returns 列表、设置广播和 IPC 记录。 @author zhenghq */
function fixture(settings = initial, beforeSave: () => void | Promise<void> = () => undefined) {
  const list = new Element()
  const translator = translatorForTest('en-US')
  const patches: string[][] = []
  const messages: string[] = []
  let stored = settings
  const context = createContext({
    translationChannelOrderList: list, translationServiceNotes: new Element(),
    document: { createElement: () => new Element(), activeElement: null }, Node: Element,
    localeRuntime: { translator }, t: translator.t,
    getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel,
    flash: (_message: string, state = 'success') => messages.push(state),
    renderSettings: broadcast,
    window: { api: { setSettings: async ({ translationChannelOrder }: Settings) => {
      patches.push([...translationChannelOrder])
      await beforeSave()
      stored = normalizeSettings({ ...stored, translationChannelOrder })
      broadcast(stored)
      return stored
    } } }
  })
  runInContext(program, context)

  /** 重绘所接收的设置快照。 @param received 已确认的设置。 @returns 无返回值。 @author zhenghq */
  function broadcast(received: Settings): void {
    context.latestSettings = received
    runInContext('renderTranslationChannelOrder(latestSettings)', context)
  }

  /** 取得当前通道行。 @param id 通道 ID。 @returns 当前行元素。 @author zhenghq */
  function row(id: string): Element {
    const result = list.children.find((child) => child.dataset.channelId === id)
    assert.ok(result, `缺少通道行 ${id}`)
    return result
  }

  broadcast(settings)
  return { list, patches, messages, row, broadcast, get stored() { return stored } }
}

/** 查找专用拖动手柄。 @param row 通道行。 @returns 手柄元素。 @author zhenghq */
function handle(row: Element): Element {
  const result = row.children[0].children[0].children.find((child) => child.className === 'channel-order-handle')
  assert.ok(result, `缺少通道 ${row.dataset.channelId} 的拖拽手柄`)
  return result
}

/** 读取真实渲染出的通道顺序。 @param ui 渲染实例。 @returns 通道 ID 顺序。 @author zhenghq */
function order(ui: ReturnType<typeof fixture>): string[] { return ui.list.children.map((row) => row.dataset.channelId) }

/** 拖动通道并检查放置反馈。 @param ui 渲染实例。 @param id 源通道。 @param target 目标通道。 @param placement 放置方向。 @returns 无返回值。 @author zhenghq */
function reorder(ui: ReturnType<typeof fixture>, id: string, target: string, placement: 'before' | 'after'): void {
  const data = transfer()
  const from = ui.row(id)
  const to = ui.row(target)
  const grip = handle(from)
  const clientY = placement === 'before' ? 15 : 45
  assert.equal(grip.draggable, true)
  dragEvent(grip, 'dragstart', data)
  assert.equal(data.effectAllowed, 'move')
  assert.equal(from.dataset.dragging, 'true')
  assert.equal(dragEvent(to, 'dragover', data, clientY).defaultPrevented, true)
  assert.equal(to.dataset.dropPosition, placement)
  assert.equal(dragEvent(to, 'drop', data, clientY).defaultPrevented, true)
  assert.equal(to.dataset.dropPosition, undefined)
  assert.equal(from.dataset.dragging, undefined)
}

test('真实拖放立即保存：首项可放到末尾、末项可回到开头，插入不交换且重载一致', async () => {
  const ui = fixture()
  const last = initialOrder.at(-1)!
  reorder(ui, 'ai:a', last, 'after')
  assert.deepEqual(ui.patches[0], [...initialOrder.slice(1), 'ai:a'])
  await setImmediate()
  assert.deepEqual(order(fixture(ui.stored)), ui.patches[0])

  reorder(ui, 'ai:a', 'microsoft', 'before')
  assert.deepEqual(ui.patches[1], initialOrder)
  await setImmediate()

  reorder(ui, 'ai:b', 'google', 'after')
  await setImmediate()
  assert.deepEqual(order(ui), ['ai:a', 'microsoft', 'google', 'ai:b', ...initialOrder.slice(4)])
  assert.deepEqual(order(fixture(ui.stored)), order(ui))
})

test('拒绝外部、跨列表、同项、非法 ID、已经在目标位置和被重绘中断的拖放', () => {
  const ui = fixture()
  const from = ui.row('ai:a')
  const to = ui.row('microsoft')
  const grip = handle(from)
  const other = fixture()
  const data = transfer()
  data.setData('text/plain', 'ai:a')
  assert.equal(dragEvent(to, 'dragover', data).defaultPrevented, false)
  assert.equal(dragEvent(to, 'drop', data).defaultPrevented, false)

  dragEvent(handle(other.row('ai:a')), 'dragstart', data)
  assert.equal(dragEvent(to, 'dragover', data).defaultPrevented, false)
  assert.equal(dragEvent(to, 'drop', data).defaultPrevented, false)

  dragEvent(grip, 'dragstart', data)
  assert.equal(dragEvent(from, 'drop', data).defaultPrevented, false)
  dragEvent(grip, 'dragstart', data)
  dragEvent(to, 'drop', data, 15) // 已在微软上方，不需要重新保存。

  dragEvent(grip, 'dragstart', data)
  const mime = data.types.find((type) => data.getData(type) === 'ai:a' && type !== 'text/plain')!
  assert.ok(mime, '拖放数据应使用私有 MIME 类型')
  data.setData(mime, 'unknown-channel')
  assert.equal(dragEvent(to, 'drop', data, 45).defaultPrevented, false)

  dragEvent(grip, 'dragstart', data)
  dragEvent(to, 'dragover', data)
  dragEvent(to, 'dragleave', data, 15, to.children[0])
  assert.equal(to.dataset.dropPosition, 'before', '指针移到行内子元素时不清除反馈')
  dragEvent(to, 'dragleave', data, 15, from)
  assert.equal(to.dataset.dropPosition, undefined)
  dragEvent(to, 'dragover', data)
  dragEvent(grip, 'dragend', data)
  assert.equal(to.dataset.dropPosition, undefined)
  assert.equal(from.dataset.dragging, undefined)

  dragEvent(grip, 'dragstart', data)
  ui.broadcast(initial)
  assert.equal(dragEvent(to, 'drop', data, 45).defaultPrevented, false)
  assert.equal(dragEvent(ui.row('microsoft'), 'drop', data, 45).defaultPrevented, false)
  assert.deepEqual(ui.patches, [])
  assert.deepEqual(order(ui), initialOrder)
})

test('保存中禁用手柄和键盘按钮，失败保留已确认顺序且可重新拖放', async () => {
  let rejectWrite!: (error: Error) => void
  let waitForWrite: Promise<void> | undefined = new Promise((_resolve, reject) => { rejectWrite = reject })
  const ui = fixture(initial, () => waitForWrite)
  reorder(ui, 'ai:a', 'google', 'after')
  assert.equal(ui.list.attributes['aria-busy'], 'true')
  assert.deepEqual(order(ui), initialOrder, '等待确认时仍显示上次保存的顺序')
  assert.equal(handle(ui.row('ai:a')).draggable, false)
  const actions = ui.row('ai:a').children[0].children.find((child) => child.className === 'channel-order-actions')!
  assert.ok(actions.children.every((button) => button.disabled))
  actions.children[1].dispatchEvent(new Event('click'))
  const data = transfer()
  assert.equal(dragEvent(handle(ui.row('ai:b')), 'dragstart', data).defaultPrevented, true)
  assert.equal(dragEvent(ui.row('google'), 'drop', data).defaultPrevented, false)
  assert.equal(ui.patches.length, 1)

  rejectWrite(new Error('写入失败'))
  await setImmediate()
  assert.deepEqual(order(ui), initialOrder)
  assert.deepEqual(order(fixture(ui.stored)), initialOrder)
  assert.deepEqual(ui.messages, ['error'])
  assert.equal(ui.list.attributes['aria-busy'], 'false')

  waitForWrite = undefined
  reorder(ui, 'ai:a', 'google', 'after')
  await setImmediate()
  assert.deepEqual(order(ui), ['microsoft', 'ai:b', 'google', 'ai:a', ...initialOrder.slice(4)])
  assert.deepEqual(ui.messages, ['error', 'success'])
})
