import { readSettingsSource } from './helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('设置品牌译字应接入彩蛋，且双击不能同时冒泡触发最大化', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  const settings = readSettingsSource()

  assert.match(html, /<button\b(?=[^>]*id="settings-brand-egg")(?=[^>]*type="button")(?=[^>]*aria-label=)[^>]*>译<\/button>/u)
  assert.match(html, /\.\/src\/settingsBrandEgg\.css/u)
  assert.match(settings, /setupSettingsBrandEgg\(settingsBrandMark\)/u)
  assert.match(settings, /settingsTitlebar\.addEventListener\('dblclick',[\s\S]*?closest\('\.window-controls, #settings-brand-egg'\)\) return[\s\S]*?window\.api\.windowToggleMaximize\(\)/u)
})
