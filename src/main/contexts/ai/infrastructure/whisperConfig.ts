import type { Settings, WhisperConfigPatch } from '../../../../shared/types'
import {
  CredentialConfigurationService,
  type CredentialStoreAdapter
} from '../../core/application/credentialConfigurationService'
import type { WhisperApiKeyReadResult } from './whisperCredentials'

/** Whisper 配置服务使用的凭证存储最小接口。 */
export interface WhisperCredentialStoreAdapter {
  /** 读取已保存的 API Key。 */
  readApiKey(): WhisperApiKeyReadResult
  /** 安全保存新的 API Key。 */
  saveApiKey(apiKey: string): void
  /** 显式清除 API Key。 */
  clearApiKey(): void
}

/** Whisper 配置服务依赖。 */
export interface WhisperConfigurationDependencies {
  /** 获取当前公开设置。 */
  getSettings(): Settings
  /** 持久化公开设置补丁。 */
  saveSettings(patch: Partial<Settings>): Settings
  /** 安全凭证存储。 */
  credentialStore: WhisperCredentialStoreAdapter
  /** 配置成功后广播公开设置。 */
  onSettingsChanged?(settings: Settings): void
  /** ASR 配置变化后重置实时字幕运行时。 */
  resetRealtimeSubtitleRuntime?(): void
}

/**
 * 管理 Whisper 本地/云端 OpenAI 兼容服务的公开配置和可选 API Key。
 * 通用事务逻辑由 {@link CredentialConfigurationService} 提供。
 * @author zhenghq
 */
export class WhisperConfigurationService {
  private readonly configuration: CredentialConfigurationService<WhisperConfigPatch>

  /**
   * 创建 Whisper 配置服务。
   * @param dependencies 设置、凭证、广播和运行时重置依赖。
   * @author zhenghq
   */
  constructor(private readonly dependencies: WhisperConfigurationDependencies) {
    const credentialStore: CredentialStoreAdapter = {
      read: () => {
        const loaded = this.dependencies.credentialStore.readApiKey()
        return { configured: loaded.configured, value: loaded.apiKey, error: loaded.error }
      },
      save: (value) => this.dependencies.credentialStore.saveApiKey(value),
      clear: () => this.dependencies.credentialStore.clearApiKey()
    }
    this.configuration = new CredentialConfigurationService<WhisperConfigPatch>(
      {
        getSettings: () => this.dependencies.getSettings(),
        saveSettings: (patch) => this.dependencies.saveSettings(patch),
        credentialStore,
        onSettingsChanged: (settings) => this.dependencies.onSettingsChanged?.(settings),
        resetRuntime: () => this.dependencies.resetRealtimeSubtitleRuntime?.()
      },
      {
        configuredField: 'realtimeSubtitleWhisperApiKeyConfigured',
        submittedCredential: (patch) => (typeof patch.apiKey === 'string' ? patch.apiKey : ''),
        buildPatch: (patch, { previousSettings, nextCredential }) => {
          const fields: Partial<Settings> = {
            realtimeSubtitleWhisperBaseUrl:
              patch.baseUrl === undefined
                ? previousSettings.realtimeSubtitleWhisperBaseUrl
                : patch.baseUrl,
            realtimeSubtitleWhisperModel:
              patch.model === undefined ? previousSettings.realtimeSubtitleWhisperModel : patch.model
          }
          const configurationChanged =
            fields.realtimeSubtitleWhisperBaseUrl !==
              previousSettings.realtimeSubtitleWhisperBaseUrl ||
            fields.realtimeSubtitleWhisperModel !== previousSettings.realtimeSubtitleWhisperModel ||
            (nextCredential != null) !== previousSettings.realtimeSubtitleWhisperApiKeyConfigured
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
   * 应用 Whisper 配置补丁；空 API Key 保留旧值，设置保存失败时回滚凭证。
   * @param patch Base URL、模型和可选新 API Key。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  configure(patch: WhisperConfigPatch): Settings {
    return this.configuration.applyPatch(patch)
  }

  /**
   * 显式清除 Whisper API Key；清除后本地无鉴权服务仍可继续使用。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearApiKey(): Settings {
    return this.configuration.clearCredential()
  }

  /**
   * 获取当前主进程使用的 Whisper API Key 快照。
   * @returns 解密后的 API Key 或 null。
   * @author zhenghq
   */
  getApiKey(): string | null {
    return this.configuration.getCredential()
  }
}
