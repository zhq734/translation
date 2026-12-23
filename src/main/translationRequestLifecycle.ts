/** 当前弹窗翻译请求的生命周期控制器。 */
export interface TranslationRequestLifecycle {
  /** 中止当前请求并创建新请求控制器。 @returns 新请求控制器。 @author zhenghq */
  begin(): AbortController
  /** 中止当前在途请求。 @returns 无返回值。 @author zhenghq */
  cancel(): void
  /** 若控制器仍属于当前请求则清理引用。 @param controller 已完成的请求控制器。 @returns 无返回值。 @author zhenghq */
  finish(controller: AbortController): void
}

/** 创建弹窗翻译请求生命周期管理器，保证新请求及关闭均真正中止网络运行时。 @returns 生命周期控制器。 @author zhenghq */
export function createTranslationRequestLifecycle(): TranslationRequestLifecycle {
  let active: AbortController | null = null
  return {
    begin() {
      active?.abort()
      active = new AbortController()
      return active
    },
    cancel() {
      active?.abort()
      active = null
    },
    finish(controller) {
      if (active === controller) active = null
    }
  }
}
