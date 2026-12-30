/**
 * 设置页实时字幕状态渲染职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { RealtimeSubtitleSnapshot } from '../../../../../shared/types'
import { realtimeSubtitleAsrProvider, realtimeSubtitleDashScopeSettings, realtimeSubtitleDeepgramSettings, realtimeSubtitleGeminiSettings, realtimeSubtitleOpenAIRealtimeSettings, realtimeSubtitlePause, realtimeSubtitleResume, realtimeSubtitleStart, realtimeSubtitleStatus, realtimeSubtitleStop, realtimeSubtitleWebSocketSettings, realtimeSubtitleWhisperSettings } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'

let latestRealtimeSubtitleStatus: RealtimeSubtitleSnapshot | null = null

/**
 * 根据当前 provider 切换实时字幕各识别服务的配置区显示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderRealtimeSubtitleProviderSettings(): void {
  const deepgramSelected = realtimeSubtitleAsrProvider.value === 'deepgram'
  const whisperSelected = realtimeSubtitleAsrProvider.value === 'whisper'
  const websocketSelected = realtimeSubtitleAsrProvider.value === 'websocket'
  const dashScopeSelected = realtimeSubtitleAsrProvider.value === 'alibaba'
    || realtimeSubtitleAsrProvider.value === 'custom-dashscope'
  const openAIRealtimeSelected = realtimeSubtitleAsrProvider.value === 'custom-openai'
  const geminiSelected = realtimeSubtitleAsrProvider.value === 'gemini'
  realtimeSubtitleDeepgramSettings.hidden = !deepgramSelected
  realtimeSubtitleWhisperSettings.hidden = !whisperSelected
  realtimeSubtitleWebSocketSettings.hidden = !websocketSelected
  realtimeSubtitleDashScopeSettings.hidden = !dashScopeSelected
  realtimeSubtitleOpenAIRealtimeSettings.hidden = !openAIRealtimeSelected
  realtimeSubtitleGeminiSettings.hidden = !geminiSelected
}

/**
 * 将实时字幕快照渲染为状态文字与按钮可用性。
 * @param snapshot 主进程返回的实时字幕快照。
 * @param force 是否强制重渲染，用于界面语言切换等需要刷新文案的场景。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderRealtimeSubtitleStatus(snapshot: RealtimeSubtitleSnapshot, force = false): void {
  const previous = latestRealtimeSubtitleStatus
  latestRealtimeSubtitleStatus = snapshot
  if (
    !force &&
    previous &&
    previous.state === snapshot.state &&
    previous.error === snapshot.error &&
    previous.errorCode === snapshot.errorCode &&
    previous.audioActivity === snapshot.audioActivity
  ) {
    return
  }
  const statusKeys: Record<RealtimeSubtitleSnapshot['state'], string> = {
    idle: 'settings.realtimeSubtitle.status.idle',
    starting: 'settings.realtimeSubtitle.status.starting',
    running: 'settings.realtimeSubtitle.status.running',
    paused: 'settings.realtimeSubtitle.status.paused',
    stopping: 'settings.realtimeSubtitle.status.stopping'
  }
  const errorKeys: Record<string, string> = {
    'permission-denied': 'settings.realtimeSubtitle.error.permissionDenied',
    'device-unavailable': 'settings.realtimeSubtitle.error.deviceUnavailable',
    'unsupported-platform': 'settings.realtimeSubtitle.error.unsupportedPlatform',
    network: 'settings.realtimeSubtitle.error.network',
    auth: 'settings.realtimeSubtitle.error.auth',
    'invalid-request': 'settings.realtimeSubtitle.error.invalidRequest',
    'sidecar-unavailable': 'settings.realtimeSubtitle.error.sidecarUnavailable',
    unknown: 'settings.realtimeSubtitle.error.unknown'
  }
  const errorText = snapshot.error
    ? t(errorKeys[snapshot.errorCode ?? 'unknown'] ?? 'settings.realtimeSubtitle.error.unknown')
    : ''
  realtimeSubtitleStatus.textContent = snapshot.error
    ? snapshot.errorCode === 'sidecar-unavailable' && snapshot.error !== errorText
      ? `${errorText}（${snapshot.error}）`
      : errorText
    : snapshot.state === 'running' && snapshot.audioActivity === 'speech-pending'
      ? t('settings.realtimeSubtitle.waitingForSpeech')
      : t(statusKeys[snapshot.state])
  realtimeSubtitleStatus.className = snapshot.error
    ? 'status realtime-subtitle-status error'
    : 'status realtime-subtitle-status'
  realtimeSubtitleStatus.dataset.state = snapshot.state
  realtimeSubtitleStart.disabled = snapshot.state !== 'idle'
  realtimeSubtitlePause.disabled = snapshot.state !== 'running'
  realtimeSubtitleResume.disabled = snapshot.state !== 'paused'
  realtimeSubtitleStop.disabled = snapshot.state === 'idle'
}

export { latestRealtimeSubtitleStatus, renderRealtimeSubtitleProviderSettings, renderRealtimeSubtitleStatus }
