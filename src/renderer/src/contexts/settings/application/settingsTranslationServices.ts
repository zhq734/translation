/**
 * 设置页翻译服务与部署操作职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { BilibiliIndexCheckStatus, DingTalkCheckStatus, MicrosoftCheckStatus, Settings } from '../../../../../shared/types'
import { biliIndexCheck, biliIndexEnabled, biliIndexModel, biliIndexStatus, deeplxCheck, deeplxSave, deeplxStatus, deeplxUrl, dingTalkCheck, dingTalkClearSecret, dingTalkClientId, dingTalkClientSecret, dingTalkCorpId, dingTalkEnabled, dingTalkSave, dingTalkSecretStatus, dingTalkStatus, dockerCmd, microsoftCheck, microsoftEnabled, microsoftStatus } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'
import { flash, renderSettings } from './settingsLifecycle'

/**
 * 设置钉钉操作按钮的忙碌状态，避免用户重复提交请求。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setDingTalkBusy(busy: boolean): void {
  dingTalkSave.disabled = busy
  dingTalkCheck.disabled = busy
  dingTalkClearSecret.disabled = busy || !dingTalkSecretStatus.classList.contains('configured')
}

/**
 * 设置 Bilibili Index-Translate 控件的忙碌状态，避免重复保存或检测。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setBiliIndexBusy(busy: boolean): void {
  biliIndexEnabled.disabled = busy
  biliIndexModel.disabled = busy
  biliIndexCheck.disabled = busy
}

/**
 * 将 Bilibili Index-Translate 检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderBiliIndexStatus(status: BilibiliIndexCheckStatus): void {
  biliIndexStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  biliIndexStatus.className = status.ok
    ? 'status bili-index-status online'
    : 'status bili-index-status offline'
  biliIndexStatus.dataset.code = status.code
}

/**
 * 保存 Bilibili Index-Translate 启用状态和模型选择。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveBiliIndexConfig(): Promise<void> {
  setBiliIndexBusy(true)
  try {
    const settings = await window.api.setSettings({
      biliIndexTranslateEnabled: biliIndexEnabled.checked,
      biliIndexTranslateModel: biliIndexModel.value as Settings['biliIndexTranslateModel']
    })
    renderSettings(settings)
    biliIndexStatus.textContent = settings.biliIndexTranslateEnabled
      ? t('settings.biliIndex.enabledHint')
      : t('settings.biliIndex.disabled')
    biliIndexStatus.className = 'status bili-index-status'
    delete biliIndexStatus.dataset.code
    flash(t('settings.biliIndex.saved'))
  } catch (error) {
    renderSettings(await window.api.getSettings())
    flash(t('settings.biliIndex.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  } finally {
    setBiliIndexBusy(false)
  }
}

/**
 * 检测 Bilibili Index-Translate 在线翻译链路。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkBiliIndexConfig(): Promise<void> {
  setBiliIndexBusy(true)
  biliIndexStatus.textContent = t('settings.biliIndex.checking')
  biliIndexStatus.className = 'status bili-index-status'
  delete biliIndexStatus.dataset.code
  try {
    renderBiliIndexStatus(await window.api.checkBiliIndexTranslate())
  } catch (error) {
    renderBiliIndexStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.biliIndex.checkFailed')
    })
  } finally {
    setBiliIndexBusy(false)
  }
}

/**
 * 将钉钉检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDingTalkStatus(status: DingTalkCheckStatus): void {
  dingTalkStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  dingTalkStatus.className = status.ok
    ? 'status dingtalk-status online'
    : 'status dingtalk-status offline'
  dingTalkStatus.dataset.code = status.code
}

/**
 * 保存钉钉启用状态、应用标识和可选的新 ClientSecret。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveDingTalkConfig(): Promise<void> {
  setDingTalkBusy(true)
  try {
    const settings = await window.api.setDingTalkConfig({
      enabled: dingTalkEnabled.checked,
      corpId: dingTalkCorpId.value,
      clientId: dingTalkClientId.value,
      clientSecret: dingTalkClientSecret.value
    })
    renderSettings(settings)
    flash(t('settings.dingTalk.saved'))
  } catch (error) {
    flash(t('settings.dingTalk.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setDingTalkBusy(false)
  }
}

/**
 * 确认后显式清除主进程安全保存的钉钉 ClientSecret。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearDingTalkClientSecret(): Promise<void> {
  if (!window.confirm(t('settings.dingTalk.clearConfirm'))) return

  setDingTalkBusy(true)
  try {
    const settings = await window.api.clearDingTalkSecret()
    renderSettings(settings)
    dingTalkStatus.textContent = t('settings.dingTalk.secretCleared')
    dingTalkStatus.className = 'status dingtalk-status'
    delete dingTalkStatus.dataset.code
    flash(t('settings.dingTalk.clearedFlash'))
  } catch (error) {
    flash(t('settings.dingTalk.clearFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setDingTalkBusy(false)
  }
}

/**
 * 检测已保存的钉钉凭证、鉴权和文本翻译链路。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkDingTalkConfig(): Promise<void> {
  setDingTalkBusy(true)
  dingTalkStatus.textContent = t('settings.dingTalk.checking')
  dingTalkStatus.className = 'status dingtalk-status'
  delete dingTalkStatus.dataset.code
  try {
    renderDingTalkStatus(await window.api.checkDingTalk())
  } catch (error) {
    renderDingTalkStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.dingTalk.checkFailed')
    })
  } finally {
    setDingTalkBusy(false)
  }
}

/**
 * 设置微软翻译控件的忙碌状态，避免重复保存或检测。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setMicrosoftBusy(busy: boolean): void {
  microsoftEnabled.disabled = busy
  microsoftCheck.disabled = busy
}

/**
 * 将微软翻译检测结果展示为结构化状态提示。
 * @param status 主进程返回的脱敏检测状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderMicrosoftStatus(status: MicrosoftCheckStatus): void {
  microsoftStatus.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  microsoftStatus.className = status.ok
    ? 'status microsoft-status online'
    : 'status microsoft-status offline'
  microsoftStatus.dataset.code = status.code
}

/**
 * 通过普通设置接口保存免订阅微软翻译启用状态。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveMicrosoftEnabled(): Promise<void> {
  setMicrosoftBusy(true)
  try {
    const settings = await window.api.setSettings({ microsoftEnabled: microsoftEnabled.checked })
    renderSettings(settings)
    microsoftStatus.textContent = settings.microsoftEnabled
      ? t('settings.microsoft.enabledHint')
      : t('settings.microsoft.disabled')
    microsoftStatus.className = 'status microsoft-status'
    delete microsoftStatus.dataset.code
    flash(t('settings.microsoft.saved'))
  } catch (error) {
    renderSettings(await window.api.getSettings())
    flash(t('settings.microsoft.saveFailed', { message: (error as Error).message || t('common.unknownError') }), 'error')
  } finally {
    setMicrosoftBusy(false)
  }
}

/**
 * 检测免订阅微软 Bing 网页鉴权和文本翻译链路。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkMicrosoftConfig(): Promise<void> {
  setMicrosoftBusy(true)
  microsoftStatus.textContent = t('settings.microsoft.checking')
  microsoftStatus.className = 'status microsoft-status'
  delete microsoftStatus.dataset.code
  try {
    renderMicrosoftStatus(await window.api.checkMicrosoft())
  } catch (error) {
    renderMicrosoftStatus({
      ok: false,
      code: 'service',
      message: (error as Error).message || t('settings.microsoft.checkFailed')
    })
  } finally {
    setMicrosoftBusy(false)
  }
}

/**
 * 切换 DeepLX 配置区域的忙碌状态。
 * @param busy 是否正在执行异步操作。
 * @returns 无返回值。
 * @author zhenghq
 */
