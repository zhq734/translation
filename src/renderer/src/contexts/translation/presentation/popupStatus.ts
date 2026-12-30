/**
 * 状态提示气泡职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { manualStatus, selectionStatus } from '../application/popupSession'
import { historyStatusEl, statusEl } from '../infrastructure/popupDom'
import { historyOpen } from './popupHistory'
import { mode } from './popupLayout'

let statusTimer: ReturnType<typeof setTimeout> | null = null

/**
 * 在弹窗底部短暂显示操作状态。
 * @param message 需要展示的状态文本。
 * @returns 无返回值。
 * @author zhenghq
 */
function flashStatus(message: string, durationMs = 1400): void {
  const target = historyOpen ? historyStatusEl : statusEl
  target.textContent = message
  if (statusTimer) clearTimeout(statusTimer)
  statusTimer = setTimeout(() => {
    target.textContent = target === historyStatusEl ? '' : mode === 'manual' ? manualStatus : selectionStatus
    statusTimer = null
  }, durationMs)
}

export { statusTimer, flashStatus }
