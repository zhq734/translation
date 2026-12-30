/**
 * 自动更新相关共享类型。
 * @author zhenghq
 */



/** 自动更新当前所处阶段。 */
export type UpdatePhase =
  | 'disabled'
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'installing'
  | 'manual-downloaded'
  | 'error'

/** 新版本采用的安装方式。 */
export type UpdateInstallMode = 'automatic' | 'manual' | 'disabled'

/** 本次更新可用的原因。 */
export type UpdateReason = 'higher-version' | 'same-version-new-build'

/** 本次更新可执行的交付动作。 */
export type UpdateAction =
  | 'automatic-download'
  | 'verified-manual-download'
  | 'open-release'

export interface UpdateProgress {
  /** 下载完成百分比。 */
  percent: number
  /** 已下载字节数。 */
  transferred: number
  /** 更新包总字节数。 */
  total: number
  /** 当前每秒下载字节数。 */
  bytesPerSecond: number
}

export interface UpdateStatus {
  /** 自动更新当前阶段。 */
  phase: UpdatePhase
  /** 当前安装版本。 */
  currentVersion: string
  /** 检测到的最新版本。 */
  latestVersion?: string
  /** 当前平台采用的安装方式。 */
  installMode: UpdateInstallMode
  /** 面向用户的状态说明。 */
  message: string
  /** 下载进度，仅下载阶段存在。 */
  progress?: UpdateProgress
  /** 手动下载和错误降级使用的 GitHub Release 地址。 */
  releaseUrl: string
  /** 手动安装模式下载到本地的 DMG 路径。 */
  manualDownloadPath?: string
  /** 当前更新是否提供可直接下载的 macOS DMG。 */
  manualDownloadAvailable?: boolean
  /** 当前更新是否可在应用内自动替换固定安装的 macOS 应用并重启。 */
  automaticMacInstallAvailable?: boolean
  /** 最新安装包在 SHA256SUMS 中的校验状态。 */
  checksumStatus?: 'verified' | 'missing' | 'mismatch' | 'unreachable'
  /** 本次更新可用的原因；没有可用更新时不存在。 */
  updateReason?: UpdateReason
  /** 本次更新可执行的交付动作；没有可用更新时不存在。 */
  updateAction?: UpdateAction
  /** 当前安装构建标识的脱敏展示值。 */
  localBuildLabel?: string
  /** 远程构建标识的脱敏展示值。 */
  remoteBuildLabel?: string
  /** 本地与远程构建元数据是否均可用于比较。 */
  buildMetadataAvailable?: boolean
}

/** macOS 应用隔离属性处理结果。 */
export interface MacOSQuarantineResult {
  /** 命令是否执行成功，或应用本来就没有隔离属性。 */
  ok: boolean
  /** 面向用户展示的处理结果。 */
  message: string
}
