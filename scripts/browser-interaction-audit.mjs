import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

/** 安装仅内存合成宿主；参数为原设置归一化器，返回固定通道及显式复制应答控制。@author zhenghq */
export function installFixture(normalizeSettings) {
  let settings = normalizeSettings({ uiLocale: 'zh-CN', themePreset: 'sakura', themeMode: 'light', shortcutGuideSeen: true })
  let sequence = 0
  let copy
  const listeners = new Map()
  const host = {
    calls: [], copies: [], errors: [],
    /** 分发合成事件；参数为频道和载荷，无返回值。@author zhenghq */
    emit(channel, payload) { for (const callback of listeners.get(channel) ?? []) callback({ payload }) },
    /** 订阅内存事件；参数为频道和处理器，返回清理函数。@author zhenghq */
    async listen(channel, callback) {
      if (!listeners.has(channel)) listeners.set(channel, new Set())
      listeners.get(channel).add(callback)
      return () => listeners.get(channel).delete(callback)
    },
    /** 完成待处理复制；参数为是否成功，无返回值。@author zhenghq */
    finishCopy(success) {
      if (!copy) throw new Error('无待确认复制')
      const pending = copy
      copy = undefined
      if (success) { host.copies.push(pending.text); pending.resolve() } else pending.reject(new Error('合成复制失败'))
    },
    /** 执行严格限定的合成 IPC；参数为命令及旧负载，返回测试响应，未知或未迁移能力拒绝。@author zhenghq */
    async invoke(command, { channel, args }) {
      host.calls.push({ command, channel, args })
      if (!['legacy_invoke', 'legacy_send'].includes(command)) throw new Error('拒绝未知命令')
      if (command === 'legacy_send') {
        if (['popup:resize', 'popup:language-interaction', 'pronunciation:interaction', 'settings:pointerdown'].includes(channel)) return
        throw new Error(`拒绝单向频道：${channel}`)
      }
      switch (channel) {
        case 'settings:get': return settings
        case 'settings:set':
          settings = normalizeSettings({ ...settings, ...args[0] })
          host.emit('settings:changed', settings)
          return settings
        case 'window:is-maximized': return false
        case 'app:get-portable-info': return { enabled: false, dataDirectory: null }
        case 'shortcuts:get-registration': return []
        case 'ocr:get-status': return { systemAvailable: false, paddleAvailable: false, tesseractAvailable: false, modelName: '合成未接入', distribution: 'unavailable', message: '浏览器夹具，无识别引擎' }
        case 'deeplx:docker-command': return '# 合成浏览器夹具，不执行 Docker'
        case 'updater:get-status': return { phase: 'disabled', currentVersion: 'fixture', installMode: 'disabled', message: '合成浏览器夹具，不检测更新', releaseUrl: '' }
        case 'popup:copy':
          if (copy) throw new Error('复制尚未确认')
          return new Promise((resolve, reject) => { copy = { text: args[0], resolve, reject } })
        case 'manual-translate:submit': {
          const request = args[0]
          const payload = { origin: 'manual', requestId: ++sequence, original: request.text, sourcePreference: request.sourceLang, targetPreference: request.targetLang, sourceLang: 'en', targetLang: 'zh-CN', progressive: false }
          host.emit('translate:result', { ...payload, ok: false, loading: true })
          host.emit('translate:result', { ...payload, ok: true, loading: false, translation: '这是合成译文', detectedLang: 'en', channel: 'Fixture', channelId: 'fixture' })
          return
        }
        default: throw new Error(`未迁移或拒绝频道：${channel}`)
      }
    }
  }
  return host
}

/** 替换两页启动标签以运行原 preload 与业务模块；参数为页面和源 HTML，返回保留原 DOM/CSS/CSP 的入口。@author zhenghq */
export function prepareInteractionHtml(page, html) {
  if (!['index', 'settings'].includes(page)) throw new Error('拒绝未知业务页')
  if (!html.includes('</body>')) throw new Error('HTML 缺失 body')
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gu, '').replace('</body>', `<script src="/${page}.js"></script></body>`)
}

/** 检查完整交互、资源和运行时门禁；参数为证据报告，返回是否可判通过。@author zhenghq */
export function auditPassed(report) {
  return !report.fatalError && report.results?.length === 12
    && new Set(report.results.map(result => result.name)).size === 12
    && report.results.every(result => result.passed === true)
    && ['settings', 'index'].every(page => Array.isArray(report.diagnostics?.[page]?.errors) && report.diagnostics[page].errors.length === 0)
    && Array.isArray(report.requests) && report.requests.length > 0 && report.requests.every(request => request.status < 400)
}

