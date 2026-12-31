import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeSettings, SETTINGS_SCHEMA_VERSION, DEFAULT_SETTINGS } from '../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import { DEFAULT_AI_BASE_URL } from '../../../../../src/shared/types.ts'

/**
 * 构造一个省略 AI 字段的旧版设置，用于迁移测试。
 * @param schemaVersion 旧设置结构版本。
 * @returns 缺失 AI 字段的旧设置对象。
 * @author zhenghq
 */
function legacyWithoutAi(schemaVersion: number): Record<string, unknown> {
  return {
    schemaVersion,
    targetLang: 'EN',
    sourceLang: 'ZH',
    hotkey: 'Alt+T',
    autoHideMs: 1000,
    deepLxUrl: '',
    triggerMode: 'button',
    proxyMode: 'system',
    proxyRules: '',
    proxyBypassRules: '<local>;localhost',
    dingTalkEnabled: false,
    dingTalkCorpId: '',
    dingTalkClientId: '',
    dingTalkSecretConfigured: false,
    microsoftEnabled: false,
    preferredTranslationProvider: 'auto'
  }
}

test('schema 8 及更早版本应升级到当前版本并补齐 AI 默认值', () => {
  for (const version of [1, 4, 7, 8]) {
    const settings = normalizeSettings(legacyWithoutAi(version) as never)
    assert.equal(settings.schemaVersion, SETTINGS_SCHEMA_VERSION, `schema ${version} 应升级到当前版本`)
    assert.equal(settings.aiEnabled, false)
    assert.equal(settings.aiProtocol, 'ollama')
    assert.equal(settings.aiBaseUrl, DEFAULT_AI_BASE_URL)
    assert.equal(settings.aiModel, '')
    assert.equal(settings.aiApiKeyConfigured, false)
  }
})

test('默认设置应包含关闭的 AI 通道和本地 Ollama 地址', () => {
  assert.equal(SETTINGS_SCHEMA_VERSION, 30)
  assert.equal(DEFAULT_SETTINGS.aiEnabled, false)
  assert.equal(DEFAULT_SETTINGS.aiProtocol, 'ollama')
  assert.equal(DEFAULT_SETTINGS.aiBaseUrl, DEFAULT_AI_BASE_URL)
  assert.equal(DEFAULT_SETTINGS.aiModel, '')
  assert.equal(DEFAULT_SETTINGS.aiApiKeyConfigured, false)
  assert.equal(DEFAULT_SETTINGS.speechProvider, 'system')
})

test('默认设置应使用天空蓝和跟随系统主题', () => {
  assert.equal(DEFAULT_SETTINGS.themePreset, 'sky')
  assert.equal(DEFAULT_SETTINGS.themeMode, 'system')
})

test('主题设置应保留合法值并将非法值回退到默认值', () => {
  assert.equal(normalizeSettings({ themePreset: 'sakura', themeMode: 'dark' } as never).themePreset, 'sakura')
  assert.equal(normalizeSettings({ themePreset: 'unknown', themeMode: 'invalid' } as never).themePreset, 'sky')
  assert.equal(normalizeSettings({ themePreset: 'unknown', themeMode: 'invalid' } as never).themeMode, 'system')
})

test('旧设置迁移时应补齐主题字段且保留业务设置', () => {
  const settings = normalizeSettings({
    schemaVersion: 1,
    sourceLang: 'EN',
    targetLang: 'ZH',
    triggerMode: 'hotkey'
  } as never)
  assert.equal(settings.themePreset, 'sky')
  assert.equal(settings.themeMode, 'system')
  assert.equal(settings.sourceLang, 'EN')
  assert.equal(settings.targetLang, 'auto')
  assert.equal(settings.triggerMode, 'button')
})

test('语音引擎默认使用系统内置语音', () => {
  assert.equal(normalizeSettings({ schemaVersion: 10 } as never).speechProvider, 'system')
})

test('旧设置缺少语音引擎字段时应迁移为系统内置语音', () => {
  const settings = normalizeSettings(legacyWithoutAi(10) as never)
  assert.equal(settings.speechProvider, 'system')
  assert.equal(settings.schemaVersion, SETTINGS_SCHEMA_VERSION)
})

test('Edge 语音引擎设置应保留，非法值应回退系统内置语音', () => {
  assert.equal(normalizeSettings({ schemaVersion: 10, speechProvider: 'edge' } as never).speechProvider, 'edge')
  assert.equal(normalizeSettings({ schemaVersion: 10, speechProvider: 'invalid' } as never).speechProvider, 'system')
})

test('未知协议应回退为默认协议且不写入规范化设置', () => {
  const settings = normalizeSettings({
    schemaVersion: 9,
    aiProtocol: 'unknown-provider' as 'ollama',
    aiBaseUrl: 'http://localhost:11434',
    aiModel: 'llama'
  } as never)
  assert.equal(settings.aiProtocol, 'ollama')
})

test('空白字符串 Base URL 与模型应规范化为空或默认值', () => {
  const settings = normalizeSettings({
    schemaVersion: 9,
    aiProtocol: 'openai',
    aiBaseUrl: '   ',
    aiModel: '   '
  } as never)
  assert.equal(settings.aiProtocol, 'openai')
  assert.equal(settings.aiBaseUrl, '')
  assert.equal(settings.aiModel, '')
})

