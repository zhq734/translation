import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { listPreloadSourcePaths } from '../helpers/preloadSource.ts'
import { readSharedTypesSource } from '../helpers/sharedTypesSource.ts'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')
const platforms = ['mac', 'windows', 'linux']
const featureIds = ['windows', 'selection', 'ocr', 'screenshot-pin', 'document', 'web-reader', 'subtitle',
  'pronunciation', 'translation-channels', 'proxy-credentials', 'shortcuts', 'updates', 'downloads', 'themes-cache', 'diagnostics']
const gateIds = ['full-functionality', 'visual', 'data-rollback', 'security-credentials', 'signed-distribution',
  'optional-components', 'webview-installation', 'performance-size']
const manifestPath = 'docs/tauri-feature-parity.json'

type Pending = { platforms: Record<string, string>; evidence: string[] }
type ApiEntry = Pending & { name: string; feature: string; bindings: string[] }
type PageEntry = Pending & { id: string; html: string; windowLabel: string; scripts: string[]; styles: string[]; acceptance: string[] }
type Requirement = Pending & { id: string; acceptance: string[]; sourceFiles: string[] }
type Manifest = {
  schemaVersion: number; releaseReady: boolean; defaultRuntime: string; previewDataDirectory: string
  api: ApiEntry[]; preloadExports: (Pending & { name: string; bindings: string[] })[]; preloadBindings: string[]
  pages: PageEntry[]; features: Requirement[]; releaseGates: Requirement[]
  visualComparison: {
    status: string; evidence: string[]; presets: string[]; modes: string[]; systemSchemes: string[]
    viewports: { width: number; height: number }[]; scaleFactors: number[]; states: string[]
    maxChannelDelta: number; maxChangedPixelRatio: number; maxUnapprovedGeometryDeltaPx: number
  }
}

/** 解析仓库源码而不执行应用；参数为相对路径，返回 TypeScript 语法树。@author zhenghq */
function parse(path: string): import('typescript').SourceFile {
  return ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true)
}

/** 遍历语法树收集节点；参数为根节点和筛选器，返回匹配节点。@author zhenghq */
function collect(root: import('typescript').Node, predicate: (node: import('typescript').Node) => boolean): import('typescript').Node[] {
  const result: import('typescript').Node[] = []
  /** 递归访问子节点；参数为当前节点，无返回值。@author zhenghq */
  function visit(node: import('typescript').Node): void {
    if (predicate(node)) result.push(node)
    ts.forEachChild(node, visit)
  }
  visit(root)
  return result
}

/** 比较无重复的清单集合；参数为实际项、预期项和错误标签，无返回值。@author zhenghq */
function same(actual: string[], expected: string[], label: string): void {
  assert.equal(new Set(actual).size, actual.length, `${label} 不得重复`)
  assert.deepEqual([...actual].sort(), [...expected].sort(), `${label} 遗漏或过期`)
}

const preloadPath = 'src/preload/index.ts'
const preload = parse(preloadPath)
const preloadFiles = listPreloadSourcePaths().map((path) => path === preloadPath ? preload : parse(path))
const helpers = new Map<string, import('typescript').FunctionDeclaration>()
for (const file of preloadFiles) {
  for (const node of file.statements) {
    if (ts.isFunctionDeclaration(node) && node.name) helpers.set(node.name.text, node)
  }
}

/** 去掉 satisfies/as 包装并返回真实表达式；参数为待解包表达式，返回内部表达式。@author zhenghq */
function unwrapExpression(expression: import('typescript').Expression): import('typescript').Expression {
  let current = expression
  while (ts.isSatisfiesExpression(current) || ts.isAsExpression(current)) current = current.expression
  return current
}

/** 收集各 preload 领域模块导出的 API 对象字面量；无参数，返回模块名到对象节点的映射。@author zhenghq */
function collectApiObjects(): Map<string, import('typescript').ObjectLiteralExpression> {
  const result = new Map<string, import('typescript').ObjectLiteralExpression>()
  for (const file of preloadFiles) {
    if (file === preload) continue
    for (const statement of file.statements) {
      if (!ts.isVariableStatement(statement)) continue
      for (const declaration of statement.declarationList.declarations) {
        if (!ts.isIdentifier(declaration.name) || !declaration.name.text.endsWith('Api') || !declaration.initializer) continue
        const initializer = unwrapExpression(declaration.initializer)
        assert.ok(ts.isObjectLiteralExpression(initializer), `${declaration.name.text} 必须显式声明对象`)
        result.set(declaration.name.text, initializer)
      }
    }
  }
  return result
}

