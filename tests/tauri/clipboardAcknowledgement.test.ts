import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import vm from 'node:vm'
import { createElectronBridge } from '../../src/tauri/electron'
import { readPopupSource } from '../helpers/popupSource.ts'
import { readSettingsSource } from '../helpers/settingsSource.ts'

const require = createRequire(resolve('package.json'))
const ts: typeof import('typescript') = require('typescript')
const { build }: typeof import('esbuild') = require('esbuild')

/** 提取真实复制函数供失败注入；参数为路径和函数名，返回可执行代码。@author zhenghq */
function copyFunction(path: string, name: string): string {
  const content = path === 'src/renderer/src/popup.ts'
    ? readPopupSource()
    : path === 'src/renderer/src/settings.ts' ? readSettingsSource() : readFileSync(path, 'utf8')
  const tree = ts.createSourceFile(path, content, ts.ScriptTarget.Latest, true)
  const fn = tree.statements.find(node => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(fn, `${path}/${name}`)
  return ts.transpileModule(fn.getText(tree).replace(/^export\s+/u, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
}

/** 验证真实 preload 等待宿主写入，失败向调用方传播；无参数，返回测试完成状态。@author zhenghq */
test('真实 preload 的 copy 等待 Tauri 宿主确认并传播剪贴板错误', async () => {
  let finish!: () => void
  let reject!: (reason: Error) => void
  const written = new Promise<void>((resolve, fail) => { finish = resolve; reject = fail })
  const exposed: Record<string, any> = {}
  const calls: string[] = []
  const bridge = createElectronBridge({
    async invoke(_command, payload) {
      calls.push(payload.channel)
      if (payload.channel === 'settings:get') return {}
      if (payload.channel === 'popup:copy') return written
      throw new Error('不支持')
    },
    async listen() { return () => {} },
    expose(name, value) { exposed[name] = value },
    reportError() {}
  })
  await bridge.initialize()
  const bundled = await build({
    entryPoints: ['src/preload/index.ts'], bundle: true, platform: 'browser', format: 'cjs', write: false,
    plugins: [{ name: 'clipboard-test', setup(builder) {
      builder.onResolve({ filter: /^electron$/u }, () => ({ path: 'electron', namespace: 'test' }))
      builder.onLoad({ filter: /.*/u, namespace: 'test' }, () => ({ contents: 'module.exports = globalThis.testElectron' }))
    } }]
  })
  vm.runInNewContext(bundled.outputFiles[0].text, { testElectron: bridge })
  const pending = exposed.api.copy('合成测试文本')
  assert.ok(pending && typeof pending.then === 'function', '复制必须返回可等待的结果')
  let completed = false
  void pending.then(() => { completed = true }, () => {})
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(completed, false)
  reject(new Error('剪贴板被占用'))
  await assert.rejects(pending, /剪贴板被占用/)
  assert.ok(calls.includes('popup:copy'))
  finish()
  bridge.dispose()
})

for (const [path, name, statusName] of [
  ['src/renderer/src/popup.ts', 'copyTranslation', 'popup'],
  ['src/renderer/src/popup.ts', 'copyCurrentOriginal', 'popup'],
  ['src/renderer/src/ocr-result.ts', 'copyText', 'ocr'],
  ['src/renderer/src/contexts/selection/application/ocrPanel.ts', 'copyOcrPanelText', 'selection'],
  ['src/renderer/src/settings.ts', 'copyDockerCommand', 'settings']
]) {
  /** 验证成功提示在系统确认之后，失败不伪成功；无参数，返回测试完成状态。@author zhenghq */
  test(`${name} 等待复制确认，失败显示错误而不是已复制`, async () => {
    for (const succeeds of [false, true]) {
      let finish!: () => void
      let fail!: (error: Error) => void
      const pending = new Promise<void>((resolve, reject) => { finish = resolve; fail = reject })
      const notices: string[] = []
      const status = { textContent: '' }
      const context = vm.createContext({
        window: { api: { copy: () => pending } },
        getCurrentTranslation: () => '合成译文', getCurrentOriginal: () => '合成原文',
        ocrPanelText: { value: '合成 OCR' }, dockerCmd: { value: '合成命令' },
        flashStatus: (text: string) => notices.push(text), flash: (text: string) => notices.push(text),
        t: (key: string) => key, localeRuntime: { translator: { t: (key: string) => key } },
        status, ocrPanelStatus: status
      })
      vm.runInContext(copyFunction(path, name), context)
      const result = context[name]()
      assert.deepEqual(notices, [], '未确认前不能显示成功')
      assert.equal(status.textContent, '')
      if (succeeds) finish(); else fail(new Error('剪贴板被占用'))
      await result
      const message = ['ocr', 'selection'].includes(statusName) ? status.textContent : notices.at(-1)
      assert.match(message ?? '', succeeds ? /copied/iu : /copyFailed/u)
    }
  })
}

/** 验证两端使用请求应答复制且保留旧单向兼容；无参数，无返回值。@author zhenghq */
test('Electron 和 Tauri 均支持复制应答，旧 Electron send 兼容不删除', () => {
  const ipc = readFileSync('src/main/ipc/popupIpc.ts', 'utf8')
  assert.match(ipc, /ipcMain\.handle\('popup:copy'/u)
  assert.match(ipc, /ipcMain\.on\('popup:copy'/u)
  const native = readFileSync('src-tauri/src/native.rs', 'utf8')
  assert.match(native, /\("popup:copy", false\)/u)
})
