import { execFile } from 'node:child_process'
import { createRequire } from 'node:module'
import { createServer } from 'node:http'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'

export const AUDIT_THEMES = ['sakura', 'emerald', 'sky', 'navy', 'platinum-black']
export const AUDIT_MODES = ['light', 'dark', 'system']
export const AUDIT_LOCALES = ['zh-CN', 'en-US']
// shortcut: 选区按钮固定 36px，仅增加留白尺寸；全屏 OCR 与多屏坐标须由独立原生验收覆盖。
export const AUDIT_PAGES = {
  index: { main: '#popup', regular: [520, 360], compact: [520, 320] },
  selection: { main: '#translate', regular: [48, 48], compact: [36, 36] },
  'ocr-result': { main: '#ocr-panel', regular: [560, 380], compact: [320, 160] },
  settings: { main: '.container', regular: [900, 820], compact: [640, 600] },
  'web-reader': { main: '.web-reader-shell', regular: [1180, 780], compact: [760, 520] },
  document: { main: '.document-shell', regular: [1180, 780], compact: [900, 620] },
  toast: { main: '#toast', regular: [420, 56], compact: [260, 56] },
  pin: { main: '#pin-root', regular: [640, 400], compact: [160, 100] },
  subtitle: { main: '#subtitle-root', regular: [900, 220], compact: [360, 120] }
}

/** 校验显式矩阵输入并展开场景；参数为四组白名单，返回唯一场景数组。@author zhenghq */
export function createScenarios(input) {
  if (!input || typeof input !== 'object') throw new Error('缺失矩阵输入')
  for (const [key, allowed] of Object.entries({ pages: Object.keys(AUDIT_PAGES), themes: AUDIT_THEMES, modes: AUDIT_MODES, locales: AUDIT_LOCALES })) {
    if (!Array.isArray(input[key]) || !input[key].length) throw new Error(`缺失输入：${key}`)
    if (new Set(input[key]).size !== input[key].length || input[key].some(value => !allowed.includes(value))) throw new Error(`非法输入：${key}`)
  }
  const scenes = []
  for (const page of input.pages) for (const theme of input.themes) for (const mode of input.modes) for (const locale of input.locales) for (const size of ['regular', 'compact']) {
    scenes.push({ id: [page, theme, mode, locale, size].join('__'), page, theme, mode, locale, size, viewport: AUDIT_PAGES[page][size] })
  }
  return scenes
}

/** 拒绝任一原始入口缺失；参数为页面源码映射，返回无。@author zhenghq */
export function validatePageSources(sources) {
  for (const page of Object.keys(AUDIT_PAGES)) {
    if (typeof sources?.[page] !== 'string' || !sources[page].trim()) throw new Error(`缺页：${page}`)
  }
}

/** 仅剥离业务和 bootstrap 脚本；参数为合法页名及原 HTML，返回保留 CSP/样式/隐藏状态的 HTML。@author zhenghq */
export function prepareLayoutHtml(page, html) {
  if (!Object.hasOwn(AUDIT_PAGES, page)) throw new Error(`非法页面：${page}`)
  if (typeof html !== 'string' || !/<head>/u.test(html) || !/<\/body>/u.test(html)) throw new Error(`无效 HTML：${page}`)
  return html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gu, '')
}

