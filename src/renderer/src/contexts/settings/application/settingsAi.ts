/**
 * 设置页AI 翻译配置职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { AiCheckStatus, AiModelListResult, AiProtocol, AiTranslationModel, Settings } from '../../../../../shared/types'
import { normalizeAiTranslationModels } from '../../../../../shared/contexts/settings/domain/settingsDefaults'
import { aiApiKey, aiApiKeyStatus, aiBaseUrl, aiClearKey, aiEnabled, aiFields, aiModel, aiModelAdd, aiModelColumns, aiModelOptions, aiModelStatus, aiModelToggle, aiModelsEmpty, aiModelsHint, aiModelsList, aiModelsTitle, aiProtocol, aiStatus, aiStream } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'
import { flash, renderSettings } from './settingsLifecycle'

/**
 * AI 配置表单是否存在尚未保存成功的用户输入。
 *
 * 设置页会因语言、主题或其它配置广播触发整体重绘。若在用户输入期间无条件回填
 * 主进程旧值，连接信息和模型列表会被还原、API Key 会被清空。
 * @author zhenghq
 */
let aiFormDirty = false

let aiBusy = false

let aiModelsDraft: AiTranslationModel[] = []

/**
 * 把 AI 配置表单标记为未保存草稿，阻止后续设置广播覆盖当前输入。
 * @returns 无返回值。
 * @author zhenghq
 */
function markAiFormDirty(): void {
  aiFormDirty = true
}

/**
 * 切换 AI 表单忙碌状态，防止请求期间产生新草稿或重复提交。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setAiBusy(busy: boolean): void {
  aiBusy = busy
  aiFields.disabled = busy
  if (busy) closeAiModelOptions()
}

/**
 * 仅在没有草稿时回填 AI 配置；密钥状态总是反映已保存设置。
 * @param settings 主进程公开设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiSettings(settings: Settings): void {
  if (!aiFormDirty) {
    aiEnabled.checked = settings.aiEnabled
    aiStream.checked = settings.aiStreamEnabled
    aiProtocol.value = settings.aiProtocol
    aiBaseUrl.value = settings.aiBaseUrl
    aiModel.value = ''
    aiApiKey.value = ''
    aiModelsDraft = settings.aiTranslationModels.map((model) => ({ ...model }))
    renderAiModels()
  }
  aiFields.setAttribute('aria-label', t('settings.ai.title'))
  aiModelsTitle.textContent = t('settings.multiAi.title')
  aiModelsHint.textContent = t('settings.multiAi.hint')
  aiModelsEmpty.textContent = t('settings.multiAi.empty')
  aiModelsList.setAttribute('aria-label', aiModelsTitle.textContent)
  aiModelAdd.textContent = t('settings.multiAi.add')
  aiFields.disabled = aiBusy
  aiApiKeyStatus.textContent = settings.aiApiKeyConfigured
    ? t('settings.ai.apiKeyConfigured')
    : t('settings.ai.apiKeyMissing')
  aiApiKeyStatus.className = settings.aiApiKeyConfigured
    ? 'ai-api-key-status configured'
    : 'ai-api-key-status'
  aiClearKey.disabled = !settings.aiApiKeyConfigured
  aiClearKey.hidden = !settings.aiApiKeyConfigured
  if (isAiModelOpen()) renderAiModelOptions()
}

/**
 * 渲染共享表头和模型草稿行。编辑字段仅更新数据，不重建正在输入的节点，也不修改稳定 ID。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiModels(): void {
  aiModelsEmpty.hidden = aiModelsDraft.length > 0
  aiModelColumns.hidden = aiModelsDraft.length === 0
  aiModelsList.replaceChildren(...aiModelsDraft.map((model, index) => {
    const row = document.createElement('li')
    row.className = 'model-settings-row'
    for (const [field, key] of [['name', 'settings.multiAi.displayName'], ['model', 'settings.ai.model']] as const) {
      const label = document.createElement('label')
      const caption = document.createElement('span')
      caption.className = 'ai-model-caption'
      caption.dataset.i18n = key
      caption.textContent = t(key)
      const input = document.createElement('input')
      input.type = 'text'
      input.value = model[field]
      input.autocomplete = 'off'
      input.addEventListener('input', () => {
        model[field] = input.value
        markAiFormDirty()
      })
      label.append(caption, input)
      row.append(label)
    }
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.className = 'ai-model-remove'
    remove.dataset.i18nAttr = 'aria-label:settings.multiAi.remove;title:settings.multiAi.remove'
    remove.setAttribute('aria-label', t('settings.multiAi.remove'))
    remove.title = t('settings.multiAi.remove')
    remove.textContent = '×'
    remove.addEventListener('click', () => {
      aiModelsDraft = aiModelsDraft.filter((entry) => entry.id !== model.id)
      markAiFormDirty()
      renderAiModels()
      const next = aiModelsList.children[Math.min(index, aiModelsDraft.length - 1)]
      const focusTarget = next?.lastElementChild as HTMLButtonElement | undefined
      if (focusTarget) focusTarget.focus()
      else aiModelAdd.focus()
    })
    row.append(remove)
    return row
  }))
}

/**
 * 将手输或发现的模型加入草稿，为新行分配与名称无关的稳定 ID。
 * @param value 模型标识原始值。
 * @returns 添加成功返回 true；为空或重复返回 false。
 * @author zhenghq
 */
