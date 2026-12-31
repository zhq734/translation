import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readCaptureSourceText } from '../../../../helpers/captureSource.ts'
import { createExternalInputTranslation, type ExternalInputTranslationDependencies } from '../../../../../src/main/contexts/translation/application/externalInputTranslation'
import { DEFAULT_SETTINGS } from '../../../../../src/shared/contexts/settings/domain/settingsDefaults'
import { resolveLanguagePair } from '../../../../../src/shared/contexts/selection/domain/selectionBehavior'
import { readSelectionSource } from '../../../../helpers/selectionSource.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'

/** 创建可控制翻译结果的替身；无参数，返回依赖与调用记录。@author zhenghq */
function translationHarness() {
  const replacements: string[] = []
  const shown: unknown[] = []
  const requests: Array<{ target: string; text: string; settings: typeof DEFAULT_SETTINGS; finish: (value: { translation: string }) => void }> = []
  const bounds = { x: 120, y: 360, width: 800, height: 240 }
  const deps: ExternalInputTranslationDependencies = {
    capture: async () => ({ text: '原文', bounds }),
    replace: async (text) => { replacements.push(text) },
    getSettings: () => DEFAULT_SETTINGS,
    resolveLanguagePair,
    getDingTalkCredentials: () => null,
    getAiApiKey: () => null,
    translate: async (text, settings) => new Promise((finish) => { requests.push({ target: settings.targetLang, text, settings, finish }) }),
    showPicker: (anchor, target) => { shown.push({ anchor, target }) },
    updatePicker: () => {},
    warn: () => {}
  }
  return { service: createExternalInputTranslation(deps), deps, bounds, replacements, shown, requests }
}

/** 旧请求在回填复核时取消不属于翻译故障；无参数，返回测试完成信号。@author zhenghq */
test('连续切语言取消旧回填时不误报会话失效，新请求仍可写入', async () => {
  const h = translationHarness()
  const warnings: string[] = []
  let resume: () => void = () => {}
  h.deps.warn = message => { warnings.push(message) }
  h.deps.replace = async (text, isCurrent) => {
    if (text === 'English') await new Promise<void>(resolve => { resume = resolve })
    if (!isCurrent?.()) throw new Error('微信兼容会话已失效')
    h.replacements.push(text)
  }
  const initial = h.service.run()
  await new Promise<void>(resolve => setImmediate(resolve))
  h.requests[0].finish({ translation: 'English' })
  await new Promise<void>(resolve => setImmediate(resolve))
  const changed = h.service.changeTarget('JA')
  h.requests[1].finish({ translation: '日本語' })
  resume()
  await Promise.all([initial, changed])
  assert.deepEqual(h.replacements, ['日本語'])
  assert.deepEqual(warnings, [])
})

/** 验证切换独立模型保留语言与原文且不改全局偏好；无参数，返回测试完成信号。@author zhenghq */
test('模型胶囊切换使用选中的独立模型重译原文，后续语言切换继续使用该模型', async () => {
  const h = translationHarness()
  const settings = { ...DEFAULT_SETTINGS, aiEnabled: true, aiBaseUrl: 'http://localhost:11434',
    aiTranslationModels: [{ id: 'one', name: '模型一', model: 'model-one' }, { id: 'two', name: '模型二', model: 'model-two' }],
    preferredTranslationProvider: 'ai:two' as const }
  h.deps.getSettings = () => settings
  const initial = h.service.run()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(h.requests[0].settings.aiTranslationModels[0].id, 'two')
  h.requests[0].finish({ translation: 'English' })
  await initial
  const changed = h.service.changeProvider('ai:one')
  assert.equal(h.requests[1].text, '原文')
  assert.equal(h.requests[1].target, 'EN')
  assert.equal(h.requests[1].settings.preferredTranslationProvider, 'ai:one')
  assert.equal(h.requests[1].settings.aiTranslationModels[0].model, 'model-one')
  assert.deepEqual(h.replacements, ['English'])
  h.requests[1].finish({ translation: 'New English' })
  await changed
  const language = h.service.changeTarget('JA')
  assert.equal(h.requests[2].settings.preferredTranslationProvider, 'ai:one')
  assert.equal(h.requests[2].target, 'JA')
  h.requests[2].finish({ translation: '日本語' })
  await language
  assert.equal(settings.preferredTranslationProvider, 'ai:two')
})

/** 验证模型边界和并发会话取消；无参数，返回测试完成信号。@author zhenghq */
test('模型切换拒绝未知及未启用通道，丢弃旧请求，关闭胶囊后不再重译', async () => {
  const h = translationHarness()
  h.deps.getSettings = () => ({ ...DEFAULT_SETTINGS, microsoftEnabled: false })
  const initial = h.service.run()
  await new Promise<void>((resolve) => setImmediate(resolve))
  await h.service.changeProvider('ai:missing')
  await h.service.changeProvider('microsoft')
  assert.equal(h.requests.length, 1)
  const changed = h.service.changeProvider('auto')
  h.requests[0].finish({ translation: '过期译文' })
  h.requests[1].finish({ translation: '最新译文' })
  await Promise.all([initial, changed])
  assert.deepEqual(h.replacements, ['最新译文'])
  h.service.dismiss()
  await h.service.changeProvider('auto')
  assert.equal(h.requests.length, 2)
})

