import { readPreloadSource } from '../../../../../helpers/preloadSource.ts'
import { readSettingsSource } from '../../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { tForTest } from '../../../../../helpers/i18n.ts'

const html = readFileSync('src/renderer/settings.html', 'utf8')
const ts = readSettingsSource()

/**
 * 获取指定元素的开始标签。
 * @param content HTML 或源码内容。
 * @param id 元素 ID。
 * @returns 匹配到的开始标签字符串。
 * @author zhenghq
 */
function getOpeningTag(content: string, id: string): string {
  const match = content.match(new RegExp(`<[^>]+id="${id}"[^>]*>`, 'u'))
  assert.ok(match, `缺少元素 #${id}`)
  return match[0]
}

test('AI Tab 应包含协议选择、Base URL、API Key、模型输入与操作按钮控件', () => {
  // Tab 按钮存在
  const tab = getOpeningTag(html, 'settings-tab-ai')
  assert.match(tab, /role="tab"/u)
  assert.match(tab, /aria-controls="settings-panel-ai"/u)

  // 面板存在
  const panel = getOpeningTag(html, 'settings-panel-ai')
  assert.match(panel, /role="tabpanel"/u)

  // 协议选择
  const protocol = getOpeningTag(html, 'ai-protocol')
  assert.match(protocol, /<select/u)
  assert.match(html, /<option value="ollama">/u)
  assert.match(html, new RegExp(`<option value="openai" data-i18n="settings\\.ai\\.protocolOpenai">${tForTest('en-US', 'settings.ai.protocolOpenai')}`, 'u'))
  assert.match(html, new RegExp(`<option value="claude-code" data-i18n="settings\\.ai\\.protocolClaude">${tForTest('en-US', 'settings.ai.protocolClaude')}`, 'u'))

  // Base URL 输入
  assert.ok(html.includes('id="ai-base-url"'))

  // API Key 输入（password 类型，不回显）
  const apiKeyInput = getOpeningTag(html, 'ai-api-key')
  assert.match(apiKeyInput, /type="password"/u)

  // 模型输入为可编辑组合框，配合自定义可滚动列表
  const modelInput = getOpeningTag(html, 'ai-model')
  assert.match(modelInput, /role="combobox"/u)
  assert.match(modelInput, /aria-controls="ai-model-options"/u)
  assert.ok(html.includes('id="ai-model-options"'))

  // 操作按钮
  assert.ok(html.includes('id="ai-save"'))
  assert.ok(html.includes('id="ai-refresh-models"'))
  assert.ok(html.includes('id="ai-check"'))
  assert.ok(html.includes('id="ai-clear-key"'))

  // 状态展示区域
  assert.ok(html.includes('id="ai-status"'))
  assert.ok(html.includes('id="ai-model-status"'))
  assert.ok(html.includes('id="ai-api-key-status"'))
})

/** 确认操作与对应设置相邻，且未操作时不显示占位状态。 @returns 无返回值。 @author zhenghq */
test('AI 操作按凭证、模型和提交分组，空状态区域保留实时播报能力', () => {
  const credentials = html.slice(html.indexOf('id="ai-api-key"'), html.indexOf('class="ai-models-title"'))
  const models = html.slice(html.indexOf('class="ai-models-title"'), html.indexOf('class="ai-actions"'))
  const actions = html.slice(html.indexOf('class="ai-actions"'), html.indexOf('id="settings-panel-ocr"'))
  assert.match(credentials, /id="ai-clear-key"/u)
  assert.match(models, /id="ai-refresh-models"/u)
  assert.match(models, /id="ai-model-status"[^>]+role="status"[^>]*><\/p>/u)
  assert.match(actions, /id="ai-check"[\s\S]*id="ai-save"/u)
  assert.match(actions, /id="ai-status"[^>]+role="status"[^>]*><\/p>/u)
  assert.doesNotMatch(actions, /id="ai-(refresh-models|clear-key|model-status)"/u)
  assert.doesNotMatch(models, /<label for="ai-model">/u, '添加区不再重复显示模型标识标签')
  assert.match(getOpeningTag(models, 'ai-model'), /aria-label="[^"]+"/u)
})

