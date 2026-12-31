import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { resolve } from 'node:path'
const require = createRequire(resolve('package.json'))
const ts = require('typescript') as typeof import('typescript')

/** 以桌面替身加载真实接线模块，不获取系统权限；无参数，返回替身和模块。@author zhenghq */
function harness() {
  const state = { strictFails: false, platform: 'darwin', context: null as any, strictCaptures: 0,
    strictWrites: [] as string[], compatWrites: [] as string[], compatCaptures: 0,
    result: null as any, callback: null as any, invalidate: 0, notify: 0, commands: [] as string[],
    applicationActive: true, activations: 0, activationFails: false, onActivate: () => {},
    strictError: 'Cannot identify editable source input; original content preserved' }
  const context = { pid: 200, bundleId: 'com.tencent.xinWeChat', windowNumber: 12, frontmost: true,
    bounds: { x: 0, y: 0, width: 800, height: 600 }, titleFingerprint: '' }
  const dependencies: Record<string, any> = {
    'electron': { Notification: class { static isSupported() { return true }; show() { state.notify++ } } },
    '../../../capture': { captureFocusedInput: async () => {
      state.strictCaptures++; if (state.strictFails) throw new Error(state.strictError)
      return { text: 'strict', bounds: context.bounds }
    }, replaceFocusedInput: async (text: string) => { state.strictWrites.push(text) } },
    '../../core/application/messages': { translateMain: (key: string) => key },
    './inputCompatibilitySession': { createInputCompatibilitySession: (deps: any) => ({
      capture: async () => { state.compatCaptures++; return await deps.readContext() ? state.result : null },
      replace: async (text: string) => {
        assert.ok(await deps.activate(context))
        assert.ok(await deps.readContext(true)); state.compatWrites.push(text)
      },
      invalidate: () => { state.invalidate++ }
    }) },
    './inputCompatibilityActivity': { inputCompatibilityActivity: () => ({ pointer: { x: 150, y: 450 } }),
      configureInputCompatibilityActivity: (_h: any, _m: any, cancel: any) => { state.callback = cancel } },
    '../../selection/application/selectionButton': { isPointInsideSelectionLanguagePicker: () => false, isSelectionLanguageMenuOpen: () => false },
    'node:child_process': { execFile: (_p: string, args: string[], _o: any, callback: any) => {
      state.commands.push(args[0]); callback(null, { stdout: JSON.stringify({ context: state.applicationActive ? state.context : null }) })
    } },
    'node:util': { promisify: (fn: any) => (...args: any[]) => new Promise((resolve, reject) => fn(...args, (e: any, v: any) => e ? reject(e) : resolve(v))) },
    '../../platform/infrastructure/macosWindowActivation': {
      activateMacosWindowSnapshot: async () => ({ confirmed: true, outcome: 'exact' }),
      activateMacosApplication: async () => {
        state.activations++; state.applicationActive = true; state.onActivate(); return !state.activationFails
      },
      enumerateMacosWindows: async () => ({}),
      activateMacosApplicationAndConfirmWindow: async (_snapshot: any, deps: any) => ({
        confirmed: await deps.activateApplication(context.pid), outcome: 'exact'
      })
    }, '../infrastructure/uiohookRuntime': {}, './copyShortcutState': {},
    '../infrastructure/nativeReaderHost': { resolveMacosAxReaderPath: () => '/helper' }
  }
  const exports = {}
  runInNewContext(ts.transpileModule(readFileSync('src/main/contexts/capture/application/inputCompatibility.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, { exports, require: (id: string) => dependencies[id] ?? require(id),
    process: { platform: state.platform, pid: 100, resourcesPath: '' }, console, setTimeout, clearTimeout, Buffer, Error })
  return { state, context, api: exports as typeof import('../../../../../src/main/contexts/capture/application/inputCompatibility') }
}

/** 菜单可使应用失活但不改变窗口前后顺序；无参数，验证回填前确实激活应用。@author zhenghq */
test('切换语言后窗口仍在最前但应用失活，必须恢复应用后才复核输入', async () => {
  const { state, context, api } = harness()
  state.strictFails = true; state.context = context
  state.result = { text: '原文', bounds: context.bounds }
  await api.captureInputWithCompatibility()
  for (const text of ['English', '日本語', 'Français']) {
    state.applicationActive = false
    await api.replaceInputWithCompatibility(text)
  }
  assert.equal(state.activations, 3)
  assert.deepEqual(state.compatWrites, ['English', '日本語', 'Français'])
})

/** 激活不能绕过窗口保护；无参数，验证失败或切到微信其它窗口时禁止写入。@author zhenghq */
test('应用激活失败或恢复后不是同一窗口时不能粘贴', async () => {
  for (const failure of ['activation', 'window']) {
    const { state, context, api } = harness()
    state.strictFails = true; state.context = { ...context }
    state.result = { text: '原文', bounds: context.bounds }
    await api.captureInputWithCompatibility()
    state.applicationActive = false
    if (failure === 'activation') state.activationFails = true
    else state.onActivate = () => { state.context.windowNumber++ }
    await assert.rejects(api.replaceInputWithCompatibility('English'))
    assert.deepEqual(state.compatWrites, [])
  }
})

/** 保留严格模式，不把普通失败一律转为盲目复制。@author zhenghq */
test('严格模式优先，只有有效微信兼容上下文才降级', async () => {
  const { state, context, api } = harness()
  assert.equal((await api.captureInputWithCompatibility()).text, 'strict')
  await api.replaceInputWithCompatibility('English')
  assert.deepEqual(state.strictWrites, ['English'])
  state.strictFails = true
  await assert.rejects(api.captureInputWithCompatibility(), /Cannot identify/)
  assert.equal(state.compatCaptures, 0)
  for (const invalid of [{ ...context, bundleId: 'com.browser' }, { ...context, pid: 100 },
    { ...context, frontmost: false }, { ...context, windowNumber: 0 },
    { ...context, bounds: { ...context.bounds, width: -1 } }]) {
    state.context = invalid
    await assert.rejects(api.captureInputWithCompatibility())
  }
  state.context = context
  state.strictError = 'Clipboard read failed'
  await assert.rejects(api.captureInputWithCompatibility(), /Clipboard read failed/)
  assert.equal(state.compatCaptures, 0)
  state.strictError = 'Cannot identify editable source input; original content preserved'
  assert.equal((await api.captureInputWithCompatibility()).text, '')
  assert.deepEqual(state.compatWrites, [])
  state.result = { text: '原文', bounds: context.bounds }
  assert.equal((await api.captureInputWithCompatibility()).text, '原文')
  await api.replaceInputWithCompatibility('日本語')
  assert.deepEqual(state.compatWrites, ['日本語'])
  assert.equal(state.commands.at(-1), '--verify-input-context')
})

/** 原生锚点须位于已确认窗口内；无参数，验证畸形输入边界不会进入兼容复制。@author zhenghq */
test('有效输入区边界可透传，畸形或越窗边界拒绝降级读取', async () => {
  const { state, context, api } = harness()
  state.strictFails = true
  for (const inputBounds of [{ x: 20, y: 420, width: -1, height: 100 },
    { x: 20, y: 420, width: 900, height: 100 }, { x: Number.NaN, y: 420, width: 100, height: 100 }]) {
    state.context = { ...context, inputBounds }
    await assert.rejects(api.captureInputWithCompatibility())
  }
  assert.equal(state.compatCaptures, 0)
  state.context = { ...context, inputBounds: { x: 20, y: 420, width: 700, height: 100 } }
  state.result = { text: '原文', bounds: state.context.inputBounds }
  assert.deepEqual((await api.captureInputWithCompatibility()).bounds, state.context.inputBounds)
})

/** 真实交互只关闭兼容会话，严格会话不受新增监听影响。@author zhenghq */
test('失效回调只取消活动兼容会话', async () => {
  const { state, context, api } = harness()
  let cancelled = 0
  api.configureInputCompatibility(() => { cancelled++ })
  await api.captureInputWithCompatibility(); state.callback()
  assert.equal(cancelled, 0)
  state.strictFails = true; state.context = context
  state.result = { text: '原文', bounds: context.bounds }
  await api.captureInputWithCompatibility(); state.callback()
  assert.equal(cancelled, 1)
  await assert.rejects(api.replaceInputWithCompatibility('new'), /invalidated/)
})

/** 运行真实剪贴板保护，检查多格式恢复与用户新复制优先级。@author zhenghq */
test('剪贴板多格式一次恢复，未知格式拒绝操作，用户新复制不被覆盖', async () => {
  const ast = ts.createSourceFile('input.ts', readFileSync('src/main/contexts/capture/application/inputCompatibility.ts', 'utf8'), ts.ScriptTarget.Latest, true)
  const method = ast.statements.find((n: any) => ts.isFunctionDeclaration(n) && n.name?.text === 'withClipboard')!
  let text = '原剪贴板'; let html = '<b>原剪贴板</b>'; let writes = 0; let external = false; let unknown = false
  const clipboard = {
    availableFormats: () => unknown ? ['custom-format'] : ['public.utf8-plain-text', 'public.html'],
    readText: () => text, readHTML: () => html, readRTF: () => '', readImage: () => ({ isEmpty: () => true }),
    write: (data: any) => { writes++; text = data.text; html = data.html }
  }
  const context: any = { clipboard, copyShortcutGuard: { getExternalCopyVersion: () => 0, hasExternalCopySince: () => external },
    translateMain: (key: string) => key }
  runInNewContext(ts.transpileModule(method.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  await context.withClipboard(async () => { text = '临时'; html = '' })
  assert.equal(text, '原剪贴板'); assert.equal(html, '<b>原剪贴板</b>'); assert.equal(writes, 1)
  unknown = true; let ran = false
  await assert.rejects(context.withClipboard(async () => { ran = true }))
  assert.equal(ran, false)
  unknown = false
  await context.withClipboard(async () => { external = true; text = '用户新复制' })
  assert.equal(text, '用户新复制'); assert.equal(writes, 1)
})
