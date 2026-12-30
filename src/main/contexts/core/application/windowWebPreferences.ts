import type { WebPreferences } from 'electron'

/** 窗口 webPreferences 扩展选项。 */
export interface WindowWebPreferencesOptions {
  /** 是否启用上下文隔离，默认 true。 */
  contextIsolation?: boolean
  /** 是否允许 Node 集成，默认 false。 */
  nodeIntegration?: boolean
  /** 是否启用沙箱；省略时不写入该字段。 */
  sandbox?: boolean
  /** 额外的 webPreferences 字段，可覆盖默认值。 */
  extra?: Partial<WebPreferences>
}

/**
 * 创建统一安全基线的窗口 webPreferences。
 * @param preloadPath 预加载脚本路径；省略时不写入 preload 字段。
 * @param options 沙箱与额外配置选项。
 * @returns 合并默认安全基线后的 webPreferences。
 * @author zhenghq
 */
export function createWindowWebPreferences(
  preloadPath: string | undefined,
  options: WindowWebPreferencesOptions = {}
): WebPreferences {
  return {
    ...(preloadPath ? { preload: preloadPath } : {}),
    contextIsolation: options.contextIsolation ?? true,
    nodeIntegration: options.nodeIntegration ?? false,
    ...(options.sandbox !== undefined ? { sandbox: options.sandbox } : {}),
    ...options.extra
  }
}