function setDeepLxBusy(busy: boolean): void {
  deeplxSave.disabled = busy
  deeplxCheck.disabled = busy
}

/**
 * 保存自建 DeepLX 多地址。
 * @param showFeedback 是否显示全局保存结果提示。
 * @returns 配置是否保存成功。
 * @author zhenghq
 */
async function saveDeepLxConfig(showFeedback = true): Promise<boolean> {
  setDeepLxBusy(true)
  try {
    const settings = await window.api.setDeepLxConfig({
      url: deeplxUrl.value.trim()
    })
    renderSettings(settings)
    if (showFeedback) flash(t('settings.deepLx.saved'))
    return true
  } catch (error) {
    const message = (error as Error).message || t('common.unknownError')
    if (showFeedback) {
      flash(t('settings.deepLx.saveFailed', { message }), 'error')
    } else {
      deeplxStatus.textContent = t('settings.deepLx.statusSaveFailed', { message })
      deeplxStatus.className = 'status offline'
    }
    return false
  } finally {
    setDeepLxBusy(false)
  }
}

/**
 * 检测自建 DeepLX 服务在线状态。
 * @returns 检测完成后的 Promise。
 * @author zhenghq
 */
async function checkDeepLxStatus(): Promise<void> {
  setDeepLxBusy(true)
  deeplxStatus.textContent = t('settings.deepLx.checking')
  deeplxStatus.className = 'status'
  try {
    const saved = await saveDeepLxConfig(false)
    if (!saved) return
    setDeepLxBusy(true)
    const status = await window.api.checkDeepLx()
    if (status.online) {
      deeplxStatus.textContent = `✓ ${status.message || t('settings.deepLx.online')}`
      deeplxStatus.className = 'status online'
    } else {
      deeplxStatus.textContent = `✗ ${status.message || t('settings.deepLx.offline')}`
      deeplxStatus.className = 'status offline'
    }
  } catch (error) {
    deeplxStatus.textContent = t('settings.deepLx.checkFailed', { message: (error as Error).message || t('common.unknownError') })
    deeplxStatus.className = 'status offline'
  } finally {
    setDeepLxBusy(false)
  }
}

/**
 * 复制 DeepLX Docker 部署命令。
 * @returns 复制完成后的 Promise。
 * @author zhenghq
 */
async function copyDockerCommand(): Promise<void> {
  try {
    await window.api.copy(dockerCmd.value)
    flash(t('settings.deepLx.copied'))
  } catch {
    flash(t('popup.copyFailed'))
  }
}

/**
 * 打开 DeepLX 部署文档。
 * @returns 无返回值。
 * @author zhenghq
 */
function openDeployDocument(): void {
  window.api.openDeployDoc()
}

/**
 * 确认后关闭设置窗口并停止后台翻译服务。
 * @returns 无返回值。
 * @author zhenghq
 */
function requestStopService(): void {
  const confirmed = window.confirm(t('settings.service.stopConfirm'))
  if (!confirmed) return
  window.api.stopService()
}

export { setDingTalkBusy, setBiliIndexBusy, renderBiliIndexStatus, saveBiliIndexConfig, checkBiliIndexConfig, renderDingTalkStatus, saveDingTalkConfig, clearDingTalkClientSecret, checkDingTalkConfig, setMicrosoftBusy, renderMicrosoftStatus, saveMicrosoftEnabled, checkMicrosoftConfig, setDeepLxBusy, saveDeepLxConfig, checkDeepLxStatus, copyDockerCommand, openDeployDocument, requestStopService }
