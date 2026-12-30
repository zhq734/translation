import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readMainSource } from '../../../../../helpers/mainSource.ts'
import { tForTest } from '../../../../../helpers/i18n.ts'

/**
 * 获取指定元素的开始标签。
 * @param html HTML 文本。
 * @param id 元素标识。
 * @returns 元素开始标签。
 * @author zhenghq
 */
function getOpeningTag(html: string, id: string): string {
  const match = html.match(new RegExp(`<[^>]+id="${id}"[^>]*>`, 'u'))
  assert.ok(match, `缺少元素 #${id}`)
  return match[0]
}

test('设置页应提供统一的可拖动自绘标题栏和固定顺序窗口按钮', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  const css = readFileSync('src/renderer/src/settings.css', 'utf8')
  const titlebarIndex = html.indexOf('id="settings-titlebar"')
  const minimizeIndex = html.indexOf('id="window-minimize"')
  const maximizeIndex = html.indexOf('id="window-maximize"')
  const closeIndex = html.indexOf('id="window-close"')

  assert.ok(titlebarIndex >= 0)
  assert.ok(minimizeIndex > titlebarIndex)
  assert.ok(maximizeIndex > minimizeIndex)
  assert.ok(closeIndex > maximizeIndex)
  assert.match(getOpeningTag(html, 'window-minimize'), new RegExp(`aria-label="${tForTest('en-US', 'common.minimize')}"`, 'u'))
  assert.match(getOpeningTag(html, 'window-maximize'), new RegExp(`aria-label="${tForTest('en-US', 'common.maximize')}"`, 'u'))
  assert.match(getOpeningTag(html, 'window-close'), new RegExp(`aria-label="${tForTest('en-US', 'common.close')}"`, 'u'))
  assert.match(html, /<svg[^>]+aria-hidden="true"/u)
  assert.match(css, /\.window-titlebar\s*\{[\s\S]*height:\s*40px/u)
  assert.match(css, /\.window-titlebar\s*\{[\s\S]*-webkit-app-region:\s*drag/u)
  assert.match(css, /\.window-controls[\s\S]*-webkit-app-region:\s*no-drag/u)
})

test('设置窗口不应启用 alwaysOnTop(true)，以便其他应用可以正常覆盖', () => {
  const mainSource = readMainSource()
  const settingsWindowBlock = mainSource.match(
    /async function createSettingsWindow\([\s\S]*?\): Promise<BrowserWindow> \{([\s\S]*?)\n\}/u
  )
  assert.ok(settingsWindowBlock)
  assert.doesNotMatch(settingsWindowBlock[1], /alwaysOnTop\s*:\s*true/u)
  assert.doesNotMatch(settingsWindowBlock[1], /setAlwaysOnTop\(true/u)
  // 设置窗口是普通窗口，不应依赖 panel 归一化调用维持普通层级。
  assert.doesNotMatch(settingsWindowBlock[1], /setAlwaysOnTop\(false\)/u)
})

test('设置页标题栏应调用最小窗口 API并同步最大化状态', () => {
  const source = readSettingsSource()
  const titlebar = readFileSync('src/renderer/src/contexts/core/infrastructure/windowTitlebar.ts', 'utf8')
  assert.match(titlebar, /window\.api\.windowMinimize\(\)/u)
  assert.match(titlebar, /window\.api\.windowToggleMaximize\(\)/u)
  assert.match(titlebar, /window\.api\.windowClose\(\)/u)
  assert.match(titlebar, /await window\.api\.windowIsMaximized\(\)/u)
  assert.match(titlebar, /window\.api\.onWindowMaximizedChanged/u)
  assert.match(titlebar, /titlebar\.addEventListener\('dblclick'/u)
  assert.match(source, /titlebar: settingsTitlebar/u)
  assert.match(source, /restoreLabel: \(\) => t\('common\.restore'\)/u)
  assert.match(source, /maximizeLabel: \(\) => t\('common\.maximize'\)/u)
  assert.match(titlebar, /document\.documentElement\.dataset\.maximized/u)
})
