/**
 * 设置页离线组件管理职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { ComponentId, ComponentStatus } from '../../../../../shared/optionalComponents'
import { t } from '../infrastructure/settingsRuntime'
import { renderOcrStatus } from './settingsStatus'

const componentStates = new Map<ComponentId, ComponentStatus>()

const componentActions = new Set<ComponentId>()

const componentsContainer = document.getElementById('optional-components')!

/** 渲染固定资源状态，复用设置页主题和自适应布局；无参数、无返回值。@author zhenghq */
function renderOptionalComponents(): void {
  const rows = [...componentStates.values()].map(status => {
    const row = document.createElement('div')
    row.className = 'field'
    const label = document.createElement('p')
    const name = status.id === 'pdf-runtime' ? t('components.pdfRuntimeName') : status.id === 'tesseract-runtime' ? t('components.tesseractRuntimeName') : status.id === 'paddle-runtime' ? t('components.runtimeName') : status.id === 'paddle-models' ? t('components.text23') : t('components.text24')
    const state = status.state === 'unavailable' ? status.message ?? t('components.runtimeUnpublished') : status.state === 'ready' ? t('components.text25') : status.state === 'downloading'
      ? t('components.downloading', { percent: Math.floor(status.transferred / status.total * 100) }) : status.state === 'failed' ? t('components.text26') : t('components.text27')
    label.textContent = t('components.row', { name, mib: (status.total / 1024 / 1024).toFixed(2), bytes: status.total.toLocaleString(), license: status.license, state })
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'btn'
    button.textContent = status.state === 'downloading' ? t('components.text28') : status.state === 'ready' ? t('components.text29') : t('components.text30')
    button.disabled = status.state === 'unavailable' || status.state === 'ready' || (componentActions.has(status.id) && status.state !== 'downloading')
    button.addEventListener('click', () => { void changeOptionalComponent(status) })
    row.append(label, button)
    if (status.message) {
      const message = document.createElement('p')
      message.className = 'field-hint'
      message.textContent = status.message
      row.append(message)
    }
    return row
  })
  componentsContainer.replaceChildren(...rows)
}

/** 读取离线组件状态并保留主进程下载进度；无参数、无返回值。@author zhenghq */
async function refreshOptionalComponents(): Promise<void> {
  try {
    for (const status of await window.api.getOptionalComponents()) componentStates.set(status.id, status)
    renderOptionalComponents()
  } catch (error) { componentsContainer.textContent = t('components.readFailed', { error: String(error) }) }
}

/** 安装、取消及重试均仅传固定 ID；参数为当前状态，无返回值。@author zhenghq */
async function changeOptionalComponent(status: ComponentStatus): Promise<void> {
  if (status.state !== 'downloading' && componentActions.has(status.id)) return
  componentActions.add(status.id)
  renderOptionalComponents()
  try {
    if (status.state === 'downloading') await window.api.cancelOptionalComponent(status.id)
    else await window.api.installOptionalComponent(status.id)
  } catch (error) {
    componentStates.set(status.id, { ...status, state: 'failed', message: t('components.actionFailed', { error: String(error) }) })
    renderOptionalComponents()
  } finally {
    componentActions.delete(status.id)
    await refreshOptionalComponents()
    void window.api.getOcrStatus().then(renderOcrStatus).catch(() => {})
  }
}

export { componentStates, componentActions, componentsContainer, renderOptionalComponents, refreshOptionalComponents, changeOptionalComponent }
