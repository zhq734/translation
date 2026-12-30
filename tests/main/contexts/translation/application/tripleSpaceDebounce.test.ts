import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { observeTripleSpace } from '../../../../../src/shared/contexts/selection/domain/tripleSpaceTrigger'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')

/** 隔离执行真实键盘入口并使用虚拟时钟；无参数，返回按键、推进时间与回调记录。@author zhenghq */
function harness() {
  const source = readFileSync('src/main/contexts/translation/application/autoTrigger.ts', 'utf8')
  const ast = ts.createSourceFile('autoTrigger.ts', source, ts.ScriptTarget.Latest, true)
  const methods = ast.statements.filter(node => ts.isFunctionDeclaration(node) &&
    ['onKeyDown', 'resetTripleSpace', 'clearAutoTriggerCallbacks', 'setTripleSpaceCallback'].includes(node.name?.text ?? ''))
  let now = 1000; let calls = 0; let nextId = 0
  const timers = new Map<number, { at: number; callback: () => void }>()
  const context: any = {
    exports: {}, tripleSpaceState: { count: 0, lastAt: 0 }, tripleSpaceTimer: undefined,
    tripleSpaceCallback: () => { calls++ }, configuredTripleSpaceCallback: null,
    callback: null, pointerDownCallback: null, copyShortcutCallback: null, pasteShortcutCallback: null,
    observeInputCompatibilityActivity: () => {}, observeTripleSpace, UiohookKey: { Space: 57, C: 46, V: 47 },
    Date: { now: () => now },
    setTimeout: (callback: () => void, ms: number) => { timers.set(++nextId, { at: now + ms, callback }); return nextId },
    clearTimeout: (id: number) => { timers.delete(id) },
    copyShortcutGuard: { observeCopyShortcut: () => false }
  }
  runInNewContext(ts.transpileModule(methods.map(node => node.getText(ast)).join('\n'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, context)
  return {
    context, calls: () => calls,
    key: (keycode = 57, modifiers = {}) => context.onKeyDown({ keycode,
      ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...modifiers }),
    advance: (ms: number) => {
      now += ms
      for (const [id, timer] of [...timers]) if (timer.at <= now) { timers.delete(id); timer.callback() }
    }
  }
}

/** 三击及多击仅在连续空格结束后触发一次；无参数，返回无。@author zhenghq */
test('三至七次连续空格等待最后一次空格停顿后仅翻译一次', () => {
  for (const count of [3, 4, 5, 6, 7]) {
    const h = harness()
    for (let i = 0; i < count; i++) { h.key(); h.advance(100) }
    assert.equal(h.calls(), 0)
    h.advance(599)
    assert.equal(h.calls(), 0)
    h.advance(1)
    assert.equal(h.calls(), 1)
    h.advance(1000)
    assert.equal(h.calls(), 1)
  }
})

/** 尚未触发时编辑、关闭监听或重配回调均取消定时器；无参数，返回无。@author zhenghq */
test('等待期间输入其它键、修饰空格、停止或更换回调不会误翻译', () => {
  for (const cancel of [(h: any) => h.key(30), (h: any) => h.key(57, { metaKey: true }),
    (h: any) => h.context.clearAutoTriggerCallbacks(),
    (h: any) => h.context.exports.setTripleSpaceCallback(null),
    (h: any) => h.context.exports.setTripleSpaceCallback(() => { throw new Error('旧计时器不得调用新回调') })]) {
    const h = harness()
    for (let i = 0; i < 3; i++) { h.key(); h.advance(100) }
    cancel(h); h.advance(1000)
    assert.equal(h.calls(), 0)
  }
})

/** 少于三击不触发，完成后新一轮仍可触发；无参数，返回无。@author zhenghq */
test('不足三击或带修饰键不触发，完成后可开始下一轮', () => {
  const h = harness()
  h.key(); h.key(); h.advance(1000)
  assert.equal(h.calls(), 0)
  for (let i = 0; i < 4; i++) h.key(57, { shiftKey: true })
  h.advance(1000)
  assert.equal(h.calls(), 0)
  for (let run = 1; run <= 2; run++) {
    for (let i = 0; i < 3; i++) h.key()
    h.advance(700)
    assert.equal(h.calls(), run)
  }
})
