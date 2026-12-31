/**
 * 设置页翻译渠道排序与拖拽职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { Settings } from '../../../../../shared/types'
import { getTranslationChannels, isTranslationChannelAvailable, translationChannelLabel } from '../../../../../shared/contexts/translation/domain/translationProviders'
import { flash, latestSettings, renderSettings } from '../application/settingsLifecycle'
import { translationChannelOrderList, translationServiceNotes } from '../infrastructure/settingsDom'
import { localeRuntime, t } from '../infrastructure/settingsRuntime'

let translationChannelOrderBusy = false

const translationChannelDragType = 'application/x-selection-translator-channel'

let translationChannelDragSource: HTMLLIElement | null = null

let translationChannelDropTarget: HTMLLIElement | null = null

/**
 * 显示通道优先级，标出第一个可用通道；所有通道均可拖动或使用箭头排序。
 * @param settings 当前已保存设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderTranslationChannelOrder(settings: Settings): void {
  finishTranslationChannelDrag()
  translationServiceNotes.textContent = t('settings.channelOrder.serviceNotes')
  translationChannelOrderList.setAttribute('aria-label', t('settings.channels.title'))
  translationChannelOrderList.setAttribute('aria-busy', String(translationChannelOrderBusy))
  const channels = getTranslationChannels(settings)
  let hasAvailableChannel = false
  translationChannelOrderList.replaceChildren(...channels.map(({ id, model }, index) => {
    const row = document.createElement('li')
    row.dataset.channelId = id
    const available = isTranslationChannelAvailable(id, settings)
    if (available && !hasAvailableChannel) {
      row.dataset.priority = 'first-available'
      hasAvailableChannel = true
    }
    const content = document.createElement('div')
    content.className = 'channel-order-row'
    const label = document.createElement('span')
    label.className = 'channel-order-label'
    const name = translationChannelLabel(id, settings, localeRuntime.translator)
    const channel = model ? t('settings.channelOrder.aiModel', { name }) : name
    const title = document.createElement('span')
    title.className = 'channel-order-name'
    title.textContent = name
    label.append(title)
    if (model) {
      const type = document.createElement('span')
      type.className = 'channel-order-ai'
      type.textContent = 'AI'
      label.append(type)
    }
    if (!available) {
      const unavailable = document.createElement('span')
      unavailable.className = 'channel-order-unavailable'
      unavailable.textContent = t('settings.channelOrder.unavailable')
      label.append(unavailable)
    }
    const handle = document.createElement('span')
    handle.className = 'channel-order-handle'
    handle.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4h.01M10 4h.01M6 8h.01M10 8h.01M6 12h.01M10 12h.01"/></svg>'
    handle.title = t('settings.channelOrder.drag', { channel })
    handle.setAttribute('aria-hidden', 'true')
    handle.draggable = !translationChannelOrderBusy
    bindTranslationChannelDrag(row, handle, id)
    const rank = document.createElement('span')
    rank.className = 'channel-order-rank'
    rank.textContent = String(index + 1).padStart(2, '0')
    rank.setAttribute('aria-hidden', 'true')
    const identity = document.createElement('div')
    identity.className = 'channel-order-identity'
    identity.append(handle, rank, label)
    const actions = document.createElement('div')
    actions.className = 'channel-order-actions'
    for (const direction of [-1, 1] as const) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'channel-order-move'
      button.innerHTML = direction < 0
        ? '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 12V4m-3 3 3-3 3 3"/></svg>'
        : '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 4v8m-3-3 3 3 3-3"/></svg>'
      const description = t(direction < 0 ? 'settings.channelOrder.up' : 'settings.channelOrder.down', { channel })
      button.setAttribute('aria-label', description)
      button.title = description
      button.disabled = translationChannelOrderBusy || index + direction < 0 || index + direction >= channels.length
      button.addEventListener('click', () => void moveTranslationChannel(id, direction))
      actions.append(button)
    }
    content.append(identity, actions)
    row.append(content)
    return row
  }))
}

/**
 * 清除退离、取消或放置时的目标位置反馈。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearTranslationChannelDropTarget(): void {
  if (translationChannelDropTarget) delete translationChannelDropTarget.dataset.dropPosition
  translationChannelDropTarget = null
}

/**
 * 结束当前列表拖动；设置广播重绘时也取消旧行上的拖动。
 * @returns 无返回值。
 * @author zhenghq
 */
function finishTranslationChannelDrag(): void {
  clearTranslationChannelDropTarget()
  if (translationChannelDragSource) delete translationChannelDragSource.dataset.dragging
  translationChannelDragSource = null
}

/**
 * 校验拖动确实来自本列表当前行；悬停时只检查 MIME 类型，放置时再校验载荷。
 * @param event 原生拖放事件。
 * @param target 放置目标行。
 * @returns 合法的源行，否则为空。
 * @author zhenghq
 */
function getTranslationChannelDragSource(event: DragEvent, target: HTMLLIElement): HTMLLIElement | null {
  const source = translationChannelDragSource
  if (translationChannelOrderBusy || !source || source === target
    || source.parentElement !== translationChannelOrderList || target.parentElement !== translationChannelOrderList
    || !event.dataTransfer?.types.includes(translationChannelDragType)) return null
  if (event.type === 'drop' && event.dataTransfer.getData(translationChannelDragType) !== source.dataset.channelId) return null
  return source
}

