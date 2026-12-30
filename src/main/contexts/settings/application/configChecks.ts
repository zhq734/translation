/**
 * 主进程配置检查与更新操作。
 * @author zhenghq
 */
import {
  app,
  Tray,
  Menu,
  nativeImage,
  net,
  globalShortcut,
  ipcMain,
  clipboard,
  shell,
  BrowserWindow,
  desktopCapturer,
  safeStorage,
  screen,
  dialog,
  utilityProcess,
  type NativeImage,
  type SourcesOptions,
  type BrowserView
} from 'electron'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { loadSettings, saveSettings, getSettings } from './settings'
import {
  checkDingTalk as checkDingTalkTranslation,
  checkBilibiliIndex as checkBilibiliIndexTranslation,
  checkMicrosoft as checkMicrosoftTranslation,
  configureTranslationFetch,
  resetDingTalkTranslationRuntime,
  resetBilibiliIndexTranslationRuntime,
  resetMicrosoftTranslationRuntime,
  resetAiTranslationRuntime,
  resetDeepLxTranslationRuntime,
  legacyTranslationSettings,
  translate,
  translateStream
} from '../../../translate'
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  MicrosoftCheckStatus,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  DeepLxConfigPatch,
  Settings,
  DeepLxStatus,
  MacOSQuarantineResult,
  OcrEnginePreference,
  UpdateStatus,
  ManualTranslateRequest,
  TranslationOrigin,
  TranslationProviderId,
  TranslatePayload,
  TranslateDeltaPayload,
  DocumentFileSelectionResult,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch
} from '../../../../shared/types'
import { removeMacOSApplicationQuarantine } from '../../platform/infrastructure/macQuarantine'
import { DOCKER_IMAGE, isMac } from '../../core/application/mainConstants'
import { ensureUpdateManagerInitialized, getAiConfiguration, getDeepLxConfiguration, getDingTalkConfiguration, getUpdateManager } from '../../core/application/mainRuntimeAccessors'
import { t } from '../../core/application/mainRuntimeState'



// ---- 自建 DeepLX 集成 ----

/**
 * 检测当前保存的所有自建 DeepLX 服务。
 * @returns 多地址汇总在线状态。
 * @author zhenghq
 */
export function checkDeepLx(): Promise<DeepLxStatus> {
  if (!deepLxCheckService) throw new Error(t('app.serviceNotInitialized.deepLxCheck'))
  return deepLxCheckService.check(getSettings().deepLxUrl)
}


/**
 * 保存 DeepLX 多地址。
 * @param patch DeepLX 配置补丁。
 * @returns 保存后的脱敏设置。
 * @author zhenghq
 */
export function applyDeepLxConfig(patch: DeepLxConfigPatch): Settings {
  return getDeepLxConfiguration().applyPatch(patch)
}


/**
 * 生成 DeepLX Docker 部署命令。
 * @param port 映射到本机的端口。
 * @returns 可复制执行的 Docker 命令。
 * @author zhenghq
 */
export function buildDockerCommand(port: number): string {
  const normalizedPort = Number.isInteger(port) && port > 0 ? port : 1189
  return [
    'docker run -d \\',
    '  --name deeplx \\',
    '  --restart unless-stopped \\',
    `  -p ${normalizedPort}:1188 \\`,
    '  -e TOKEN=' + t('deepLx.dockerPlaceholder') + ' \\',
    `  ${DOCKER_IMAGE}`
  ].join('\n')
}


/**
 * 打开本地 DeepLX 部署文档，失败时回退到项目主页。
 * @returns 无返回值。
 * @author zhenghq
 */
export function openDeployDoc(): void {
  const docPath = join(__dirname, '../../docs/deeplx-selfhost.md')
  void shell.openPath(docPath).then((errorMessage) => {
    if (errorMessage) {
      void shell.openExternal('https://github.com/OwO-Network/DeepLX')
    }
  })
}


// ---- 自动更新 ----

/**
 * 静默检查 GitHub Release 最新版本，并让状态事件负责界面更新。
 * @returns 检查完成后的自动更新状态。
 * @author zhenghq
 */
export async function checkForApplicationUpdates(): Promise<UpdateStatus> {
  await ensureUpdateManagerInitialized()
  return getUpdateManager().checkForUpdates()
}


/**
 * 下载新版本；手动 macOS 安装模式下保存并打开 DMG。
 * @returns 操作完成后的自动更新状态。
 * @author zhenghq
 */
export async function downloadApplicationUpdate(): Promise<UpdateStatus> {
  await ensureUpdateManagerInitialized()
  return getUpdateManager().downloadUpdate()
}


/**
 * 取消正在进行的更新下载，回到可重新下载状态。
 * @returns 取消操作完成后的更新状态。
 * @author zhenghq
 */
