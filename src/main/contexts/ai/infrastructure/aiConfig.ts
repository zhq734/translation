import type { AiConfigPatch, Settings } from '../../../../shared/types'
import { normalizeAiTranslationModels } from '../../../../shared/contexts/settings/domain/settingsDefaults'
import {
  CredentialConfigurationService,
  type CredentialStoreAdapter
} from '../../core/application/credentialConfigurationService'
import type { AiApiKeyReadResult } from './aiCredentials'

/** AI 配置服务使用的凭证存储最小接口。 */
export interface AiCredentialStoreAdapter {
  /** 读取已保存的 API Key。 */
  readApiKey(): AiApiKeyReadResult
  /** 安全保存新的 API Key。 */
  saveApiKey(apiKey: string): void
  /** 显式清除 API Key。 */
  clearApiKey(): void
}

/** AI 配置服务依赖。 */
export interface AiConfigurationDependencies {
  /** 获取当前公开设置。 */
  getSettings(): Settings
  /** 持久化公开设置补丁。 */
  saveSettings(patch: Partial<Settings>): Settings
  /** 安全凭证存储。 */
  credentialStore: AiCredentialStoreAdapter
  /** 配置成功后广播公开设置。 */
  onSettingsChanged?(settings: Settings): void
  /** AI 相关配置变化后清理翻译运行时。 */
  resetTranslationRuntime?(): void
}

/**
 * 管理 AI 公开设置和 API Key 凭证，保证失败时不发布半成品运行时状态。
 * 通用事务逻辑由 {@link CredentialConfigurationService} 提供。
 * @author zhenghq
 */
export class AiConfigurationService {
  private readonly configuration: CredentialConfigurationService<AiConfigPatch>

  /**
   * 创建 AI 配置服务。
   * @param dependencies 设置、凭证、广播和运行时重置依赖。
   * @author zhenghq
   */
  constructor(private readonly dependencies: AiConfigurationDependencies) {
    const credentialStore: CredentialStoreAdapter = {
      read: () => {
        const loaded = this.dependencies.credentialStore.readApiKey()
        return { configured: loaded.configured, value: loaded.apiKey, error: loaded.error }
      },
      save: (value) => this.dependencies.credentialStore.saveApiKey(value),
      clear: () => this.dependencies.credentialStore.clearApiKey()
    }
    this.configuration = new CredentialConfigurationService<AiConfigPatch>(
      {
        getSettings: () => this.dependencies.getSettings(),
        saveSettings: (patch) => this.dependencies.saveSettings(patch),
        credentialStore,
        onSettingsChanged: (settings) => this.dependencies.onSettingsChanged?.(settings),
        resetRuntime: () => this.dependencies.resetTranslationRuntime?.()
      },
      {
        configuredField: 'aiApiKeyConfigured',
        submittedCredential: (patch) => (typeof patch.apiKey === 'string' ? patch.apiKey : ''),
        buildPatch: (patch, { previousSettings }) => {
          const nextModels = patch.models !== undefined
            ? normalizeAiTranslationModels(patch.models)
            : patch.model !== undefined
              ? patch.model.trim()
                ? previousSettings.aiTranslationModels.length
                  ? [
                      {
                        ...previousSettings.aiTranslationModels[0],
                        model: patch.model.trim(),
                        name:
                          previousSettings.aiTranslationModels[0].name ===
                          previousSettings.aiTranslationModels[0].model
                            ? patch.model.trim()
                            : previousSettings.aiTranslationModels[0].name
                      },
                      ...previousSettings.aiTranslationModels.slice(1)
                    ]
                  : [{ id: `legacy-${patch.model.trim()}`, name: patch.model.trim(), model: patch.model.trim() }]
                : []
              : previousSettings.aiTranslationModels
          const fields: Partial<Settings> = {
            aiEnabled: typeof patch.enabled === 'boolean' ? patch.enabled : previousSettings.aiEnabled,
            aiProtocol: patch.protocol === undefined ? previousSettings.aiProtocol : patch.protocol,
            aiBaseUrl: patch.baseUrl === undefined ? previousSettings.aiBaseUrl : patch.baseUrl,
            aiModel:
              patch.models !== undefined
                ? nextModels[0]?.model ?? ''
                : patch.model === undefined
                  ? previousSettings.aiModel
                  : patch.model,
            aiTranslationModels: nextModels,
            aiStreamEnabled: patch.stream === undefined ? previousSettings.aiStreamEnabled : patch.stream
          }
          const configurationChanged =
            fields.aiEnabled !== previousSettings.aiEnabled ||
            fields.aiProtocol !== previousSettings.aiProtocol ||
            fields.aiBaseUrl !== previousSettings.aiBaseUrl ||
            fields.aiModel !== previousSettings.aiModel ||
            JSON.stringify(fields.aiTranslationModels ?? previousSettings.aiTranslationModels) !==
              JSON.stringify(previousSettings.aiTranslationModels)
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
   * 应用 AI 配置补丁；空 API Key 保留旧值，失败时回滚已写入的凭证。
   * @param patch AI 启用状态、协议、Base URL、模型和可选新 API Key。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  applyPatch(patch: AiConfigPatch): Settings {
    return this.configuration.applyPatch(patch)
  }

  /**
   * 显式清除 API Key，并在公开设置保存失败时恢复旧凭证。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearApiKey(): Settings {
    return this.configuration.clearCredential()
  }

  /**
   * 获取当前主进程使用的 API Key 快照。
   * @returns 解密后的 API Key 或 null。
   * @author zhenghq
   */
  getApiKey(): string | null {
    return this.configuration.getCredential()
  }
}