test('设置页 Renderer 逻辑应包含 AI Tab 类型与事件绑定', () => {
  // SettingsTabId 包含 'ai'
  assert.match(ts, /type SettingsTabId/u)
  assert.match(ts, /'ai'/u)

  // SETTINGS_TAB_IDS 包含 'ai'
  assert.match(ts, /SETTINGS_TAB_IDS/u)

  // renderSettings 中处理 AI 字段
  assert.match(ts, /aiEnabled/u)
  assert.match(ts, /aiProtocol/u)
  assert.match(ts, /aiBaseUrl/u)
  assert.match(ts, /aiModel/u)
  assert.match(ts, /aiApiKeyConfigured/u)

  // 保存、清除、模型列表、检测函数
  assert.match(ts, /saveAiConfig/u)
  assert.match(ts, /clearAiApiKey/u)
  assert.match(ts, /listAiModels/u)
  assert.match(ts, /checkAi/u)

  // 调用 preload API
  assert.match(ts, /window\.api\.setAiConfig/u)
  assert.match(ts, /window\.api\.clearAiApiKey/u)
  assert.match(ts, /window\.api\.listAiModels/u)
  assert.match(ts, /window\.api\.checkAi/u)

  // 事件监听器注册
  assert.match(ts, /aiSave\.addEventListener/u)
  assert.match(ts, /aiRefreshModels\.addEventListener/u)
  assert.match(ts, /aiCheck\.addEventListener/u)
  assert.match(ts, /aiClearKey\.addEventListener/u)
})

test('AI 配置保存后应自动加载模型列表', () => {
  assert.match(ts, /saveAiConfig[\s\S]*listAiModels/u)
})

test('AI Tab 应提供流式输出开关并随保存提交', () => {
  // 开关为复选框，且带双语 i18n 文案。
  const streamCheckbox = getOpeningTag(html, 'ai-stream')
  assert.match(streamCheckbox, /type="checkbox"/u)
  assert.ok(html.includes('data-i18n="settings.ai.stream"'))
  assert.ok(html.includes('data-i18n="settings.ai.streamLabel"'))

  // Renderer 逻辑读取设置并随保存提交。
  assert.match(ts, /aiStream\.checked = settings\.aiStreamEnabled/u)
  assert.match(ts, /stream: aiStream\.checked, models/u)
})

