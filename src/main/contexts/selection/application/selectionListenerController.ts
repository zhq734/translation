import type { TriggerMode } from '../../../../shared/types'

/** 全局划词监听暂停原因。 */
export type SelectionListenerPauseReason = 'ocr' | 'screenshot-toast' | 'shutdown'

/** 监听控制器依赖。 */
export interface SelectionListenerControllerOptions {
  /** 按当前回调配置启动 uIOhook。 */
  start: (mode?: TriggerMode) => boolean
  /** 停止 uIOhook 并解除回调。 */
  stop: () => void
  /** 记录监听状态诊断信息。 */
  log?: (message: string) => void
  /** 即使划词模式为 hotkey 也保持键盘钩子，用于全局三击空格。 */
  alwaysRun?: boolean
}

/**
 * 统一维护划词监听的期望状态、暂停原因和实际运行状态。
 * @author zhenghq
 */
export class SelectionListenerController {
  private mode: TriggerMode = 'hotkey'
  private readonly pauseReasons = new Set<SelectionListenerPauseReason>()
  private running = false

  /**
   * 创建监听生命周期控制器。
   * @param options 启停钩子和日志依赖。
   * @author zhenghq
   */
  constructor(private readonly options: SelectionListenerControllerOptions) {}

  /**
   * 更新触发模式并刷新监听目标状态。
   * @param mode 当前触发模式。
   * @returns 无返回值。
   * @author zhenghq
   */
  setMode(mode: TriggerMode): void {
    const changed = this.mode !== mode
    this.mode = mode
    if (changed) this.logState(`模式切换为 ${mode}`)
    this.refresh()
  }

  /**
   * 增加监听暂停原因并刷新实际状态。
   * @param reason 暂停原因。
   * @returns 无返回值。
   * @author zhenghq
   */
  pause(reason: SelectionListenerPauseReason): void {
    const wasPaused = this.pauseReasons.has(reason)
    this.pauseReasons.add(reason)
    if (!wasPaused) {
      this.logState(`新增暂停原因 ${reason}`)
      this.refresh()
    }
  }

  /**
   * 移除监听暂停原因并刷新实际状态。
   * @param reason 暂停原因。
   * @returns 无返回值。
   * @author zhenghq
   */
  resume(reason: SelectionListenerPauseReason): void {
    if (!this.pauseReasons.delete(reason)) return
    this.logState(`移除暂停原因 ${reason}`)
    this.refresh()
  }

  /**
   * 根据期望状态重新计算并应用监听目标。
   * @returns 无返回值。
   * @author zhenghq
   */
  refresh(): void {
    const shouldRun = (this.options.alwaysRun || this.mode !== 'hotkey') && this.pauseReasons.size === 0
    if (shouldRun) {
      // 已运行时保持幂等；启动失败时 running 为 false，后续 refresh 会重新尝试。
      if (!this.running) this.start()
      return
    }
    if (this.running) this.options.stop()
    this.running = false
  }

  /**
   * 强制重建当前应运行的全局划词监听，用于系统辅助功能服务恢复后重新挂接钩子。
   * 快捷键模式或暂停状态下只刷新目标状态，不会错误启动监听。
   * @returns 无返回值。
   * @author zhenghq
   */
  restart(): void {
    this.logState('请求重启划词监听')
    if (this.running) this.options.stop()
    this.running = false
    this.refresh()
  }

  /**
   * 停止监听并记录关闭暂停原因。
   * @returns 无返回值。
   * @author zhenghq
   */
  stop(): void {
    this.pauseReasons.add('shutdown')
    this.logState('停止划词监听')
    if (this.running) this.options.stop()
    this.running = false
  }

  /**
   * 返回 OCR 是否暂停了普通划词监听。
   * @returns 存在 OCR 暂停原因时返回 true。
   * @author zhenghq
   */
  isPausedForOcr(): boolean {
    return this.pauseReasons.has('ocr')
  }

  /**
   * 返回全局钩子实际运行状态。
   * @returns 钩子正在运行时返回 true。
   * @author zhenghq
   */
  isRunning(): boolean {
    return this.running
  }

  /**
   * 启动一次全局划词监听并保留失败后的可重试状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  private start(): void {
    const started = this.options.start(this.mode)
    this.running = started
    this.logState(started ? '划词监听已启动' : '划词监听启动失败')
    if (!started) this.options.log?.('[selectionListener] 全局划词监听启动失败，后续 refresh 可重试')
  }

  /**
   * 输出监听期望状态与暂停原因快照，便于排查划词无响应时的监听生命周期。
   * @param action 本次状态变更描述。
   * @returns 无返回值。
   * @author zhenghq
   */
  private logState(action: string): void {
    const reasons = [...this.pauseReasons]
    this.options.log?.(
      `[selectionListener] ${action} mode=${this.mode} running=${this.running} pauseReasons=[${reasons.join(',')}]`
    )
  }
}