function addAiModel(value: string): boolean {
  const model = value.trim()
  if (!model) return false
  if (aiModelsDraft.some((entry) => entry.model.trim().toLocaleLowerCase() === model.toLocaleLowerCase())) {
    flash(t('settings.multiAi.duplicate'), 'warning')
    return false
  }
  aiModelsDraft.push({ id: crypto.randomUUID(), name: model, model })
  aiModel.value = ''
  markAiFormDirty()
  renderAiModels()
  closeAiModelOptions()
  return true
}

// 模型组合框状态：候选模型全量列表、当前展示列表与键盘高亮下标
let aiModelCandidates: string[] = []

let aiModelVisibleOptions: string[] = []

let aiModelActiveIndex = -1

/**
 * 更新模型组合框的候选列表，并同步已展开的下拉内容。
 * @param models 主进程返回的可用模型名称列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function setAiModelCandidates(models: string[]): void {
  aiModelCandidates = models
  if (!aiModelOptions.hidden) renderAiModelOptions()
}

/**
 * 判断模型下拉是否处于展开状态。
 * @returns 展开返回 true，收起返回 false。
 * @author zhenghq
 */
function isAiModelOpen(): boolean {
  return !aiModelOptions.hidden
}

/**
 * 按当前输入值过滤尚未添加的候选模型，并渲染可滚动下拉选项。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiModelOptions(): void {
  const keyword = aiModel.value.trim().toLowerCase()
  const added = new Set(aiModelsDraft.map(({ model }) => model.trim().toLocaleLowerCase()))
  aiModelVisibleOptions = aiModelCandidates.filter((model) =>
    !added.has(model.trim().toLocaleLowerCase()) && model.toLowerCase().includes(keyword))

  aiModelOptions.replaceChildren()
  if (aiModelVisibleOptions.length === 0) {
    const empty = document.createElement('li')
    empty.className = 'model-combobox-empty'
    empty.textContent = aiModelCandidates.length === 0
      ? t('settings.ai.modelsEmpty')
      : t('settings.ai.modelsNoMatch')
    aiModelOptions.append(empty)
    setAiModelActiveIndex(-1)
    return
  }

  const currentModel = aiModel.value.trim()
  aiModelVisibleOptions.forEach((model, index) => {
    const option = document.createElement('li')
    option.className = 'model-combobox-option'
    option.id = `ai-model-option-${index}`
    option.setAttribute('role', 'option')
    option.setAttribute('aria-selected', model === currentModel ? 'true' : 'false')
    option.textContent = model
    // 鼠标选择保留输入焦点；触屏仍可滚动列表，不在按下瞬间提交。
    option.addEventListener('mousedown', (event) => event.preventDefault())
    option.addEventListener('click', () => commitAiModelOption(index))
    aiModelOptions.append(option)
  })

  const selectedIndex = aiModelVisibleOptions.indexOf(currentModel)
  setAiModelActiveIndex(selectedIndex)
}

/**
 * 设置键盘高亮项，并滚动到可见区域。
 * @param index 高亮项在当前展示列表中的下标，-1 表示不高亮。
 * @returns 无返回值。
 * @author zhenghq
 */
function setAiModelActiveIndex(index: number): void {
  aiModelActiveIndex = index
  const options = Array.from(aiModelOptions.querySelectorAll<HTMLLIElement>('.model-combobox-option'))
  options.forEach((option, optionIndex) => {
    option.classList.toggle('active', optionIndex === index)
  })
  if (index < 0 || index >= options.length) {
    aiModel.removeAttribute('aria-activedescendant')
    return
  }
  aiModel.setAttribute('aria-activedescendant', options[index].id)
  options[index].scrollIntoView({ block: 'nearest' })
}

/**
 * 根据输入框在可视区域内的位置调整下拉方向与最大高度。
 * 下方剩余空间不足时向上展开，保证列表始终可见且可滚动。
 * @returns 无返回值。
 * @author zhenghq
 */
