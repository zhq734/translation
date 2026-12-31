import { readSettingsSource } from '../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { DEFAULT_SETTINGS, normalizeSettings } from '../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'

test('三击空格翻译设置默认开启且可关闭', () => {
  assert.equal(DEFAULT_SETTINGS.tripleSpaceTranslationEnabled, true)
  assert.equal(normalizeSettings({ schemaVersion: 30 }).tripleSpaceTranslationEnabled, true)
  assert.equal(normalizeSettings({ schemaVersion: 30, tripleSpaceTranslationEnabled: false }).tripleSpaceTranslationEnabled, false)
})

test('配置页提供自动保存的下拉选择并由三击回调检查开关', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  const settings = readSettingsSource()
  const main = readFileSync('src/main/index.ts', 'utf8')
  assert.match(html, /id="triple-space-translation-enabled"/u)
  assert.match(settings, /tripleSpaceTranslationEnabled:\s*tripleSpaceTranslationEnabled\.value === 'true'/u)
  assert.match(main, /getSettings\(\)\.tripleSpaceTranslationEnabled/u)
})