/** 在自有父页安装布局驱动；参数为完整场景与页面配置，返回就绪标记，所有测量只访问本页 iframe。@author zhenghq */
function installHarness(scenes, pages) {
  const frame = document.getElementById('preview')
  const errors = []
  const resources = []
  const results = []
  const originalConsoleError = console.error.bind(console)
  /** 记录父页异常；参数为错误事件，返回无。@author zhenghq */
  window.addEventListener('error', event => errors.push({ type: 'parent-error', message: event.message }))
  /** 记录父页 Promise 拒绝；参数为拒绝事件，返回无。@author zhenghq */
  window.addEventListener('unhandledrejection', event => errors.push({ type: 'parent-rejection', message: String(event.reason) }))
  /** 记录控制台错误且保留原输出；参数为日志参数，返回无。@author zhenghq */
  console.error = (...args) => { errors.push({ type: 'console', message: args.map(String).join(' ') }); originalConsoleError(...args) }

  /** 将可见合成数据填入原有节点而非展开隐藏业务状态；参数为子文档、页名、语言，返回夹具描述。@author zhenghq */
  function fixture(doc, page, locale) {
    const chinese = locale === 'zh-CN'
    const text = chinese ? '安静的双语阅读空间，用确定性文字检查布局。' : 'A quiet bilingual reading space with deterministic layout text.'
    /** 填充指定已有文本节点；参数为 ID、文本，返回无。@author zhenghq */
    const set = (id, value) => { const node = doc.getElementById(id); if (node) node.textContent = value }
    for (const select of doc.querySelectorAll('select')) {
      if (!select.options.length || select.dataset.auditFixture) {
        select.replaceChildren(new Option(chinese ? '英语 → 简体中文' : 'English → Simplified Chinese', 'audit'))
        select.dataset.auditFixture = 'true'
      }
    }
    if (page === 'index') { set('original', text); set('result', chinese ? 'A quiet bilingual reading space.' : '安静的双语阅读空间。') }
    if (page === 'ocr-result') { doc.getElementById('ocr-panel-text').value = text; set('ocr-panel-status', chinese ? '已识别合成文本' : 'Synthetic text recognized') }
    if (page === 'toast') { set('toast-message', chinese ? '截图已复制到剪贴板（合成提示）' : 'Screenshot copied to clipboard (fixture)'); doc.getElementById('toast').classList.add('visible') }
    if (page === 'subtitle') {
      const root = doc.getElementById('subtitle-root')
      root.dataset.empty = 'false'; root.dataset.state = 'running'; root.dataset.toolbarVisible = 'true'
      set('subtitle-source', text); set('subtitle-target', chinese ? 'A quiet bilingual reading space.' : '安静的双语阅读空间。')
    }
    if (page === 'pin') {
      const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400"><rect width="640" height="400" fill="#d8e8f4"/><circle cx="320" cy="170" r="90" fill="#457ca3"/><text x="320" y="320" text-anchor="middle" font-size="26">B2 synthetic image 640 x 400</text></svg>'
      doc.getElementById('pin-image').src = `data:image/svg+xml,${encodeURIComponent(svg)}`
    }
    if (page === 'web-reader') set('web-status', chinese ? '仅检查工具栏；原生网页内容未加载' : 'Toolbar layout only; native web content not loaded')
    return { state: { index: 'selection-result', selection: 'translate-button-only', 'ocr-result': 'source-only', settings: 'general-tab', 'web-reader': 'empty-native-slot', document: 'upload-empty', toast: 'visible-synthetic-notification', pin: 'synthetic-image', subtitle: 'live-with-toolbar' }[page], hiddenNodesPreserved: doc.querySelectorAll('[hidden]').length }
  }

  /** 计算真实盒模型并区分可滚动/省略与硬裁切；参数为子文档和场景，返回逐控件及主容器测量。@author zhenghq */
  function measure(doc, scene) {
    const win = doc.defaultView
    const [width, height] = scene.viewport
    /** 序列化盒模型；参数为元素，返回矩形。@author zhenghq */
    const rect = element => { const r = element.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom } }
    /** 判断节点是否由实际样式展示；参数为元素，返回布尔值。@author zhenghq */
    const visible = element => element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && element.getBoundingClientRect().width > 0 && element.getBoundingClientRect().height > 0
    const mainNode = doc.querySelector(pages[scene.page].main)
    const mainRect = mainNode ? rect(mainNode) : null
    const main = { selector: pages[scene.page].main, visible: !!mainNode && visible(mainNode) && mainRect.right > 0 && mainRect.bottom > 0 && mainRect.x < width && mainRect.y < height, rect: mainRect }
    const controls = []
    for (const element of doc.querySelectorAll('button,input:not([type="hidden"]),select,textarea,[role="button"]')) {
      if (!visible(element)) continue
      const r = rect(element)
      const style = win.getComputedStyle(element)
      const hardClips = []
      let scrollableX = false
      let scrollableY = false
      for (let parent = element.parentElement; parent; parent = parent.parentElement) {
        const p = rect(parent)
        const ps = win.getComputedStyle(parent)
        scrollableX ||= /auto|scroll/.test(ps.overflowX) && parent.scrollWidth > parent.clientWidth + 1
        scrollableY ||= /auto|scroll/.test(ps.overflowY) && parent.scrollHeight > parent.clientHeight + 1
        if ((/hidden|clip/.test(ps.overflowX) && (r.x < p.x - 1 || r.right > p.right + 1)) || (/hidden|clip/.test(ps.overflowY) && (r.y < p.y - 1 || r.bottom > p.bottom + 1) && !scrollableY)) hardClips.push(parent.id ? `#${parent.id}` : parent.tagName.toLowerCase())
      }
      const outsideX = r.x < -1 || r.right > width + 1
      const outsideY = r.y < -1 || r.bottom > height + 1
      const textOverflow = element.tagName === 'BUTTON' && element.scrollWidth > element.clientWidth + 1
      const intentionalEllipsis = style.textOverflow === 'ellipsis'
      const clipped = hardClips.length > 0 || (outsideX && !scrollableX) || (outsideY && !scrollableY) || (textOverflow && !intentionalEllipsis)
      controls.push({ selector: element.id ? `#${element.id}` : `${element.tagName.toLowerCase()}.${element.className}`, rect: r, clipped, hardClips, outsideX, outsideY, scrollableX, scrollableY, textOverflow, intentionalEllipsis })
    }
    const horizontalOverflow = Math.max(doc.documentElement.scrollWidth, doc.body.scrollWidth) - width
    const failures = []
    if (horizontalOverflow > 1) failures.push('horizontal-overflow')
    if (!main.visible) failures.push('main-not-visible')
    if (controls.some(control => control.clipped)) failures.push('control-clipped')
    if (doc.documentElement.dataset.theme !== scene.theme || doc.documentElement.dataset.themeMode !== LayoutRuntime.resolveThemeMode(scene.mode) || doc.documentElement.lang !== scene.locale) failures.push('theme-locale-not-applied')
    const stylesheets = [...doc.querySelectorAll('link[rel="stylesheet"]')].map(link => ({ href: link.getAttribute('href'), loaded: !!link.sheet, rules: link.sheet?.cssRules.length ?? 0 }))
    // 检查每张原有外链表，而非总数；Chrome 或 CSSOM 可以包含额外样式表。
    if (stylesheets.some(sheet => !sheet.loaded)) failures.push('stylesheet-missing')
    return { ...scene, stylesheets, actualMode: doc.documentElement.dataset.themeMode, systemActualBranch: win.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', horizontalOverflow, main, controls, failures, status: failures.length ? 'fail' : 'pass', rootColors: { foreground: win.getComputedStyle(doc.body).color, background: win.getComputedStyle(doc.body).backgroundColor, primaryToken: win.getComputedStyle(doc.documentElement).getPropertyValue('--text-primary').trim() } }
  }

  /** 等待页面/字体/图像就绪并记录资源与运行时错误；参数为页名，返回无。@author zhenghq */
  async function load(page) {
    await new Promise((resolve, reject) => {
      frame.onload = resolve
      frame.onerror = () => reject(new Error(`iframe 加载失败：${page}`))
      frame.src = `/${page}.html`
    })
    const win = frame.contentWindow
    /** 记录子页运行时或资源错误；参数为事件，返回无。@author zhenghq */
    win.addEventListener('error', event => errors.push({ page, type: event.message ? 'runtime' : 'resource', message: event.message || event.target?.src || event.target?.href }), true)
    /** 记录子页异步异常；参数为事件，返回无。@author zhenghq */
    win.addEventListener('unhandledrejection', event => errors.push({ page, type: 'rejection', message: String(event.reason) }))
    /** 捕获子页 console.error；参数为错误参数，返回无。@author zhenghq */
    const nativeError = win.console.error.bind(win.console)
    win.console.error = (...args) => { errors.push({ page, type: 'console', message: args.map(String).join(' ') }); nativeError(...args) }
    for (const entry of win.performance.getEntriesByType('resource')) resources.push({ page, name: entry.name, duration: entry.duration, responseStatus: entry.responseStatus })
    await frame.contentDocument.fonts.ready
  }

  /** 应用单场景并同步强制布局；参数为场景，返回测量对象。@author zhenghq */
  async function apply(scene) {
    frame.style.width = `${scene.viewport[0]}px`; frame.style.height = `${scene.viewport[1]}px`
    const doc = frame.contentDocument
    doc.documentElement.dataset.theme = scene.theme
    doc.documentElement.dataset.themeMode = LayoutRuntime.resolveThemeMode(scene.mode)
    doc.documentElement.lang = scene.locale
    doc.documentElement.dataset.locale = scene.locale
    LayoutRuntime.translateDocument(doc, LayoutRuntime.createTranslator(scene.locale))
    const dataFixture = fixture(doc, scene.page, scene.locale)
    for (const animation of doc.getAnimations()) { try { animation.finish() } catch { animation.cancel() } }
    await doc.fonts.ready
    const image = doc.getElementById('pin-image')
    if (image) await image.decode()
    return { ...measure(doc, scene), dataFixture }
  }
  window.layoutAudit = {
    /** 执行指定页面全部矩阵且保留失败；参数为页名，返回该页结果。@author zhenghq */
    async run(page) {
      await load(page)
      const batch = []
      for (const scene of scenes.filter(scene => scene.page === page)) {
        try { batch.push(await apply(scene)) } catch (error) { batch.push({ ...scene, status: 'fail', failures: ['measurement-error'], error: String(error) }) }
      }
      results.push(...batch)
      return batch
    },
    /** 为代表性截图恢复单场景；参数为 ID，返回该场景测量。@author zhenghq */
    async show(id) { const scene = scenes.find(scene => scene.id === id); if (!scene) throw new Error('非法场景'); return apply(scene) },
    /** 导出本次父页环境与错误；无参数，返回诊断对象。@author zhenghq */
    diagnostics() { return { userAgent: navigator.userAgent, errors, resources, scenarioCount: results.length, devicePixelRatio, systemActualBranch: matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light', visibilityState: document.visibilityState, hasFocus: document.hasFocus() } }
  }
  return { ready: true, scenarioCount: scenes.length }
}

/** 启动隔离 HTTP 服务和后台自有 tab，执行并保存矩阵；无参数，返回是否满足布局门禁。@author zhenghq */
export async function runAudit() {
  const output = resolve('.tmp-browser-parity/B2')
  await mkdir(output, { recursive: true })
  const scenes = createScenarios({ pages: Object.keys(AUDIT_PAGES), themes: AUDIT_THEMES, modes: AUDIT_MODES, locales: AUDIT_LOCALES })
  const sources = Object.fromEntries(await Promise.all(Object.keys(AUDIT_PAGES).map(async page => [page, await readFile(`src/renderer/${page}.html`, 'utf8')])))
  validatePageSources(sources)
  const assets = new Map()
  for (const [page, html] of Object.entries(sources)) {
    assets.set(`/${page}.html`, { mime: 'text/html; charset=utf-8', body: prepareLayoutHtml(page, html) })
    for (const match of html.matchAll(/href="\.\/(src\/[^"?#]+\.css)"/gu)) {
      assets.set(`/${match[1]}`, { mime: 'text/css; charset=utf-8', body: await readFile(`src/renderer/${match[1]}`) })
    }
  }
  assets.set('/assets/fonts/NotoSansSC-Regular.ttf', { mime: 'font/ttf', body: await readFile('assets/fonts/NotoSansSC-Regular.ttf') })
  assets.set('/', { mime: 'text/html; charset=utf-8', body: '<!doctype html><title>B2 isolated background layout audit</title><body style="margin:0"><iframe title="B2 preview" id="preview" style="display:block;border:0"></iframe></body>' })
  const requests = []
  /** 仅提供白名单静态资源；参数为 HTTP 请求响应，返回无。@author zhenghq */
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://127.0.0.1').pathname
    if (path === '/favicon.ico') { response.writeHead(204).end(); return }
    const asset = assets.get(path)
    requests.push({ path, status: asset ? 200 : 404 })
    if (!asset) { response.writeHead(404).end('Not found'); return }
    response.writeHead(200, { 'Content-Type': asset.mime, 'Cache-Control': 'no-store' }).end(asset.body)
  })
  const run = promisify(execFile)
  /** 执行显式目标 tab 的 CLI 命令；参数为 CLI 参数，返回解包结果。@author zhenghq */
  async function browser(...args) {
    for (let attempt = 0; ; attempt++) {
      const { stdout } = await run('agent-browser-cli', args, { timeout: 240000, maxBuffer: 32 * 1024 * 1024 })
      const envelope = JSON.parse(stdout)
      // 扩展创建后台 tab 后可能短暂未接入，沿用既有浏览器测试的有限重试。
      if (envelope.ok === false && String(envelope.error).includes('未连接') && attempt < 20) { await delay(200); continue }
      if (envelope.ok === false) throw new Error(JSON.stringify(envelope))
      const result = envelope.result ?? envelope
      return result.js_return ?? result
    }
  }
  const allResults = []
  const screenshots = []
  let tab
  let diagnostics
  let fatalError
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  try {
    // 使用项目现有 esbuild，不把 esbuild 依赖打入默认单测 bundle。
    const { build } = createRequire(resolve('package.json'))('esbuild')
    const bundle = await build({ stdin: { contents: "export { createTranslator } from './src/shared/i18n/index.ts'; export { translateDocument } from './src/renderer/src/locale.ts'; export { resolveThemeMode } from './src/renderer/src/theme.ts';", resolveDir: process.cwd() }, bundle: true, write: false, format: 'iife', globalName: 'LayoutRuntime', platform: 'browser', logLevel: 'silent' })
    const driver = `${bundle.outputFiles[0].text}\nreturn (${installHarness.toString()})(${JSON.stringify(scenes)}, ${JSON.stringify(AUDIT_PAGES)});`
    await writeFile(`${output}/driver.js`, driver)
    const url = `http://127.0.0.1:${server.address().port}`
    const opened = await browser('open', url, '--background', '--group-title', 'B2-layout-audit')
    tab = String(opened.opened_tab_id)
    if (!/^\d+$/u.test(tab)) throw new Error(`后台 tab 创建失败：${JSON.stringify(opened)}`)
    await browser('exec', '--tab', tab, '--file', `${output}/driver.js`)
    for (const page of Object.keys(AUDIT_PAGES)) {
      const batch = await browser('exec', '--tab', tab, `return await window.layoutAudit.run(${JSON.stringify(page)})`)
      if (!Array.isArray(batch) || batch.length !== 60) throw new Error(`页面矩阵缺失：${page}: ${JSON.stringify(batch).slice(0, 1500)}`)
      allResults.push(...batch)
      await writeFile(`${output}/${page}.measurements.json`, JSON.stringify(batch, null, 2))
      console.log(`${page}: ${batch.length} scenes, ${batch.filter(scene => scene.status === 'fail').length} failed`)
      for (const [theme, mode, locale, size] of [['sky', 'dark', 'en-US', 'regular'], ['platinum-black', 'light', 'zh-CN', 'compact']]) {
        const scene = scenes.find(scene => scene.page === page && scene.theme === theme && scene.mode === mode && scene.locale === locale && scene.size === size)
        const measured = await browser('exec', '--tab', tab, `return await window.layoutAudit.show(${JSON.stringify(scene.id)})`)
        const shot = await browser('exec', '--tab', tab, JSON.stringify({ cmd: 'cdp', tabId: Number(tab), method: 'Page.captureScreenshot', params: { format: 'png', captureBeyondViewport: true, clip: { x: 0, y: 0, width: scene.viewport[0], height: scene.viewport[1], scale: 1 } } }))
        if (!shot.data) throw new Error(`截图响应无数据：${JSON.stringify(shot).slice(0, 500)}`)
        const file = `${scene.id}.png`
        await writeFile(`${output}/${file}`, Buffer.from(shot.data, 'base64'))
        screenshots.push({ id: scene.id, file, measurement: measured })
      }
    }
    diagnostics = await browser('exec', '--tab', tab, 'return window.layoutAudit.diagnostics()')
  } catch (error) {
    fatalError = String(error)
    console.error(fatalError)
  } finally {
    if (tab && /^\d+$/u.test(tab)) {
      try { await browser('close', '--tab', tab) } catch (error) { fatalError = [fatalError, `关闭自有 tab 失败：${error}`].filter(Boolean).join('; ') }
    }
    await new Promise(resolve => server.close(resolve))
  }
  const coverageComplete = allResults.length === scenes.length && new Set(allResults.map(scene => scene.id)).size === scenes.length
  const summary = {
    taskId: 'B2', generatedAt: new Date().toISOString(), scope: 'style-layout-only; business/bootstrap scripts stripped; original CSP/HTML/CSS retained',
    expected: scenes.length, measured: allResults.length, coverageComplete, passed: allResults.filter(scene => scene.status === 'pass').length,
    failed: allResults.filter(scene => scene.status === 'fail').length, screenshotCount: screenshots.length,
    diagnostics, requests, fatalError: fatalError ?? null,
    pages: Object.fromEntries(Object.keys(AUDIT_PAGES).map(page => [page, { measured: allResults.filter(scene => scene.page === page).length, failed: allResults.filter(scene => scene.page === page && scene.status === 'fail').length }])),
    screenshots, results: allResults
  }
  await writeFile(`${output}/measurements.json`, JSON.stringify(summary, null, 2))
  console.log(JSON.stringify({ expected: summary.expected, measured: summary.measured, failed: summary.failed, screenshots: screenshots.length, fatalError: summary.fatalError, output }))
  return coverageComplete && !fatalError && summary.failed === 0 && !diagnostics?.errors.length && !requests.some(request => request.status >= 400)
}

// 默认 import 无 IO/浏览器副作用，仅直接运行脚本时启动真实布局审计。
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runAudit().then(passed => { process.exitCode = passed ? 0 : 1 }).catch(error => { console.error(error); process.exitCode = 1 })
}