/** 在后台自有 iframe 驱动真实业务 DOM；无参数，返回各检查及诊断。@author zhenghq */
async function interact() {
  const results = []
  const frames = document.querySelector('iframe')
  /** 等待真实脚本条件；参数为条件函数，返回条件值或超时错误。@author zhenghq */
  async function wait(check) {
    for (let index = 0; index < 100; index++) {
      const result = check()
      if (result) return result
      await new Promise(resolve => setTimeout(resolve, 50))
    }
    throw new Error('业务条件超时')
  }
  /** 记录明确业务断言；参数为名称及条件，无返回值。@author zhenghq */
  function check(name, passed) { results.push({ name, passed: Boolean(passed) }); if (!passed) throw new Error(name) }
  /** 加载隔离业务页；参数为页名，返回窗口与 DOM 查询器。@author zhenghq */
  async function load(page) {
    frames.src = `/${page}.html`
    await new Promise((resolve, reject) => { frames.onload = resolve; frames.onerror = reject })
    const win = frames.contentWindow
    await wait(() => win.auditReady)
    return { win, get: selector => win.document.querySelector(selector), host: win.auditHost }
  }
  const diagnostics = {}
  let current
  try {
    current = await load('settings')
    const { win, get, host } = current
    await wait(() => get('#ui-locale').value === 'zh-CN')
    check('设置真实初始化', get('#theme-mode').value === 'light')
    get('[data-tab="ai"]').click()
    check('设置导航写入 hash', win.location.hash.includes('ai'))
    get('[data-tab="general"]').click()
    get('#theme-mode').value = 'dark'
    get('#theme-mode').dispatchEvent(new win.Event('change', { bubbles: true }))
    await wait(() => win.document.documentElement.dataset.themeMode === 'dark')
    check('主题更改经过 settings:set', host.calls.some(call => call.channel === 'settings:set' && call.args[0].themeMode === 'dark'))
    get('[data-theme-preset="sky"]').click()
    await wait(() => win.document.documentElement.dataset.theme === 'sky')
    get('#ui-locale').value = 'en-US'
    get('#ui-locale').dispatchEvent(new win.Event('change', { bubbles: true }))
    await wait(() => win.document.documentElement.lang === 'en-US')
    check('中英文真实脚本切换', get('#ui-locale').value === 'en-US')
    get('[data-tab="ai"]').click()
    get('[data-tab="general"]').click()
    check('页内切换保留主题', get('#theme-mode').value === 'dark' && win.document.documentElement.dataset.theme === 'sky')
    diagnostics.settings = { calls: host.calls, errors: host.errors, hash: win.location.hash }
    current = await load('index')
    const popup = current
    await wait(() => popup.get('#source-lang').options.length > 0)
    popup.host.emit('manual-translate:open')
    await wait(() => !popup.get('#manual-view').hidden)
    check('手动模式真实事件打开', !popup.get('#manual-view').hidden)
    popup.get('#manual-source').value = 'Synthetic browser test'
    popup.get('#manual-source').dispatchEvent(new popup.win.Event('input', { bubbles: true }))
    popup.get('#manual-submit').click()
    await wait(() => popup.get('#manual-result').textContent.includes('这是合成译文'))
    check('真实提交及译文渲染', popup.host.calls.some(call => call.channel === 'manual-translate:submit' && call.args[0].text === 'Synthetic browser test'))
    for (const success of [false, true]) {
      popup.get('#copy').click()
      await wait(() => popup.host.calls.filter(call => call.channel === 'popup:copy').length === (success ? 2 : 1))
      check(`复制${success ? '成功' : '失败'}确认前未写入`, popup.host.copies.length === 0)
      popup.host.finishCopy(success)
      await wait(() => success ? popup.host.copies.length === 1 : popup.get('#status').textContent.includes('失败'))
      check(`复制${success ? '成功' : '失败'}真实回显`, success ? popup.host.copies[0] === '这是合成译文' : popup.get('#status').textContent.includes('失败'))
    }
    popup.get('#manual-clear').click()
    check('清空真实草稿', popup.get('#manual-source').value === '')
    diagnostics.index = { calls: popup.host.calls, errors: popup.host.errors, documentEntryDisabled: popup.get('#open-document-translation').disabled }
  } catch (error) {
    results.push({ name: '业务审计异常', passed: false, error: String(error) })
    diagnostics.current = { errors: current?.host.errors, calls: current?.host.calls, html: current?.win.document.body.innerText.slice(0, 3000) }
  }
  return { results, diagnostics, userAgent: navigator.userAgent, hasFocus: document.hasFocus() }
}

