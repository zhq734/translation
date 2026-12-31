import type { Settings } from '../../../../../shared/types'
import { t } from '../infrastructure/settingsRuntime'
import { flash, renderSettings } from './settingsLifecycle'

/** 凭据配置动作的选项。 */
export interface CredentialActionOptions {
  /** 输入为空时是否跳过请求。 */
  requireInput?: boolean
}

/**
 * 执行凭据配置保存或清除请求，统一处理成功后的输入清理、设置重渲染与失败提示。
 * @param input 凭据输入框，成功后清空。
 * @param request 实际执行的主进程请求。
 * @param options 动作选项。
 * @returns 请求完成后的 Promise。
 * @author zhenghq
 */
async function submitCredentialAction(
  input: HTMLInputElement,
  request: () => Promise<Settings>,
  options: CredentialActionOptions = {}
): Promise<void> {
  if (options.requireInput && !input.value.trim()) return
  try {
    const settings = await request()
    input.value = ''
    renderSettings(settings)
    flash(t('settings.saved'))
  } catch (error) {
    flash(t('settings.realtimeSubtitle.saveFailed', {
      message: (error as Error).message || t('common.unknownError')
    }), 'error')
  }
}

export { submitCredentialAction }