/**
 * 判断指针是否在目标行的上半部，用于决定插入方向。
 * @param event 原生拖放事件。
 * @param row 目标行。
 * @returns 是否应插入到目标之前。
 * @author zhenghq
 */
function isTranslationChannelDropBefore(event: DragEvent, row: HTMLLIElement): boolean {
  const { top, height } = row.getBoundingClientRect()
  return event.clientY < top + height / 2
}

/**
 * 将手柄连接到本列表的原生拖放事件，并显示行前或行后的插入位置。
 * @param row 当前通道行。
 * @param handle 拖动手柄。
 * @param id 当前行的稳定通道 ID。
 * @returns 无返回值。
 * @author zhenghq
 */
function bindTranslationChannelDrag(row: HTMLLIElement, handle: HTMLElement, id: string): void {
  handle.addEventListener('dragstart', (event) => {
    if (translationChannelOrderBusy || row.parentElement !== translationChannelOrderList || !event.dataTransfer) {
      event.preventDefault()
      return
    }
    finishTranslationChannelDrag()
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData(translationChannelDragType, id)
    translationChannelDragSource = row
    row.dataset.dragging = 'true'
  })
  handle.addEventListener('dragend', () => {
    if (translationChannelDragSource === row) finishTranslationChannelDrag()
  })
  row.addEventListener('dragover', (event) => {
    if (!getTranslationChannelDragSource(event, row) || !event.dataTransfer) return
    event.preventDefault()
    event.dataTransfer.dropEffect = 'move'
    if (translationChannelDropTarget !== row) clearTranslationChannelDropTarget()
    translationChannelDropTarget = row
    row.dataset.dropPosition = isTranslationChannelDropBefore(event, row) ? 'before' : 'after'
  })
  row.addEventListener('dragleave', (event) => {
    if (translationChannelDropTarget !== row || (event.relatedTarget instanceof Node && row.contains(event.relatedTarget))) return
    clearTranslationChannelDropTarget()
  })
  row.addEventListener('drop', (event) => {
    const source = getTranslationChannelDragSource(event, row)
    if (!source) return
    event.preventDefault()
    finishTranslationChannelDrag()
    void dropTranslationChannel(source.dataset.channelId ?? '', id, isTranslationChannelDropBefore(event, row))
  })
}

/**
 * 将源通道抽出并插入目标的前后，保留其他通道的相对顺序。
 * @param id 源通道 ID。
 * @param targetId 目标通道 ID。
 * @param before 是否插入到目标之前。
 * @returns 保存完成后的 Promise；无效或不改变顺序时不写入。
 * @author zhenghq
 */
async function dropTranslationChannel(id: string, targetId: string, before: boolean): Promise<void> {
  if (!latestSettings || translationChannelOrderBusy || id === targetId) return
  const order = getTranslationChannels(latestSettings).map((channel) => channel.id)
  const index = order.indexOf(id)
  if (index < 0) return
  order.splice(index, 1)
  const target = order.indexOf(targetId)
  if (target < 0) return
  const destination = before ? target : target + 1
  if (destination === index) return
  order.splice(destination, 0, id)
  await saveTranslationChannelOrder(order, id)
}

/**
 * 通过键盘可操作的按钮将通道与相邻项交换。
 * @param id 要移动的稳定通道 ID。
 * @param direction 移动方向：-1 上移，1 下移。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function moveTranslationChannel(id: string, direction: -1 | 1): Promise<void> {
  if (!latestSettings || translationChannelOrderBusy) return
  const order = getTranslationChannels(latestSettings).map((channel) => channel.id)
  const index = order.indexOf(id)
  const destination = index + direction
  if (index < 0 || destination < 0 || destination >= order.length) return
  order[index] = order[destination]
  order[destination] = id
  await saveTranslationChannelOrder(order, id, direction)
}

/**
 * 串行保存排序，仅回显确认顺序；失败时保留最新已确认的列表。
 * @param order 待保存的完整通道顺序。
 * @param id 移动的通道 ID，用于恢复键盘焦点。
 * @param direction 键盘移动方向；拖放时不传入。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveTranslationChannelOrder(order: string[], id: string, direction?: -1 | 1): Promise<void> {
  if (!latestSettings || translationChannelOrderBusy) return
  const restoreFocus = direction !== undefined && translationChannelOrderList.contains(document.activeElement)
  translationChannelOrderBusy = true
  renderTranslationChannelOrder(latestSettings)
  try {
    renderSettings(await window.api.setSettings({ translationChannelOrder: order }))
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    translationChannelOrderBusy = false
    renderTranslationChannelOrder(latestSettings)
    if (restoreFocus && direction !== undefined && document.activeElement === document.body) {
      const row = Array.from(translationChannelOrderList.children).find((item) => (item as HTMLElement).dataset.channelId === id)
      const buttons = row?.querySelectorAll<HTMLButtonElement>('button')
      const preferred = buttons?.[direction < 0 ? 0 : 1]
      const focusTarget = preferred?.disabled ? row?.querySelector<HTMLButtonElement>('button:not(:disabled)') : preferred
      focusTarget?.focus()
    }
  }
}

export { translationChannelOrderBusy, translationChannelDragType, translationChannelDragSource, translationChannelDropTarget, renderTranslationChannelOrder, clearTranslationChannelDropTarget, finishTranslationChannelDrag, getTranslationChannelDragSource, isTranslationChannelDropBefore, bindTranslationChannelDrag, dropTranslationChannel, moveTranslationChannel, saveTranslationChannelOrder }
