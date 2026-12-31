import { setMainMessageTranslator } from '../../../../../src/main/contexts/core/application/messages'
import { createTranslator } from '../../../../../src/shared/i18n'
import assert from 'node:assert/strict'
setMainMessageTranslator(createTranslator('zh-CN'))
import test from 'node:test'
import { createInputCompatibilitySession } from '../../../../../src/main/contexts/capture/application/inputCompatibilitySession'

/** 构造微信兼容会话替身；无参数，返回可控制上下文、交互和剪贴板的测试环境。@author zhenghq */
function harness() {
  const state = {
    context: { pid: 200, bundleId: 'com.tencent.xinWeChat', windowNumber: 12,
      bounds: { x: 10, y: 20, width: 800, height: 600 }, titleFingerprint: 'abc', frontmost: true } as any,
    revision: 0, running: true, pointer: { x: 150, y: 450 }, pointerVersion: 1,
    text: '原文   ', selected: false, paste: [] as string[], copies: 0, selections: 0,
    onCopy: () => {}, onActivate: () => {}, beforePaste: () => {}, notices: [] as string[], readModes: [] as boolean[]
  }
  const session = createInputCompatibilitySession({
    readContext: async (verify) => { state.readModes.push(!!verify); return state.context ? structuredClone(state.context) : null },
    activity: () => ({ revision: state.revision, running: state.running,
      pointer: state.pointer, pointerVersion: state.pointerVersion }),
    copy: async (_context, keepSelected) => { state.copies++; state.selected = keepSelected; state.onCopy(); return state.text },
    paste: async (text, checkCurrent) => {
      state.beforePaste(); await checkCurrent()
      state.paste.push(text); state.text = text; state.selected = false
    },
    activate: async () => { state.onActivate(); return true },
    collapseSelection: async () => { state.selected = false }
  })
  return { state, session }
}

/** 微信没有可用 AX 焦点时直接读取当前输入控件，翻译完成后才覆盖。@author zhenghq */
test('无需框选即可读取并复核覆盖，支持再次切换语言', async () => {
  const { state, session } = harness()
  const captured = await session.capture()
  assert.equal(captured?.text, '原文')
  assert.deepEqual(captured?.bounds, { ...state.context.bounds, placement: 'below' })
  assert.equal(state.readModes[0], false)
  assert.ok(state.readModes.slice(1).every(Boolean), '复核上下文不能重复要求 AX 焦点缺失')
  assert.equal(state.selections, 0)
  assert.equal(state.copies, 1)
  assert.equal(state.text, '原文   ')
  await session.replace('English')
  await session.replace('日本語')
  assert.deepEqual(state.paste, ['English', '日本語'])
})

/** 原文、窗口、键鼠版本和监听状态变化时，拒绝覆盖；返回测试完成信号。@author zhenghq */
test('变化的原文、应用、窗口、几何、标题、交互或监听状态均阻止回填', async () => {
  const changes = [
    (s: any) => { s.text += '新输入' }, (s: any) => { s.context.pid++ },
    (s: any) => { s.context.windowNumber++ }, (s: any) => { s.context.bounds.x++ },
    (s: any) => { s.context.titleFingerprint = 'changed' }, (s: any) => { s.revision++ },
    (s: any) => { s.running = false }, (s: any) => { s.context = null }
  ]
  for (const change of changes) {
    const { state, session } = harness()
    await session.capture(); state.pointerVersion++; await session.capture()
    change(state)
    await assert.rejects(session.replace('English'), /兼容|原文|输入|窗口/u)
    assert.deepEqual(state.paste, [])
  }
})

/** 校验异步激活、复制期间的取消，以及失效会话不得触发写入。@author zhenghq */
test('激活或复核期间失效不能粘贴', async () => {
  for (const during of ['activate', 'copy', 'request', 'paste']) {
    const { state, session } = harness()
    await session.capture(); state.pointerVersion++; await session.capture()
    if (during === 'activate') state.onActivate = () => { state.revision++ }
    if (during === 'copy') state.onCopy = () => { state.revision++ }
    if (during === 'paste') state.beforePaste = () => { state.revision++ }
    await assert.rejects(session.replace('English', () => during !== 'request'))
    assert.deepEqual(state.paste, [])
  }
})

/** 不同复核失败应输出脱敏固定分类；无参数，验证无窗口标题或聊天内容泄漏。@author zhenghq */
test('会话复核区分上下文缺失、窗口改变和请求取消', async () => {
  for (const reason of ['context-unavailable', 'window-changed', 'request-cancelled', 'activity-changed']) {
    const { state, session } = harness()
    await session.capture()
    state.onActivate = () => {
      if (reason === 'context-unavailable') state.context = null
      if (reason === 'window-changed') state.context.windowNumber++
      if (reason === 'activity-changed') state.revision++
    }
    let current = true
    if (reason === 'request-cancelled') state.onActivate = () => { current = false }
    await assert.rejects(session.replace('English', () => current), new RegExp(`\\[${reason}\\]`, 'u'))
    assert.deepEqual(state.paste, [])
  }
})

/** 权限或原生上下文不足、非微信、非前台、监听中断时不得进入兼容读取。@author zhenghq */
test('仅显式支持的微信上下文可以读取，失效会话不能复用', async () => {
  for (const change of [(s: any) => { s.context = null },
    (s: any) => { s.context.bundleId = 'com.other.app' },
    (s: any) => { s.context.frontmost = false }, (s: any) => { s.running = false }]) {
    const { state, session } = harness(); change(state)
    assert.equal(await session.capture(), null)
    assert.equal(state.selections, 0)
  }
  const { state, session } = harness()
  await session.capture()
  session.clear()
  await assert.rejects(session.replace('English'))
})

/** 胶囊使用原生控件边界；参数为空，验证没有真实边界或输入点击时不冒充整窗。@author zhenghq */
test('真实输入边界优先，未知边界时使用窗口外下方而非点击点以免遮字', async () => {
  const { state, session } = harness()
  state.context.inputBounds = { x: 320, y: 430, width: 470, height: 160 }
  assert.deepEqual((await session.capture())?.bounds, state.context.inputBounds)
  delete state.context.inputBounds
  state.pointer = { x: 2000, y: 2000 }
  assert.deepEqual((await session.capture())?.bounds, { ...state.context.bounds, placement: 'below' })
})
