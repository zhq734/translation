import { readPreloadSource } from '../helpers/preloadSource.ts'
import { readSharedTypesSource } from '../helpers/sharedTypesSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import test from 'node:test'
import vm from 'node:vm'
import { readSettingsSource } from '../helpers/settingsSource.ts'

const ts: typeof import('typescript') = createRequire(resolve('package.json'))('typescript')

/** 提取真实设置初始化及 preload 方法；参数为路径与目标名称，返回不带类型的代码。@author zhenghq */
function originalFunction(path: string, name: string): string {
  const tree = ts.createSourceFile(path, source(path), ts.ScriptTarget.Latest, true)
  let result = ''
  /** 按名字查找原函数；参数为当前节点，无返回值。@author zhenghq */
  function visit(node: import('typescript').Node): void {
    if (ts.isFunctionDeclaration(node) && node.name?.text === name) result = node.getText(tree)
    if (ts.isPropertyAssignment(node) && node.name.getText(tree) === name) result = `const ${name} = ${node.initializer.getText(tree)}`
    ts.forEachChild(node, visit)
  }
  visit(tree)
  assert.ok(result, `未找到原函数 ${path}/${name}`)
  return ts.transpileModule(result, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
}

/** 读取宿主源码配置；参数为项目相对路径，返回 UTF-8 文本。@author zhenghq */
function source(path: string): string {
  if (path === 'src/renderer/src/settings.ts') {
    return readSettingsSource()
  }
  if (path === 'src/preload/index.ts') {
    return readPreloadSource()
  }
  if (path === 'src/shared/types.ts') {
    return readSharedTypesSource()
  }
  return readFileSync(path, 'utf8')
}

/** 验证独立宿主及静态产物路径，不替换 Electron；无参数，无返回值。@author zhenghq */
test('Tauri 2 使用独立 preview 标识、入口和静态资源', () => {
  const config = JSON.parse(source('src-tauri/tauri.conf.json'))
  const electron = JSON.parse(source('package.json'))
  assert.equal(config.identifier, 'com.selection.translator.tauri-preview')
  assert.notEqual(config.identifier, electron.build.appId)
  assert.equal(electron.main, 'out/main/index.js')
  assert.equal(config.build.frontendDist, '../out/tauri')
  assert.equal(config.build.devUrl, 'http://localhost:1420')
  assert.equal(config.bundle.externalBin, undefined)
  assert.equal(config.bundle.resources, undefined)
  assert.equal(config.bundle.macOS.infoPlist, 'Info.plist')
  assert.match(source('src-tauri/Cargo.toml'), /tauri = \{ version = "2"/u)
  assert.match(source('src-tauri/src/main.rs'), /selection_translator_preview::run\(\)/u)
  assert.match(source('src-tauri/src/lib.rs'), /create_window\(app, "popup", "index.html", false\)/u)
  assert.match(source('src-tauri/src/lib.rs'), /app_data_dir\(\)\?\.join\("migration-preview"\)/u)
})

/** 验证最小能力和桥接命令权限，不开放文件、shell、URL 或事件伪造；无参数，无返回值。@author zhenghq */
test('Tauri capability 仅开放两个本地窗口的固定桥与事件监听', () => {
  const capability = JSON.parse(source('src-tauri/capabilities/preview.json'))
  assert.deepEqual(capability.windows, ['popup', 'settings'])
  assert.equal(capability.local, true)
  assert.equal(capability.remote, undefined)
  assert.deepEqual(capability.permissions, [
    'allow-legacy-bridge', 'core:event:allow-listen', 'core:event:allow-unlisten'
  ])
  assert.match(source('src-tauri/capabilities/bridge.toml'), /commands.allow = \["legacy_invoke", "legacy_send"\]/u)
  const host = source('src-tauri/src/lib.rs')
  assert.match(host, /native::authorize\(window.label\(\), channel, send\)/u)
  assert.match(host, /NewWindowResponse::Deny/u)
  assert.match(host, /Policy::none\(\)/u)
  assert.match(host, /https_only\(true\)/u)
  assert.doesNotMatch(host, /std::process::Command|Command::new|shell\(\)|open_url/u)
  assert.doesNotMatch(source('src-tauri/Info.plist'), /NSAllowsArbitraryLoads|NSMicrophoneUsageDescription/u)
})

/** 验证真实原生集成和原翻译事件协议接线；无参数，无返回值。@author zhenghq */
test('原生托盘、快捷键、剪贴板和固定 Google 翻译沿用原事件协议', () => {
  const host = source('src-tauri/src/lib.rs')
  const native = source('src-tauri/src/native.rs')
  assert.match(native, /https:\/\/translate.googleapis.com\/translate_a\/single/u)
  assert.match(native, /MANUAL_HOTKEY: &str = "Alt\+M"/u)
  assert.match(host, /TrayIconBuilder::new\(\)/u)
  assert.match(host, /global_shortcut\(\).register\(native::MANUAL_HOTKEY\)/u)
  assert.match(host, /clipboard\(\).read_text\(\)/u)
  assert.match(host, /clipboard\(\).write_text/u)
  assert.match(host, /emit\("manual-translate:open"/u)
  assert.match(host, /payload\["loading"\] = json!\(true\)/u)
  assert.match(host, /payload\["loading"\] = json!\(false\)/u)
  assert.match(host, /emit\("translate:result"/u)
  assert.doesNotMatch(host, /emit\("translate:loading"/u)
  assert.match(host, /payload\["error"\] = json!\(error\)/u)
  assert.match(host, /Err\(error\)/u)
})

/** 用真实 Rust 状态执行原 preload 与设置初始化，验证全部首屏渲染完成；无参数、无返回值。@author zhenghq */
test('原 settings initialize 使用宿主真实状态完成 Promise.all，不伪报未迁移功能可用', async () => {
  const rust = spawnSync('cargo', ['test', '--locked', '--manifest-path', 'src-tauri/Cargo.toml', '--no-default-features', 'native::tests::settings_initialization_statuses', '--', '--nocapture'], { encoding: 'utf8', timeout: 180_000 })
  assert.ifError(rust.error)
  assert.equal(rust.status, 0, rust.stderr + rust.stdout)
  const contract = rust.stdout.match(/^SETTINGS_INIT_CONTRACT=(.+)$/mu)
  assert.ok(contract, rust.stdout)
  const responses = JSON.parse(contract[1])
  const settings = { shortcutGuideSeen: false, targetLang: 'en' }
  responses['settings:get'] = settings
  const calls: string[] = []
  const rendered: Record<string, any> = {}
  const methods = ['getSettings', 'getPortableInfo', 'getShortcutRegistrationStates', 'getOcrStatus', 'getDockerCommand', 'getUpdateStatus']
  const context = vm.createContext({
    ipcRenderer: {
      /** 模拟传输而不伪造宿主状态；参数为频道和负载，返回真实 Rust 状态。@author zhenghq */
      async invoke(channel: string, ...args: unknown[]) {
        calls.push(channel)
        assert.ok(Object.hasOwn(responses, channel), `宿主拒绝 ${channel}`)
        assert.deepEqual(args, channel === 'deeplx:docker-command' ? [1189] : [])
        return responses[channel]
      }
    },
    populateLanguageSelects() { rendered.languages = true },
    renderPortableInfo() { rendered.portable = true },
    renderSettings(value: unknown) { rendered.settings = value },
    renderShortcutRegistrationStates(value: unknown) { rendered.shortcuts = value },
    renderOcrStatus(value: unknown) { rendered.ocr = value },
    renderUpdateStatus(value: unknown) { rendered.update = value },
    showShortcutGuide() { rendered.guide = true },
    portableInfo: null,
    dockerCmd: { value: '' },
    window: { api: {} }
  })
  for (const method of methods) vm.runInContext(originalFunction('src/preload/index.ts', method), context)
  vm.runInContext(`window.api = { ${methods.join(',')} }`, context)
  await vm.runInContext(originalFunction('src/renderer/src/settings.ts', 'initialize') + '\ninitialize()', context)
  assert.equal(calls.length, 6)
  assert.equal(rendered.settings, settings)
  assert.equal(rendered.languages, true)
  assert.equal(rendered.portable, true)
  assert.equal(rendered.guide, true)
  assert.equal(rendered.shortcuts[0].status, 'registered')
  assert.equal(rendered.shortcuts[0].accelerator, 'Alt+M')
  assert.ok(rendered.shortcuts.slice(1).every((state: any) => state.status !== 'registered'))
  assert.equal(rendered.ocr.distribution, 'unavailable')
  assert.equal(rendered.update.phase, 'disabled')
  assert.match(context.dockerCmd.value, /尚未接入/u)
  const host = source('src-tauri/src/lib.rs')
  assert.match(host, /"app:get-portable-info" \| "shortcuts:get-registration" \| "ocr:get-status" \| "deeplx:docker-command" \| "updater:get-status" => native::settings_status\(&channel, &args\)/u)
  assert.ok(host.indexOf('global_shortcut().register(native::MANUAL_HOTKEY)') < host.indexOf('create_window(app, "settings"'))
})
