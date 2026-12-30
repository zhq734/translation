import type { OpenAIRealtimeConfigPatch, Settings } from '../../../../shared/types'
import type { OpenAIRealtimeApiKeyReadResult } from './openAIRealtimeCredentials'

/** OpenAI Realtime 配置服务使用的凭证存储最小接口。 */
export interface OpenAIRealtimeCredentialStoreAdapter {
  /** 读取已保存的 API Key。 */
  readApiKey(): OpenAIRealtimeApiKeyReadResult
  /** 安全保存新的 API Key。 */
  saveApiKey(apiKey: string): void
  /** 显式清除 API Key。 */
  clearApiKey(): void
}

/** OpenAI Realtime 配置服务依赖。 */
export interface OpenAIRealtimeConfigurationDependencies {
  /** 获取当前公开设置。 */
  getSettings(): Settings
  /** 持久化公开设置补丁。 */
  saveSettings(patch: Partial<Settings>): Settings
  /** 安全凭证存储。 */
  credentialStore: OpenAIRealtimeCredentialStoreAdapter
  /** 配置成功后广播公开设置。 */
  onSettingsChanged?(settings: Settings): void
  /** ASR 配置变化后重置实时字幕运行时。 */
  resetRealtimeSubtitleRuntime?(): void
}

/**
 * 管理 OpenAI Realtime 转写的公开配置和 API Key 凭证。
 * @param dependencies 设置、凭证、广播和运行时重置依赖。
 * @returns OpenAI Realtime 配置服务实例。
 * @author zhenghq
 */
export class OpenAIRealtimeConfigurationService {
  private apiKey: string | null = null

  /**
   * 创建 OpenAI Realtime 配置服务。
   * @param dependencies 设置、凭证、广播和运行时重置依赖。
   * @author zhenghq
   */
  constructor(private readonly dependencies: OpenAIRealtimeConfigurationDependencies) {}

  /**
   * 加载安全凭证并同步公开的已配置标记。
   * @returns 同步后的公开设置。
   * @author zhenghq
   */
  initialize(): Settings {
    const loaded = this.dependencies.credentialStore.readApiKey()
    this.apiKey = loaded.apiKey
    const settings = this.dependencies.getSettings()
    if (
      settings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured === loaded.configured
    ) {
      return settings
    }
    return this.dependencies.saveSettings({
      realtimeSubtitleOpenAIRealtimeApiKeyConfigured: loaded.configured
    })
  }

  /**
   * 应用 OpenAI Realtime 配置补丁；空 API Key 保留旧值，设置保存失败时回滚凭证。
   * @param patch WebSocket 地址、模型和可选新 API Key。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  configure(patch: OpenAIRealtimeConfigPatch): Settings {
    const previousSettings = this.dependencies.getSettings()
    const previousApiKey = this.apiKey
    const submittedKey = typeof patch.apiKey === 'string' ? patch.apiKey.trim() : ''
    const nextApiKey = submittedKey || previousApiKey
    const keyChanged = Boolean(submittedKey) && submittedKey !== previousApiKey
    const nextPatch: Partial<Settings> = {
      realtimeSubtitleOpenAIRealtimeUrl: patch.url === undefined
        ? previousSettings.realtimeSubtitleOpenAIRealtimeUrl
        : patch.url,
      realtimeSubtitleOpenAIRealtimeModel: patch.model === undefined
        ? previousSettings.realtimeSubtitleOpenAIRealtimeModel
        : patch.model,
      realtimeSubtitleOpenAIRealtimeApiKeyConfigured: nextApiKey != null
    }
    const configurationChanged = keyChanged ||
      nextPatch.realtimeSubtitleOpenAIRealtimeUrl !==
        previousSettings.realtimeSubtitleOpenAIRealtimeUrl ||
      nextPatch.realtimeSubtitleOpenAIRealtimeModel !==
        previousSettings.realtimeSubtitleOpenAIRealtimeModel ||
      nextPatch.realtimeSubtitleOpenAIRealtimeApiKeyConfigured !==
        previousSettings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured

    if (keyChanged) this.dependencies.credentialStore.saveApiKey(submittedKey)
    let settings: Settings
    try {
      settings = this.dependencies.saveSettings(nextPatch)
    } catch (error) {
      if (keyChanged) this.restoreApiKey(previousApiKey)
      throw error
    }

    this.apiKey = nextApiKey
    if (configurationChanged) this.dependencies.resetRealtimeSubtitleRuntime?.()
    this.dependencies.onSettingsChanged?.(settings)
    return settings
  }

  /**
   * 显式清除 OpenAI Realtime API Key，并在设置保存失败时恢复旧凭证。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearApiKey(): Settings {
    const previousSettings = this.dependencies.getSettings()
    const previousApiKey = this.apiKey
    this.dependencies.credentialStore.clearApiKey()

    let settings: Settings
    try {
      settings = this.dependencies.saveSettings({
        realtimeSubtitleOpenAIRealtimeApiKeyConfigured: false
      })
    } catch (error) {
      this.restoreApiKey(previousApiKey)
      throw error
    }

    this.apiKey = null
    if (
      previousApiKey != null ||
      previousSettings.realtimeSubtitleOpenAIRealtimeApiKeyConfigured
    ) {
      this.dependencies.resetRealtimeSubtitleRuntime?.()
    }
    this.dependencies.onSettingsChanged?.(settings)
    return settings
  }

  /**
   * 获取当前主进程使用的 OpenAI Realtime API Key 快照。
   * @returns 解密后的 API Key 或 null。
   * @author zhenghq
   */
  getApiKey(): string | null {
    return this.apiKey
  }

  /**
   * 在设置保存失败后恢复旧凭证。
   * @param previousApiKey 之前的 API Key。
   * @returns 无返回值。
   * @author zhenghq
   */
  private restoreApiKey(previousApiKey: string | null): void {
    this.apiKey = previousApiKey
    try {
      if (previousApiKey) this.dependencies.credentialStore.saveApiKey(previousApiKey)
      else this.dependencies.credentialStore.clearApiKey()
    } catch {
      // 回滚失败不能暴露 API Key；内存状态仍恢复到上一份配置。
    }
  }
}