function updateAiModelOptionsPlacement(): void {
  const anchor = aiModel.getBoundingClientRect()
  const spaceBelow = window.innerHeight - anchor.bottom - 12
  const spaceAbove = anchor.top - 12
  const openAbove = spaceBelow < 140 && spaceAbove > spaceBelow
  aiModelOptions.classList.toggle('above', openAbove)
  const available = Math.max(96, Math.floor(openAbove ? spaceAbove : spaceBelow))
  aiModelOptions.style.maxHeight = `${Math.min(220, available)}px`
}

/**
 * 展开模型下拉列表。
 * @returns 无返回值。
 * @author zhenghq
 */
function openAiModelOptions(): void {
  renderAiModelOptions()
  aiModelOptions.hidden = false
  updateAiModelOptionsPlacement()
  aiModel.setAttribute('aria-expanded', 'true')
  aiModelToggle.setAttribute('aria-expanded', 'true')
}

/**
 * 收起模型下拉列表并清理高亮状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function closeAiModelOptions(): void {
  aiModelOptions.hidden = true
  aiModel.setAttribute('aria-expanded', 'false')
  aiModelToggle.setAttribute('aria-expanded', 'false')
  aiModel.removeAttribute('aria-activedescendant')
  aiModelActiveIndex = -1
}

/**
 * 将选中的候选模型加入草稿列表。
 * @param index 候选模型在当前展示列表中的下标。
 * @returns 无返回值。
 * @author zhenghq
 */
function commitAiModelOption(index: number): void {
  const model = aiModelVisibleOptions[index]
  if (!model) return
  if (addAiModel(model)) {
    aiModel.focus()
    closeAiModelOptions()
  }
}

/**
 * 处理模型输入框的键盘导航：上下移动高亮、回车确认、Esc 收起。
 * @param event 键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleAiModelKeydown(event: KeyboardEvent): void {
  if (event.isComposing) return
  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
    event.preventDefault()
    if (!isAiModelOpen()) {
      openAiModelOptions()
      if (aiModelVisibleOptions.length > 0 && aiModelActiveIndex < 0) {
        setAiModelActiveIndex(event.key === 'ArrowDown' ? 0 : aiModelVisibleOptions.length - 1)
      }
      return
    }
    if (aiModelVisibleOptions.length === 0) return
    const step = event.key === 'ArrowDown' ? 1 : -1
    const total = aiModelVisibleOptions.length
    const nextIndex = aiModelActiveIndex < 0
      ? (step === 1 ? 0 : total - 1)
      : (aiModelActiveIndex + step + total) % total
    setAiModelActiveIndex(nextIndex)
    return
  }
  if (event.key === 'Enter') {
    event.preventDefault()
    if (isAiModelOpen() && aiModelActiveIndex >= 0) commitAiModelOption(aiModelActiveIndex)
    else addAiModel(aiModel.value)
    return
  }
  if (event.key === 'Escape' && isAiModelOpen()) {
    event.preventDefault()
    closeAiModelOptions()
  }
}

/**
 * 切换模型下拉的展开与收起状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function toggleAiModelOptions(): void {
  if (isAiModelOpen()) {
    closeAiModelOptions()
    return
  }
  openAiModelOptions()
  aiModel.focus()
}

/**
 * 将 AI 检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiStatus(status: AiCheckStatus): void {
  aiStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  aiStatus.className = status.ok
    ? 'status ai-status online'
    : 'status ai-status offline'
  aiStatus.dataset.code = status.code
}

/**
 * 将模型列表加载结果展示为结构化状态提示。
 * @param result 主进程返回的模型列表结果。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderAiModelListResult(result: AiModelListResult): void {
  setAiModelCandidates(result.models)
  if (result.state === 'success') {
    aiModelStatus.textContent = result.models.length > 0
      ? t('settings.ai.modelsLoaded', { count: result.models.length })
      : t('settings.ai.modelsEmpty')
    aiModelStatus.className = 'status ai-model-status online'
  } else if (result.state === 'unsupported') {
    aiModelStatus.textContent = result.message || t('settings.ai.modelsUnsupported')
    aiModelStatus.className = 'status ai-model-status'
  } else {
    aiModelStatus.textContent = result.message || t('settings.ai.modelsLoadFailed')
    aiModelStatus.className = 'status ai-model-status offline'
  }
  aiModelStatus.dataset.state = result.state
}

/**
 * 按操作需要保存共享连接，或一并保存模型草稿；只有写入成功才清除已提交的输入。
 * @param includeModels 是否同时提交模型列表和 AI 通道选项。
 * @returns 写入成功返回 true；校验或保存失败返回 false。
 * @author zhenghq
 */
