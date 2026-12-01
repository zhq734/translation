import { defineCatalog } from './catalog.ts'

/** 多模型管理及通道排序的英文词条；沿用已有控件的键，更新不再适用的固定顺序描述。 @author zhenghq */
export const multiAiEnUS = defineCatalog({
  'settings.ai.enabledLabel': 'Use the configured AI model channels',
  'settings.ai.model': 'Model identifier',
  'settings.ai.check': 'Save and test first model',
  'settings.multiAi.title': 'AI model channels',
  'settings.multiAi.hint': 'All models share the protocol, Base URL, and API key above. Save AI settings to apply model changes. Refreshing the model list saves only the shared connection settings.',
  'settings.multiAi.empty': 'No models configured.',
  'settings.multiAi.displayName': 'Display name',
  'settings.multiAi.add': 'Add model',
  'settings.multiAi.remove': 'Remove model',
  'settings.multiAi.duplicate': 'This model is already in the list. Use a different model identifier.',
  'settings.multiAi.missingModel': 'Enter a model identifier for each row before saving.',
  'settings.channels.title': 'Selection translation priority',
  'settings.channels.hint': 'Automatic mode tries channels from top to bottom, skipping unavailable ones.',
  'settings.channelOrder.reorderHint': 'Drag the handles or use the arrows to reorder. Changes are saved automatically.',
  'settings.channelOrder.aiModel': 'AI Translation ({{name}})',
  'settings.channelOrder.unavailable': 'Unavailable',
  'settings.channelOrder.up': 'Move {{channel}} up',
  'settings.channelOrder.down': 'Move {{channel}} down',
  'settings.channelOrder.drag': 'Drag to reorder {{channel}}',
  'settings.biliIndex.hint': "Bilibili's online Index-Translate channel is enabled by default and needs no API key.",
  'settings.biliIndex.enabledLabel': 'Use Bilibili translation',
  'settings.dingTalk.enabledLabel': 'Use DingTalk translation',
  'settings.microsoft.enabledLabel': 'Use Microsoft Translator',
  'settings.channelOrder.serviceNotes': 'About the other translation channels',
  'settings.channels.biliIndexDesc': 'free and enabled by default',
  'settings.channels.dingTalkDesc': 'requires enterprise credentials',
  'settings.channels.microsoftDesc': 'no subscription required'
})
