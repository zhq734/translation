/**
 * 设置页版本更新状态与操作职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { MacOSQuarantineResult, UpdateStatus } from '../../../../../shared/types'
import { formatUpdateProgressTextForLocale } from '../../../../../shared/contexts/update/domain/updateProgressFormat'
import { createSettingsLanguageConstellation } from './settingsLanguageConstellation'
import { buildIdentity, buildIdentityRow, checkUpdateButton, currentVersion, languageConstellationHost, latestVersion, removeQuarantineButton, updateActionButton, updateCancelButton, updateInstallHint, updateProgress, updateProgressBar, updateProgressText, updateStatus } from '../infrastructure/settingsDom'
import { localeRuntime, t } from '../infrastructure/settingsRuntime'

let latestUpdateStatus: UpdateStatus | null = null

const languageConstellation = createSettingsLanguageConstellation({
  target: currentVersion,
  host: languageConstellationHost,
  document,
  window,
  isAvailable: () => Boolean(latestUpdateStatus?.currentVersion?.trim()) &&
    !document.hidden && !(document.getElementById('settings-panel-about') as HTMLElement).hidden,
  getMessage: t
})

/**
 * 将主进程自动更新状态渲染为版本、进度和可执行操作。
 * @param status 当前自动更新状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderUpdateStatus(status: UpdateStatus): void {
  latestUpdateStatus = status
  currentVersion.removeAttribute('data-i18n')
  currentVersion.textContent = `v${status.currentVersion}`
  currentVersion.setAttribute('aria-disabled', String(!status.currentVersion?.trim()))
  latestVersion.textContent = status.latestVersion ? `v${status.latestVersion}` : t('settings.update.notChecked')
  updateStatus.textContent = status.message
  updateStatus.className = status.phase === 'error'
    ? 'status update-status offline'
    : status.phase === 'not-available' ||
      status.phase === 'downloaded' ||
      status.phase === 'manual-downloaded'
      ? 'status update-status online'
      : 'status update-status'

  const sameVersionNewBuild = status.updateReason === 'same-version-new-build'
  const openReleaseOnly = status.updateAction === 'open-release'
  const buildLabels = [
    status.localBuildLabel ? `${t('settings.update.currentVersion')} ${status.localBuildLabel}` : '',
    status.remoteBuildLabel && status.remoteBuildLabel !== status.localBuildLabel
      ? `${t('settings.update.latestVersion')} ${status.remoteBuildLabel}`
      : ''
  ].filter(Boolean)
  buildIdentityRow.hidden = buildLabels.length === 0
  buildIdentity.textContent = buildLabels.join(' → ') || t('settings.update.notChecked')

  const installing = status.phase === 'installing'
  const busy = status.phase === 'checking' || status.phase === 'downloading' || installing
  const hasManualDownload = status.manualDownloadAvailable === true && (
    status.installMode === 'manual' ||
    status.updateAction === 'verified-manual-download'
  )
  const manualDownloadReady = hasManualDownload &&
    status.phase === 'manual-downloaded'
  const sameVersionAutomaticInstall = sameVersionNewBuild &&
    status.automaticMacInstallAvailable === true
  const manualDownloadActionAvailable = hasManualDownload && (
    status.phase === 'available' ||
    status.phase === 'error' ||
    manualDownloadReady
  )
  checkUpdateButton.disabled = busy || status.phase === 'disabled'
  updateActionButton.disabled = busy
  removeQuarantineButton.disabled = busy
  updateActionButton.hidden = installing || (
    status.phase !== 'available' &&
    status.phase !== 'downloaded' &&
    !manualDownloadActionAvailable
  )
  // 仅下载中展示取消按钮，方便用户中断后重新点击升级。
  updateCancelButton.hidden = status.phase !== 'downloading' || installing
  removeQuarantineButton.hidden = !manualDownloadReady || installing
  if (status.phase === 'downloaded' && !sameVersionNewBuild) {
    updateActionButton.textContent = t('settings.update.restartToInstall')
  } else if (openReleaseOnly) {
    updateActionButton.textContent = t('settings.update.openReleaseManual')
  } else if (hasManualDownload) {
    updateActionButton.textContent = manualDownloadReady
      ? t('settings.update.redownloadDmg')
      : t('settings.update.downloadAndOpenDmg')
  } else {
    updateActionButton.textContent = t('settings.update.downloadAndInstall')
  }

  const progress = status.progress
  updateProgress.hidden = !progress || (
    status.phase !== 'downloading' &&
    status.phase !== 'downloaded' &&
    status.phase !== 'installing' &&
    status.phase !== 'manual-downloaded'
  )
  if (progress) {
    const percent = Math.max(0, Math.min(100, progress.percent))
    updateProgressBar.value = percent
    updateProgressText.textContent = formatUpdateProgressTextForLocale(progress, localeRuntime.translator)
  }

  if (status.phase === 'disabled') {
    updateInstallHint.textContent = t('settings.update.hint.dev')
  } else if (sameVersionNewBuild && openReleaseOnly) {
    updateInstallHint.textContent = t('settings.update.hint.sameVersionOpenRelease')
  } else if (sameVersionAutomaticInstall) {
    updateInstallHint.textContent = t('settings.update.hint.sameVersionAutomatic')
  } else if (sameVersionNewBuild) {
    updateInstallHint.textContent = t('settings.update.hint.sameVersionManualDmg')
  } else if (openReleaseOnly) {
    updateInstallHint.textContent = t('settings.update.hint.openReleaseOnly')
  } else if (installing) {
    updateInstallHint.textContent = t('settings.update.hint.installing')
  } else if (hasManualDownload) {
    updateInstallHint.textContent = manualDownloadReady
      ? t('settings.update.hint.manualDownloaded')
      : t('settings.update.hint.manualDownload')
  } else {
    updateInstallHint.textContent = t('settings.update.hint.automatic')
  }
}

/**
 * 主动检查 GitHub Release 最新版本并刷新页面状态。
 * @returns 检查完成后的 Promise。
 * @author zhenghq
 */