/** 收集桥接操作并展开本地函数及其通道实参；参数为节点和形参绑定，返回去重操作，未知动态通道直接失败。@author zhenghq */
function bindings(root: import('typescript').Node, argumentsByName: Record<string, string[]> = {}): string[] {
  const result: string[] = []
  for (const node of collect(root, ts.isCallExpression) as import('typescript').CallExpression[]) {
    const call = node.expression
    const sourceFile = node.getSourceFile()
    if (ts.isPropertyAccessExpression(call) && ['ipcRenderer', 'webUtils'].includes(call.expression.getText(sourceFile))) {
      const owner = call.expression.getText(sourceFile)
      if (owner === 'webUtils') {
        result.push(`local:${call.name.text}`)
        continue
      }
      const argument = node.arguments[0]
      let channels = argument && ts.isStringLiteral(argument) ? [argument.text]
        : argument && ts.isIdentifier(argument) ? argumentsByName[argument.text] : undefined
      if (!channels && argument && ts.isIdentifier(argument)) {
        let parent: import('typescript').Node | undefined = node.parent
        while (parent && !ts.isFunctionDeclaration(parent)) parent = parent.parent
        const parentFile = parent?.getSourceFile()
        const parameter = parent && ts.isFunctionDeclaration(parent) && parentFile
          ? parent.parameters.find((item) => item.name.getText(parentFile) === argument.text) : undefined
        if (parameter?.type && ts.isUnionTypeNode(parameter.type)) {
          channels = parameter.type.types.map((type) => {
            assert.ok(ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal), '动态通道必须使用固定字符串联合类型')
            return type.literal.text
          })
        }
      }
      assert.ok(channels?.length, `未审计的动态桥接：${node.getText(sourceFile)}`)
      result.push(...channels.map((channel) => `${call.name.text}:${channel}`))
    } else if (ts.isIdentifier(call) && helpers.has(call.text)) {
      const helper = helpers.get(call.text)!
      const helperFile = helper.getSourceFile()
      const parameters = { ...argumentsByName }
      helper.parameters.forEach((parameter, index) => {
        const argument = node.arguments[index]
        if (argument && ts.isStringLiteral(argument)) parameters[parameter.name.getText(helperFile)] = [argument.text]
      })
      result.push(...bindings(helper, parameters))
    }
  }
  return [...new Set(result)].sort()
}

