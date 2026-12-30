/**
 * 设置页实时字幕配置保存与控制职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { RealtimeSubtitleAudioSource, RealtimeSubtitleDisplayMode, Settings } from '../../../../../shared/types'
import { formatKeyboardAccelerator } from '../../../../../shared/contexts/core/domain/keyboardAccelerator'
import { realtimeSubtitleAsrProvider, realtimeSubtitleAudioSource, realtimeSubtitleClickThrough, realtimeSubtitleDashScopeApiKey, realtimeSubtitleDashScopeModel, realtimeSubtitleDashScopeUrl, realtimeSubtitleDeepgramApiKey, realtimeSubtitleDisplayMode, realtimeSubtitleFontSize, realtimeSubtitleGeminiApiKey, realtimeSubtitleGeminiModel, realtimeSubtitleGeminiUrl, realtimeSubtitleHideAfter, realtimeSubtitleHotkey, realtimeSubtitleOpenAIRealtimeApiKey, realtimeSubtitleOpenAIRealtimeModel, realtimeSubtitleOpenAIRealtimeUrl, realtimeSubtitleRecognitionLang, realtimeSubtitleTextColor, realtimeSubtitleWebSocketUrl, realtimeSubtitleWhisperApiKey, realtimeSubtitleWhisperBaseUrl, realtimeSubtitleWhisperModel } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'
import { renderRealtimeSubtitleStatus } from '../presentation/settingsRealtimeSubtitleView'
import { flash, renderSettings, save } from './settingsLifecycle'

/**
 * 保存实时字幕的音频来源、识别语言、显示模式与外观设置。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveRealtimeSubtitleSettings(): void {
  void save({
    realtimeSubtitleAudioSource: realtimeSubtitleAudioSource.value as RealtimeSubtitleAudioSource,
    realtimeSubtitleAsrProvider: realtimeSubtitleAsrProvider.value as Settings['realtimeSubtitleAsrProvider'],
    realtimeSubtitleWebSocketUrl: realtimeSubtitleWebSocketUrl.value.trim(),
    realtimeSubtitleRecognitionLang: realtimeSubtitleRecognitionLang.value,
    realtimeSubtitleDisplayMode: realtimeSubtitleDisplayMode.value as RealtimeSubtitleDisplayMode,
    realtimeSubtitleFontSize: Number(realtimeSubtitleFontSize.value),
    realtimeSubtitleHideAfterMs: Number(realtimeSubtitleHideAfter.value) * 1000,
    realtimeSubtitleTextColor: realtimeSubtitleTextColor.value,
    realtimeSubtitleClickThrough: realtimeSubtitleClickThrough.checked
  })
}

/**
 * 保存实时字幕全局快捷键。
 * @returns 无返回值。
 * @author zhenghq
 */
function saveRealtimeSubtitleHotkey(): void {
  void save({ realtimeSubtitleHotkey: realtimeSubtitleHotkey.value.trim() })
}

/**
 * 保存 Deepgram ASR 的新 API Key，成功后清空密码输入框。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleDeepgramConfig(): Promise<void> {
  const apiKey = realtimeSubtitleDeepgramApiKey.value.trim()
  if (!apiKey) return
  try {
    const settings = await window.api.setDeepgramConfig({ apiKey })
    realtimeSubtitleDeepgramApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 Deepgram ASR API Key，并刷新脱敏状态。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleDeepgramConfig(): Promise<void> {
  try {
    const settings = await window.api.clearDeepgramApiKey()
    realtimeSubtitleDeepgramApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 Whisper Base URL、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleWhisperConfig(): Promise<void> {
  try {
    const settings = await window.api.setWhisperConfig({
      baseUrl: realtimeSubtitleWhisperBaseUrl.value.trim(),
      model: realtimeSubtitleWhisperModel.value.trim(),
      ...(realtimeSubtitleWhisperApiKey.value.trim()
        ? { apiKey: realtimeSubtitleWhisperApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleWhisperApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 Whisper API Key，并保留本地服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleWhisperConfig(): Promise<void> {
  try {
    const settings = await window.api.clearWhisperApiKey()
    realtimeSubtitleWhisperApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 DashScope 实时 ASR 地址、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleDashScopeConfig(): Promise<void> {
  try {
    const settings = await window.api.setDashScopeConfig({
      url: realtimeSubtitleDashScopeUrl.value.trim(),
      model: realtimeSubtitleDashScopeModel.value.trim(),
      ...(realtimeSubtitleDashScopeApiKey.value.trim()
        ? { apiKey: realtimeSubtitleDashScopeApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleDashScopeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 DashScope API Key，并保留服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleDashScopeConfig(): Promise<void> {
  try {
    const settings = await window.api.clearDashScopeApiKey()
    realtimeSubtitleDashScopeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 OpenAI Realtime 转写地址、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleOpenAIRealtimeConfig(): Promise<void> {
  try {
    const settings = await window.api.setOpenAIRealtimeConfig({
      url: realtimeSubtitleOpenAIRealtimeUrl.value.trim(),
      model: realtimeSubtitleOpenAIRealtimeModel.value.trim(),
      ...(realtimeSubtitleOpenAIRealtimeApiKey.value.trim()
        ? { apiKey: realtimeSubtitleOpenAIRealtimeApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleOpenAIRealtimeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 OpenAI Realtime API Key，并保留服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleOpenAIRealtimeConfig(): Promise<void> {
  try {
    const settings = await window.api.clearOpenAIRealtimeApiKey()
    realtimeSubtitleOpenAIRealtimeApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 保存 Gemini Live 地址、模型和可选的新 API Key。
 * @returns 保存完成后的 Promise。
 * @author zhenghq
 */
