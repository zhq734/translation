import { readPreloadSource } from '../../../../../helpers/preloadSource.ts'
import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readMainSource } from '../../../../../helpers/mainSource.ts'
import { tForTest } from '../../../../../helpers/i18n.ts'

test('preload 应只暴露免配置微软可用性检测接口', () => {
  const preload = readPreloadSource()
  assert.doesNotMatch(preload, /setMicrosoftConfig|microsoft:configure/u)
  assert.doesNotMatch(preload, /clearMicrosoftSubscriptionKey|microsoft:clear-key/u)
  assert.match(preload, /checkMicrosoft[\s\S]*microsoft:check/u)
})

test('普通设置 IPC 应允许保存微软启用状态且不再处理 Azure 字段', () => {
  const main = readMainSource()
  assert.doesNotMatch(main, /delete safePatch\.microsoftEnabled/u)
  assert.doesNotMatch(main, /microsoftRegion|microsoftSubscriptionKeyConfigured/u)
  assert.doesNotMatch(main, /microsoft:configure|microsoft:clear-key/u)
  assert.match(main, /resetMicrosoftTranslationRuntime/u)
})

test('设置页应包含免订阅微软翻译开关、检测按钮和稳定性提示', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  assert.match(html, new RegExp(`<h2 data-i18n="settings\\.microsoft\\.title">${tForTest('en-US', 'settings.microsoft.title')}<\\/h2>`, 'u'))
  assert.match(html, /id="microsoft-enabled"/u)
  assert.match(html, /id="microsoft-enabled"[^>]+type="checkbox"[^>]+checked/u)
  assert.match(html, new RegExp(tForTest('en-US', 'settings.microsoft.hint'), 'u'))
  assert.match(html, new RegExp(tForTest('en-US', 'settings.microsoft.warning'), 'u'))
  assert.match(html, /id="microsoft-check"/u)
  assert.match(html, /id="microsoft-status"/u)
  assert.doesNotMatch(html, /id="microsoft-region"/u)
  assert.doesNotMatch(html, /id="microsoft-subscription-key"/u)
  assert.doesNotMatch(html, /id="microsoft-key-status"/u)
  assert.doesNotMatch(html, /id="microsoft-save"/u)
  assert.doesNotMatch(html, /id="microsoft-clear-key"/u)
})

test('微软设置交互应通过普通设置保存开关并保留独立可用性检测', () => {
  const source = readSettingsSource()
  assert.match(source, /microsoftEnabled[\s\S]*window\.api\.setSettings\(\{\s*microsoftEnabled:/u)
  assert.match(source, /window\.api\.checkMicrosoft/u)
  assert.doesNotMatch(source, /setMicrosoftConfig|clearMicrosoftSubscriptionKey/u)
  assert.doesNotMatch(source, /microsoftRegion|microsoftSubscriptionKey|microsoftKeyStatus/u)
})

test('微软翻译应出现在钉钉之后、自建 DeepLX 之前的通道优先级说明中', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  const dingTalkIndex = html.indexOf(`<b data-i18n="settings.channels.dingTalkName">${tForTest('en-US', 'settings.channels.dingTalkName')}</b>`)
  const microsoftIndex = html.indexOf(`<b data-i18n="settings.channels.microsoftName">${tForTest('en-US', 'settings.channels.microsoftName')}</b>`)
  const deepLxIndex = html.indexOf(`<b data-i18n="settings.channels.selfHostedName">${tForTest('en-US', 'settings.channels.selfHostedName')}</b>`)

  assert.ok(dingTalkIndex >= 0)
  assert.ok(microsoftIndex > dingTalkIndex)
  assert.ok(deepLxIndex > microsoftIndex)
})
