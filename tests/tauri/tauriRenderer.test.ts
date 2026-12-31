import { readPreloadSource } from '../helpers/preloadSource.ts'
import { readSharedTypesSource } from '../helpers/sharedTypesSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import test from 'node:test'
import { createRequire } from 'node:module'
import vm from 'node:vm'
import { renderTauriHtml, RENDERER_PAGES } from '../../src/tauri/renderer'
import { createElectronBridge } from '../../src/tauri/electron'

const { build } = createRequire(resolve('package.json'))('esbuild') as typeof import('esbuild')
const ts = createRequire(resolve('package.json'))('typescript') as typeof import('typescript')

/** 核验九个原始入口和启动门控，参数为空，返回无。@author zhenghq */
test('九页复用原 HTML，bootstrap 在 head 最前且所有页面脚本等待 API', () => {
  assert.deepEqual(RENDERER_PAGES, ['index', 'selection', 'ocr-result', 'settings', 'web-reader', 'document', 'toast', 'pin', 'subtitle'])
  for (const page of RENDERER_PAGES) {
    const original = readFileSync(`src/renderer/${page}.html`, 'utf8')
    const result = renderTauriHtml(original)
    assert.match(result, /<head>\s*<script type="module" src="\/src\/tauri\/bootstrap.ts"><\/script>/u)
    assert.match(result, /bootstrapReady\.then\(async/u)
    assert.match(result, /\.catch\(reportBridgeError\)/u)
    assert.equal((result.match(/<script\b/gu) || []).length, 2)
    const startup = result.slice(result.indexOf('bootstrapReady.then'))
    assert.ok(startup.indexOf('localeBootstrap.js') < startup.indexOf('themeBootstrap.js'))
    assert.match(startup, /await import\("\.\/src\/.+\.ts"\)/u)
    if (original.includes('Content-Security-Policy')) {
      assert.match(result, /connect-src 'self' ipc: http:\/\/ipc\.localhost ws:\/\/localhost:1420/u)
    }
    const strip = (html: string) => html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gu, '').replace(/; connect-src[^"\n]+/gu, '')
    assert.equal(strip(result), strip(original))
  }
  const config = readFileSync('vite.tauri.config.ts', 'utf8')
  assert.match(config, /out\/tauri/u)
  assert.match(config, /1420/u)
  assert.match(config, /electron\.ts/u)
  assert.match(config, /publicDir/u)
})

/** 执行转换后的门控，验证初始化前页面不运行；无参数，无返回值。@author zhenghq */
test('bootstrap 未完成时不执行 locale/theme/页面模块，完成后保留原顺序', async () => {
  const html = renderTauriHtml(readFileSync('src/renderer/index.html', 'utf8'))
  const startup = [...html.matchAll(/<script type="module">([\s\S]*?)<\/script>/gu)][0][1]
    .replace(/import \{ bootstrapReady, reportBridgeError \} from '[^']+'/u, '')
    .replace(/import\("\.\/src\/popup\.ts"\)/u, 'runPage()')
  let finish!: () => void
  const order: string[] = []
  const ready = new Promise<void>(resolve => { finish = resolve })
  vm.runInNewContext(startup, {
    bootstrapReady: ready,
    reportBridgeError(error: unknown) { throw error },
    runPage() { order.push('page') },
    document: {
      createElement() { return {} },
      head: { append(script: { src: string; onload: () => void }) { order.push(script.src); script.onload() } }
    }
  })
  assert.deepEqual(order, [])
  finish()
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(order, ['./localeBootstrap.js', './themeBootstrap.js', 'page'])
})

/** 核验复用 preload 的真实导出与初始化顺序，参数为空，返回无。@author zhenghq */
test('Vite 别名对应的桥执行原 preload，完整 window.api 保持原样', async () => {
  const exposed: Record<string, any> = {}
  const bridge = createElectronBridge({
    async invoke() { return { uiLocale: 'zh-CN' } },
    async listen() { return () => {} },
    expose(name, value) { exposed[name] = value },
    reportError(error) { throw error }
  })
  await bridge.initialize()
  const bundled = await build({
    entryPoints: ['src/preload/index.ts'], bundle: true, platform: 'browser', format: 'cjs', write: false,
    plugins: [{ name: 'test-electron-alias', setup(builder) {
      builder.onResolve({ filter: /^electron$/u }, () => ({ path: 'electron', namespace: 'test' }))
      builder.onLoad({ filter: /.*/u, namespace: 'test' }, () => ({ contents: 'module.exports = globalThis.testElectron' }))
    } }]
  })
  vm.runInNewContext(bundled.outputFiles[0].text, { testElectron: bridge })
  await bridge.whenReady()
  assert.equal(exposed.getSelectionTranslatorLocale(), 'zh-CN')
  assert.equal(exposed.getSelectionTranslatorWin7Compatibility(), false)
  const types = readSharedTypesSource()
  const parsed = ts.createSourceFile('types.ts', types, ts.ScriptTarget.Latest, true)
  const apiType = parsed.statements.find(node => ts.isInterfaceDeclaration(node) && node.name.text === 'Api')
  assert.ok(apiType && ts.isInterfaceDeclaration(apiType))
  assert.deepEqual(Object.keys(exposed.api).sort(), apiType.members.map(member => member.name!.getText(parsed)).sort())
  const apiSource = readPreloadSource()
  assert.ok(Object.keys(exposed.api).length > 150)
  for (const method of ['getSettings', 'setSettings', 'runDocument', 'onResult', 'windowMinimize']) {
    assert.equal(typeof exposed.api[method], 'function', method)
  }
  assert.ok(apiSource.includes('contextBridge.exposeInMainWorld(\'api\', api)'))
  assert.equal((await exposed.api.getSettings()).uiLocale, 'zh-CN')
  const bootstrap = readFileSync(resolve('src/tauri/bootstrap.ts'), 'utf8')
  assert.ok(bootstrap.indexOf('await initializeElectronBridge()') < bootstrap.indexOf("await import('../preload/index')"))
  assert.ok(bootstrap.indexOf("await import('../preload/index')") < bootstrap.indexOf('await whenBridgeReady()'))
  bridge.dispose()
})
