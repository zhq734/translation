import assert from 'node:assert/strict'
import test from 'node:test'
import { normalizeSettings } from '../../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import { getTranslationChannels, normalizeTranslationChannelOrder } from '../../../../../../src/shared/contexts/translation/domain/translationProviders.ts'
import { isTranslationChannelAvailable } from '../../../../../../src/shared/contexts/translation/domain/translationProviders.ts'

test('通道排序过滤未知与重复 ID 并补齐全部通道', () => {
  const settings = normalizeSettings({ aiTranslationModels: [{ id: 'one', name: 'A', model: 'm1' }, { id: 'two', name: 'B', model: 'm2' }] } as never)
  const order = normalizeTranslationChannelOrder(['microsoft', 'ai:two', 'unknown', 'microsoft'], settings)
  assert.equal(order[0], 'microsoft')
  assert.equal(order[1], 'ai:two')
  assert.equal(new Set(order).size, order.length)
  assert.equal(order.includes('ai:one'), true)
  assert.equal(getTranslationChannels({ ...settings, translationChannelOrder: order })[0].id, 'microsoft')
})

/** 验证普通设置排序补丁合并后，待持久化字段和通道展示顺序一致。 @author zhenghq */
test('直接 setSettings 的排序补丁应清除无效项并补齐有效通道', () => {
  const previous = normalizeSettings({
    aiEnabled: false,
    microsoftEnabled: false,
    aiTranslationModels: [{ id: 'one', name: 'A', model: 'm1' }, { id: 'two', name: 'B', model: 'm2' }]
  })
  // 普通 setSettings 不经 AI 配置服务，直接进入 saveSettings 的设置合并与规范化路径。
  const saved = normalizeSettings({
    ...previous,
    translationChannelOrder: ['microsoft', 'ai:two', 'unknown', 'microsoft', 'ai:removed', 'ai', 'google']
  })
  assert.deepEqual(saved.translationChannelOrder, [
    'microsoft', 'ai:two', 'google', 'ai:one', 'bili-index', 'dingtalk',
    'deeplx-self', 'deeplx-public', 'mymemory'
  ])
  assert.deepEqual(getTranslationChannels(saved).map(({ id }) => id), saved.translationChannelOrder)
  assert.equal(saved.aiModel, 'm1', '通道用户排序不改变兼容字段指向的首模型')
  assert.deepEqual(normalizeSettings(saved), saved)
})

/** 验证仅变更模型数组时，旧通道被删除且其余通道相对顺序不变。 @author zhenghq */
test('删除首模型后清理继承的排序项并更新兼容模型', () => {
  const previous = normalizeSettings({
    aiTranslationModels: [{ id: 'one', name: 'A', model: 'm1' }, { id: 'two', name: 'B', model: 'm2' }],
    preferredTranslationProvider: 'ai:one',
    translationChannelOrder: ['ai:one', 'microsoft', 'ai:two']
  })
  const saved = normalizeSettings({ ...previous, aiTranslationModels: [previous.aiTranslationModels[1]] })
  assert.deepEqual(saved.translationChannelOrder, [
    'microsoft', 'ai:two', 'bili-index', 'dingtalk', 'deeplx-self', 'deeplx-public', 'google', 'mymemory'
  ])
  assert.equal(saved.aiModel, 'm2')
  assert.equal(saved.preferredTranslationProvider, 'auto')
})

test('显式删除全部模型后 AI 占位通道不可用且无重复实例通道', () => {
  const deleted = normalizeSettings({ aiEnabled: true, aiModel: 'gpt-4o', aiTranslationModels: [] } as never)
  assert.equal(isTranslationChannelAvailable('ai', deleted), false)
  const duplicate = normalizeSettings({ aiTranslationModels: [
    { id: 'same', name: 'A', model: 'm1' }, { id: 'same', name: 'B', model: 'm2' }
  ] } as never)
  assert.equal(new Set(normalizeTranslationChannelOrder([], duplicate)).size, normalizeTranslationChannelOrder([], duplicate).length)
})
