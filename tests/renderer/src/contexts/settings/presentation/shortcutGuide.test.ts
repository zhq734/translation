import { readSharedTypesSource } from '../../../../../helpers/sharedTypesSource.ts'
import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { readMainSource } from '../../../../../helpers/mainSource.ts'
import { DEFAULT_SETTINGS, SETTINGS_SCHEMA_VERSION, normalizeSettings } from '../../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import { tForTest } from '../../../../../helpers/i18n.ts'

const settingsHtml = readFileSync('src/renderer/settings.html', 'utf8')
const settingsSource = readSettingsSource()
const settingsCss = readFileSync('src/renderer/src/settings.css', 'utf8')
const main = readMainSource()
const types = readSharedTypesSource()
const ts: typeof import('typescript') = createRequire(`${process.cwd()}/package.json`)('typescript')

test('设置 schema 升级后应补齐快捷动作引导状态', () => {
  assert.equal(SETTINGS_SCHEMA_VERSION, 30)
  assert.equal(DEFAULT_SETTINGS.shortcutGuideSeen, false)
  assert.equal(normalizeSettings({ schemaVersion: 22 } as never).shortcutGuideSeen, false)
  assert.equal(normalizeSettings({ schemaVersion: 23, shortcutGuideSeen: true }).shortcutGuideSeen, true)
  assert.equal(normalizeSettings({ schemaVersion: 23, shortcutGuideSeen: 'yes' } as never).shortcutGuideSeen, false)
  assert.match(types, /shortcutGuideSeen: boolean/u)
})

test('首次启动应自动展示快捷动作引导且可关闭后不再自动出现', () => {
  assert.match(settingsHtml, /id="shortcut-guide"/u)
  assert.match(settingsHtml, /id="shortcut-guide-close"/u)
  assert.match(settingsHtml, /id="shortcut-guide-confirm"/u)
  assert.match(settingsHtml, /data-i18n="settings\.shortcutGuide\.selection"/u)
  assert.match(settingsSource, /shortcutGuideSeen/u)
  assert.match(settingsSource, /showShortcutGuide/u)
  assert.match(main, /shortcutGuideSeen:\s*true/u)
})

test('设置页和托盘都必须提供重新查看快捷动作引导的入口', () => {
  assert.match(settingsHtml, /id="reopen-shortcut-guide"/u)
  assert.match(main, /label:\s*t\.t\('menu\.shortcutGuide'\),\s*click:\s*\(\)\s*=>\s*void openSettingsFromTray\(true\)/u)
  assert.match(settingsSource, /window\.api\.onShortcutGuideOpen\(showShortcutGuide\)/u)
})

test('状态栏快捷动作指南在页面加载完成后打开，普通设置入口不弹出指南', async () => {
  const source = main.match(/async function openSettingsFromTray\([\s\S]*?\n\}/u)?.[0]
  assert.ok(source, '状态栏入口必须共用打开设置页的流程')
  const code = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  let loading = true
  let destroyed = false
  const messages: string[] = []
  const webContents = Object.assign(new EventEmitter(), {
    isLoadingMainFrame: () => loading,
    send: (channel: string) => messages.push(channel)
  })
  const win = { webContents, isDestroyed: () => destroyed, isVisible: () => true, isMinimized: () => false }
  const openFromTray: (showGuide?: boolean) => Promise<void> = runInNewContext(`${code}\nopenSettingsFromTray`, {
    isMac: true,
    console,
    openSettings: (options: { source?: string; explicitEntry?: boolean }) => {
      assert.equal(options.source, 'tray')
      assert.equal(options.explicitEntry, true)
      return Promise.resolve(win)
    }
  })

  await openFromTray(true)
  assert.deepEqual(messages, [], '渲染器未加载时不得提前发送指南消息')
  loading = false
  webContents.emit('did-finish-load')
  assert.deepEqual(messages, ['shortcut-guide:open'])

  await openFromTray()
  assert.deepEqual(messages, ['shortcut-guide:open'])
  await openFromTray(true)
  assert.deepEqual(messages, ['shortcut-guide:open', 'shortcut-guide:open'])

  loading = true
  await openFromTray(true)
  destroyed = true
  webContents.emit('did-finish-load')
  assert.equal(messages.length, 2, '不得向等待期间已关闭的旧窗口发送指南消息')
})

test('快捷动作引导必须清楚区分划词、快捷 OCR 与截图编辑', () => {
  const selection = tForTest('zh-CN', 'settings.shortcutGuide.selection', {
    hotkey: 'Control+Alt+T'
  })
  const quickOcr = tForTest('zh-CN', 'settings.shortcutGuide.quickOcr', {
    hotkey: 'Control+Alt+S'
  })
  const ocrEditor = tForTest('zh-CN', 'settings.shortcutGuide.ocrEditor', {
    hotkey: 'Control+Alt+O'
  })

  assert.match(selection, /Control\+Alt\+T/u)
  assert.match(quickOcr, /Control\+Alt\+S/u)
  assert.match(ocrEditor, /Control\+Alt\+O/u)
  assert.match(
    tForTest('en-US', 'settings.shortcutGuide.quickOcr', { hotkey: 'Control+Alt+S' }),
    /Control\+Alt\+S/u
  )
  assert.doesNotMatch(tForTest('zh-CN', 'settings.shortcutGuide.selection'), /Alt\+T/u)
  assert.notEqual(
    tForTest('zh-CN', 'settings.shortcutGuide.quickOcr', { hotkey: 'Alt+S' }),
    tForTest('zh-CN', 'settings.shortcutGuide.ocrEditor', { hotkey: 'Alt+O' })
  )
})