async function persistAiConfig(includeModels: boolean): Promise<boolean> {
  const pending = includeModels ? aiModel.value.trim() : ''
  // 未点击添加的手输项只进入提交快照，写入失败时保留原输入和模型列表。
  const draft = pending ? [...aiModelsDraft, { id: crypto.randomUUID(), name: pending, model: pending }] : aiModelsDraft
  const models = includeModels ? normalizeAiTranslationModels(draft) : undefined
  if (models && models.length !== draft.length) {
    const missing = draft.some(({ model }) => !model.trim())
    flash(t(missing ? 'settings.multiAi.missingModel' : 'settings.multiAi.duplicate'), 'warning')
    return false
  }
  try {
    const settings = await window.api.setAiConfig({
      protocol: aiProtocol.value as AiProtocol,
      baseUrl: aiBaseUrl.value.trim(),
      apiKey: aiApiKey.value,
      ...(models ? { enabled: aiEnabled.checked, stream: aiStream.checked, models } : {})
    })
    if (includeModels) aiFormDirty = false
    aiApiKey.value = ''
    renderSettings(settings)
    return true
  } catch (error) {
    flash(t('settings.ai.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
    return false
  }
}

/**
 * 保存 AI 表单和模型草稿，确认成功后更新发现列表。
 * @returns 保存及发现完成后的 Promise。
 * @author zhenghq
 */
async function saveAiConfig(): Promise<void> {
  if (aiBusy) return
  setAiBusy(true)
  try {
    if (!await persistAiConfig(true)) return
    flash(t('settings.ai.saved'))
    await listAiModels()
  } finally {
    setAiBusy(false)
  }
}

/**
 * 确认后显式清除主进程安全保存的 AI API Key。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearAiApiKey(): Promise<void> {
  if (aiBusy || !window.confirm(t('settings.ai.clearConfirm'))) return

  setAiBusy(true)
  try {
    const settings = await window.api.clearAiApiKey()
    renderSettings(settings)
    aiStatus.textContent = t('settings.ai.clearedHint')
    aiStatus.className = 'status ai-status'
    delete aiStatus.dataset.code
    flash(t('settings.ai.clearedFlash'))
  } catch (error) {
    flash(t('settings.ai.clearFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setAiBusy(false)
  }
}

/**
 * 刷新模型列表前保存共享连接，避免把尚未确认的模型草稿一并保存。
 * @returns 刷新完成后的 Promise。
 * @author zhenghq
 */
async function refreshAiModels(): Promise<void> {
  if (aiBusy) return
  setAiBusy(true)
  try {
    if (await persistAiConfig(false)) await listAiModels()
  } finally {
    setAiBusy(false)
  }
}

/**
 * 根据当前 AI 配置加载可用模型列表。
 * @returns 加载完成后的 Promise。
 * @author zhenghq
 */
async function listAiModels(): Promise<void> {
  aiModelStatus.textContent = t('settings.ai.modelsLoading')
  aiModelStatus.className = 'status ai-model-status'
  delete aiModelStatus.dataset.state
  try {
    renderAiModelListResult(await window.api.listAiModels())
  } catch (error) {
    renderAiModelListResult({
      state: 'error',
      models: [],
      message: (error as Error).message || t('settings.ai.modelsLoadFailedManual')
    })
  }
}

/**
 * 确认当前 AI 配置和模型已保存，再检测首个模型，避免把旧配置的检测误报成成功。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkAi(): Promise<void> {
  if (aiBusy) return
  setAiBusy(true)
  try {
    aiStatus.textContent = ''
    aiStatus.className = 'status ai-status'
    delete aiStatus.dataset.code
    if (!await persistAiConfig(true)) return
    aiStatus.textContent = t('settings.ai.checking')
    renderAiStatus(await window.api.checkAi())
  } catch (error) {
    renderAiStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.ai.checkFailed')
    })
  } finally {
    setAiBusy(false)
  }
}

export { aiFormDirty, aiBusy, aiModelsDraft, markAiFormDirty, setAiBusy, renderAiSettings, renderAiModels, addAiModel, aiModelCandidates, aiModelVisibleOptions, aiModelActiveIndex, setAiModelCandidates, isAiModelOpen, renderAiModelOptions, setAiModelActiveIndex, updateAiModelOptionsPlacement, openAiModelOptions, closeAiModelOptions, commitAiModelOption, handleAiModelKeydown, toggleAiModelOptions, renderAiStatus, renderAiModelListResult, persistAiConfig, saveAiConfig, clearAiApiKey, refreshAiModels, listAiModels, checkAi }
