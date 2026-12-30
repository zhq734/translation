import type { Settings } from '../../../../shared/types'

/** 通用凭证存储适配接口。 */
export interface CredentialStoreAdapter {
  /** 读取凭证与脱敏错误。 */
  read(): { configured: boolean; value: string | null; error?: string }
  /** 安全保存新凭证。 */
  save(value: string): void
  /** 显式清除凭证。 */
  clear(): void
}

/** 通用凭证配置服务依赖。 */
export interface CredentialConfigurationDependencies {
  /** 获取当前公开设置。 */
  getSettings(): Settings
  /** 持久化公开设置补丁。 */
  saveSettings(patch: Partial<Settings>): Settings
  /** 安全凭证存储。 */
  credentialStore: CredentialStoreAdapter
  /** 配置成功后广播公开设置。 */
  onSettingsChanged?(settings: Settings): void
  /** 配置变化后重置运行时。 */
  resetRuntime?(): void
}

/** 凭据配置补丁的业务字段构建结果。 */
export interface CredentialPatchBuildResult {
  /** 除已配置标记外的公开设置字段。 */
  fields: Partial<Settings>
  /** 除凭证变化外是否影响运行时配置。 */
  configurationChanged: boolean
}

/** 单个业务场景的凭据配置规则。 */
export interface CredentialConfigurationSpec<P> {
  /** 公开设置中表示“已配置”的布尔字段名。 */
  configuredField: keyof Settings
  /** 从业务补丁中提取提交的明文凭证，未提交返回空字符串。 */
  submittedCredential(patch: P): string
  /** 根据业务补丁构建公开设置字段与变化标记。 */
  buildPatch(
    patch: P,
    context: { previousSettings: Settings; nextCredential: string | null }
  ): CredentialPatchBuildResult
}

/**
 * 通用凭据配置服务组件：统一管理公开设置的已配置标记与安全凭证事务，
 * 保证保存失败时回滚凭证且不广播半成品状态。
 * @author zhenghq
 */
export class CredentialConfigurationService<P> {
  private credential: string | null = null
  private credentialError: string | undefined

  /**
   * 创建通用凭据配置服务。
   * @param dependencies 设置、凭证、广播和运行时重置依赖。
   * @param spec 业务字段与补丁规则。
   * @author zhenghq
   */
  constructor(
    private readonly dependencies: CredentialConfigurationDependencies,
    private readonly spec: CredentialConfigurationSpec<P>
  ) {}

  /**
   * 加载安全凭证并同步公开的已配置标记。
   * @returns 同步后的公开设置。
   * @author zhenghq
   */
  initialize(): Settings {
    const loaded = this.dependencies.credentialStore.read()
    this.credential = loaded.value
    this.credentialError = loaded.error
    const settings = this.dependencies.getSettings()
    if (settings[this.spec.configuredField] === loaded.configured) return settings
    return this.dependencies.saveSettings({
      [this.spec.configuredField]: loaded.configured
    })
  }

  /**
   * 应用业务补丁；空凭证保留旧值，设置保存失败时回滚凭证。
   * @param patch 业务配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  applyPatch(patch: P): Settings {
    const previousSettings = this.dependencies.getSettings()
    const previousCredential = this.credential
    const submittedCredential = this.spec.submittedCredential(patch).trim()
    const nextCredential = submittedCredential || previousCredential
    const credentialChanged =
      Boolean(submittedCredential) && submittedCredential !== previousCredential
    const built = this.spec.buildPatch(patch, { previousSettings, nextCredential })
    const nextPatch: Partial<Settings> = {
      ...built.fields,
      [this.spec.configuredField]: nextCredential != null
    }
    const configurationChanged = credentialChanged || built.configurationChanged

    if (credentialChanged) this.dependencies.credentialStore.save(submittedCredential)
    let settings: Settings
    try {
      settings = this.dependencies.saveSettings(nextPatch)
    } catch (error) {
      if (credentialChanged) this.restoreCredential(previousCredential)
      throw error
    }

    this.credential = nextCredential
    this.credentialError = undefined
    if (configurationChanged) this.dependencies.resetRuntime?.()
    this.dependencies.onSettingsChanged?.(settings)
    return settings
  }

  /**
   * 显式清除凭证，并在公开设置保存失败时恢复旧凭证。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearCredential(): Settings {
    const previousSettings = this.dependencies.getSettings()
    const previousCredential = this.credential
    this.dependencies.credentialStore.clear()

    let settings: Settings
    try {
      settings = this.dependencies.saveSettings({ [this.spec.configuredField]: false })
    } catch (error) {
      this.restoreCredential(previousCredential)
      throw error
    }

    this.credential = null
    this.credentialError = undefined
    if (previousCredential != null || previousSettings[this.spec.configuredField]) {
      this.dependencies.resetRuntime?.()
    }
    this.dependencies.onSettingsChanged?.(settings)
    return settings
  }

  /**
   * 获取当前主进程使用的明文凭证快照。
   * @returns 解密后的凭证或 null。
   * @author zhenghq
   */
  getCredential(): string | null {
    return this.credential
  }

  /**
   * 返回读取安全凭证时产生的脱敏错误。
   * @returns 脱敏凭证错误，未发生错误时为 undefined。
   * @author zhenghq
   */
  getCredentialError(): string | undefined {
    return this.credentialError
  }

  /**
   * 在保存失败后恢复旧凭证。
   * @param previousCredential 之前的凭证；null 表示恢复为未配置。
   * @returns 无返回值。
   * @author zhenghq
   */
  private restoreCredential(previousCredential: string | null): void {
    this.credential = previousCredential
    try {
      if (previousCredential) this.dependencies.credentialStore.save(previousCredential)
      else this.dependencies.credentialStore.clear()
    } catch {
      // 回滚失败不能暴露凭证；内存状态仍恢复到上一份配置。
    }
  }
}
