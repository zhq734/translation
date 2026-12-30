/** 服务检测状态最小结构。 */
export interface ServiceCheckStatus {
  /** 检测是否成功。 */
  ok: boolean
  /** 检测结果说明。 */
  message: string
  /** 稳定状态码。 */
  code: string
}

/** 凭据状态渲染选项。 */
export interface CredentialStatusOptions {
  /** 凭据是否已配置。 */
  configured: boolean
  /** 已配置时的文案。 */
  configuredLabel: string
  /** 未配置时的文案。 */
  missingLabel: string
  /** 清除按钮，用于同步禁用状态。 */
  clearButton?: HTMLButtonElement
  /** 已配置时的元素类名；省略时不修改类名。 */
  configuredClassName?: string
  /** 未配置时的元素类名；省略时不修改类名。 */
  missingClassName?: string
  /** 未配置时是否隐藏清除按钮。 */
  hideClearWhenMissing?: boolean
}

/**
 * 将服务检测结果渲染为带成功/失败图标的在线状态提示。
 * @param element 目标状态元素。
 * @param status 检测结果。
 * @param statusClass 状态元素的基础类名，不含 online/offline。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderServiceCheckStatus(
  element: HTMLElement,
  status: ServiceCheckStatus,
  statusClass: string
): void {
  element.textContent = status.ok ? `✓ ${status.message}` : `✗ ${status.message}`
  element.className = status.ok ? `status ${statusClass} online` : `status ${statusClass} offline`
  element.dataset.code = status.code
}

/**
 * 渲染凭据已配置/未配置状态，并同步清除按钮的可用性与显隐。
 * @param element 凭据状态元素。
 * @param options 状态文案、类名与清除按钮选项。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderCredentialStatus(
  element: HTMLElement,
  options: CredentialStatusOptions
): void {
  element.textContent = options.configured ? options.configuredLabel : options.missingLabel
  if (options.configuredClassName !== undefined || options.missingClassName !== undefined) {
    element.className = options.configured
      ? (options.configuredClassName ?? '')
      : (options.missingClassName ?? '')
  }
  if (options.clearButton) {
    options.clearButton.disabled = !options.configured
    if (options.hideClearWhenMissing) options.clearButton.hidden = !options.configured
  }
}

export { renderServiceCheckStatus, renderCredentialStatus }