/** 读取对象的具名属性初始化值；参数为对象节点和属性名，返回值节点，缺失即失败。@author zhenghq */
function property(node: import('typescript').Node, name: string): import('typescript').Expression {
  assert.ok(ts.isObjectLiteralExpression(node), `${name} 的父节点应为对象`)
  const member = node.properties.find((item) => item.name && item.name.getText().replace(/['"]/gu, '') === name)
  assert.ok(member && ts.isPropertyAssignment(member), `缺少属性 ${name}`)
  return member.initializer
}

/** 读取源码契约快照；无参数，返回 API、桥接与页面入口的完整清单。@author zhenghq */
function inventory() {
  const types = ts.createSourceFile('src/shared/types.ts', readSharedTypesSource(), ts.ScriptTarget.Latest, true)
  const apiInterface = types.statements.find((node) => ts.isInterfaceDeclaration(node) && node.name.text === 'Api')
  assert.ok(apiInterface && ts.isInterfaceDeclaration(apiInterface), '缺少 Api 接口')
  const apiDeclaration = (collect(preload, (node) => ts.isVariableDeclaration(node) && node.name.getText(preload) === 'api')[0] as import('typescript').VariableDeclaration | undefined)
  assert.ok(apiDeclaration, '缺少 api 装配声明')
  const apiObject = apiDeclaration.initializer!
  assert.ok(ts.isObjectLiteralExpression(apiObject), 'api 必须显式声明供审计')
  const apiObjects = collectApiObjects()
  const spreadNames = apiObject.properties.map((member) => {
    assert.ok(ts.isSpreadAssignment(member) && ts.isIdentifier(member.expression), 'api 必须由领域 API 对象装配')
    return member.expression.text
  })
  same(spreadNames, [...apiObjects.keys()], 'preload API 领域模块')
  const api = spreadNames.flatMap((name) => apiObjects.get(name)!.properties).map((member) => {
    const sourceFile = member.getSourceFile()
    assert.ok(member.name, 'API 属性必须具名')
    return { name: member.name.getText(sourceFile), bindings: bindings(member) }
  })
  same(api.map((item) => item.name), apiInterface.members.map((member) => member.name!.getText(types)), 'Api 与 preload')
  const exports = (collect(preload, (node) => ts.isCallExpression(node) && node.expression.getText(preload) === 'contextBridge.exposeInMainWorld') as import('typescript').CallExpression[]).map((node) => {
    assert.ok(ts.isStringLiteral(node.arguments[0]), 'preload 导出必须具名')
    const target = node.arguments[1]
    return { name: node.arguments[0].text, bindings: ts.isIdentifier(target) && helpers.has(target.text) ? bindings(helpers.get(target.text)!) : [] }
  })
  const config = parse('electron.vite.config.ts')
  const defineConfig = (collect(config, (node) => ts.isCallExpression(node) && node.expression.getText(config) === 'defineConfig')[0] as import('typescript').CallExpression).arguments[0]
  let input = property(defineConfig, 'renderer')
  for (const key of ['build', 'rollupOptions', 'input']) input = property(input, key)
  assert.ok(ts.isObjectLiteralExpression(input))
  const pages = input.properties.map((member) => {
    assert.ok(ts.isPropertyAssignment(member) && ts.isCallExpression(member.initializer))
    const path = member.initializer.arguments[0]
    assert.ok(ts.isStringLiteral(path))
    const html = readFileSync(path.text, 'utf8')
    return { id: member.name.getText(config).replace(/['"]/gu, ''), html: path.text,
      scripts: [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/gu)].map((match) => match[1]),
      styles: [...html.matchAll(/<link\b[^>]*\bhref="([^"]+)"/gu)].map((match) => match[1]) }
  })
  return { api, exports, pages, preloadBindings: [...new Set(preloadFiles.flatMap((file) => bindings(file)))].sort() }
}

/** 读取迁移清单；无参数，返回清单，缺少产物即明确失败。@author zhenghq */
function readManifest(): Manifest {
  assert.ok(existsSync(manifestPath), '缺少全功能迁移清单 docs/tauri-feature-parity.json')
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as Manifest
}

/** 核验清单覆盖与保守发布状态；参数为待核验清单，无返回值。@author zhenghq */
function verify(manifest: Manifest): void {
  const current = inventory()
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.releaseReady, false, '本轮不得宣称发布就绪')
  assert.equal(manifest.defaultRuntime, 'electron')
  assert.equal(manifest.previewDataDirectory, 'app_data_dir/migration-preview')
  same(manifest.api.map((item) => item.name), current.api.map((item) => item.name), 'API 清单')
  same(manifest.preloadExports.map((item) => item.name), current.exports.map((item) => item.name), 'preload 全部导出')
  same(manifest.preloadBindings, current.preloadBindings, 'preload 全部操作/事件/监听释放/本地调用')
  for (const [rows, expected] of [[manifest.api, current.api], [manifest.preloadExports, current.exports]] as const) {
    for (const row of rows) same(row.bindings, expected.find((item) => item.name === row.name)!.bindings, `${row.name} 操作映射`)
  }
  assert.equal(manifest.pages.length, 9, '本轮必须审计九页')
  same(manifest.pages.map((item) => item.id), current.pages.map((item) => item.id), '页面入口')
  same(manifest.pages.map((item) => item.html), readdirSync('src/renderer').filter((name) => name.endsWith('.html')).map((name) => `src/renderer/${name}`), '磁盘 HTML 页面')
  same(manifest.pages.map((item) => item.windowLabel), ['popup', 'settings', 'selection', 'ocr-result', 'document', 'web-reader', 'pin', 'toast', 'subtitle'], '窗口标识')
  for (const page of manifest.pages) {
    const expected = current.pages.find((item) => item.id === page.id)!
    assert.equal(page.html, expected.html)
    assert.deepEqual(page.scripts, expected.scripts, `${page.id} 脚本顺序变更需重新审计`)
    assert.deepEqual(page.styles, expected.styles, `${page.id} 样式变更需重新审计`)
    assert.ok(page.acceptance.length >= 2, `${page.id} 缺少交互/状态验收`)
  }
  same(manifest.features.map((item) => item.id), featureIds, '功能域')
  same(manifest.releaseGates.map((item) => item.id), gateIds, '正式切换门禁')
  for (const api of manifest.api) assert.ok(featureIds.includes(api.feature), `${api.name} 未分配功能域`)
  for (const item of [...manifest.features, ...manifest.releaseGates]) {
    assert.ok(item.acceptance.length >= 2, `${item.id} 缺少可执行验收`)
    for (const path of item.sourceFiles) assert.ok(existsSync(path), `${item.id} 源码证据已失效：${path}`)
    assert.ok(item.sourceFiles.length > 0, `${item.id} 缺少源码证据`)
  }
  for (const row of [...manifest.api, ...manifest.preloadExports, ...manifest.pages, ...manifest.features, ...manifest.releaseGates]) {
    same(Object.keys(row.platforms), platforms, '平台覆盖')
    for (const platform of platforms) assert.equal(row.platforms[platform], 'pending', '无真机证据不得升级状态')
    assert.deepEqual(row.evidence, [], '本轮没有真机验收产物，不得虚构证据')
  }
  const visual = manifest.visualComparison
  assert.equal(visual.status, 'pending')
  assert.deepEqual(visual.evidence, [])
  same(visual.presets, ['sakura', 'emerald', 'sky', 'navy', 'platinum-black'], '五套主题')
  same(visual.modes, ['system', 'light', 'dark'], '三种主题模式')
  same(visual.systemSchemes, ['light', 'dark'], '系统主题切换')
  same(visual.states, ['empty', 'loading', 'success', 'error', 'long-content', 'restored', 'permission-denied'], '视觉状态')
  assert.ok(visual.viewports.some((item) => item.width <= 800 && item.height <= 600))
  assert.ok(visual.viewports.some((item) => item.width >= 1440 && item.height >= 900))
  same(visual.scaleFactors.map(String), ['1', '1.25', '1.5', '2'], 'DPI')
  assert.equal(visual.maxChannelDelta, 8)
  assert.equal(visual.maxChangedPixelRatio, 0.001)
  assert.equal(visual.maxUnapprovedGeometryDeltaPx, 0)
}

/** 逐项检查源码而不是用接口存在冒充实现；无参数，无返回值。@author zhenghq */
test('Tauri 矩阵必须覆盖全部 API/preload 操作与九页且全部平台 pending', () => {
  verify(readManifest())
})

/** 人工注入遗漏和假完成，证明门禁能拒绝；无参数，无返回值。@author zhenghq */
test('Tauri 门禁拒绝 API、通道、页面和发布条件遗漏', () => {
  const original = readManifest()
  const mutations: ((manifest: Manifest) => void)[] = [
    (value) => { value.api.pop() },
    (value) => { value.api[0].bindings = [] },
    (value) => { value.preloadExports.pop() },
    (value) => { value.preloadBindings.pop() },
    (value) => { value.pages.pop() },
    (value) => { value.pages[0].styles.pop() },
    (value) => { value.features.pop() },
    (value) => { value.releaseGates.pop() },
    (value) => { value.api[0].platforms.mac = 'passed' },
    (value) => { delete value.pages[0].platforms.linux },
    (value) => { value.releaseReady = true },
    (value) => { value.visualComparison.status = 'passed' }
  ]
  for (const mutate of mutations) {
    const changed = structuredClone(original)
    mutate(changed)
    assert.throws(() => verify(changed), '遗漏或假完成必须阻断')
  }
})

/** 检查所有 Renderer 调用者和迁移说明；无参数，无返回值，不访问用户目录。@author zhenghq */
test('Tauri 文档必须声明真实视觉、数据、安装和签名切换条件', () => {
  const manifest = readManifest()
  const apiNames = new Set(manifest.api.map((item) => item.name))
  /** 递归读取仓库 Renderer 源码；参数为目录，无返回值。@author zhenghq */
  function checkCallers(directory: string): void {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) checkCallers(path)
      else if (entry.name.endsWith('.ts')) {
        for (const match of readFileSync(path, 'utf8').matchAll(/\bwindow\.api\.([\w$]+)/gu)) {
          assert.ok(apiNames.has(match[1]), `${path} 调用了未入矩阵的 API：${match[1]}`)
        }
      }
    }
  }
  checkCallers('src/renderer/src')
  const doc = readFileSync('docs/tauri-parity.md', 'utf8')
  for (const word of ['releaseReady=false', 'pending', 'WKWebView', 'WebView2', 'WebKitGTK', '像素',
    '0.1%', 'migration-preview', '凭据', '回滚', '签名', '公证', 'Paddle', 'Node', 'Win7', '离线', '用户数据']) {
    assert.ok(doc.includes(word), `迁移说明缺少：${word}`)
  }
  for (const page of manifest.pages) assert.ok(doc.includes(page.html), `文档遗漏页面 ${page.id}`)
  for (const feature of manifest.features) assert.ok(doc.includes(`\`${feature.id}\``), `文档遗漏功能域 ${feature.id}`)
})
