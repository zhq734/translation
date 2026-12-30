import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { extractIpcRegistration } from '../../../../helpers/mainSource.ts'
import { DEFAULT_SETTINGS } from '../../../../../src/shared/contexts/settings/domain/settingsDefaults'
import * as translationProviders from '../../../../../src/shared/contexts/translation/domain/translationProviders'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')

/** 隔离执行真实语言菜单入口与设置页保护；参数为平台，返回焦点状态与菜单入口。@author zhenghq */
function menuFocusHarness(platform = 'darwin') {
  const source = readFileSync('src/main/ipc/selectionLanguagePickerIpc.ts', 'utf8')
  const ast = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const register = ast.statements.find((node): node is import('typescript').FunctionDeclaration =>
    ts.isFunctionDeclaration(node) && node.name?.text === 'registerSelectionLanguagePickerIpc')!
  const state = { visible: true, focused: false, minimized: false, destroyed: false, trusted: true,
    frontmost: 'source', events: [] as string[], targets: [] as string[], providers: [] as string[] }
  let open: (event: { sender: object }, kind?: unknown) => void = () => {}
  const context = {
    ipcMain: { on: (_channel: string, handler: typeof open) => { open = handler } },
    isSelectionButtonWebContents: () => state.trusted,
    getSettings: () => DEFAULT_SETTINGS,
    changeTarget: (target: string) => { state.targets.push(target) },
    changeProvider: (provider: string) => { state.providers.push(provider) },
    suppressActivationGap: () => {
      context.selectionActivationSuppressUntil = Date.now() + 800
      context.settingsBringToFrontEpoch += 1
    },
    suspendSettingsWindow: () => {
      if (platform === 'darwin' && !state.focused && !state.minimized && !state.destroyed && state.visible) {
        state.visible = false; state.events.push('hide-settings')
        context.settingsWindowHiddenForSelection = true
      }
    },
    openMenu: (changeTarget: (target: string) => void, settings?: unknown) => {
      state.events.push('menu')
      if (platform === 'darwin' && state.visible) state.frontmost = 'settings'
      changeTarget(settings ? 'ai:two' : 'JA')
    },
  }
  const code = ts.transpileModule(`${register.getText(ast)}; registerSelectionLanguagePickerIpc({
    isSender: isSelectionButtonWebContents, getSettings, changeTarget, changeProvider,
    suppressActivationGap, suspendSettingsWindow, openMenu
  })`, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText
  Object.assign(context, { settingsBringToFrontEpoch: 0 })
  runInNewContext(code, { ...context, exports: {} })
  return { state, context, open: (kind?: unknown) => open({ sender: {} }, kind),
    show: () => { context.suspendSettingsWindow(); state.events.push('show-picker') },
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

/** 验证模型菜单路由与信任边界沿用语言菜单保护；无参数，无返回值。@author zhenghq */
test('模型菜单入口先保护设置页，仅将合法模型操作路由到本轮重译', () => {
  const h = menuFocusHarness()
  h.open('model')
  assert.deepEqual(h.state.events, ['hide-settings', 'menu'])
  assert.deepEqual(h.state.providers, ['ai:two'])
  assert.deepEqual(h.state.targets, [])
  assert.equal(h.state.frontmost, 'source')
  for (const kind of ['invalid', null, {}, 1]) {
    const invalid = menuFocusHarness()
    invalid.open(kind)
    assert.deepEqual(invalid.state.events, [])
  }
  const untrusted = menuFocusHarness()
  untrusted.state.trusted = false
  untrusted.open('model')
  assert.deepEqual(untrusted.state.events, [])
})

/** 验证示意图中的译至提示与紧凑胶囊外观；无参数，无返回值。@author zhenghq */
test('输入框语言提示包含译至前缀并使用主题胶囊样式', () => {
  const html = readFileSync('src/renderer/selection.html', 'utf8')
  const css = readFileSync('src/renderer/src/selection.css', 'utf8')
  assert.match(html, /<label[^>]*for="triple-space-target-language"[^>]*data-i18n="selection.translateTo"/u)
  assert.match(css, /\.triple-space-capsule\s*\{[^}]*border-radius:\s*999px/u)
  assert.match(css, /\.triple-space-language-picker label\s*\{[^}]*var\(--text-secondary\)/u)
})

/** 加载真实浮层模块并替换系统窗口和菜单；无参数，返回模块与交互记录。@author zhenghq */
function pickerHarness() {
  const sent: Array<{ channel: string; payload: any }> = []
  let menuItems: Array<{ label: string; enabled?: boolean; click: () => void }> = []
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
    '../../platform/infrastructure/windowWorkspaceVisibility': { ALL_WORKSPACES_VISIBILITY_OPTIONS: {} },
    '../../../../shared/contexts/core/application/activateDiagnostics': { logCandidateProbe: () => {} },
    '../../platform/infrastructure/platformCompatibility': { isWindows7CompatibilityRuntime: () => false },
    '../../../../shared/contexts/core/domain/langs': { LANGUAGES: [{ code: 'EN' }, { code: 'JA' }], langLabel: (code: string) => code },
    '../../../../shared/contexts/translation/domain/translationProviders': translationProviders,
    '../../core/application/messages': { getMainMessageTranslator: () => {}, translateMain: (key: string) => key },
    '../../core/application/windowWebPreferences': {
      createWindowWebPreferences: (preload: string | undefined, options: Record<string, unknown> = {}) => ({
        ...(preload ? { preload } : {}), contextIsolation: true, nodeIntegration: false, ...options
      })
    }
  }
  const module = { exports: {} as typeof import('../../../../../src/main/contexts/selection/application/selectionButton') }
  const code = ts.transpileModule(readFileSync('src/main/contexts/selection/application/selectionButton.ts', 'utf8'), {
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
  assert.equal(h.win.bounds.y, 360 - h.win.bounds.height - 8)
  h.api.showSelectionLanguagePicker({ x: 120, y: 15, width: 800, height: 240 }, 'EN')
  assert.equal(h.win.bounds.y, 263)
})

/** 未知控件边界不得锚定文字点击点；无参数，验证窗口外降级和屏幕下缘避让。@author zhenghq */
test('无输入边界时胶囊在窗口外左下方，底部不足则放在窗口外上方', () => {
  const h = pickerHarness()
  h.win.webContents.emit('did-finish-load')
  h.api.showSelectionLanguagePicker({ x: 120, y: 100, width: 800, height: 600, placement: 'below' }, 'EN')
  assert.equal(h.win.bounds.x, 120)
  assert.equal(h.win.bounds.y, 708)
  h.api.showSelectionLanguagePicker({ x: 120, y: 300, width: 800, height: 680, placement: 'below' }, 'EN')
  assert.equal(h.win.bounds.y, 300 - h.win.bounds.height - 8)
})

/** 验证模型菜单复用模型列表与禁用规则且不关闭胶囊；无参数，无返回值。@author zhenghq */
test('模型胶囊菜单列出独立模型和翻译通道，未启用项不可选', () => {
  const h = pickerHarness()
  h.win.webContents.emit('did-finish-load')
  h.api.showSelectionLanguagePicker({ x: 120, y: 360, width: 800, height: 240 }, 'EN')
  const targets: string[] = []
  h.api.openSelectionLanguageMenu((target) => targets.push(target), { ...DEFAULT_SETTINGS,
    aiEnabled: true, aiBaseUrl: 'http://localhost:11434', microsoftEnabled: false,
    aiTranslationModels: [{ id: 'one', name: '模型一', model: 'm1' }, { id: 'two', name: '模型二', model: 'm2' }] })
  assert.equal(h.menuItems.find((item) => item.label === '模型二')?.enabled, true)
  assert.equal(h.menuItems.find((item) => /Microsoft/u.test(item.label))?.enabled, false)
  h.menuItems.find((item) => item.label === '模型二')!.click()
  h.closeMenu()
  assert.deepEqual(targets, ['ai:two'])
  assert.equal(h.api.isSelectionLanguagePickerVisible(), true)
  assert.ok(h.win.bounds.height <= 28)
})

/** 验证两个紧凑胶囊都存在且样式使用主题和省略保护；无参数，无返回值。@author zhenghq */
test('语言与模型胶囊并排显示，长模型名省略且保留可访问名称', () => {
  const html = readFileSync('src/renderer/selection.html', 'utf8')
  const css = readFileSync('src/renderer/src/selection.css', 'utf8')
  assert.match(html, /id="triple-space-model"[^>]*aria-label/u)
  assert.match(html, /class="triple-space-capsule"/u)
  assert.match(css, /\.triple-space-capsule\s*\{[^}]*border-radius:\s*999px/u)
  assert.match(css, /#triple-space-model[^}]*text-overflow:\s*ellipsis/u)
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
  assert.deepEqual(targets, [], '菜单关闭前不能开始恢复微信输入焦点')
  h.closeMenu()
  assert.deepEqual(targets, ['JA'])
  assert.equal(h.api.isSelectionLanguageMenuOpen(), false)
  assert.equal(h.api.isSelectionLanguagePickerVisible(), true)
  h.api.showSelectionButton({ x: 200, y: 400 })
  assert.equal(h.sent.at(-1)?.channel, 'selection:button:show')
  assert.equal(h.win.bounds.width, 36)
  assert.equal(h.win.bounds.height, 36)
})

/** 兼容原生平台先通知关闭再触发菜单项的顺序；无参数，验证一次切换与取消行为。@author zhenghq */
test('原生菜单关闭回调先于点击回调时仍切换一次，取消或隐藏不切换', () => {
  const h = pickerHarness()
  h.win.webContents.emit('did-finish-load')
  h.api.showSelectionLanguagePicker({ x: 120, y: 360, width: 800, height: 240 }, 'EN')
  const targets: string[] = []
  h.api.openSelectionLanguageMenu(target => targets.push(target))
  h.closeMenu()
  h.menuItems.find(item => item.label === 'JA')!.click()
  assert.deepEqual(targets, ['JA'])
  h.api.openSelectionLanguageMenu(target => targets.push(target))
  h.closeMenu()
  assert.deepEqual(targets, ['JA'])
  h.api.openSelectionLanguageMenu(target => targets.push(target))
  h.menuItems.find(item => item.label === 'EN')!.click()
  h.api.hideSelectionButton()
  h.closeMenu()
  assert.deepEqual(targets, ['JA'])
})

/** 隔离执行真实模型胶囊事件，验证鼠标键盘与状态更新；无参数，无返回值。@author zhenghq */
test('模型胶囊响应鼠标与键盘，更新名称并在翻译后保持显示', () => {
  const source = readFileSync('src/renderer/src/contexts/selection/presentation/selectionTripleSpacePicker.ts', 'utf8')
  const ast = ts.createSourceFile('selectionTripleSpacePicker.ts', source, ts.ScriptTarget.Latest, true)
  const statements = ast.statements.filter((node) =>
    /^(window\.api\.onTripleSpaceLanguagePicker(?:Show|Update)|tripleSpaceModel\.addEventListener)\(/u.test(node.getText(ast)))
  assert.equal(statements.length, 4)
  const listeners: Record<string, (event: { key?: string; preventDefault: () => void }) => void> = {}
  let show: (target: string) => void = () => {}
  let update: (payload: Record<string, unknown>) => void = () => {}
  const opened: string[] = []
  const picker = { hidden: true }
  const name = { textContent: '' }
  const model = { title: '', addEventListener: (type: string, listener: typeof listeners[string]) => { listeners[type] = listener } }
  const loading = new Set<string>()
  const status = { textContent: '', title: '', classList: {
    remove: (value: string) => loading.delete(value),
    toggle: (value: string, enabled: boolean) => enabled ? loading.add(value) : loading.delete(value)
  } }
  runInNewContext(ts.transpileModule(statements.map((node) => node.getText(ast)).join('\n'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText, {
    tripleSpaceModel: model, tripleSpaceModelName: name, tripleSpaceLanguagePicker: picker,
    tripleSpaceTargetLanguage: { value: '' }, tripleSpaceTranslationStatus: status,
    translateButton: { hidden: false }, t: (key: string) => key,
    window: { api: {
      onTripleSpaceLanguagePickerShow: (callback: typeof show) => { show = callback },
      onTripleSpaceLanguagePickerUpdate: (callback: typeof update) => { update = callback },
      openTripleSpaceLanguageMenu: (kind: string) => opened.push(kind)
    } }
  })
  show('EN')
  update({ targetLang: 'EN', providerLabel: '模型二', loading: true })
  assert.equal(name.textContent, '模型二')
  assert.equal(model.title, '模型二')
  assert.equal(loading.has('loading'), true)
  update({ targetLang: 'EN', translation: 'Hello' })
  assert.equal(picker.hidden, false)
  assert.equal(name.textContent, '模型二')
  assert.equal(loading.has('loading'), false)
  let prevented = 0
  const event = { preventDefault: () => { prevented += 1 } }
  listeners.pointerdown(event)
  for (const key of ['Enter', ' ', 'ArrowDown', 'ArrowUp', 'Escape']) listeners.keydown({ ...event, key })
  assert.deepEqual(opened, Array(5).fill('model'))
  assert.equal(prevented, 5)
})
