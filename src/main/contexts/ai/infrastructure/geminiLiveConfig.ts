import type { GeminiLiveConfigPatch, Settings } from '../../../../shared/types'
import {
  CredentialConfigurationService,
  type CredentialStoreAdapter
} from '../../core/application/credentialConfigurationService'
import type { GeminiLiveApiKeyReadResult } from './geminiLiveCredentials'

/** Gemini Live 配置服务使用的凭证存储最小接口。 */
export interface GeminiLiveCredentialStoreAdapter {
  /** 读取已保存的 API Key。 */
  readApiKey(): GeminiLiveApiKeyReadResult
  /** 安全保存新的 API Key。 */
  saveApiKey(apiKey: string): void
  /** 显式清除 API Key。 */
  clearApiKey(): void
}

/** Gemini Live 配置服务依赖。 */
export interface GeminiLiveConfigurationDependencies {
  /** 获取当前公开设置。 */
  getSettings(): Settings
  /** 持久化公开设置补丁。 */
  saveSettings(patch: Partial<Settings>): Settings
  /** 安全凭证存储。 */
  credentialStore: GeminiLiveCredentialStoreAdapter
  /** 配置成功后广播公开设置。 */
  onSettingsChanged?(settings: Settings): void
  /** ASR 配置变化后重置实时字幕运行时。 */
  resetRealtimeSubtitleRuntime?(): void
}

/**
 * 管理 Gemini Live 原生翻译的公开配置和 API Key 凭证。
 * 通用事务逻辑由 {@link CredentialConfigurationService} 提供。
 * @author zhenghq
 */
export class GeminiLiveConfigurationService {
  private readonly configuration: CredentialConfigurationService<GeminiLiveConfigPatch>

  /**
   * 创建 Gemini Live 配置服务。
   * @param dependencies 设置、凭证、广播和运行时重置依赖。
   * @author zhenghq
   */
  constructor(private readonly dependencies: GeminiLiveConfigurationDependencies) {
    const credentialStore: CredentialStoreAdapter = {
      read: () => {
        const loaded = this.dependencies.credentialStore.readApiKey()
        return { configured: loaded.configured, value: loaded.apiKey, error: loaded.error }
      },
      save: (value) => this.dependencies.credentialStore.saveApiKey(value),
      clear: () => this.dependencies.credentialStore.clearApiKey()
    }
    this.configuration = new CredentialConfigurationService<GeminiLiveConfigPatch>(
      {
        getSettings: () => this.dependencies.getSettings(),
        saveSettings: (patch) => this.dependencies.saveSettings(patch),
        credentialStore,
        onSettingsChanged: (settings) => this.dependencies.onSettingsChanged?.(settings),
        resetRuntime: () => this.dependencies.resetRealtimeSubtitleRuntime?.()
      },
      {
        configuredField: 'realtimeSubtitleGeminiApiKeyConfigured',
        submittedCredential: (patch) => (typeof patch.apiKey === 'string' ? patch.apiKey : ''),
        buildPatch: (patch, { previousSettings, nextCredential }) => {
          const fields: Partial<Settings> = {
            realtimeSubtitleGeminiUrl:
              patch.url === undefined ? previousSettings.realtimeSubtitleGeminiUrl : patch.url,
            realtimeSubtitleGeminiModel:
              patch.model === undefined
                ? previousSettings.realtimeSubtitleGeminiModel
                : patch.model
          }
          const configurationChanged =
            fields.realtimeSubtitleGeminiUrl !== previousSettings.realtimeSubtitleGeminiUrl ||
            fields.realtimeSubtitleGeminiModel !==
              previousSettings.realtimeSubtitleGeminiModel ||
            (nextCredential != null) !== previousSettings.realtimeSubtitleGeminiApiKeyConfigured
          return { fields, configurationChanged }
        }
      }
    )
  }

  /**
   * 加载安全凭证并同步公开的已配置标记。
   * @returns 同步后的公开设置。
   * @author zhenghq
   */
  initialize(): Settings {
    return this.configuration.initialize()
  }

  /**
   * 应用 Gemini Live 配置补丁；空 API Key 保留旧值，设置保存失败时回滚凭证。
   * @param patch WebSocket 地址、模型和可选新 API Key。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  configure(patch: GeminiLiveConfigPatch): Settings {
    return this.configuration.applyPatch(patch)
  }

  /**
   * 显式清除 Gemini API Key，并在设置保存失败时恢复旧凭证。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearApiKey(): Settings {
    return this.configuration.clearCredential()
  }

  /**
   * 获取当前主进程使用的 Gemini API Key 快照。
   * @returns 解密后的 API Key 或 null。
   * @author zhenghq
   */
  getApiKey(): string | null {
    return this.configuration.getCredential()
  }
}