/** 验证锚定输入框且翻译完成前不写入输入框；无参数，无返回值。@author zhenghq */
test('浮层使用整块输入框边界，完整译文返回前保留原文', async () => {
  const h = translationHarness()
  const pending = h.service.run()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.deepEqual(h.shown[0], { anchor: h.bounds, target: 'EN' })
  assert.deepEqual(h.replacements, [])
  h.requests[0].finish({ translation: 'English' })
  await pending
  assert.deepEqual(h.replacements, ['English'])
})

/** 验证切换语言重译原文且失败不阻塞下一次回填；无参数，无返回值。@author zhenghq */
test('语言切换可在回填失败后重试，浮层关闭后不再覆盖或重新弹出', async () => {
  const h = translationHarness()
  h.deps.replace = async () => { throw new Error('暂时无法聚焦') }
  const initial = h.service.run()
  await new Promise<void>((resolve) => setImmediate(resolve))
  h.requests[0].finish({ translation: 'English' })
  await initial
  h.deps.replace = async (text) => { h.replacements.push(text) }
  const changed = h.service.changeTarget('JA')
  assert.equal(h.requests[1].target, 'JA')
  h.requests[1].finish({ translation: '日本語' })
  await changed
  assert.deepEqual(h.replacements, ['日本語'])
  const dismissed = h.service.changeTarget('KO')
  const count = h.shown.length
  h.service.dismiss()
  h.requests[2].finish({ translation: '한국어' })
  await dismissed
  assert.deepEqual(h.replacements, ['日本語'])
  assert.equal(h.shown.length, count)
})

/** 验证回填准备期间关闭浮层不会再写入；无参数，返回测试完成信号。@author zhenghq */
test('关闭浮层可取消已进入焦点恢复阶段的回填', async () => {
  const h = translationHarness()
  let finishReplace: (() => void) | undefined
  h.deps.replace = async (text, isCurrent) => {
    await new Promise<void>((resolve) => { finishReplace = resolve })
    if (!isCurrent || isCurrent()) h.replacements.push(text)
  }
  const pending = h.service.run()
  await new Promise<void>((resolve) => setImmediate(resolve))
  h.requests[0].finish({ translation: 'English' })
  await new Promise<void>((resolve) => setImmediate(resolve))
  h.service.dismiss()
  finishReplace!()
  await pending
  assert.deepEqual(h.replacements, [])
})

/** 验证平台输入定位与选区回收链路存在；无参数，无返回值。@author zhenghq */
test('定位使用 AX/UIA 控件边界，复制后取消全选且不提前清空输入框', () => {
  const capture = readCaptureSourceText()
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(capture, /--focused-input/u)
  assert.match(capture, /UiohookKey\.ArrowRight/u)
  assert.match(readFileSync('helpers/macos-ax-reader/main.m', 'utf8'), /--focused-input/u)
  assert.match(readFileSync('helpers/windows-uia-reader/Program.cs', 'utf8'), /BoundingRectangle/u)
  assert.doesNotMatch(main.slice(main.indexOf('setTripleSpaceCallback'), main.indexOf('const externalInputTranslation')), /getCursorScreenPoint/u)
})

/** 验证全局键盘钩子和外部输入框翻译链路均已接通；无参数，返回无。@author zhenghq */
test('外部输入框三击空格：全局监听、全选复制、翻译并粘贴回填', () => {
  const autoTrigger = readFileSync('src/main/contexts/translation/application/autoTrigger.ts', 'utf8')
  const runtime = readFileSync('src/main/contexts/capture/infrastructure/uiohookRuntime.ts', 'utf8')
  const capture = readCaptureSourceText()
  const main = readMainSource()

  assert.match(runtime, /Space:\s*57/u)
  assert.match(autoTrigger, /UiohookKey\.Space/u)
  assert.match(autoTrigger, /observeTripleSpace/u)
  assert.match(autoTrigger, /tripleSpaceCallback/u)
  assert.match(capture, /export async function captureFocusedInput/u)
  assert.match(capture, /UiohookKey\.A/u)
  assert.match(capture, /UiohookKey\.V/u)
  assert.match(capture, /UiohookKey\.A/u)
  assert.match(capture, /UiohookKey\.C/u)
  assert.match(main, /capture:\s*captureFocusedInput/u)
  assert.match(main, /replace:\s*replaceFocusedInput/u)
  assert.match(main, /createExternalInputTranslation/u)
  assert.match(main, /externalInputTranslation/u)
  assert.match(main, /translate\(/u)
  assert.match(readFileSync('src/main/contexts/translation/application/externalInputTranslation.ts', 'utf8'), /loading: true/u)
  assert.match(readFileSync('src/main/contexts/translation/application/externalInputTranslation.ts', 'utf8'), /showPicker\(pickerAnchor, pair.targetLang\)/u)
  assert.match(readFileSync('src/main/contexts/selection/application/selectionButton.ts', 'utf8'), /anchor\.y - LANGUAGE_PICKER_SIZE\.height/u)
  const selection = readFileSync('src/renderer/selection.html', 'utf8')
  assert.match(selection, /id="triple-space-language-picker"/u)
  assert.match(readSelectionSource(), /onTripleSpaceLanguagePickerShow/u)
  assert.doesNotMatch(readFileSync('src/main/index.ts', 'utf8'), /showPopup\([^\n]*externalInput/u)
})
