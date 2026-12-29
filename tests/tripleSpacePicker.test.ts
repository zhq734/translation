import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { extractIpcRegistration } from './helpers/mainSource.ts'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')

/** 隔离执行真实语言菜单入口与设置页保护；参数为平台，返回焦点状态与菜单入口。@author zhenghq */
function menuFocusHarness(platform = 'darwin') {
  const source = readFileSync('src/main/index.ts', 'utf8')
  const ast = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const methods = ast.statements.filter((node): node is import('typescript').FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && ['suspendSettingsWindowForExternalSelection', 'suppressSelectionActivationWindowGap'].includes(node.name?.text ?? ''))
  const translation = ast.statements.find((node) => ts.isVariableStatement(node) &&
    node.declarationList.declarations.some((item) => item.name.getText(ast) === 'externalInputTranslation'))!
  const state = { visible: true, focused: false, minimized: false, destroyed: false, trusted: true,
    frontmost: 'source', events: [] as string[], targets: [] as string[] }
  let open: (event: { sender: object }) => void = () => {}
  const context = {
    isMac: platform === 'darwin', settingsWindowHiddenForSelection: false, settingsBringToFrontEpoch: 0,
    selectionActivationSuppressUntil: 0, SELECTION_ACTIVATION_SUPPRESS_MS: 800,
    settingsWin: {
      isDestroyed: () => state.destroyed, isVisible: () => state.visible,
      isFocused: () => state.focused, isMinimized: () => state.minimized,
      hide: () => { state.visible = false; state.events.push('hide-settings') }
    },
    logCandidateProbe: () => {}, isSelectionButtonWebContents: () => state.trusted,
    captureFocusedInput: () => {}, replaceFocusedInput: () => {}, getSettings: () => {},
    resolveLanguagePair: () => {}, translate: () => {}, updateSelectionLanguagePicker: () => {},
    createExternalInputTranslation: (deps: { showPicker: (...args: unknown[]) => void }) => ({
      showPicker: deps.showPicker, changeTarget: (target: string) => { state.targets.push(target) }
    }),
    showSelectionLanguagePicker: () => { state.events.push('show-picker') },
    ipcMain: { on: (_channel: string, handler: typeof open) => { open = handler } },
    openSelectionLanguageMenu: (changeTarget: (target: string) => void) => {
      state.events.push('menu')
      // 模拟原生菜单重选同应用内仍可见设置页的窗口行为。
      if (platform === 'darwin' && state.visible) state.frontmost = 'settings'
      changeTarget('JA')
    }
  }
  const code = ts.transpileModule([
    ...methods.map((node) => node.getText(ast)),
    translation.getText(ast),
    'globalThis.showPicker = externalInputTranslation.showPicker',
    extractIpcRegistration(source, 'selection:language-picker:open', 'on')
  ].join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(code, context)
  return { state, context, open: () => open({ sender: {} }),
    show: () => (context as typeof context & { showPicker: () => void }).showPicker(),
    click: () => {
      // 原生鼠标事件早于 renderer IPC，已被提升的设置页会让隐藏门禁跳过。
      if (platform === 'darwin' && state.visible) { state.focused = true; state.frontmost = 'settings' }
      open({ sender: {} })
    }
  }
}

/** 验证原生点击先于 IPC 时也不会提升设置页；无参数，无返回值。@author zhenghq */
test('胶囊显示前隐藏后台设置页，避免首次原生点击早于菜单 IPC 抢焦点', () => {
  const h = menuFocusHarness()
  h.show()
  assert.deepEqual(h.state.events, ['hide-settings', 'show-picker'])
  h.click()
  assert.equal(h.state.frontmost, 'source')
  assert.equal(h.state.focused, false)
  assert.deepEqual(h.state.targets, ['JA'])
  h.click()
  assert.equal(h.state.frontmost, 'source')
  assert.deepEqual(h.state.targets, ['JA', 'JA'])
})

/** 验证提前保护仍保留平台和窗口状态门禁；无参数，无返回值。@author zhenghq */
test('显示胶囊时不隐藏正在使用或最小化的设置页及其它平台窗口', () => {
  for (const flag of ['focused', 'minimized', 'destroyed'] as const) {
    const h = menuFocusHarness()
    h.state[flag] = true
    h.show()
    assert.deepEqual(h.state.events, ['show-picker'])
  }
  for (const platform of ['win32', 'linux']) {
    const h = menuFocusHarness(platform)
    h.show()
    assert.deepEqual(h.state.events, ['show-picker'])
  }
})

/** 验证首次及重复打开菜单不会将后台设置页置前；无参数，无返回值。@author zhenghq */
test('胶囊首次点击在打开菜单前隐藏后台设置页并抑制内部激活', () => {
  const h = menuFocusHarness()
  h.open()
  assert.deepEqual(h.state.events, ['hide-settings', 'menu'])
  assert.equal(h.state.frontmost, 'source')
  assert.equal(h.context.settingsWindowHiddenForSelection, true)
  assert.ok(h.context.selectionActivationSuppressUntil > Date.now())
  assert.ok(h.context.settingsBringToFrontEpoch > 0)
  h.open()
  assert.deepEqual(h.state.events, ['hide-settings', 'menu', 'menu'])
  assert.deepEqual(h.state.targets, ['JA', 'JA'])
})

/** 验证不可信入口与其它平台不误隐藏设置页；无参数，无返回值。@author zhenghq */
test('语言菜单焦点保护保留发送方校验及设置窗口状态门禁', () => {
  const untrusted = menuFocusHarness()
  untrusted.state.trusted = false
  untrusted.open()
  assert.deepEqual(untrusted.state.events, [])
  assert.equal(untrusted.context.settingsBringToFrontEpoch, 0)
  for (const flag of ['focused', 'minimized', 'destroyed'] as const) {
    const h = menuFocusHarness()
    h.state[flag] = true
    h.open()
    assert.equal(h.state.visible, true)
    assert.deepEqual(h.state.events, ['menu'])
  }
  for (const platform of ['win32', 'linux']) {
    const h = menuFocusHarness(platform)
    h.open()
    assert.equal(h.state.visible, true)
    assert.deepEqual(h.state.targets, ['JA'])
  }
})

/** 验证示意图中的译至提示与紧凑胶囊外观；无参数，无返回值。@author zhenghq */
test('输入框语言提示包含译至前缀并使用主题胶囊样式', () => {
  const html = readFileSync('src/renderer/selection.html', 'utf8')
  const css = readFileSync('src/renderer/src/selection.css', 'utf8')
  assert.match(html, /<label[^>]*for="triple-space-target-language"[^>]*data-i18n="selection.translateTo"/u)
  assert.match(css, /\.triple-space-language-picker\s*\{[^}]*border-radius:\s*999px/u)
  assert.match(css, /\.triple-space-language-picker label\s*\{[^}]*var\(--text-secondary\)/u)
})

/** 加载真实浮层模块并替换系统窗口和菜单；无参数，返回模块与交互记录。@author zhenghq */
function pickerHarness() {
  const sent: Array<{ channel: string; payload: any }> = []
  let menuItems: Array<{ label: string; click: () => void }> = []
  let closeMenu: () => void = () => {}
  class Window extends EventEmitter {
    bounds = { x: 0, y: 0, width: 36, height: 36 }
    visible = false
    webContents = Object.assign(new EventEmitter(), {
      send: (channel: string, payload: unknown) => { sent.push({ channel, payload }) },
      setWindowOpenHandler: () => {}
    })
    /** 返回窗口存活状态；无参数，返回未销毁。@author zhenghq */
    isDestroyed() { return false }
    /** 返回可见性；无参数，返回布尔值。@author zhenghq */
    isVisible() { return this.visible }
    /** 非激活显示；无参数，无返回值。@author zhenghq */
    showInactive() { this.visible = true }
    /** 隐藏窗口；无参数，无返回值。@author zhenghq */
    hide() { this.visible = false }
    /** 设置矩形；参数为矩形，无返回值。@author zhenghq */
    setBounds(bounds: typeof this.bounds) { this.bounds = { ...bounds } }
    /** 设置坐标；参数为横纵坐标，无返回值。@author zhenghq */
    setPosition(x: number, y: number) { this.bounds = { ...this.bounds, x, y } }
    /** 设置尺寸；参数为宽高，无返回值。@author zhenghq */
    setSize(width: number, height: number) { this.bounds = { ...this.bounds, width, height } }
    /** 返回边界；无参数，返回矩形。@author zhenghq */
    getBounds() { return this.bounds }
    /** 忽略置顶设置；无参数，无返回值。@author zhenghq */
    setAlwaysOnTop() {}
    /** 忽略工作区设置；无参数，无返回值。@author zhenghq */
    setVisibleOnAllWorkspaces() {}
    /** 忽略层级设置；无参数，无返回值。@author zhenghq */
    moveTop() {}
    /** 模拟页面加载；无参数，无返回值。@author zhenghq */
    loadFile() {}
  }
  const stubs: Record<string, unknown> = {
    electron: { BrowserWindow: Window, screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1600, height: 1000 } }) }, Menu: {
      buildFromTemplate: (items: typeof menuItems) => {
        menuItems = items
        return { popup: ({ callback }: { callback: () => void }) => { closeMenu = callback } }
      }
    } },
    'node:path': { join: (...parts: string[]) => parts.join('/') },
    './windowWorkspaceVisibility': { ALL_WORKSPACES_VISIBILITY_OPTIONS: {} },
    '../shared/activateDiagnostics': { logCandidateProbe: () => {} },
    './platformCompatibility': { isWindows7CompatibilityRuntime: () => false },
    '../shared/langs': { LANGUAGES: [{ code: 'EN' }, { code: 'JA' }], langLabel: (code: string) => code },
    './messages': { getMainMessageTranslator: () => {}, translateMain: (key: string) => key }
  }
  const module = { exports: {} as typeof import('../src/main/selectionButton') }
  const code = ts.transpileModule(readFileSync('src/main/selectionButton.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText
  runInNewContext(code, { module, exports: module.exports, __dirname: '.', process: { platform: 'darwin', env: {} }, console,
    require: (id: string) => { assert.ok(id in stubs, `未批准的依赖：${id}`); return stubs[id] }
  })
  const api = module.exports
  api.configureSelectionButton('preload', () => {})
  const win = api.createSelectionButton('preload') as unknown as Window
  return { api, win, sent, get menuItems() { return menuItems }, closeMenu: () => closeMenu() }
}

/** 验证整块输入控件锚点及上下避让；无参数，无返回值。@author zhenghq */
test('语言浮层沿输入框左边缘定位，顶部不足时放在输入框下方', () => {
  const h = pickerHarness()
  h.win.webContents.emit('did-finish-load')
  h.api.showSelectionLanguagePicker({ x: 120, y: 360, width: 800, height: 240 }, 'EN')
  assert.equal(h.win.bounds.x, 120)
  assert.equal(h.win.bounds.y, 318)
  h.api.showSelectionLanguagePicker({ x: 120, y: 15, width: 800, height: 240 }, 'EN')
  assert.equal(h.win.bounds.y, 263)
})

/** 验证首次加载不丢失浮层和动画，翻译结束后不隐藏；无参数，无返回值。@author zhenghq */
test('冷启动排队显示浮层与加载状态，更新译文不隐藏浮层', () => {
  const h = pickerHarness()
  h.api.showSelectionLanguagePicker({ x: 120, y: 360, width: 800, height: 240 }, 'EN')
  h.api.updateSelectionLanguagePicker({ targetLang: 'EN', loading: true })
  assert.equal(h.win.visible, false)
  h.win.webContents.emit('did-finish-load')
  assert.equal(h.api.isSelectionLanguagePickerVisible(), true)
  assert.equal(h.sent.at(-1)?.payload.loading, true)
  h.api.updateSelectionLanguagePicker({ targetLang: 'EN', translation: 'Done' })
  assert.equal(h.api.isSelectionLanguagePickerVisible(), true)
})

/** 验证冷启动关闭旧会话后不重放旧状态；无参数，无返回值。@author zhenghq */
test('加载期间关闭浮层再开启时不回放上一轮语言或动画', () => {
  const h = pickerHarness()
  const bounds = { x: 120, y: 360, width: 800, height: 240 }
  h.api.showSelectionLanguagePicker(bounds, 'EN')
  h.api.updateSelectionLanguagePicker({ targetLang: 'EN', loading: true })
  h.api.hideSelectionButton()
  h.api.showSelectionLanguagePicker(bounds, 'JA')
  h.win.webContents.emit('did-finish-load')
  assert.equal(h.sent.at(-1)?.payload, 'JA')
})

/** 验证原生菜单传递语言且关闭菜单不隐藏浮层；无参数，无返回值。@author zhenghq */
test('原生语言菜单切换后保持浮层，重新划词恢复普通译按钮尺寸', () => {
  const h = pickerHarness()
  h.win.webContents.emit('did-finish-load')
  h.api.showSelectionLanguagePicker({ x: 120, y: 360, width: 800, height: 240 }, 'EN')
  const targets: string[] = []
  h.api.openSelectionLanguageMenu((target) => targets.push(target))
  assert.equal(h.api.isSelectionLanguageMenuOpen(), true)
  h.menuItems.find((item) => item.label === 'JA')!.click()
  h.closeMenu()
  assert.deepEqual(targets, ['JA'])
  assert.equal(h.api.isSelectionLanguageMenuOpen(), false)
  assert.equal(h.api.isSelectionLanguagePickerVisible(), true)
  h.api.showSelectionButton({ x: 200, y: 400 })
  assert.equal(h.sent.at(-1)?.channel, 'selection:button:show')
  assert.equal(h.win.bounds.width, 36)
  assert.equal(h.win.bounds.height, 36)
})