/** 构建白名单本地夹具并执行后台业务回归；无参数，返回是否全部所测断言通过。@author zhenghq */
export async function runAudit() {
  const output = resolve('.tmp-browser-parity/B3')
  await mkdir(output, { recursive: true })
  const { build } = createRequire(resolve('package.json'))('esbuild')
  const assets = new Map([['/', { mime: 'text/html', body: '<!doctype html><title>B3 isolated interaction audit</title><iframe style="border:0;width:900px;height:820px"></iframe>' }]])
  for (const page of ['settings', 'index']) {
    const html = await readFile(`src/renderer/${page}.html`, 'utf8')
    assets.set(`/${page}.html`, { mime: 'text/html', body: prepareInteractionHtml(page, html) })
    for (const match of html.matchAll(/href="\.\/(src\/[^"?#]+\.css)"/gu)) {
      assets.set(`/${match[1]}`, { mime: 'text/css', body: await readFile(`src/renderer/${match[1]}`) })
    }
    const contents = `import { createElectronBridge } from './src/tauri/electron.ts';
      import { normalizeSettings } from './src/shared/settingsDefaults.ts';
      const host = (${installFixture.toString()})(normalizeSettings);
      window.auditHost = host;
      window.addEventListener('error', event => host.errors.push(String(event.error ?? event.message)));
      window.addEventListener('unhandledrejection', event => host.errors.push(String(event.reason)));
      const bridge = createElectronBridge({ ...host, expose(name, value) { Object.defineProperty(window, name, { value }); }, reportError(error) { host.errors.push(String(error)); } });
      /** 按原顺序启动 preload、首屏脚本和业务；无参数，无返回值。@author zhenghq */
      async function start() {
        await bridge.initialize(); window.auditBridge = bridge; await import('./src/preload/index.ts'); await bridge.whenReady();
        for (const src of ['/localeBootstrap.js', '/themeBootstrap.js']) await new Promise((resolve, reject) => { const script = document.createElement('script'); script.src = src; script.onload = resolve; script.onerror = reject; document.head.append(script); });
        await import('./src/renderer/src/${page === 'index' ? 'popup' : 'settings'}.ts'); window.auditReady = true;
      }
      start().catch(error => host.errors.push(String(error)));`
    const bundled = await build({ stdin: { contents, resolveDir: process.cwd() }, bundle: true, write: false, platform: 'browser', format: 'iife', plugins: [{ name: 'fixture-electron', setup(builder) {
      builder.onResolve({ filter: /^electron$/u }, () => ({ path: 'electron', namespace: 'fixture' }))
      builder.onLoad({ filter: /.*/u, namespace: 'fixture' }, () => ({ contents: 'export const { ipcRenderer, contextBridge, webUtils } = window.auditBridge;' }))
    } }] })
    assets.set(`/${page}.js`, { mime: 'text/javascript', body: bundled.outputFiles[0].text })
  }
  for (const file of ['localeBootstrap.js', 'themeBootstrap.js']) assets.set(`/${file}`, { mime: 'text/javascript', body: await readFile(`src/renderer/public/${file}`) })
  assets.set('/assets/fonts/NotoSansSC-Regular.ttf', { mime: 'font/ttf', body: await readFile('assets/fonts/NotoSansSC-Regular.ttf') })
  const requests = []
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname
    if (path === '/favicon.ico') return response.writeHead(204).end()
    const asset = assets.get(path)
    requests.push({ path, status: asset ? 200 : 404 })
    response.writeHead(asset ? 200 : 404, { 'Content-Type': asset?.mime ?? 'text/plain', 'Cache-Control': 'no-store' }).end(asset?.body ?? 'Not found')
  })
  const exec = promisify(execFile)
  /** 执行带显式 tab 的 CLI，参数为命令数组，返回解包响应。@author zhenghq */
  async function browser(...args) {
    for (let attempt = 0; ; attempt++) {
      const { stdout } = await exec('agent-browser-cli', args, { timeout: 120000, maxBuffer: 8 * 1024 * 1024 })
      const envelope = JSON.parse(stdout)
      if (envelope.ok === false && String(envelope.error).includes('未连接') && attempt < 20) { await delay(200); continue }
      if (envelope.ok === false) throw new Error(JSON.stringify(envelope))
      const result = envelope.result ?? envelope
      return result.js_return ?? result
    }
  }
  let tab
  let report
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  try {
    tab = String((await browser('open', `http://127.0.0.1:${server.address().port}`, '--background', '--group-title', 'B3-interaction-audit')).opened_tab_id)
    if (!/^\d+$/u.test(tab)) throw new Error('未取得自有 tab')
    await writeFile(`${output}/driver.js`, `return await (${interact.toString()})();`)
    report = await browser('exec', '--tab', tab, '--file', `${output}/driver.js`)
    await browser('screenshot', '--tab', tab, '--selector', 'iframe', '--out', `${output}/final.png`)
  } catch (error) { report = { fatalError: String(error) } } finally {
    if (tab && /^\d+$/u.test(tab)) {
      try { await browser('close', '--tab', tab) } catch (error) { report = { ...report, fatalError: `关闭自有 tab 失败：${error}` } }
    }
    await new Promise(resolve => server.close(resolve))
  }
  report.requests = requests
  report.scope = '真实 preload + 兼容桥 + 原业务脚本；合成内存宿主；DOM 程序化操作；非 Rust/Electron/WebView 端到端'
  report.passed = auditPassed(report)
  await writeFile(`${output}/report.json`, JSON.stringify(report, null, 2))
  console.log(JSON.stringify(report, null, 2))
  return report.passed
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runAudit().then(passed => { process.exitCode = passed ? 0 : 1 }).catch(error => { console.error(error); process.exitCode = 1 })
}
