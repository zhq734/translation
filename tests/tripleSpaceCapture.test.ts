import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')

/** 隔离运行真实取词与回填方法；无参数，返回模拟输入、剪贴板和按键记录。@author zhenghq */
function captureHarness() {
  const source = readFileSync('src/main/capture.ts', 'utf8')
  const ast = ts.createSourceFile('capture.ts', source, ts.ScriptTarget.Latest, true)
  const methods = ast.statements.filter((node): node is import('typescript').FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && ['captureFocusedInput', 'replaceFocusedInput'].includes(node.name?.text ?? ''))
  const main = ts.createSourceFile('index.ts', readFileSync('src/main/index.ts', 'utf8'), ts.ScriptTarget.Latest, true)
  const shortcutHandlers = main.statements.filter((node): node is import('typescript').FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && ['handleCopyShortcut', 'handlePasteShortcut'].includes(node.name?.text ?? ''))
  const state = {
    input: { pid: 200, bounds: { x: 100, y: 200, width: 700, height: 180 }, text: '原文   ' } as any,
    clipboard: '用户剪贴板', keys: [] as string[], activations: [] as number[], copied: '原文   ',
    pickerVisible: true, hides: 0, invalidations: 0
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
  const api = context.exports as Pick<typeof import('../src/main/capture'), 'captureFocusedInput' | 'replaceFocusedInput'>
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