test('AI 配置保存应使用独立 IPC 且 API Key 留空保留原值', () => {
  assert.match(ts, /window\.api\.setAiConfig\(\{/u)
  assert.match(ts, /apiKey:\s*aiApiKey\.value/u)
  assert.match(ts, /aiApiKey\.value\s*=\s*''/u)
  assert.match(ts, /window\.api\.clearAiApiKey/u)
})

test('模型列表加载失败后应保留用户手动输入的模型名称', () => {
  const discovery = ts.slice(ts.indexOf('async function listAiModels('), ts.indexOf('async function checkAi('))
  assert.match(discovery, /renderAiModelListResult/u)
  assert.doesNotMatch(discovery, /aiModel\.value\s*=|aiModelsDraft\s*=/u)
})

test('AI 表单存在未保存草稿时，设置广播与语言刷新不得覆盖输入内容', () => {
  // 设置页会收到语言、主题、快捷键等无关设置广播。AI 输入一旦被标记为草稿，
  // renderSettings 必须只刷新状态提示，不得把 Base URL/Model 回滚到旧值或清空 Key。
  assert.match(ts, /let aiFormDirty\s*=\s*false/u)
  assert.match(ts, /if \(!aiFormDirty\)\s*\{[\s\S]*?aiBaseUrl\.value\s*=\s*settings\.aiBaseUrl[\s\S]*?aiApiKey\.value\s*=\s*''[\s\S]*?aiModelsDraft\s*=\s*settings\.aiTranslationModels\.map/u)
  assert.match(ts, /aiBaseUrl\.addEventListener\('input',\s*markAiFormDirty\)/u)
  assert.match(ts, /aiApiKey\.addEventListener\('input',\s*markAiFormDirty\)/u)
  assert.match(ts, /aiModel\.addEventListener\('input',[\s\S]*?markAiFormDirty/u)
})

test('AI 配置只有保存成功后才清除草稿并回显脱敏设置', () => {
  const persist = ts.slice(ts.indexOf('async function persistAiConfig('), ts.indexOf('async function saveAiConfig('))
  assert.match(
    persist,
    /const settings = await window\.api\.setAiConfig\(\{[\s\S]*?if \(includeModels\) aiFormDirty = false[\s\S]*?renderSettings\(settings\)/u
  )
  assert.match(
    persist,
    /catch \(error\)[\s\S]*?flash\(t\('settings\.ai\.saveFailed'/u
  )
})

test('AI 检测保存配置时不得清除尚未确认保存成功的草稿', () => {
  assert.match(
    ts,
    /async function checkAi\([\s\S]*?if \(!await persistAiConfig\(true\)\) return[\s\S]*?await window\.api\.checkAi\(\)/u
  )
})

test('AI 设置样式应使用 CSS 变量并支持自适应', () => {
  const css = readFileSync('src/renderer/src/settings.css', 'utf8')
  assert.match(css, /\.ai-actions/u)
  assert.match(css, /var\(--status-success\)/u)
  assert.match(css, /var\(--status-error\)/u)
  assert.match(css, /var\(--text-muted\)/u)
  assert.match(css, /\.ai-api-key-status\.configured/u)
  assert.match(css, /@media\s*\(max-width:\s*480px\)/u)
})

test('preload 应暴露 AI 配置保存、清除密钥、模型列表和检测接口', () => {
  const preload = readPreloadSource()
  assert.match(preload, /setAiConfig[\s\S]*ai:configure/u)
  assert.match(preload, /clearAiApiKey[\s\S]*ai:clear-key/u)
  assert.match(preload, /listAiModels[\s\S]*ai:list-models/u)
  assert.match(preload, /checkAi[\s\S]*ai:check/u)
})

test('刷新模型列表应先保存共享连接，保留未保存的模型草稿', () => {
  assert.match(ts, /async function refreshAiModels\([\s\S]*?if \(await persistAiConfig\(false\)\) await listAiModels\(\)/u)
})

test('模型下拉应使用自定义可滚动列表替代原生 datalist', () => {
  // 原生 datalist 弹层在 Chromium 中不响应滚轮，必须移除
  assert.ok(!html.includes('<datalist'), '不应再使用原生 datalist')
  assert.ok(!ts.includes('HTMLDataListElement'), 'Renderer 不应再引用 datalist 元素')

  // 组合框容器、展开按钮与 listbox 结构
  assert.ok(html.includes('class="model-combobox"'))
  const toggle = getOpeningTag(html, 'ai-model-toggle')
  assert.match(toggle, /type="button"/u)
  assert.match(toggle, /aria-expanded="false"/u)
  const options = getOpeningTag(html, 'ai-model-options')
  assert.match(options, /role="listbox"/u)
  assert.match(options, /hidden/u)
})

test('模型下拉列表样式应限制高度并允许纵向滚动', () => {
  const css = readFileSync('src/renderer/src/settings.css', 'utf8')
  assert.match(css, /\.model-combobox\s*\{[\s\S]*position:\s*relative/u)
  assert.match(css, /\.model-combobox-options\s*\{[\s\S]*max-height:/u)
  assert.match(css, /\.model-combobox-options\s*\{[\s\S]*overflow-y:\s*auto/u)
  assert.match(css, /\.model-combobox-options\s*\{[\s\S]*overscroll-behavior:\s*contain/u)
  assert.match(css, /\.model-combobox-options\s*\{[\s\S]*background:\s*var\(--/u)
})

test('模型下拉应支持点击选择、键盘导航与失焦收起', () => {
  assert.match(ts, /aiModelToggle\.addEventListener\('click'/u)
  assert.match(ts, /aiModel\.addEventListener\('keydown'/u)
  assert.match(ts, /ArrowDown/u)
  assert.match(ts, /ArrowUp/u)
  assert.match(ts, /Escape/u)
  assert.match(ts, /role',\s*'option'|role\s*=\s*'option'/u)
  assert.match(ts, /scrollIntoView/u)
  assert.match(ts, /document\.addEventListener\('pointerdown'/u)
})

test('模型下拉应根据可视空间自适应高度并在空间不足时向上展开', () => {
  // 下拉位于可滚动的 tab-panel 内，需按剩余空间限制高度，避免被裁剪
  assert.match(ts, /getBoundingClientRect/u)
  assert.match(ts, /maxHeight/u)
  assert.match(ts, /classList\.toggle\('above'/u)

  const css = readFileSync('src/renderer/src/settings.css', 'utf8')
  assert.match(css, /\.model-combobox-options\.above\s*\{[\s\S]*bottom:\s*calc\(100% \+ 4px\)/u)
})
