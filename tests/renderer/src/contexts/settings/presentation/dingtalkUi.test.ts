import { readPreloadSource } from '../../../../../helpers/preloadSource.ts'
import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readTextI18nKey } from '../../../../../helpers/i18n.ts'

test('preload 应暴露钉钉配置保存、显式清除和配置检测接口', () => {
  const preload = readPreloadSource()
  assert.match(preload, /setDingTalkConfig[\s\S]*dingtalk:configure/u)
  assert.match(preload, /clearDingTalkSecret[\s\S]*dingtalk:clear-secret/u)
  assert.match(preload, /checkDingTalk[\s\S]*dingtalk:check/u)
})

test('设置页应包含完整的钉钉配置区域和密码类型 Secret 输入框', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  assert.match(html, /id="dingtalk-enabled"/u)
  assert.match(html, /id="dingtalk-corp-id"/u)
  assert.match(html, /id="dingtalk-client-id"/u)
  assert.match(html, /id="dingtalk-client-secret"[^>]+type="password"/u)
  assert.match(html, /id="dingtalk-secret-status"/u)
  assert.match(html, /id="dingtalk-save"/u)
  assert.match(html, /id="dingtalk-clear-secret"/u)
  assert.match(html, /id="dingtalk-check"/u)
  assert.match(html, /id="dingtalk-status"/u)
})

test('钉钉配置区域应具有独立 Tab，确保配置入口清晰可发现', () => {
  const html = readFileSync('src/renderer/settings.html', 'utf8')
  assert.match(html, /id="settings-tab-dingtalk"[^>]+aria-controls="settings-panel-dingtalk"/u)
  assert.match(html, /id="settings-panel-dingtalk"[^>]+aria-labelledby="settings-tab-dingtalk"/u)
  const sectionStart = html.indexOf('id="translation-service-dingtalk"')
  const headingTag = html.slice(sectionStart).match(/<h2\b[^>]*>/u)?.[0]
  assert.ok(headingTag)
  assert.equal(readTextI18nKey(headingTag), 'settings.dingTalk.title')
})

test('设置页交互应使用独立接口、留空保留 Secret 并显式清除', () => {
  const source = readSettingsSource()
  assert.match(source, /window\.api\.setDingTalkConfig/u)
  assert.match(source, /clientSecret:\s*dingTalkClientSecret\.value/u)
  assert.match(source, /dingTalkClientSecret\.value\s*=\s*''/u)
  assert.match(source, /window\.api\.clearDingTalkSecret/u)
  assert.match(source, /window\.api\.checkDingTalk/u)
})

test('钉钉设置样式应覆盖密码框、自适应按钮和主题变量', () => {
  const css = readFileSync('src/renderer/src/settings.css', 'utf8')
  assert.match(css, /input\[type='password'\]/u)
  assert.match(css, /\.dingtalk-actions/u)
  assert.match(css, /var\(--status-success\)/u)
  assert.match(css, /@media\s*\(max-width:\s*480px\)/u)
})
