import type { SafeStorageAdapter } from './dingtalkCredentials'
import { EncryptedCredentialStore } from '../../core/infrastructure/encryptedCredentialStore'

/** Gemini Live API Key 读取结果，只在主进程内部携带明文密钥。 */
export interface GeminiLiveApiKeyReadResult {
  /** 是否存在可用的 API Key。 */
  configured: boolean
  /** 解密后的 API Key；公开设置不会包含该字段。 */
  apiKey: string | null
  /** 脱敏错误提示。 */
  error?: string
}

/**
 * 使用 Electron safeStorage 安全保存 Gemini Live API Key（委托通用加密凭证存储组件）。
 * @author zhenghq
 */
export class GeminiLiveCredentialStore {
  private readonly store: EncryptedCredentialStore

  /**
   * 创建 Gemini Live 凭证存储。
   * @param path 凭证文件路径。
   * @param safeStorage 可注入的安全存储实现。
   * @author zhenghq
   */
  constructor(path: string, safeStorage: SafeStorageAdapter) {
    this.store = new EncryptedCredentialStore({
      path,
      field: 'geminiApiKey',
      safeStorage,
      label: 'gemini live',
      messages: {
        readUnavailable: 'settings.realtimeSubtitle.credentials.secureStorageUnavailableRead',
        readFailed: 'settings.realtimeSubtitle.credentials.readFailed',
        writeUnavailable: 'settings.realtimeSubtitle.credentials.secureStorageUnavailableSave'
      }
    })
  }

  /**
   * 读取并解密 Gemini API Key，异常只返回脱敏错误。
   * @returns 凭证配置状态和主进程内部 API Key。
   * @author zhenghq
   */
  readApiKey(): GeminiLiveApiKeyReadResult {
    const result = this.store.read()
    return result.error === undefined
      ? { configured: result.configured, apiKey: result.value }
      : { configured: result.configured, apiKey: result.value, error: result.error }
  }

  /**
   * 加密并原子写入新的 Gemini API Key；空值不会覆盖旧凭证。
   * @param apiKey 待保存的 API Key。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveApiKey(apiKey: string): void {
    this.store.save(apiKey)
  }

  /**
   * 显式删除持久化的 Gemini API Key。
   * @returns 无返回值。
   * @author zhenghq
   */
  clearApiKey(): void {
    this.store.clear()
  }
}
