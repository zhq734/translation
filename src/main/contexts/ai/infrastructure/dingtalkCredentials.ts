import {
  EncryptedCredentialStore,
  type CredentialFileAdapter,
  type SafeStorageAdapter
} from '../../core/infrastructure/encryptedCredentialStore'

export type { CredentialFileAdapter, SafeStorageAdapter }

/** 钉钉凭证读取结果，只在主进程内部携带 Secret。 */
export interface DingTalkSecretReadResult {
  /** 是否存在可用的 Secret。 */
  configured: boolean
  /** 解密后的 Secret；公开快照不会包含该字段。 */
  secret: string | null
  /** 脱敏错误提示。 */
  error?: string
}

/**
 * 负责使用 Electron safeStorage 安全保存钉钉 ClientSecret（委托通用加密凭证存储组件）。
 * @author zhenghq
 */
export class DingTalkCredentialStore {
  private readonly store: EncryptedCredentialStore

  /**
   * 创建钉钉凭证存储。
   * @param path 凭证文件路径。
   * @param safeStorage 可注入的安全存储实现。
   * @param files 可注入的文件操作实现。
   * @author zhenghq
   */
  constructor(path: string, safeStorage: SafeStorageAdapter, files?: CredentialFileAdapter) {
    this.store = new EncryptedCredentialStore({
      path,
      field: 'dingTalkClientSecret',
      safeStorage,
      files,
      label: 'dingtalk',
      messages: {
        readUnavailable: 'dingtalk.credential.secureStorageUnavailableRead',
        readFailed: 'dingtalk.credential.readFailed',
        writeUnavailable: 'dingtalk.credential.secureStorageUnavailableSave'
      }
    })
  }

  /**
   * 读取并解密 ClientSecret，读取异常只返回脱敏错误。
   * @returns 凭证配置状态和主进程内部 Secret。
   * @author zhenghq
   */
  readSecret(): DingTalkSecretReadResult {
    const result = this.store.read()
    return result.error === undefined
      ? { configured: result.configured, secret: result.value }
      : { configured: result.configured, secret: result.value, error: result.error }
  }

  /**
   * 加密并原子写入新的 ClientSecret；空值不会覆盖旧凭证。
   * @param secret 待保存的 ClientSecret。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveSecret(secret: string): void {
    this.store.save(secret)
  }

  /**
   * 显式删除持久化的 ClientSecret。
   * @returns 无返回值。
   * @author zhenghq
   */
  clearSecret(): void {
    this.store.clear()
  }
}
