import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { readCaptureSourceText } from '../../../../helpers/captureSource.ts'
import { runInNewContext } from 'node:vm'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')

/** 隔离运行真实取词与回填方法；无参数，返回模拟输入、剪贴板和按键记录。@author zhenghq */
function captureHarness() {
  const source = readCaptureSourceText()
  const ast = ts.createSourceFile('capture.ts', source, ts.ScriptTarget.Latest, true)
  const methods = ast.statements.filter((node): node is import('typescript').FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && ['captureFocusedInput', 'replaceFocusedInput', 'normalizeFocusedInputText'].includes(node.name?.text ?? ''))
  const main = ts.createSourceFile('selectionActionFlow.ts', readFileSync('src/main/contexts/selection/application/selectionActionFlow.ts', 'utf8'), ts.ScriptTarget.Latest, true)
  const shortcutHandlers = main.statements.filter((node): node is import('typescript').FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && ['handleCopyShortcut', 'handlePasteShortcut'].includes(node.name?.text ?? ''))
  const state = {
    input: { pid: 200, bounds: { x: 100, y: 200, width: 700, height: 180 }, text: '原文   ' } as any,
    clipboard: '用户剪贴板', keys: [] as string[], activations: [] as number[], copied: '原文   ',
    pickerVisible: true, hides: 0, invalidations: 0,
    afterPaste: (_input: any) => {}
  }
  const context: Record<string, any> = {
    exports: {}, process: { platform: 'darwin' }, focusedInputSnapshot: null,
    latestSelectionGesture: 0, invalidateSelectionFlowWithFocusCleanup: () => {},
    selectionCapture: { invalidate: () => { state.invalidations += 1 } },
    releaseSelectionFocusLeaseIfIdle: () => {},
    isSelectionLanguagePickerVisible: () => state.pickerVisible,
    hideSelectionButton: () => { state.hides += 1; state.pickerVisible = false },
    focusedInputWindow: { remember: () => {}, restore: () => true },
    sleep: async () => {}, readFocusedInput: async () => state.input ? structuredClone(state.input) : null,
    activateMacosApplication: async (pid: number) => { state.activations.push(pid); return true },
    copyShortcutGuard: { expectSyntheticCopyShortcut: () => ({ finish: async () => true }) },
    clipboard: {
      readImage: () => ({ isEmpty: () => true }), readText: () => state.clipboard,
      writeText: (value: string) => { state.clipboard = value }, clear: () => { state.clipboard = '' }
    },
    UiohookKey: { A: 'A', C: 'C', V: 'V', ArrowRight: 'ArrowRight', Meta: 'Meta', Ctrl: 'Ctrl' },
    uIOhook: { keyTap: (key: string) => {
      state.keys.push(key)
      if (key === 'C') state.clipboard = state.copied
      if (key === 'V') {
        context.handlePasteShortcut()
        state.input.text = state.clipboard
        state.afterPaste(state.input)
      }
    } }
  }
  const code = ts.transpileModule([
    ...methods.map((node) => node.getText(ast)),
    ...shortcutHandlers.map((node) => node.getText(main))
  ].join('\n'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  runInNewContext(code, context)
  const api = context.exports as Pick<typeof import('../../../../../src/main/capture'), 'captureFocusedInput' | 'replaceFocusedInput'>
  return { state, api, context }
}

/** 验证真实粘贴回调不会关闭语言胶囊且可继续回填；无参数，返回测试完成信号。@author zhenghq */
test('回填触发全局粘贴清理后保留语言胶囊，切换语言再次回填仍保留', async () => {
  const h = captureHarness()
  await h.api.captureFocusedInput()
  await h.api.replaceFocusedInput('English')
  assert.equal(h.state.input.text, 'English')
  assert.equal(h.state.pickerVisible, true)
  await h.api.replaceFocusedInput('日本語')
  assert.equal(h.state.input.text, '日本語')
  assert.equal(h.state.pickerVisible, true)
  assert.equal(h.state.hides, 0)
  assert.equal(h.state.invalidations, 2)
})

/** 验证快捷键只清理普通划词按钮，不关闭语言胶囊；无参数，无返回值。@author zhenghq */
test('复制粘贴保留语言胶囊，同时继续清理普通划词按钮和选区缓存', () => {
  for (const handler of ['handleCopyShortcut', 'handlePasteShortcut']) {
    const h = captureHarness()
    h.context[handler]()
    assert.equal(h.state.pickerVisible, true)
    assert.equal(h.state.hides, 0)
    h.state.pickerVisible = false
    h.context[handler]()
    assert.equal(h.state.hides, 1)
    assert.equal(h.state.invalidations, 2)
  }
})

/** 验证原生读全文不产生编辑按键，回填时才全选粘贴；无参数，返回测试完成信号。@author zhenghq */
test('原生读取保留原文，完成回填后切换语言仍定位同一输入框', async () => {
  const h = captureHarness()
  const captured = await h.api.captureFocusedInput()
  assert.equal(captured.text, '原文')
  assert.equal(captured.bounds?.x, 100)
  assert.deepEqual(h.state.keys, [])
  assert.equal(h.state.input.text, '原文   ')
  await h.api.replaceFocusedInput('English')
  await h.api.replaceFocusedInput('日本語')
  assert.deepEqual(h.state.keys, ['A', 'V', 'A', 'V'])
  assert.deepEqual(h.state.activations, [200, 200])
  assert.equal(h.state.clipboard, '用户剪贴板')
})

/** 验证复制降级立即取消选区且不删除内容；无参数，返回测试完成信号。@author zhenghq */
test('仅能读取输入框边界时使用复制降级，并取消全选、恢复剪贴板', async () => {
  const h = captureHarness()
  delete h.state.input.text
  const captured = await h.api.captureFocusedInput()
  assert.equal(captured.text, '原文')
  assert.deepEqual(h.state.keys, ['A', 'C', 'ArrowRight'])
  assert.equal(h.state.clipboard, '用户剪贴板')
})

/** 验证源内容或焦点变化时不写入；无参数，返回测试完成信号。@author zhenghq */
test('翻译期间用户编辑或切换输入框时拒绝覆盖', async () => {
  for (const change of ['text', 'bounds']) {
    const h = captureHarness()
    await h.api.captureFocusedInput()
    if (change === 'text') h.state.input.text = '刚输入的新内容'
    else h.state.input.bounds.x += 100
    await assert.rejects(h.api.replaceFocusedInput('English'), /Source input changed/)
    assert.deepEqual(h.state.keys, [])
  }
})

/** 只合并触发前的连续空格，不放宽翻译期间的文本校验；无参数，返回测试完成信号。@author zhenghq */
test('捕获四个空格可正常回填，但捕获后再加空格仍保留用户输入', async () => {
  const h = captureHarness()
  h.state.input.text = '原文    '
  await h.api.captureFocusedInput()
  await h.api.replaceFocusedInput('English')
  assert.equal(h.state.input.text, 'English')
  const keys = h.state.keys.length
  h.state.input.text += ' '
  await assert.rejects(h.api.replaceFocusedInput('日本語'), /Source input changed.*text/u)
  assert.equal(h.state.input.text, 'English ')
  assert.equal(h.state.keys.length, keys)
})

/** 验证 AX 空白编码变化不会误判真实编辑；无参数，返回测试完成信号。@author zhenghq */
test('浏览器 AX 的不换行空格与换行编码变化不阻止回填', async () => {
  const h = captureHarness()
  h.state.input.text = '第一行\r\n第二行 \u00a0 '
  const captured = await h.api.captureFocusedInput()
  assert.equal(captured.text, '第一行\n第二行')
  h.state.input.text = '第一行\n第二行   '
  await h.api.replaceFocusedInput('English')
  assert.equal(h.state.input.text, 'English')
})

/** 验证富文本粘贴重排后更新基线且不吞掉后续编辑；无参数，返回测试完成信号。@author zhenghq */
test('浏览器与聊天输入框粘贴后自动增高和尾换行不阻断下一次切换', async () => {
  const h = captureHarness()
  await h.api.captureFocusedInput()
  h.state.afterPaste = (input) => { input.text += '\n'; input.bounds.height += 24 }
  await h.api.replaceFocusedInput('English')
  await h.api.replaceFocusedInput('日本語')
  assert.equal(h.state.input.text, '日本語\n')
  h.state.input.text += '用户新输入'
  const keys = h.state.keys.length
  await assert.rejects(h.api.replaceFocusedInput('中文'), /Source input changed.*text/)
  assert.equal(h.state.keys.length, keys)
})

/** 验证已发生的粘贴在快速切换时仍更新本轮基线；无参数，返回测试完成信号。@author zhenghq */
test('粘贴完成期间再次切换语言，不会把已写入译文误判为用户编辑', async () => {
  const h = captureHarness()
  await h.api.captureFocusedInput()
  let current = true
  h.context.sleep = async (ms: number) => { if (ms === 180) current = false }
  await h.api.replaceFocusedInput('English', () => current)
  await h.api.replaceFocusedInput('日本語')
  assert.equal(h.state.input.text, '日本語')
})

/** 验证回读不能把真实用户编辑或新控件当成译文基线；无参数，返回测试完成信号。@author zhenghq */
test('粘贴后回读不接受额外用户文本和其它位置的控件', async () => {
  for (const change of ['text', 'position']) {
    const h = captureHarness()
    await h.api.captureFocusedInput()
    h.state.afterPaste = (input) => {
      if (change === 'text') input.text += '用户输入'
      else input.bounds.x += 100
    }
    await h.api.replaceFocusedInput('English')
    const keys = h.state.keys.length
    await assert.rejects(h.api.replaceFocusedInput('日本語'), /Source input changed/)
    assert.equal(h.state.keys.length, keys)
  }
})

/** 验证内容变化报错能区分焦点位置与文本且不泄露原文；无参数，返回测试完成信号。@author zhenghq */
test('回填失败原因区分焦点、控件边界与原文变化', async () => {
  for (const reason of ['focus', 'bounds', 'text']) {
    const h = captureHarness()
    await h.api.captureFocusedInput()
    if (reason === 'focus') h.state.input.pid += 1
    if (reason === 'bounds') h.state.input.bounds.x += 100
    if (reason === 'text') h.state.input.text = '隐私内容'
    await assert.rejects(h.api.replaceFocusedInput('English'), (error: Error) => {
      assert.match(error.message, new RegExp(`Source input changed.*${reason}`))
      assert.doesNotMatch(error.message, /隐私内容|原文/u)
      return true
    })
    assert.deepEqual(h.state.keys, [])
  }
})

/** 验证非编辑控件和密码框不可走盲目全选降级；无参数，返回测试完成信号。@author zhenghq */
test('无法确认安全输入框时不发送全选、复制或粘贴', async () => {
  const h = captureHarness()
  h.state.input = null
  await assert.rejects(h.api.captureFocusedInput(), /Cannot identify editable source input/)
  await assert.rejects(h.api.replaceFocusedInput('English'), /Cannot identify source input/)
  assert.deepEqual(h.state.keys, [])
})

/** 验证全选后的关闭信号仍能取消粘贴；无参数，返回测试完成信号。@author zhenghq */
test('回填准备阶段关闭浮层，取消选区且不粘贴译文', async () => {
  const h = captureHarness()
  await h.api.captureFocusedInput()
  let current = true
  h.context.sleep = async (ms: number) => { if (ms === 40) current = false }
  await h.api.replaceFocusedInput('English', () => current)
  assert.deepEqual(h.state.keys, ['A', 'ArrowRight'])
  assert.equal(h.state.input.text, '原文   ')
  assert.equal(h.state.clipboard, '用户剪贴板')
})

/** 隔离执行真实原生输入协议解析；参数为 helper 输出或异常，返回解析结果及脱敏日志。@author zhenghq */
async function readInputHarness(output: unknown, failure?: Error, retries: unknown[] = []) {
  const ast = ts.createSourceFile('capture.ts', readCaptureSourceText(), ts.ScriptTarget.Latest, true)
  const method = ast.statements.find((node) => ts.isFunctionDeclaration(node) && node.name?.text === 'readFocusedInput')!
  const logs: string[] = []
  const calls = { reads: 0, enhancements: 0, delays: [] as number[] }
  const context: Record<string, any> = {
    process: { platform: 'darwin', pid: 100 },
    resolveMacosAxReaderPath: () => '/helper',
    execFileP: async () => {
      if (failure) throw failure
      const value = calls.reads++ === 0 ? output : retries.shift() ?? output
      return { stdout: JSON.stringify(value) }
    },
    chromiumProcessDetector: { isChromiumLikeProcess: async () => retries.length > 0 },
    performChromiumEnhancedAx: async () => { calls.enhancements++; return true },
    sleep: async (delay: number) => { calls.delays.push(delay) },
    warmChromiumAccessibility: () => {},
    console: { warn: (...args: unknown[]) => logs.push(args.join(' ')) }
  }
  runInNewContext(ts.transpileModule(`${method.getText(ast)}; globalThis.readInput = readFocusedInput`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText, context)
  return { result: await context.readInput(), logs, calls }
}

/** 验证微信无焦点与权限失败输出可定位原因但不泄漏原文；无参数，返回测试完成信号。@author zhenghq */
test('输入识别日志区分权限、焦点与 helper 故障，拒绝输出任意文本', async () => {
  const noFocus = await readInputHarness({ pid: 200, reason: 'focus-unavailable', systemError: -25212,
    applicationError: -25212, windowError: -25205, text: '不应出现在日志中的聊天原文' })
  assert.equal(noFocus.result, null)
  assert.match(noFocus.logs.join(''), /focus-unavailable/u)
  assert.match(noFocus.logs.join(''), /applicationError=-25212/u)
  assert.match(noFocus.logs.join(''), /windowError=-25205/u)
  assert.doesNotMatch(noFocus.logs.join(''), /聊天原文/u)
  const permission = await readInputHarness({ reason: 'permission' })
  assert.match(permission.logs.join(''), /permission/u)
  const malicious = await readInputHarness({ reason: '隐私信息', systemError: '隐私信息', pid: 200 })
  assert.match(malicious.logs.join(''), /invalid-response/u)
  assert.doesNotMatch(malicious.logs.join(''), /隐私信息/u)
  const failed = await readInputHarness(null, new Error('隐私路径或原文'))
  assert.match(failed.logs.join(''), /helper-error/u)
  assert.doesNotMatch(failed.logs.join(''), /隐私/u)
})

/** 验证成功输入解析不输出日志或改变已有协议；无参数，返回测试完成信号。@author zhenghq */
test('有效输入快照保持原文与边界，不输出诊断文本', async () => {
  const input = { pid: 200, bounds: { x: 10, y: 20, width: 300, height: 80 }, text: '用户原文' }
  const result = await readInputHarness(input)
  assert.deepEqual(JSON.parse(JSON.stringify(result.result)), input)
  assert.deepEqual(result.logs, [])
})

/** 验证 QQ 首轮树未启用时同轮等待一次且不切换来源；无参数，返回测试完成信号。@author zhenghq */
test('QQ 首次缺失焦点时启用 AX 并在同一轮重读，进程变化或敏感区域拒绝重试', async () => {
  const missing = { pid: 200, reason: 'focus-unavailable' }
  const ready = { pid: 200, bounds: { x: 10, y: 20, width: 300, height: 80 }, text: '原文' }
  const result = await readInputHarness(missing, undefined, [ready])
  assert.equal(result.result?.text, '原文')
  assert.equal(result.calls.reads, 2)
  assert.equal(result.calls.enhancements, 1)
  assert.ok(result.calls.delays[0] >= 2000)
  const switched = await readInputHarness(missing, undefined, [{ ...ready, pid: 201 }])
  assert.equal(switched.result, null)
  const unavailable = await readInputHarness(missing, undefined, [missing])
  assert.equal(unavailable.result, null)
  assert.equal(unavailable.calls.reads, 2)
  for (const reason of ['secure-input', 'permission', 'focus-changed', 'non-editable']) {
    const sensitive = await readInputHarness({ pid: 200, reason }, undefined, [ready])
    assert.equal(sensitive.result, null)
    assert.equal(sensitive.calls.enhancements, 0)
    assert.equal(sensitive.calls.reads, 1)
  }
})
