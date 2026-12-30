import { readPreloadSource } from '../helpers/preloadSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElectronBridge, type BridgeDependencies, type BridgeListener } from '../../src/tauri/electron'
import { INVOKE_CHANNELS, SEND_CHANNELS, EVENT_CHANNELS } from '../../src/tauri/channels'
import { DEFAULT_SETTINGS, normalizeSettings } from '../../src/shared/contexts/settings/domain/settingsDefaults'

/** 创建可控宿主替身；参数为覆盖依赖，返回桥及调用记录。@author zhenghq */
function setup(overrides: Partial<BridgeDependencies> = {}) {
  const calls: Array<{ command: string; payload: { channel: string; args: unknown[] } }> = []
  const errors: unknown[] = []
  const exposed: Record<string, unknown> = {}
  const bridge = createElectronBridge({
    async invoke(command, payload) {
      calls.push({ command, payload })
      return payload.channel === 'settings:get' ? { uiLocale: 'zh-CN', themeMode: 'invalid' } : 'result'
    },
    async listen() { return () => {} },
    expose(name, value) { exposed[name] = value },
    reportError(error) { errors.push(error) },
    ...overrides
  })
  return { bridge, calls, errors, exposed }
}

/** 核验固定名单覆盖原 preload，参数为空，返回无。@author zhenghq */
test('固定通道覆盖完整 preload，未知请求拒绝且不能跨调用类型', async () => {
  const source = readPreloadSource()
  for (const [method, channels] of [['invoke', INVOKE_CHANNELS], ['send', SEND_CHANNELS], ['on', EVENT_CHANNELS]] as const) {
    const used = [...source.matchAll(new RegExp(`ipcRenderer\\.${method}\\(\\s*'([^']+)'`, 'gu'))].map(match => match[1])
    for (const channel of used) assert.ok(channels.includes(channel), `${method}: ${channel}`)
  }
  for (const channel of ['ocr-selection:panel-translate', 'ocr-result:translate']) assert.ok(INVOKE_CHANNELS.includes(channel))
  const { bridge, calls } = setup()
  await assert.rejects(bridge.ipcRenderer.invoke('evil:command'), /不允许/)
  await assert.rejects(bridge.ipcRenderer.invoke('window:close'), /不允许/)
  assert.throws(() => bridge.ipcRenderer.send('settings:get'), /不允许/)
  assert.throws(() => bridge.ipcRenderer.on('evil:event', () => {}), /不允许/)
  assert.throws(() => bridge.ipcRenderer.sendSync('evil:sync'), /不允许/)
  assert.equal(calls.length, 0)
})

/** 核验设置合并和同步首屏信息，参数为空，返回无。@author zhenghq */
test('设置复用 defaults/normalizeSettings，首屏同步语言在初始化后可用', async () => {
  const { bridge } = setup()
  await bridge.initialize()
  const settings = await bridge.ipcRenderer.invoke('settings:get')
  assert.deepEqual(settings, normalizeSettings({ uiLocale: 'zh-CN', themeMode: 'invalid' } as never))
  assert.equal(settings.documentTranslationMaxPages, DEFAULT_SETTINGS.documentTranslationMaxPages)
  assert.equal(bridge.ipcRenderer.sendSync('i18n:get-current-locale'), 'zh-CN')
  assert.equal(bridge.ipcRenderer.sendSync('app:get-win7-compatibility'), false)
})

/** 核验设置事件同步更新并归一化；无参数，无返回值。@author zhenghq */
test('settings:changed 补全默认值并刷新同步首屏语言', async () => {
  const listeners: Array<(event: { payload: unknown }) => void> = []
  const { bridge } = setup({ async listen(_channel, callback) { listeners.push(callback); return () => {} } })
  await bridge.initialize()
  let received: any
  bridge.ipcRenderer.on('settings:changed', (_event, payload) => { received = payload })
  await bridge.whenReady()
  for (const callback of listeners) callback({ payload: { uiLocale: 'en-US' } })
  assert.deepEqual(received, normalizeSettings({ uiLocale: 'en-US' }))
  assert.equal(bridge.ipcRenderer.sendSync('i18n:get-current-locale'), 'en-US')
  bridge.dispose()
})