async function saveRealtimeSubtitleGeminiConfig(): Promise<void> {
  try {
    const settings = await window.api.setGeminiLiveConfig({
      url: realtimeSubtitleGeminiUrl.value.trim(),
      model: realtimeSubtitleGeminiModel.value.trim(),
      ...(realtimeSubtitleGeminiApiKey.value.trim()
        ? { apiKey: realtimeSubtitleGeminiApiKey.value.trim() }
        : {})
    })
    realtimeSubtitleGeminiApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 清除已保存的 Gemini API Key，并保留服务地址与模型。
 * @returns 清除完成后的 Promise。
 * @author zhenghq
 */
async function clearRealtimeSubtitleGeminiConfig(): Promise<void> {
  try {
    const settings = await window.api.clearGeminiLiveApiKey()
    realtimeSubtitleGeminiApiKey.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

/**
 * 将键盘事件录入为实时字幕快捷键并立即保存。
 * @param event 用户按下的键盘事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleRealtimeSubtitleHotkeyKeydown(event: KeyboardEvent): void {
  event.preventDefault()
  event.stopPropagation()
  const accelerator = formatKeyboardAccelerator(event, navigator.platform)
  if (!accelerator) return
  realtimeSubtitleHotkey.value = accelerator
  saveRealtimeSubtitleHotkey()
}

/**
 * 清空实时字幕全局快捷键并立即保存。
 * @returns 无返回值。
 * @author zhenghq
 */
function clearRealtimeSubtitleHotkey(): void {
  realtimeSubtitleHotkey.value = ''
  saveRealtimeSubtitleHotkey()
}

/**
 * 调用主进程启动实时字幕并刷新界面状态。
 * @returns 启动完成后的 Promise。
 * @author zhenghq
 */
async function startRealtimeSubtitle(): Promise<void> {
  try {
    renderRealtimeSubtitleStatus(await window.api.startRealtimeSubtitle())
  } catch (error) {
    flash((error as Error).message || t('common.unknownError'), 'error')
  }
}

/**
 * 调用主进程暂停实时字幕并刷新界面状态。
 * @returns 暂停完成后的 Promise。
 * @author zhenghq
 */
async function pauseRealtimeSubtitle(): Promise<void> {
  renderRealtimeSubtitleStatus(await window.api.pauseRealtimeSubtitle())
}

/**
 * 调用主进程恢复实时字幕并刷新界面状态。
 * @returns 恢复完成后的 Promise。
 * @author zhenghq
 */
async function resumeRealtimeSubtitle(): Promise<void> {
  renderRealtimeSubtitleStatus(await window.api.resumeRealtimeSubtitle())
}

/**
 * 调用主进程停止实时字幕并刷新界面状态。
 * @returns 停止完成后的 Promise。
 * @author zhenghq
 */
async function stopRealtimeSubtitle(): Promise<void> {
  renderRealtimeSubtitleStatus(await window.api.stopRealtimeSubtitle())
}

/**
 * 打开 macOS 屏幕录制权限设置页，授权后需重启应用才会生效。
 * @returns 打开完成后的 Promise。
 * @author zhenghq
 */
async function openRealtimeSubtitleScreenRecordingSettings(): Promise<void> {
  try {
    await window.api.openRealtimeSubtitleScreenRecordingSettings()
  } catch (error) {
    flash((error as Error).message || t('common.unknownError'), 'error')
  }
}

export { saveRealtimeSubtitleSettings, saveRealtimeSubtitleHotkey, saveRealtimeSubtitleDeepgramConfig, clearRealtimeSubtitleDeepgramConfig, saveRealtimeSubtitleWhisperConfig, clearRealtimeSubtitleWhisperConfig, saveRealtimeSubtitleDashScopeConfig, clearRealtimeSubtitleDashScopeConfig, saveRealtimeSubtitleOpenAIRealtimeConfig, clearRealtimeSubtitleOpenAIRealtimeConfig, saveRealtimeSubtitleGeminiConfig, clearRealtimeSubtitleGeminiConfig, handleRealtimeSubtitleHotkeyKeydown, clearRealtimeSubtitleHotkey, startRealtimeSubtitle, pauseRealtimeSubtitle, resumeRealtimeSubtitle, stopRealtimeSubtitle, openRealtimeSubtitleScreenRecordingSettings }