export async function cancelApplicationUpdateDownload(): Promise<UpdateStatus> {
  await ensureUpdateManagerInitialized()
  return getUpdateManager().cancelDownload()
}


/**
 * 安装已经下载完成的更新并重新启动应用。
 * @returns 无返回值。
 * @author zhenghq
 */
export function installApplicationUpdate(): void {
  void ensureUpdateManagerInitialized()
    .then(() => getUpdateManager().installUpdate())
    .catch((error: unknown) => {
      appLogger.append('warn', [
        `[updater] install failed: ${error instanceof Error ? error.message : String(error)}`
      ], 'main')
    })
}


/**
 * 使用系统默认浏览器打开 GitHub Release 页面。
 * @returns 页面打开完成后的 Promise。
 * @author zhenghq
 */
export async function openApplicationReleasePage(): Promise<void> {
  await ensureUpdateManagerInitialized()
  await getUpdateManager().openReleasePage()
}


/**
 * 在用户确认已完成手动覆盖安装后，解除固定 macOS 应用的隔离属性。
 * @returns 解除隔离属性的结构化结果。
 * @author zhenghq
 */
export async function removeApplicationQuarantine(): Promise<MacOSQuarantineResult> {
  if (!isMac) return removeMacOSApplicationQuarantine()

  const result = await dialog.showMessageBox({
    type: 'warning',
    title: t('dialog.quarantine.title'),
    message: t('dialog.quarantine.message'),
    detail: t('dialog.quarantine.detail'),
    buttons: [t('common.cancel'), t('dialog.quarantine.confirm')],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  })
  if (result.response !== 1) {
    return { ok: false, message: t('dialog.quarantine.cancelled') }
  }
  return removeMacOSApplicationQuarantine()
}


/**
 * 保存钉钉公开配置和可选 ClientSecret，并在成功后广播脱敏设置。
 * @param patch 钉钉配置补丁。
 * @returns 保存后的脱敏设置。
 * @author zhenghq
 */
export function applyDingTalkConfig(patch: DingTalkConfigPatch): Settings {
  return getDingTalkConfiguration().applyPatch(patch)
}


/**
 * 显式清除钉钉 ClientSecret，并在成功后广播脱敏设置。
 * @returns 清除后的脱敏设置。
 * @author zhenghq
 */
export function clearDingTalkSecret(): Settings {
  return getDingTalkConfiguration().clearSecret()
}


/**
 * 检测钉钉安全存储、凭证和文本翻译链路。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkDingTalk(): Promise<DingTalkCheckStatus> {
  const configuration = getDingTalkConfiguration()
  if (configuration.getCredentialError()) {
    return Promise.resolve({
      ok: false,
      code: 'storage-unavailable',
      message: t('error.dingTalkCredentialsUnavailable')
    })
  }
  return checkDingTalkTranslation(configuration.getCredentialsSnapshot(false))
}


/**
 * 检测免订阅微软 Bing 在线翻译链路。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkMicrosoft(): Promise<MicrosoftCheckStatus> {
  return checkMicrosoftTranslation()
}


/**
 * 检测默认内置的 Bilibili Index-Translate 在线翻译链路。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkBilibiliIndex(): Promise<BilibiliIndexCheckStatus> {
  return checkBilibiliIndexTranslation()
}


/**
 * 保存 AI 公共配置及可选新 API Key，并在成功后广播脱敏设置。
 * @param patch AI 配置补丁。
 * @returns 保存后的脱敏设置。
 * @author zhenghq
 */
export function applyAiConfig(patch: AiConfigPatch): Settings {
  return getAiConfiguration().applyPatch(patch)
}


/**
 * 显式清除 AI API Key，并在成功后广播脱敏设置。
 * @returns 清除后的脱敏设置。
 * @author zhenghq
 */
export function clearAiApiKey(): Settings {
  return getAiConfiguration().clearApiKey()
}


/**
 * 根据当前 AI 配置加载模型列表。
 * @returns 结构化脱敏模型列表结果。
 * @author zhenghq
 */
export async function listAiModels(): Promise<AiModelListResult> {
  if (!aiModelDiscovery) throw new Error(t('app.serviceNotInitialized.aiModelDiscovery'))
  const settings = getSettings()
  return aiModelDiscovery.listModels({
    protocol: settings.aiProtocol,
    baseUrl: settings.aiBaseUrl,
    apiKey: getAiConfiguration().getApiKey()
  })
}


/**
 * 检测 AI 配置能否完成一次最小翻译请求。
 * @returns 结构化脱敏检测状态。
 * @author zhenghq
 */
export function checkAi(): Promise<AiCheckStatus> {
  if (!aiCheckService) throw new Error(t('app.serviceNotInitialized.aiCheck'))
  return aiCheckService.check({
    settings: getSettings(),
    apiKey: getAiConfiguration().getApiKey()
  })
}
