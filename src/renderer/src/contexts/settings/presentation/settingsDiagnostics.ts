/**
 * 设置页诊断面板职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { nextDiagnosticsExpandedState } from '../../../../../shared/contexts/core/domain/diagnosticsPanelState'
import { t } from '../infrastructure/settingsRuntime'

// ---- 取词诊断面板 ----

const diagnosticsSummary = document.getElementById('diagnostics-summary') as HTMLElement

const diagnosticsExportButton = document.getElementById('diagnostics-export') as HTMLButtonElement

const diagnosticsStatus = document.getElementById('diagnostics-status') as HTMLElement

const diagnosticsSection = document.getElementById('diagnostics-section') as HTMLElement

const diagnosticsBody = document.getElementById('diagnostics-body') as HTMLElement

const diagnosticsToggle = document.getElementById('diagnostics-toggle') as HTMLButtonElement

/** 取词诊断面板收起状态持久化使用的本地缓存键。 */
const DIAGNOSTICS_COLLAPSED_STORAGE_KEY = 'selection-translator.settings.diagnostics-collapsed'

let diagnosticsInitialized = false

/** 入口展示名对应的词条 key。 */
const DIAGNOSTIC_ENTRY_KEYS: Record<string, string> = {
  button: 'settings.diagnostics.entry.button',
  hotkey: 'settings.diagnostics.entry.hotkey',
  auto: 'settings.diagnostics.entry.auto'
}

/** 命中级别展示名对应的词条 key。 */
const DIAGNOSTIC_LEVEL_KEYS: Record<string, string> = {
  'native-read': 'settings.diagnostics.level.nativeRead',
  'copy-polled': 'settings.diagnostics.level.copyPolled',
  'copy-late': 'settings.diagnostics.level.copyLate',
  failed: 'settings.diagnostics.level.failed'
}

/** 失败原因展示名对应的词条 key。 */
const DIAGNOSTIC_REASON_KEYS: Record<string, string> = {
  empty: 'settings.diagnostics.reason.empty',
  timeout: 'settings.diagnostics.reason.timeout',
  unsupported: 'settings.diagnostics.reason.unsupported',
  permission: 'settings.diagnostics.reason.permission',
  unknown: 'settings.diagnostics.reason.unknown'
}

/**
 * 渲染单日诊断摘要为 DOM 节点。
 * @param date 日期字符串。
 * @param summary 当日聚合摘要。
 * @returns 单日诊断卡片元素。
 * @author zhenghq
 */
function renderDiagnosticDay(date: string, summary: {
  total: number
  byEntry: Record<string, number>
  byLevel: Record<string, number>
  byReason: Record<string, number>
  topApps: { app: string; count: number }[]
}): HTMLElement {
  const day = document.createElement('div')
  day.className = 'diagnostics-day'

  const title = document.createElement('div')
  title.className = 'diagnostics-day-title'
  title.textContent = t('settings.diagnostics.dayTitle', { date, count: summary.total })
  day.appendChild(title)

  // 入口 × 级别矩阵
  const matrix = document.createElement('div')
  matrix.className = 'diagnostics-matrix'
  for (const [entry, count] of Object.entries(summary.byEntry)) {
    const item = document.createElement('div')
    item.className = 'diagnostics-matrix-item'
    const label = document.createElement('span')
    label.className = 'diagnostics-matrix-label'
    label.textContent = DIAGNOSTIC_ENTRY_KEYS[entry] ? t(DIAGNOSTIC_ENTRY_KEYS[entry]!) : entry
    const value = document.createElement('span')
    value.className = 'diagnostics-matrix-value'
    value.textContent = String(count)
    item.appendChild(label)
    item.appendChild(value)
    matrix.appendChild(item)
  }
  day.appendChild(matrix)

  // 级别分布
  const levelRow = document.createElement('div')
  levelRow.className = 'diagnostics-matrix'
  for (const [level, count] of Object.entries(summary.byLevel)) {
    const item = document.createElement('div')
    item.className = 'diagnostics-matrix-item'
    const label = document.createElement('span')
    label.className = 'diagnostics-matrix-label'
    label.textContent = DIAGNOSTIC_LEVEL_KEYS[level] ? t(DIAGNOSTIC_LEVEL_KEYS[level]!) : level
    const value = document.createElement('span')
    value.className = 'diagnostics-matrix-value'
    value.textContent = String(count)
    item.appendChild(label)
    item.appendChild(value)
    levelRow.appendChild(item)
  }
  day.appendChild(levelRow)

  // 失败原因
  const reasonKeys = Object.keys(summary.byReason)
  if (reasonKeys.length > 0) {
    const reasons = document.createElement('div')
    reasons.className = 'diagnostics-reasons'
    const subtitle = document.createElement('div')
    subtitle.className = 'diagnostics-subtitle'
    subtitle.textContent = t('settings.diagnostics.failureReasons')
    reasons.appendChild(subtitle)
    for (const reason of reasonKeys) {
      const tag = document.createElement('span')
      tag.className = 'diagnostics-tag'
      const reasonLabel = DIAGNOSTIC_REASON_KEYS[reason] ? t(DIAGNOSTIC_REASON_KEYS[reason]!) : reason
      tag.textContent = `${reasonLabel} ${summary.byReason[reason]}`
      reasons.appendChild(tag)
    }
    day.appendChild(reasons)
  }

  // 失败应用 Top 5
  if (summary.topApps.length > 0) {
    const apps = document.createElement('div')
    apps.className = 'diagnostics-apps'
    const subtitle = document.createElement('div')
    subtitle.className = 'diagnostics-subtitle'
    subtitle.textContent = t('settings.diagnostics.topApps')
    apps.appendChild(subtitle)
    for (const item of summary.topApps) {
      const tag = document.createElement('span')
      tag.className = 'diagnostics-tag'
      tag.textContent = `${item.app} ${item.count}`
      apps.appendChild(tag)
    }
    day.appendChild(apps)
  }

  return day
}