async function checkApplicationUpdate(): Promise<void> {
  try {
    renderUpdateStatus(await window.api.checkForUpdates())
  } catch (error) {
    updateStatus.textContent = t('settings.update.checkFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 根据当前状态下载更新、打开手动 DMG 或重启安装。
 * @returns 操作完成后的 Promise。
 * @author zhenghq
 */
async function runUpdateAction(): Promise<void> {
  if (latestUpdateStatus?.phase === 'downloaded' &&
      latestUpdateStatus.updateReason !== 'same-version-new-build' &&
      latestUpdateStatus.installMode === 'automatic') {
    window.api.installUpdate()
    return
  }
  try {
    const status = await window.api.downloadUpdate()
    renderUpdateStatus(status)
  } catch (error) {
    updateStatus.textContent = t('settings.update.actionFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 取消正在进行的更新下载，恢复到可重新点击升级的状态。
 * @returns 操作完成后的 Promise。
 * @author zhenghq
 */
async function cancelUpdateDownload(): Promise<void> {
  try {
    renderUpdateStatus(await window.api.cancelUpdateDownload())
  } catch (error) {
    updateStatus.textContent = t('settings.update.cancelFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

/**
 * 请求主进程在用户确认后解除 macOS 应用隔离属性并展示结果。
 * @returns 解除操作完成后的 Promise。
 * @author zhenghq
 */
async function removeMacOSQuarantine(): Promise<void> {
  removeQuarantineButton.disabled = true
  try {
    const result: MacOSQuarantineResult = await window.api.removeMacOSQuarantine()
    updateStatus.textContent = result.message
    updateStatus.className = result.ok
      ? 'status update-status online'
      : 'status update-status offline'
  } catch (error) {
    updateStatus.textContent = t('settings.update.quarantineFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  } finally {
    const status = latestUpdateStatus
    removeQuarantineButton.disabled = !status ||
      status.installMode !== 'manual' ||
      status.phase === 'checking' ||
      status.phase === 'downloading' ||
      status.phase === 'installing'
  }
}

/**
 * 在系统默认浏览器中打开项目 GitHub Release 页面。
 * @returns 页面打开完成后的 Promise。
 * @author zhenghq
 */
async function openApplicationRelease(): Promise<void> {
  try {
    await window.api.openUpdatePage()
  } catch (error) {
    updateStatus.textContent = t('settings.update.openReleaseFailed', { message: (error as Error).message || t('common.unknownError') })
    updateStatus.className = 'status update-status offline'
  }
}

export { latestUpdateStatus, languageConstellation, renderUpdateStatus, checkApplicationUpdate, runUpdateAction, cancelUpdateDownload, removeMacOSQuarantine, openApplicationRelease }
