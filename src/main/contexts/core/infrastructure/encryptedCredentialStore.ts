import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { dirname } from 'node:path'
import { translateMain } from '../application/messages'

/** Electron safeStorage 所需的最小依赖接口，便于单元测试注入假实现。 */
export interface SafeStorageAdapter {
  /** 判断当前系统是否可以安全加密。 */
  isEncryptionAvailable(): boolean
  /** 加密明文 Secret。 */
  encryptString(value: string): Buffer
  /** 解密密文。 */
  decryptString(value: Buffer): string
}

/** 凭证文件的最小磁盘依赖接口。 */
export interface CredentialFileAdapter {
  /** 判断文件是否存在。 */
  exists(path: string): boolean
  /** 读取文件内容。 */
  read(path: string): string
  /** 确保目录存在。 */
  mkdir(path: string): void
  /** 写入文件内容。 */
  write(path: string, content: string): void
  /** 原子替换文件。 */
  rename(from: string, to: string): void
  /** 删除文件。 */
  unlink(path: string): void
}

/** 加密凭证读取结果，只在主进程内部携带明文值。 */
export interface EncryptedCredentialReadResult {
  /** 是否存在可用的凭证。 */
  configured: boolean
  /** 解密后的明文凭证；公开设置不会包含该字段。 */
  value: string | null
  /** 脱敏错误提示。 */
  error?: string
}

/** 加密凭证存储文案配置。 */
export interface EncryptedCredentialMessages {
  /** 读取时安全存储不可用的脱敏提示。 */
  readUnavailable: string
  /** 读取或解密失败的脱敏提示。 */
  readFailed: string
  /** 保存时安全存储不可用的提示（抛出异常）。 */
  writeUnavailable: string
}

/** 加密凭证存储构造参数。 */
export interface EncryptedCredentialStoreOptions {
  /** 凭证文件路径。 */
  path: string
  /** 凭证文件 JSON 中的密文字段名。 */
  field: string
  /** 可注入的安全存储实现。 */
  safeStorage: SafeStorageAdapter
  /** 脱敏错误文案。 */
  messages: EncryptedCredentialMessages
  /** 可注入的文件操作实现，默认使用 node:fs。 */
  files?: CredentialFileAdapter
  /** 内部校验错误中的凭证类型描述，仅用于日志排查。 */
  label?: string
}

const defaultFileAdapter: CredentialFileAdapter = {
  exists: existsSync,
  read: (path) => readFileSync(path, 'utf8'),
  mkdir: (path) => mkdirSync(path, { recursive: true }),
  write: (path, content) => writeFileSync(path, content, { mode: 0o600 }),
  rename: renameSync,
  unlink: unlinkSync
}

/**
 * 通用加密凭证存储组件：使用 Electron safeStorage 加密保存单个凭证字段，
 * 原子写入凭证文件并只向外返回脱敏错误。
 * @author zhenghq
 */
export class EncryptedCredentialStore {
  private readonly temporaryPath: string
  private readonly files: CredentialFileAdapter

  /**
   * 创建通用加密凭证存储。
   * @param options 路径、字段、安全存储与文案配置。
   * @author zhenghq
   */
  constructor(private readonly options: EncryptedCredentialStoreOptions) {
    this.temporaryPath = `${options.path}.tmp`
    this.files = options.files ?? defaultFileAdapter
  }

  /**
   * 读取并解密凭证，读取异常只返回脱敏错误。
   * @returns 凭证配置状态和主进程内部明文值。
   * @author zhenghq
   */
  read(): EncryptedCredentialReadResult {
    const { path, field, safeStorage, messages } = this.options
    if (!this.files.exists(path)) return { configured: false, value: null }
    if (!safeStorage.isEncryptionAvailable()) {
      return { configured: false, value: null, error: translateMain(messages.readUnavailable) }
    }
    try {
      const raw = JSON.parse(this.files.read(path)) as Record<string, unknown>
      const ciphertextValue = raw[field]
      if (raw.version !== 1 || typeof ciphertextValue !== 'string' || !ciphertextValue) {
        throw new Error(`invalid ${this.options.label ?? 'credential'} credential file`)
      }
      const value = safeStorage.decryptString(Buffer.from(ciphertextValue, 'base64'))
      if (!value) throw new Error(`empty ${this.options.label ?? 'credential'} value`)
      return { configured: true, value }
    } catch {
      return { configured: false, value: null, error: translateMain(messages.readFailed) }
    }
  }

  /**
   * 加密并原子写入新的凭证；空值不会覆盖旧凭证。
   * @param value 待保存的明文凭证。
   * @returns 无返回值。
   * @author zhenghq
   */
  save(value: string): void {
    const normalized = value.trim()
    if (!normalized) return
    const { path, field, safeStorage, messages } = this.options
    if (!safeStorage.isEncryptionAvailable()) {
      throw new Error(translateMain(messages.writeUnavailable))
    }
    const ciphertext = safeStorage.encryptString(normalized).toString('base64')
    const payload: Record<string, unknown> = { version: 1, [field]: ciphertext }
    this.files.mkdir(dirname(path))
    this.files.write(this.temporaryPath, JSON.stringify(payload))
    this.files.rename(this.temporaryPath, path)
  }

  /**
   * 显式删除持久化凭证及其临时文件。
   * @returns 无返回值。
   * @author zhenghq
   */
  clear(): void {
    if (this.files.exists(this.options.path)) this.files.unlink(this.options.path)
    if (this.files.exists(this.temporaryPath)) this.files.unlink(this.temporaryPath)
  }
}
