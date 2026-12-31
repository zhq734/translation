import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { createContext, runInContext } from 'node:vm'
import { DEFAULT_SETTINGS, normalizeAiTranslationModels } from '../../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import type { Locale } from '../../../../../../src/shared/i18n/index.ts'
import {
  getTranslationChannels,
  isTranslationChannelAvailable,
  translationChannelLabel
} from '../../../../../../src/shared/contexts/translation/domain/translationProviders.ts'
import type { AiConfigPatch, Settings } from '../../../../../../src/shared/types.ts'
import { translatorForTest } from '../../../../../helpers/i18n.ts'

const require = createRequire(`${process.cwd()}/package.json`)
const ts: typeof import('typescript') = require('typescript')
const html = readFileSync('src/renderer/settings.html', 'utf8')
const source = ts.createSourceFile('settings.ts', readSettingsSource(), ts.ScriptTarget.Latest, true)

/** 在 Node 中模拟本功能使用的最小 DOM 接口。 @author zhenghq */
class Element extends EventTarget {
  children: Element[] = []
  parentElement: Element | null = null
  dataset: Record<string, string> = {}
  attributes: Record<string, string> = {}
  value = ''
  textContent = ''
  checked = false
  disabled = false
  draggable = false
  hidden = true
  className = ''
  title = ''
  style = { maxHeight: '' }
  id = ''
  classList = { toggle: () => undefined }

  /** 追加子节点。 @param children 需要追加的节点。 @returns 无返回值。 @author zhenghq */
  append(...children: Element[]): void {
    for (const child of children) child.parentElement = this
    this.children.push(...children)
  }

  /** 替换子节点。 @param children 替换后的节点。 @returns 无返回值。 @author zhenghq */
  replaceChildren(...children: Element[]): void {
    for (const child of this.children) child.parentElement = null
    this.children = []
    this.append(...children)
  }

  /** 提供拖放定位需要的行边界。 @returns 可区分上半部和下半部的矩形。 @author zhenghq */
  getBoundingClientRect() { return { top: 0, height: 40 } }

  /** 更新元素属性。 @param key 属性名。 @param value 属性值。 @returns 无返回值。 @author zhenghq */
  setAttribute(key: string, value: string): void { this.attributes[key] = value }

  /** 移除元素属性。 @param key 属性名。 @returns 无返回值。 @author zhenghq */
  removeAttribute(key: string): void { delete this.attributes[key] }

  /** 模拟聚焦。 @returns 无返回值。 @author zhenghq */
  focus(): void {}

  /** 查询节点是否在子树内。 @param target 目标节点。 @returns 是否包含目标。 @author zhenghq */
  contains(target: Element | null): boolean {
    return this === target || this.children.some((child) => child.contains(target))
  }
}

/** 获取实际 Renderer 函数声明。 @param name 函数名。 @returns 函数 AST。 @author zhenghq */
function uiFunction(name: string) {
  const fn = source.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(fn && ts.isFunctionDeclaration(fn) && fn.body, `缺少 ${name}`)
  return fn
}

