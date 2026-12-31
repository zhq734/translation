import { readPopupSource } from '../../../../../helpers/popupSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createContext, runInContext } from 'node:vm'
import test from 'node:test'
import { normalizeSettings } from '../../../../../../src/shared/contexts/settings/domain/settingsDefaults'
import { createTranslator } from '../../../../../../src/shared/i18n'
import * as providers from '../../../../../../src/shared/contexts/translation/domain/translationProviders'
import type { Settings } from '../../../../../../src/shared/types'

const source = readPopupSource()
const ts = createRequire(`${process.cwd()}/package.json`)('typescript')
const parsed = ts.createSourceFile('popup.ts', source, ts.ScriptTarget.Latest, true)

/** 提取真实弹窗方法，供隔离执行和接线核验；参数为方法名，返回源码。 @author zhenghq */
function popupFunction(name: string): string {
  return parsed.statements.find((node: { name?: { text?: string } }) => node.name?.text === name)?.getText(parsed) ?? ''
}

/** 创建双模型与交错通道设置；参数为覆盖设置，返回规范化快照。 @author zhenghq */
function settingsWithModels(patch: Partial<Settings> = {}): Settings {
  return normalizeSettings({
    aiEnabled: true,
    aiBaseUrl: 'https://example.com/v1',
    aiTranslationModels: [
      { id: 'a', name: '模型 A', model: 'model-a' },
      { id: 'b', name: '模型 B', model: 'model-b' }
    ],
    translationChannelOrder: ['ai:b', 'microsoft', 'ai:a', 'google'],
    preferredTranslationProvider: 'ai:a',
    ...patch
  })
}

/** 构造原生下拉最小替身；无参数，返回可校验选项和选中值的对象。 @author zhenghq */
function createSelect() {
  let selected = ''
  const options: { value: string; textContent: string; disabled: boolean }[] = []
  return {
    options,
    title: '',
    /** 清空所有选项；无参数、无返回值。 @author zhenghq */
    replaceChildren(): void { options.splice(0); selected = '' },
    /** 添加选项；参数为选项，无返回值。 @author zhenghq */
    add(option: typeof options[number]): void { options.push(option); if (!selected) selected = option.value },
    /** 读取当前选值；无参数，返回通道 ID。 @author zhenghq */
    get value(): string { return selected },
    /** 模拟原生下拉拒绝不存在的值；参数为通道 ID，无返回值。 @author zhenghq */
    set value(value: string) { selected = options.some((item) => item.value === value) ? value : '' },
    /** 读取选中项；无参数，返回选项数组。 @author zhenghq */
    get selectedOptions() { return options.filter((item) => item.value === selected) }
  }
}