/**
 * 恢复取词诊断面板的收起状态并同步按钮文案。
 * @returns 无返回值。
 * @author zhenghq
 */
function restoreDiagnosticsCollapsedState(): void {
  let collapsed = false
  try {
    collapsed = window.localStorage.getItem(DIAGNOSTICS_COLLAPSED_STORAGE_KEY) === '1'
  } catch {
    // 本地缓存不可用时保持展开状态。
  }
  diagnosticsSection.classList.toggle('diagnostics-collapsed', collapsed)
  diagnosticsBody.hidden = collapsed
  diagnosticsToggle.ariaExpanded = String(!collapsed)
  diagnosticsToggle.textContent = collapsed ? t('settings.diagnostics.expand') : t('settings.diagnostics.collapse')
}

/**
 * 切换取词诊断面板的收起与展开状态，并持久化到本地缓存。
 * @returns 无返回值。
 * @author zhenghq
 */
function toggleDiagnosticsCollapsed(): void {
  const expanded = nextDiagnosticsExpandedState(diagnosticsToggle.ariaExpanded === 'true')
  diagnosticsSection.classList.toggle('diagnostics-collapsed', !expanded)
  diagnosticsBody.hidden = !expanded
  diagnosticsToggle.ariaExpanded = String(expanded)
  diagnosticsToggle.textContent = expanded ? t('settings.diagnostics.collapse') : t('settings.diagnostics.expand')
  try {
    window.localStorage.setItem(DIAGNOSTICS_COLLAPSED_STORAGE_KEY, expanded ? '0' : '1')
  } catch {
    // 本地缓存不可用时仍允许用户手动切换。
  }
}

/**
 * 按当前界面语言重新拉取并渲染取词诊断摘要。
 * @returns 刷新完成后的 Promise。
 * @author zhenghq
 */
async function refreshDiagnosticsSummary(): Promise<void> {
  const summary = await window.api.getCaptureDiagnosticsSummary()
  diagnosticsSummary.textContent = ''

  const dates = Object.keys(summary.days).sort()
  if (dates.length === 0) {
    const empty = document.createElement('div')
    empty.className = 'diagnostics-empty'
    empty.textContent = t('settings.diagnostics.empty')
    diagnosticsSummary.appendChild(empty)
  } else {
    for (const date of dates) {
      diagnosticsSummary.appendChild(renderDiagnosticDay(date, summary.days[date]!))
    }
  }
}

/**
 * 初始化取词诊断面板：拉取摘要、绑定导出与收起切换按钮（幂等）。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeDiagnosticsPanel(): Promise<void> {
  if (diagnosticsInitialized) return
  diagnosticsInitialized = true
  restoreDiagnosticsCollapsedState()
  await refreshDiagnosticsSummary()

  diagnosticsExportButton.addEventListener('click', () => {
    void (async () => {
      const savedPath = await window.api.exportCaptureDiagnostics()
      if (savedPath === null) return
      diagnosticsStatus.textContent = t('settings.diagnostics.exportedTo', { path: savedPath })
      setTimeout(() => { diagnosticsStatus.textContent = '' }, 4000)
    })()
  })
  diagnosticsToggle.addEventListener('click', toggleDiagnosticsCollapsed)
}

export { diagnosticsSummary, diagnosticsExportButton, diagnosticsStatus, diagnosticsSection, diagnosticsBody, diagnosticsToggle, DIAGNOSTICS_COLLAPSED_STORAGE_KEY, diagnosticsInitialized, DIAGNOSTIC_ENTRY_KEYS, DIAGNOSTIC_LEVEL_KEYS, DIAGNOSTIC_REASON_KEYS, renderDiagnosticDay, restoreDiagnosticsCollapsedState, toggleDiagnosticsCollapsed, refreshDiagnosticsSummary, initializeDiagnosticsPanel }
