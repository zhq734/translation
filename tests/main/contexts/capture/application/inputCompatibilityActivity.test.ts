import { setMainMessageTranslator } from '../../../../../src/main/contexts/core/application/messages'
import { createTranslator } from '../../../../../src/shared/i18n'
import assert from 'node:assert/strict'
setMainMessageTranslator(createTranslator('zh-CN'))
import test from 'node:test'
import { configureInputCompatibilityActivity, injectInputCompatibilityKey, inputCompatibilityActivity,
  inputCompatibilityHookState, observeInputCompatibilityActivity } from '../../../../../src/main/contexts/capture/application/inputCompatibilityActivity'

/** 验证键鼠失效和胶囊豁免，不记录输入内容。@author zhenghq */
test('真实键鼠失效，胶囊与原生菜单消费的交互保留会话', () => {
  let cancelled = 0; let menu = false
  configureInputCompatibilityActivity(p => p.x === 5, () => menu, () => { cancelled++ })
  inputCompatibilityHookState(true)
  const baseline = cancelled
  observeInputCompatibilityActivity({ x: 5, y: 0 })
  assert.equal(cancelled, baseline)
  observeInputCompatibilityActivity({ x: 10, y: 20 })
  observeInputCompatibilityActivity({ keycode: 57 })
  assert.equal(cancelled, baseline + 2)
  menu = true
  observeInputCompatibilityActivity({ x: 100, y: 100 })
  observeInputCompatibilityActivity({ keycode: 57424 })
  assert.equal(cancelled, baseline + 2)
  observeInputCompatibilityActivity({ keycode: 15, metaKey: true })
  assert.equal(cancelled, baseline + 3)
})

/** 注入只放行预期键及修饰键，重复键和并发真实输入仍会失效。@author zhenghq */
test('注入事件必须确认，监听停止、异常和未观察到的注入均拒绝', async () => {
  inputCompatibilityHookState(true)
  const revision = inputCompatibilityActivity().revision
  await injectInputCompatibilityKey(30, () => {
    observeInputCompatibilityActivity({ keycode: 3675 })
    observeInputCompatibilityActivity({ keycode: 30 })
  }, [3675])
  assert.equal(inputCompatibilityActivity().revision, revision)
  observeInputCompatibilityActivity({ keycode: 30 })
  assert.equal(inputCompatibilityActivity().revision, revision + 1)
  await assert.rejects(injectInputCompatibilityKey(30, () => { throw new Error('failed') }), /failed/)
  await assert.rejects(injectInputCompatibilityKey(30, () => {}), /未确认/)
  await assert.rejects(injectInputCompatibilityKey(30, () => { inputCompatibilityHookState(false) }), /监听|未确认/)
})