test('非法 Base URL 在允许范围内应保留为字符串，不做网络校验', () => {
  const settings = normalizeSettings({
    schemaVersion: 9,
    aiProtocol: 'openai',
    aiBaseUrl: 'not-a-url',
    aiModel: 'gpt-4o'
  } as never)
  assert.equal(settings.aiBaseUrl, 'not-a-url')
  assert.equal(settings.aiModel, 'gpt-4o')
})

test('合法 AI 配置应原样保留并规范化空白', () => {
  const settings = normalizeSettings({
    schemaVersion: 9,
    aiEnabled: true,
    aiProtocol: 'claude-code',
    aiBaseUrl: '  https://api.example.com/  ',
    aiModel: '  claude-3  '
  } as never)
  assert.equal(settings.aiEnabled, true)
  assert.equal(settings.aiProtocol, 'claude-code')
  assert.equal(settings.aiBaseUrl, 'https://api.example.com')
  assert.equal(settings.aiModel, 'claude-3')
})

test('aiApiKeyConfigured 仅接受布尔值且不存储明文 Key', () => {
  const settings = normalizeSettings({
    schemaVersion: 9,
    aiApiKeyConfigured: true,
    aiApiKey: 'should-not-persist'
  } as never)
  assert.equal(settings.aiApiKeyConfigured, true)
  assert.equal('aiApiKey' in settings, false)
})

test('ai 应作为合法翻译 Provider 偏好被接受', () => {
  const settings = normalizeSettings({
    schemaVersion: 9,
    preferredTranslationProvider: 'ai'
  } as never)
  assert.equal(settings.preferredTranslationProvider, 'ai')
})

/** 验证旧单模型、旧首选和默认顺序迁移后保持稳定。 @author zhenghq */
test('旧单模型迁移为稳定实例，并补齐默认顺序', () => {
  const legacy = normalizeSettings({ schemaVersion: 29, aiModel: '  gpt-4o  ', preferredTranslationProvider: 'ai' })
  assert.deepEqual(legacy.aiTranslationModels, [{ id: 'legacy-gpt-4o', name: 'gpt-4o', model: 'gpt-4o' }])
  assert.equal(legacy.aiModel, 'gpt-4o')
  assert.equal(legacy.preferredTranslationProvider, 'ai:legacy-gpt-4o')
  assert.equal(legacy.translationChannelOrder[0], 'ai:legacy-gpt-4o')
  assert.deepEqual(normalizeSettings(legacy), legacy)
})

/** 验证显式删空后兼容字段与已删除通道一并清理，凭证标记不变。 @author zhenghq */
test('显式空模型列表清空旧模型字段且不复活旧模型', () => {
  const previous = normalizeSettings({ aiModel: 'gpt-4o', aiApiKeyConfigured: true })
  const deleted = normalizeSettings({ ...previous, aiTranslationModels: [] })
  assert.deepEqual(deleted.aiTranslationModels, [])
  assert.equal(deleted.aiModel, '')
  assert.ok(!deleted.translationChannelOrder.includes('ai:legacy-gpt-4o'))
  assert.ok(deleted.translationChannelOrder.includes('ai'))
  assert.equal(deleted.aiApiKeyConfigured, true)
  assert.deepEqual(normalizeSettings(deleted), deleted)
})

/** 验证模型去重后旧首选与兼容字段均指向首个有效模型。 @author zhenghq */
test('重复实例 ID 去重且旧 ai 首选映射首模型', () => {
  const settings = normalizeSettings({ schemaVersion: 30, aiModel: 'gpt-4o', preferredTranslationProvider: 'ai', aiTranslationModels: [
    { id: 'invalid', name: '无效', model: ' ' },
    { id: 'same', name: 'A', model: ' m1 ' },
    { id: 'same', name: 'B', model: 'm2' }
  ] })
  assert.equal(settings.aiTranslationModels.length, 1)
  assert.equal(settings.aiModel, 'm1')
  assert.equal(settings.preferredTranslationProvider, 'ai:same')
})

test('模型名与实例 ID 使用独立去重空间', () => {
  const settings = normalizeSettings({ aiTranslationModels: [
    { id: 'one', name: 'A', model: 'id:one' },
    { id: 'two', name: 'B', model: 'm2' }
  ] } as never)
  assert.equal(settings.aiTranslationModels.length, 2)
})

test('schema 低于 18 的历史 bilingual 应迁移为原位译文模式', () => {
  const settings = normalizeSettings({ schemaVersion: 17, webTranslationDefaultMode: 'bilingual' } as never)
  assert.equal(settings.webTranslationDefaultMode, 'target')
})

test('schema 18 及以上保存的 bilingual 对照模式应原样保留', () => {
  const settings = normalizeSettings({ schemaVersion: 18, webTranslationDefaultMode: 'bilingual' } as never)
  assert.equal(settings.webTranslationDefaultMode, 'bilingual')
})

test('未知网页默认显示模式应回退为原位译文模式', () => {
  const settings = normalizeSettings({ schemaVersion: 18, webTranslationDefaultMode: 'unknown' } as never)
  assert.equal(settings.webTranslationDefaultMode, 'target')
})