/** 核验监听完成前取消不会泄漏，参数为空，返回无。@author zhenghq */
test('异步 listen 尚未完成就取消时立即屏蔽事件并最终只释放一次', async () => {
  let complete!: (unlisten: () => void) => void
  let emit!: (event: { payload: unknown }) => void
  let removed = 0
  let received = 0
  const { bridge } = setup({ listen: async (_channel, callback) => {
    emit = callback
    return await new Promise(resolve => { complete = resolve })
  } })
  const callback: BridgeListener = () => { received++ }
  bridge.ipcRenderer.on('translate:result', callback)
  bridge.ipcRenderer.removeListener('translate:result', callback)
  bridge.ipcRenderer.removeListener('translate:result', callback)
  emit({ payload: 'late' })
  complete(() => { removed++ })
  await new Promise(resolve => setImmediate(resolve))
  bridge.dispose()
  assert.equal(received, 0)
  assert.equal(removed, 1)
})

/** 核验 Tauri 实际异步取消错误不被遗漏；无参数，无返回值。@author zhenghq */
test('异步 unlisten 失败也必须可见', async () => {
  const { bridge, errors } = setup({ async listen() { return async () => { throw new Error('取消失败') } } })
  const callback: BridgeListener = () => {}
  bridge.ipcRenderer.on('translate:result', callback)
  await bridge.whenReady()
  bridge.ipcRenderer.removeListener('translate:result', callback)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(errors.length, 1)
  assert.match(String(errors[0]), /取消失败/u)
})

/** 核验调用等待监听就绪与 payload 形状，参数为空，返回无。@author zhenghq */
test('invoke 等待已有监听注册，事件保持原 preload 的 event/payload 参数', async () => {
  let complete!: (unlisten: () => void) => void
  let emit!: (event: { payload: unknown }) => void
  const received: unknown[] = []
  const { bridge, calls } = setup({ listen: async (_channel, callback) => {
    emit = callback
    return await new Promise(resolve => { complete = resolve })
  } })
  bridge.ipcRenderer.on('translate:result', (event, payload) => { received.push(event, payload) })
  const pending = bridge.ipcRenderer.invoke('manual-translate:submit', { text: 'hello' })
  await Promise.resolve()
  assert.equal(calls.length, 0)
  complete(() => {})
  await pending
  assert.equal(calls[0].command, 'legacy_invoke')
  assert.deepEqual(calls[0].payload, { channel: 'manual-translate:submit', args: [{ text: 'hello' }] })
  emit({ payload: { translatedText: '你好' } })
  assert.deepEqual(received, [{}, { translatedText: '你好' }])
  bridge.dispose()
})

/** 核验各类错误不转为空成功，参数为空，返回无。@author zhenghq */
test('未支持 invoke 原样拒绝，send 和异步 listen 错误可见', async () => {
  const failure = new Error('尚未迁移')
  const { bridge, errors } = setup({
    async invoke() { throw failure },
    async listen() { throw failure }
  })
  await assert.rejects(bridge.ipcRenderer.invoke('document:run', {}), /尚未迁移/)
  bridge.ipcRenderer.send('ocr-selection:open')
  bridge.ipcRenderer.on('translate:result', () => {})
  await assert.rejects(bridge.whenReady(), /尚未迁移/)
  await new Promise(resolve => setImmediate(resolve))
  assert.ok(errors.length >= 2)
  bridge.dispose()
})

/** 核验销毁竞态、文件路径及设置校验，参数为空，返回无。@author zhenghq */
test('销毁释放延迟监听，不能伪造文件绝对路径或接受非法设置结果', async () => {
  let complete!: (unlisten: () => void) => void
  let removed = 0
  const { bridge, errors } = setup({ listen: async () => await new Promise(resolve => { complete = resolve }) })
  bridge.ipcRenderer.on('translate:result', () => {})
  bridge.dispose()
  complete(() => { removed++ })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(removed, 1)
  assert.throws(() => bridge.webUtils.getPathForFile({ name: 'secret.pdf', path: '/fake/secret.pdf' } as unknown as File), /绝对路径/)
  assert.equal(errors.length, 1)
  await assert.rejects(bridge.ipcRenderer.invoke('settings:get'), /销毁/)
  const invalid = setup({ async invoke() { return null } })
  await assert.rejects(invalid.bridge.initialize(), /设置/)
})
