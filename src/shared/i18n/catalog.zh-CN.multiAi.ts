import { defineCatalog } from './catalog.ts'

/** 多模型管理及通道排序的简体中文词条；沿用已有控件的键，更新不再适用的固定顺序描述。 @author zhenghq */
export const multiAiZhCN = defineCatalog({
  'settings.ai.enabledLabel': '使用已配置的 AI 模型通道',
  'settings.ai.model': '模型标识',
  'settings.ai.check': '保存并测试首个模型',
  'settings.multiAi.title': 'AI 模型通道',
  'settings.multiAi.hint': '所有模型共享上方的协议、服务地址和 API Key。模型变更在保存 AI 设置后生效；刷新模型列表只保存共享连接设置。',
  'settings.multiAi.empty': '尚未配置模型。',
  'settings.multiAi.displayName': '显示名称',
  'settings.multiAi.add': '添加模型',
  'settings.multiAi.remove': '移除模型',
  'settings.multiAi.duplicate': '该模型已在列表中，请使用不同的模型标识。',
  'settings.multiAi.missingModel': '保存前请填写每一行的模型标识。',
  'settings.channels.title': '划词翻译优先级',
  'settings.channels.hint': '自动模式从上到下尝试，跳过不可用通道。',
  'settings.channelOrder.reorderHint': '拖动手柄或点击箭头排序，调整后自动保存。',
  'settings.channelOrder.aiModel': 'AI 翻译（{{name}}）',
  'settings.channelOrder.unavailable': '不可用',
  'settings.channelOrder.up': '上移 {{channel}}',
  'settings.channelOrder.down': '下移 {{channel}}',
  'settings.channelOrder.drag': '拖动调整 {{channel}} 的顺序',
  'settings.biliIndex.hint': 'B 站的 Index-Translate 在线翻译通道默认启用，无需 API Key。',
  'settings.biliIndex.enabledLabel': '使用 Bilibili 翻译',
  'settings.dingTalk.enabledLabel': '使用钉钉翻译',
  'settings.microsoft.enabledLabel': '使用微软翻译',
  'settings.channelOrder.serviceNotes': '了解其他翻译通道',
  'settings.channels.biliIndexDesc': '免费，默认启用',
  'settings.channels.dingTalkDesc': '需要企业凭证',
  'settings.channels.microsoftDesc': '无需订阅'
})
