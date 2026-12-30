/**
 * 截图选区页面运行时初始化与翻译函数。
 * @author zhenghq
 */
import { startLocaleRuntime } from '../../core/infrastructure/locale'
import { applyWin7CompatibilityAttribute } from '../../core/infrastructure/runtimeCompatibility'
import { startThemeRuntime } from '../../core/infrastructure/theme'

applyWin7CompatibilityAttribute()

startThemeRuntime(window.api)

export const localeRuntime = startLocaleRuntime(window.api)

/**
 * 使用当前界面语言翻译词条。
 * @param key 语义化词条 key。
 * @param params 可选插值参数。
 * @returns 当前语言下的词条文本。
 * @author zhenghq
 */
export function t(key: string, params?: Record<string, string | number>): string {
  return localeRuntime.translator.t(key, params)
}