/** 运行真实模型和通道界面逻辑。 @param initial 初始设置。 @param locale 界面语言。 @returns 界面控件、IPC 替身和操作入口。 @author zhenghq */
function fixture(initial: Settings, locale: Locale = 'en-US') {
  const aiPatches: AiConfigPatch[] = []
  const orderPatches: Partial<Settings>[] = []
  const messages: { text: string; state: string }[] = []
  const translator = translatorForTest(locale)
  const controls = Object.fromEntries([
    'aiFields', 'aiEnabled', 'aiStream', 'aiProtocol', 'aiBaseUrl', 'aiApiKey', 'aiApiKeyStatus', 'aiClearKey',
    'aiModel', 'aiModelAdd', 'aiModelToggle', 'aiModelOptions', 'aiModelsList', 'aiModelsTitle', 'aiModelsHint',
    'aiModelsEmpty', 'aiModelColumns', 'aiModelStatus', 'aiStatus', 'translationChannelOrderList', 'translationServiceNotes'
  ].map((name) => [name, new Element()]))
  let stored = initial
  let uuid = 0
  let fail = false
  let discoveryCount = 0
  let checkCount = 0
  const context = createContext({
    ...controls,
    latestSettings: null,
    setAiModelActiveIndex: () => undefined,
    updateAiModelOptionsPlacement: () => undefined,
    document: { createElement: () => new Element(), activeElement: null },
    crypto: { randomUUID: () => `stable-${++uuid}` },
    localeRuntime: { translator },
    t: translator.t,
    flash: (text: string, state = 'success') => messages.push({ text, state }),
    getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel, normalizeAiTranslationModels,
    window: { api: {
      listAiModels: async () => {
        discoveryCount++
        return { state: 'success', models: ['second'] }
      },
      checkAi: async () => { checkCount++; return { ok: true, code: 'available', message: 'OK' } },
      setAiConfig: async (patch: AiConfigPatch) => {
        const received: AiConfigPatch = structuredClone(patch)
        aiPatches.push(received)
        if (fail) throw new Error('写入失败')
        const aiTranslationModels = received.models ?? stored.aiTranslationModels
        stored = { ...stored, aiTranslationModels, aiEnabled: received.enabled ?? stored.aiEnabled,
          aiApiKeyConfigured: stored.aiApiKeyConfigured || Boolean(received.apiKey) }
        broadcast(stored)
        return stored
      },
      setSettings: async (patch: Partial<Settings>) => {
        orderPatches.push(JSON.parse(JSON.stringify(patch)))
        if (fail) throw new Error('写入失败')
        stored = { ...stored, ...patch }
        broadcast(stored)
        return stored
      }
    } }
  })
  const functions = [
    'markAiFormDirty', 'renderAiSettings', 'renderAiModels', 'addAiModel', 'setAiBusy',
    'setAiModelCandidates', 'isAiModelOpen', 'renderAiModelOptions', 'closeAiModelOptions', 'commitAiModelOption',
    'renderAiModelListResult', 'listAiModels', 'persistAiConfig', 'saveAiConfig', 'refreshAiModels',
    'renderAiStatus', 'checkAi', 'renderCredentialStatus', 'renderServiceCheckStatus',
    ...source.statements.filter(ts.isFunctionDeclaration)
      .map((node) => node.name?.text ?? '').filter((name) => name.includes('TranslationChannel'))
  ]
  const variables = source.statements.filter((node) => ts.isVariableStatement(node)
    && node.declarationList.declarations.some(({ name }) => /^(?:aiFormDirty|aiBusy|aiModelsDraft|aiModelCandidates|aiModelVisibleOptions|aiModelActiveIndex|translationChannelOrderBusy|translationChannelDragType|translationChannelDragSource|translationChannelDropTarget)$/u.test(name.getText(source))))
  const renderSteps = uiFunction('renderSettings').body!.statements.map((step) => step.getText(source))
    .filter((step) => /^(?:latestSettings =|renderAiSettings\(|renderTranslationChannelOrder\()/u.test(step))
  assert.equal(renderSteps.length, 3, '模型和排序必须随设置广播同步')
  const program = [
    ...variables.map((node) => node.getText(source)),
    ...functions.map((name) => uiFunction(name).getText(source)),
    `function renderSettings(settings) { ${renderSteps.join('\n')} }`
  ].join('\n')
  runInContext(ts.transpileModule(program, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)

  /** 模拟到达 Renderer 的广播。 @param settings 广播设置。 @returns 无返回值。 @author zhenghq */
  function broadcast(settings: Settings): void {
    Object.assign(context, { received: settings })
    runInContext('renderSettings(received)', context)
  }

  broadcast(initial)
  return {
    ...controls, aiPatches, orderPatches, messages, broadcast,
    get stored() { return stored },
    get discoveryCount() { return discoveryCount },
    get checkCount() { return checkCount },
    rejectWrites: (reject = true) => { fail = reject },
    run: (expression: string) => runInContext(expression, context)
  }
}

const first = { id: 'legacy-id', name: 'First', model: 'first' }
const initial = {
  ...DEFAULT_SETTINGS,
  aiEnabled: true,
  aiApiKeyConfigured: true,
  microsoftEnabled: false,
  aiTranslationModels: [first],
  translationChannelOrder: ['ai:legacy-id', 'microsoft', 'google']
}

test('设置页提供可访问的模型列表、添加按钮及通道顺序区，词条同时注册中英文', () => {
  assert.match(html, /<button[^>]+class="btn ai-model-add"[^>]+type="button"/u)
  assert.match(html, /<ul[^>]+class="model-settings-list"/u)
  assert.match(html, /<ol[^>]+class="channel-order-list"/u)
  const en = translatorForTest('en-US')
  const zh = translatorForTest('zh-CN')
  const ui = fixture(initial)
  for (const key of [
    'settings.multiAi.add', 'settings.multiAi.displayName', 'settings.channelOrder.up', 'settings.channelOrder.unavailable', 'settings.channelOrder.drag',
    'settings.channels.title', 'settings.channels.hint', 'settings.channelOrder.reorderHint', 'settings.ai.check'
  ]) {
    assert.ok(en.has(key), key)
    assert.ok(zh.has(key), key)
    assert.notEqual(zh.t(key), en.t(key))
  }
  assert.equal(ui.aiModelAdd.textContent, en.t('settings.multiAi.add'))
  assert.equal(ui.aiModelsList.attributes['aria-label'], en.t('settings.multiAi.title'))
  assert.equal(ui.translationChannelOrderList.attributes['aria-label'], en.t('settings.channels.title'))
  assert.match(en.t('settings.channels.hint'), /top to bottom.*skip.*unavailable/u)
  assert.match(zh.t('settings.channels.hint'), /从上到下.*跳过不可用/u)
  assert.match(en.t('settings.channelOrder.reorderHint'), /Drag.*arrows.*saved automatically/u)
  assert.match(zh.t('settings.channelOrder.reorderHint'), /拖动.*箭头.*自动保存/u)
  for (const locale of ['en-US', 'zh-CN'] as const) {
    const translator = translatorForTest(locale)
    const row = fixture(initial, locale).translationChannelOrderList.children[0].children[0]
    const handle = row.children[0].children[0]
    const channel = translator.t('settings.channelOrder.aiModel', { name: first.name })
    assert.equal(handle.title, translator.t('settings.channelOrder.drag', { channel }))
    assert.equal(handle.attributes['aria-hidden'], 'true')
    assert.equal(row.children[1].children[1].attributes['aria-label'], translator.t('settings.channelOrder.down', { channel }))
  }
})

/** 覆盖单一表头与空态切换、图标操作的本地化，以及仅在配置密钥后展示清除入口。 @returns 无返回值。 @author zhenghq */
test('紧凑模型编辑器仅在有模型时显示表头，编辑和移除仍有中英文名称', () => {
  for (const locale of ['en-US', 'zh-CN'] as const) {
    const translator = translatorForTest(locale)
    const ui = fixture({ ...initial, aiApiKeyConfigured: false, aiTranslationModels: [] }, locale)
    assert.equal(ui.aiModelColumns.hidden, true)
    assert.equal(ui.aiModelsEmpty.hidden, false)
    assert.equal(ui.aiClearKey.hidden, true)
    ui.run('addAiModel("demo")')
    assert.equal(ui.aiModelColumns.hidden, false)
    assert.equal(ui.aiModelsEmpty.hidden, true)
    const [name, model, remove] = ui.aiModelsList.children[0].children
    assert.equal(name.children[0].textContent, translator.t('settings.multiAi.displayName'))
    assert.equal(model.children[0].textContent, translator.t('settings.ai.model'))
    assert.equal(remove.attributes['aria-label'], translator.t('settings.multiAi.remove'))
    assert.equal(remove.title, translator.t('settings.multiAi.remove'))
    remove.dispatchEvent(new Event('click'))
    assert.equal(ui.aiModelColumns.hidden, true)
    ui.broadcast({ ...initial, aiApiKeyConfigured: true })
    assert.equal(ui.aiClearKey.hidden, false)
  }
})

/** 校验名次、模型标签和不可用状态在实际重绘后正确更新。@returns 无返回值。@author zhenghq */
test('优先级列表：不可用通道保留名次，强调第一个可用通道', async () => {
  const ui = fixture({ ...initial, aiBaseUrl: 'https://example.test', translationChannelOrder: ['microsoft', 'ai:legacy-id', 'google'] })
  const list = ui.translationChannelOrderList
  const [firstRow, modelRow, googleRow] = list.children
  const [handle, rank, label] = modelRow.children[0].children[0].children
  assert.equal(handle.draggable, true)
  assert.equal(firstRow.children[0].children[0].children[1].textContent, '01')
  assert.equal(firstRow.dataset.priority, undefined)
  assert.equal(modelRow.dataset.priority, 'first-available')
  assert.equal(rank.textContent, '02')
  assert.equal(rank.attributes['aria-hidden'], 'true')
  assert.deepEqual(label.children.map((item) => item.textContent), ['First', 'AI'])
  assert.equal(googleRow.dataset.priority, undefined)
  assert.equal(firstRow.children[0].children[0].children[2].children[1].className, 'channel-order-unavailable')
  assert.equal(firstRow.children[0].children[1].children[0].disabled, true)
  assert.equal(list.children.at(-1)?.children[0].children[1].children[1].disabled, true)

  await ui.run('moveTranslationChannel("ai:legacy-id", 1)')
  assert.equal(list.children[1].dataset.channelId, 'google')
  assert.equal(list.children[1].dataset.priority, 'first-available')
  assert.equal(list.children[2].dataset.priority, undefined)
  assert.equal(list.children[2].children[0].children[0].children[1].textContent, '03')
})

test('发现和手动输入可添加多个模型；改名、移除、保存及重新加载不改变其余模型的 ID', async () => {
  const ui = fixture(initial)
  ui.aiModel.value = 'manual'
  ui.run('addAiModel(aiModel.value)')
  await ui.run('refreshAiModels()')
  assert.equal(ui.aiPatches[0].models, undefined, '刷新发现只保存共享连接配置')
  assert.equal(ui.discoveryCount, 1)
  ui.run('renderAiModelOptions(); commitAiModelOption(0)')
  ui.run('addAiModel(" SECOND ")')
  assert.equal(ui.aiModelsList.children.length, 3, '重复模型不能再次添加')

  const [firstRow, manualRow] = ui.aiModelsList.children
  const displayName = firstRow.children[0].children[1]
  displayName.value = 'Renamed'
  displayName.dispatchEvent(new Event('input'))
  manualRow.children[2].dispatchEvent(new Event('click'))
  await ui.run('saveAiConfig()')

  assert.deepEqual(ui.aiPatches[1].models, [
    { ...first, name: 'Renamed' }, { id: 'stable-2', name: 'second', model: 'second' }
  ])
  assert.equal(ui.aiPatches[1].apiKey, '', '共享凭证为空时由主进程保留现有凭证')
  assert.equal(ui.orderPatches.length, 0, '模型保存不应额外覆盖用户排序')
  assert.ok(ui.stored.aiApiKeyConfigured)
  const reloaded = fixture(ui.stored)
  assert.equal(reloaded.aiModelsList.children[0].children[0].children[1].value, 'Renamed')
  assert.deepEqual(reloaded.translationChannelOrderList.children.slice(0, 4).map((row) => row.dataset.channelId),
    ['ai:legacy-id', 'microsoft', 'google', 'ai:stable-2'])
  reloaded.aiModelsList.children[0].children[2].dispatchEvent(new Event('click'))
  reloaded.aiModelsList.children[0].children[2].dispatchEvent(new Event('click'))
  await reloaded.run('saveAiConfig()')
  assert.deepEqual(reloaded.aiPatches[0].models, [])
  assert.ok(!reloaded.translationChannelOrderList.children.some((row) => row.dataset.channelId?.startsWith('ai:')))
})

test('广播及失败保存不覆盖模型、连接或密钥草稿，不检测旧配置或提示成功', async () => {
  const ui = fixture(initial)
  ui.aiBaseUrl.value = 'https://draft.example'
  ui.aiApiKey.value = 'draft-key'
  ui.run('addAiModel("draft"); markAiFormDirty()')
  const name = ui.aiModelsList.children[1].children[0].children[1]
  name.value = 'Draft name'
  name.dispatchEvent(new Event('input'))
  ui.broadcast({ ...initial, aiBaseUrl: 'https://broadcast.example' })
  assert.equal(ui.aiModelsList.children[1].children[0].children[1], name)
  ui.rejectWrites()
  await ui.run('saveAiConfig()')
  await ui.run('checkAi()')
  ui.broadcast(initial)
  assert.equal(name.value, 'Draft name')
  assert.equal(ui.aiBaseUrl.value, 'https://draft.example')
  assert.equal(ui.aiApiKey.value, 'draft-key')
  assert.equal(ui.aiFields.disabled, false)
  assert.equal(ui.checkCount, 0)
  assert.equal(ui.discoveryCount, 0)
  assert.deepEqual(ui.messages.map(({ state }) => state), ['error', 'error'])
})

test('直接保存时将尚未添加的手输模型一并提交，不静默丢弃输入', async () => {
  const ui = fixture(initial)
  ui.aiModel.value = ' manual-model '
  ui.run('markAiFormDirty()')
  await ui.run('saveAiConfig()')
  assert.deepEqual(ui.aiPatches[0].models, [first, { id: 'stable-1', name: 'manual-model', model: 'manual-model' }])
  assert.equal(ui.aiModel.value, '')
})

test('保存失败时未添加的模型仍留在组合框，之后可修改并重试', async () => {
  const ui = fixture(initial)
  ui.aiModel.value = ' pending-model '
  ui.run('markAiFormDirty()')
  ui.rejectWrites()
  await ui.run('saveAiConfig()')
  assert.equal(ui.aiPatches[0].models?.[1].model, 'pending-model')
  assert.equal(ui.aiModel.value, ' pending-model ')
  assert.equal(ui.aiModelsList.children.length, 1)
  assert.deepEqual(ui.messages.map(({ state }) => state), ['error'])
  ui.rejectWrites(false)
  ui.aiModel.value = 'revised-model'
  await ui.run('saveAiConfig()')
  assert.deepEqual(ui.stored.aiTranslationModels.map(({ model }) => model), ['first', 'revised-model'])
  assert.equal(ui.aiModel.value, '')
})

test('通道可交错上移下移，失败保持最后确认顺序，未启用通道仍可排序', async () => {
  const second = { id: 'second-id', name: 'Another AI', model: 'second' }
  const ui = fixture({ ...initial, aiTranslationModels: [first, second], translationChannelOrder: ['ai:legacy-id', 'ai:second-id', 'microsoft'] })
  const list = ui.translationChannelOrderList
  assert.equal(list.children[1].children[0].children[0].children[2].children[0].textContent, 'Another AI')
  assert.equal(list.children[2].children[0].children[0].children[2].children[1].textContent, 'Unavailable')
  list.children[2].children[0].children[1].children[0].dispatchEvent(new Event('click'))
  await new Promise(setImmediate)
  assert.deepEqual(ui.orderPatches[0].translationChannelOrder?.slice(0, 3), ['ai:legacy-id', 'microsoft', 'ai:second-id'])
  await ui.run('moveTranslationChannel("ai:legacy-id", 1)')
  assert.deepEqual(ui.orderPatches[1].translationChannelOrder?.slice(0, 3), ['microsoft', 'ai:legacy-id', 'ai:second-id'])
  ui.rejectWrites()
  await ui.run('moveTranslationChannel("microsoft", 1)')
  assert.deepEqual(list.children.slice(0, 3).map((row) => row.dataset.channelId), ['microsoft', 'ai:legacy-id', 'ai:second-id'])
  assert.deepEqual(fixture(ui.stored).translationChannelOrderList.children.slice(0, 3).map((row) => row.dataset.channelId),
    ['microsoft', 'ai:legacy-id', 'ai:second-id'])
  assert.equal(ui.messages.at(-1)?.state, 'error')
})

test('拖放保存引发的设置广播不会覆盖未保存的模型草稿', async () => {
  const ui = fixture(initial)
  ui.run('addAiModel("draft")')
  const name = ui.aiModelsList.children[1].children[0].children[1]
  name.value = 'Unsaved channel name'
  name.dispatchEvent(new Event('input'))

  const [from, target] = ui.translationChannelOrderList.children
  const handle = from.children[0].children[0].children[0]
  const data = new Map<string, string>()
  const dataTransfer = { setData: data.set.bind(data), getData: data.get.bind(data), get types() { return [...data.keys()] } }
  handle.dispatchEvent(Object.assign(new Event('dragstart', { cancelable: true }), { dataTransfer }))
  target.dispatchEvent(Object.assign(new Event('drop', { cancelable: true }), { dataTransfer, clientY: 35 }))
  await new Promise(setImmediate)

  assert.deepEqual(ui.orderPatches[0].translationChannelOrder?.slice(0, 3), ['microsoft', 'ai:legacy-id', 'google'])
  assert.deepEqual(ui.stored.aiTranslationModels, [first])
  assert.equal(ui.aiModelsList.children[1].children[0].children[1], name)
  assert.equal(name.value, 'Unsaved channel name')
})