test('快捷动作指南必须按用户配置动态渲染三个入口的快捷键', () => {
  for (const id of [
    'shortcut-guide-selection-key',
    'shortcut-guide-quick-ocr-key',
    'shortcut-guide-ocr-editor-key'
  ]) {
    assert.match(settingsHtml, new RegExp(`id="${id}"`, 'u'))
  }

  assert.match(settingsSource, /function renderShortcutGuideHotkeys\(settings: Settings\): void/u)
  assert.match(
    settingsSource,
    /shortcutGuideSelectionKey\.textContent\s*=\s*selectionHotkey/u
  )
  assert.match(
    settingsSource,
    /shortcutGuideQuickOcrKey\.textContent\s*=\s*quickOcrHotkey/u
  )
  assert.match(
    settingsSource,
    /shortcutGuideOcrEditorKey\.textContent\s*=\s*ocrEditorHotkey/u
  )
  assert.match(settingsSource, /formatShortcutGuideHotkey\(settings\.hotkey\)/u)
  assert.match(settingsSource, /formatShortcutGuideHotkey\(settings\.ocrQuickHotkey\)/u)
  assert.match(settingsSource, /formatShortcutGuideHotkey\(settings\.ocrHotkey\)/u)
  assert.match(settingsSource, /renderShortcutGuideHotkeys\(settings\)/u)
  assert.match(settingsSource, /accelerator\.trim\(\)\s*\|\|\s*t\('settings\.shortcutGuide\.notSet'\)/u)
  assert.equal(tForTest('zh-CN', 'settings.shortcutGuide.notSet'), '未设置')
  assert.equal(tForTest('en-US', 'settings.shortcutGuide.notSet'), 'Not set')
})

test('快捷动作指南与下方触发方式必须保留清晰间距', () => {
  const guideEntryCss =
    settingsCss.match(/\.shortcut-guide-entry\s*\{([\s\S]*?)\}/u)?.[1] ?? ''

  assert.match(guideEntryCss, /(?:^|\n)\s*margin-bottom:\s*var\(--space-4\);/u)
})

test('快捷动作指南必须提供直达对应快捷键设置的入口', () => {
  const expectedTargets = [
    ['shortcut-guide-selection-settings', 'general', 'hotkey'],
    ['shortcut-guide-quick-ocr-settings', 'ocr', 'ocr-quick-hotkey'],
    ['shortcut-guide-ocr-editor-settings', 'ocr', 'ocr-hotkey']
  ] as const

  for (const [buttonId, tabId, inputId] of expectedTargets) {
    const tag = settingsHtml.match(new RegExp(`<button[^>]*id="${buttonId}"[^>]*>`, 'u'))?.[0] ?? ''
    assert.match(tag, /class="btn"/u)
    assert.match(tag, new RegExp(`data-settings-tab="${tabId}"`, 'u'))
    assert.match(tag, new RegExp(`data-settings-focus="${inputId}"`, 'u'))
    assert.match(tag, /data-i18n="settings\.shortcutGuide\.configure"/u)
  }

  assert.match(settingsSource, /function openShortcutGuideTarget\(button: HTMLButtonElement\): void/u)
  assert.match(settingsSource, /activateSettingsTab\(tabId, false, 'push'\)/u)
  assert.match(settingsSource, /shortcutGuideEl\.hidden = true/u)
  assert.match(settingsSource, /requestAnimationFrame\(\(\) => \{[\s\S]*?(?:focus\(\)[\s\S]*?scrollIntoView|scrollIntoView[\s\S]*?focus\()/u)
  assert.match(settingsSource, /querySelectorAll<HTMLButtonElement>\('\[data-settings-tab\]\[data-settings-focus\]'\)/u)
  assert.match(settingsSource, /openShortcutGuideTarget\(button\)/u)
  assert.equal(tForTest('zh-CN', 'settings.shortcutGuide.configure'), '设置快捷键')
  assert.equal(tForTest('en-US', 'settings.shortcutGuide.configure'), 'Set shortcut')
})

test('OCR 页的快捷键配置必须在独立小节中清晰展示', () => {
  const panelStart = settingsHtml.indexOf('id="settings-panel-ocr"')
  const panelEnd = settingsHtml.indexOf('id="settings-panel-translation-services"', panelStart)
  const panel = settingsHtml.slice(panelStart, panelEnd)

  assert.match(
    panel,
    /<h3[^>]*data-i18n="settings\.ocr.hotkeysTitle"[^>]*>[\s\S]*?<div class="row">[\s\S]*?id="ocr-hotkey"/u
  )
  assert.match(
    panel,
    /id="ocr-hotkey"[\s\S]*?id="ocr-quick-hotkey"[\s\S]*?id="ocr-quick-hotkey-clear"/u
  )
  assert.equal(tForTest('zh-CN', 'settings.ocr.hotkeysTitle'), '快捷键')
  assert.equal(tForTest('en-US', 'settings.ocr.hotkeysTitle'), 'Shortcuts')
})