/** 装载真实弹窗渲染及广播方法；参数为设置，返回上下文、下拉与调用记录。 @author zhenghq */
function popupHarness(settings = settingsWithModels()) {
  const select = createSelect()
  const calls: string[] = []
  const translator = createTranslator('zh-CN')
  const context = createContext({
    ...providers,
    popupAiModelNames: new Map<string, string>(),
    currentSettings: settings,
    translationProviderEl: select,
    localeRuntime: { locale: 'zh-CN' },
    t: translator.t.bind(translator),
    mode: 'selection',
    selectionProvider: undefined,
    selectionChannelId: undefined,
    manualProvider: undefined,
    manualChannelId: undefined,
    sourceLangEl: { value: settings.sourceLang },
    targetLangEl: { value: settings.targetLang },
    ownEcho: false,
    /** 构造原生选项替身；参数为文本和值，返回选项对象。 @author zhenghq */
    Option: function (text: string, value: string) { return { textContent: text, value, disabled: false } },
    /** 记录广播回声判断；无参数，返回当前测试设置。 @author zhenghq */
    consumePopupSettingsEcho() { return context.ownEcho },
    /** 屏蔽无关的视图重绘；无参数、无返回值。 @author zhenghq */
    renderMode() {},
    /** 记录停止朗读；无参数、无返回值。 @author zhenghq */
    stopSpeech() { calls.push('stop') },
    /** 记录重译；无参数、无返回值。 @author zhenghq */
    retranslateWithCurrentLanguages() { calls.push('retranslate') },
    /** 记录保护开始；无参数、无返回值。 @author zhenghq */
    beginLanguageRetranslation() { calls.push('begin') },
    /** 记录保护结束；无参数、无返回值。 @author zhenghq */
    endLanguageRetranslation() { calls.push('end') },
    /** 模拟既有串行重译队列；无参数，返回已完成 Promise。 @author zhenghq */
    async queuePopupRetranslation() { calls.push(select.value) }
  })
  const functions = [
    'normalizePopupTranslationPreference', 'popupTranslationChannelLabel',
    'renderTranslationProviderOptions', 'renderTranslationProviderResult',
    'popupTranslationSettingsKey', 'syncSettings', 'changeTranslationProvider'
  ].map(popupFunction).join('\n')
  runInContext(ts.transpileModule(functions, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  runInContext('renderTranslationProviderOptions(currentSettings)', context)
  return { context, select, calls }
}

/** 核验自动置顶、独立模型顺序、未启用状态与具体首选；无参数、无返回值。 @author zhenghq */
test('弹窗 auto 固定顶部，其余遵循共享通道排序并禁用未启用项', () => {
  const { select } = popupHarness(settingsWithModels({ microsoftEnabled: false }))
  assert.deepEqual(select.options.slice(0, 5).map((item) => item.value), ['auto', 'ai:b', 'microsoft', 'ai:a', 'google'])
  assert.equal(select.value, 'ai:a')
  assert.match(select.options.find((item) => item.value === 'ai:a')!.textContent, /模型 A/u)
  assert.equal(select.options.find((item) => item.value === 'microsoft')!.disabled, true)
  assert.equal(select.options.some((item) => item.value === 'ai'), false)
  const disabled = popupHarness(settingsWithModels({ aiEnabled: false })).select
  assert.equal(disabled.options.filter((item) => item.value.startsWith('ai:')).every((item) => item.disabled), true)
})

/** 核验实际模型 ID 优先于 provider 并区分同类降级；无参数、无返回值。 @author zhenghq */
test('实际命中模型按 channelId 展示，同 provider 不同模型也有降级箭头', () => {
  const { context, select } = popupHarness()
  runInContext("renderTranslationProviderResult('ai', 'ai:b')", context)
  assert.match(select.selectedOptions[0].textContent, /模型 A.*→.*模型 B/u)
  assert.match(select.title, /模型 A.*模型 B/u)
  runInContext("renderTranslationProviderResult('ai', 'ai:a')", context)
  assert.match(select.selectedOptions[0].textContent, /模型 A/u)
  assert.doesNotMatch(select.selectedOptions[0].textContent, /→/u)
  select.value = 'auto'
  context.currentSettings = settingsWithModels({ preferredTranslationProvider: 'auto' })
  runInContext("renderTranslationProviderResult(undefined, 'ai:b')", context)
  assert.match(select.selectedOptions[0].textContent, /模型 B/u)
  assert.doesNotMatch(select.selectedOptions[0].textContent, /ai:b/u)
})

/** 核验旧结果不会臆测实际模型，旧首选与无模型占位仍可显示；无参数、无返回值。 @author zhenghq */
test('兼容只有 provider 的旧结果、旧 ai 首选及无模型占位', () => {
  const { context, select } = popupHarness()
  runInContext("renderTranslationProviderResult('ai')", context)
  assert.match(select.selectedOptions[0].textContent, /AI/u)
  assert.doesNotMatch(select.selectedOptions[0].textContent, /→/u)
  runInContext("renderTranslationProviderResult('google')", context)
  assert.match(select.selectedOptions[0].textContent, /模型 A.*→.*Google/u)
  context.currentSettings = { ...settingsWithModels(), preferredTranslationProvider: 'ai' }
  runInContext('renderTranslationProviderOptions(currentSettings)', context)
  assert.equal(select.value, 'ai:a')
  const empty = popupHarness(settingsWithModels({ aiTranslationModels: [], preferredTranslationProvider: 'auto' })).select
  assert.equal(empty.options.find((item) => item.value === 'ai')?.disabled, true)
})

/** 核验模式与广播重建不丢失实际命中通道；无参数、无返回值。 @author zhenghq */
test('设置广播重建选项并保留手动或划词结果的实际模型', () => {
  const { context, select, calls } = popupHarness()
  context.selectionProvider = 'ai'
  context.selectionChannelId = 'ai:b'
  context.next = settingsWithModels({ translationChannelOrder: ['google', 'ai:a', 'ai:b'] })
  runInContext('syncSettings(next)', context)
  assert.equal(select.options[1].value, 'google')
  assert.match(select.selectedOptions[0].textContent, /模型 A.*→.*模型 B/u)
  assert.deepEqual(calls, [])
  context.mode = 'manual'
  context.manualProvider = 'ai'
  context.manualChannelId = 'ai:a'
  context.ownEcho = true
  context.next = settingsWithModels({ translationChannelOrder: ['microsoft', 'ai:b', 'ai:a'] })
  runInContext('syncSettings(next)', context)
  assert.equal(select.options[1].value, 'microsoft')
  assert.match(select.selectedOptions[0].textContent, /模型 A/u)
  assert.doesNotMatch(select.selectedOptions[0].textContent, /→/u)
  assert.deepEqual(calls, [])
})

/** 核验删除实际模型时保留译文对应名称，覆盖双模式和广播时序；无参数、无返回值。 @author zhenghq */
for (const mode of ['selection', 'manual']) {
  for (const ownEcho of [false, true]) {
    test(`${mode} 模式删除实际模型后保留名称（自身广播：${ownEcho}）`, () => {
      const { context, select, calls } = popupHarness()
      context.mode = mode
      context[`${mode}Provider`] = 'ai'
      context[`${mode}ChannelId`] = 'ai:b'
      runInContext('renderTranslationProviderOptions(currentSettings)', context)
      assert.match(select.selectedOptions[0].textContent, /模型 A.*→.*模型 B/u)

      context.ownEcho = ownEcho
      context.next = settingsWithModels({
        aiTranslationModels: [{ id: 'a', name: '模型 A', model: 'model-a' }]
      })
      runInContext('syncSettings(next)', context)
      assert.equal(select.value, 'ai:a')
      assert.match(select.selectedOptions[0].textContent, /模型 A.*→.*模型 B/u)
      assert.match(select.title, /模型 A.*模型 B/u)
      assert.equal(select.options.some((option) => option.value === 'ai:b'), false)
      assert.deepEqual(calls, [])

      // 后续广播和语言刷新均不能将尚在展示的译文归为通用 AI 通道。
      runInContext('syncSettings(next)', context)
      context.localeRuntime = { locale: 'en-US' }
      const translator = createTranslator('en-US')
      context.t = translator.t.bind(translator)
      runInContext('renderTranslationProviderOptions(currentSettings)', context)
      assert.match(select.selectedOptions[0].textContent, /AI Translation（模型 A）.*→.*AI Translation（模型 B）/u)
      assert.match(select.title, /模型 A.*模型 B/u)
      assert.deepEqual(calls, [])
    })
  }
}

/** 核验删除模型后的安全回退，不保留不存在的首选；无参数、无返回值。 @author zhenghq */
test('删除首选模型的广播回到 auto，沿用既有重译入口', () => {
  const { context, select, calls } = popupHarness()
  context.next = {
    ...settingsWithModels({ aiTranslationModels: [{ id: 'b', name: '模型 B', model: 'model-b' }] }),
    preferredTranslationProvider: 'ai:a'
  }
  runInContext('syncSettings(next)', context)
  assert.equal(select.value, 'auto')
  assert.equal(context.currentSettings.preferredTranslationProvider, 'auto')
  assert.deepEqual(calls, ['retranslate'])
})

/** 核验具体模型沿用设置保存队列和双域保护；无参数，返回完成 Promise。 @author zhenghq */
test('具体模型切换复用语言重译队列，保留持久化与交互保护', async () => {
  const { context, select, calls } = popupHarness()
  select.value = 'ai:b'
  await runInContext('changeTranslationProvider()', context)
  assert.deepEqual(calls, ['begin', 'ai:b', 'end'])
  assert.match(popupFunction('queuePopupRetranslation'), /preferredTranslationProvider: translationProviderEl\.value/u)
  assert.match(popupFunction('drainPopupRetranslations'), /window\.api\.setSettings\(\{\s*preferredTranslationProvider: preferredTranslationProvider/u)
  assert.match(popupFunction('renderSelection'), /selectionChannelId = payload\.channelId/u)
  assert.match(source, /manualChannelId = payload\.channelId/u)
  assert.match(popupFunction('renderMode'), /manualChannelId\s*:\s*selectionChannelId/u)
})

/** 执行真实队列保存具体模型并重译原来源；无参数，返回完成 Promise。 @author zhenghq */
test('串行重译实际持久化 ai:id，保留语言与划词来源', async () => {
  const { context } = popupHarness()
  const saves: Record<string, string>[] = []
  const retranslations: string[][] = []
  Object.assign(context, {
    pendingPopupRetranslation: {
      origin: 'selection', text: 'hello', selectionGeneration: 1,
      sourceLang: 'EN', targetLang: 'ZH', preferredTranslationProvider: 'ai:b'
    },
    selectionClearGeneration: 1,
    currentSelectionOrigin: 'selection',
    lastOriginal: 'hello',
    popupSettingsEchoes: new Map(),
    /** 屏蔽广播登记；参数为设置键，无返回值。 @author zhenghq */
    expectPopupSettingsEcho(_key: string) {},
    /** 同步保存后的设置快照；参数为最新设置，无返回值。 @author zhenghq */
    setCurrentSettings(next: Settings) { context.currentSettings = next },
    /** 记录保存异常；无参数，正常执行时不应调用。 @author zhenghq */
    flashStatus() { assert.fail('持久化不应失败') },
    window: { api: {
      /** 记录真实队列写入；参数为设置补丁，返回保存后的设置。 @author zhenghq */
      async setSettings(patch: Record<string, string>) {
        saves.push(patch)
        return { ...settingsWithModels(), ...patch }
      },
      /** 记录原来源重译；参数为源/目标语言和来源，无返回值。 @author zhenghq */
      async retranslate(...args: string[]) { retranslations.push(args) }
    } }
  })
  runInContext(ts.transpileModule(popupFunction('drainPopupRetranslations'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText, context)
  await runInContext('drainPopupRetranslations()', context)
  assert.equal(saves.length, 1)
  assert.equal(saves[0].preferredTranslationProvider, 'ai:b')
  assert.deepEqual(retranslations, [['EN', 'ZH', 'selection']])
})
