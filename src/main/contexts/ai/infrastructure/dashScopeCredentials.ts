import type { SafeStorageAdapter } from './dingtalkCredentials'
import { EncryptedCredentialStore } from '../../core/infrastructure/encryptedCredentialStore'

/** DashScope 凭证读取结果，只在主进程内部携带 API Key。 */
export interface DashScopeApiKeyReadResult {
  /** 是否存在可用的 API Key。 */
  configured: boolean
  /** 解密后的 API Key；公开设置不会包含该字段。 */
  apiKey: string | null
  /** 脱敏错误提示。 */
  error?: string
}

/**
 * 使用 Electron safeStorage 安全保存 DashScope API Key（委托通用加密凭证存储组件）。
 * @author zhenghq
 */
export class DashScopeCredentialStore {
  private readonly store: EncryptedCredentialStore

  /**
   * 创建 DashScope 凭证存储。
   * @param path 凭证文件路径。
   * @param safeStorage 可注入的安全存储实现。
   * @author zhenghq
   */
  constructor(path: string, safeStorage: SafeStorageAdapter) {
    this.store = new EncryptedCredentialStore({
      path,
      field: 'dashScopeApiKey',
      safeStorage,
      label: 'dashscope',
      messages: {
        readUnavailable: 'settings.realtimeSubtitle.credentials.secureStorageUnavailableRead',
        readFailed: 'settings.realtimeSubtitle.credentials.readFailed',
        writeUnavailable: 'settings.realtimeSubtitle.credentials.secureStorageUnavailableSave'
      }
    })
  }

  /**
   * 读取并解密 DashScope API Key，异常只返回脱敏错误。
   * @returns 凭证配置状态和主进程内部 API Key。
   * @author zhenghq
   */
  readApiKey(): DashScopeApiKeyReadResult {
    const result = this.store.read()
    return result.error === undefined
      ? { configured: result.configured, apiKey: result.value }
      : { configured: result.configured, apiKey: result.value, error: result.error }
  }

  /**
   * 加密并原子写入新的 DashScope API Key；空值不会覆盖旧凭证。
   * @param apiKey 待保存的 API Key。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveApiKey(apiKey: string): void {
    this.store.save(apiKey)
  }

  /**
   * 显式删除持久化的 DashScope API Key。
   * @returns 无返回值。
   * @author zhenghq
   */
  clearApiKey(): void {
    this.store.clear()
  }
}
