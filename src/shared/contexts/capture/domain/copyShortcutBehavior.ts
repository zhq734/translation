/**
 * 一次内部模拟复制按键的观测句柄。
 * @author zhenghq
 */
export interface SyntheticCopyExpectation {
  /**
   * 等待内部模拟复制事件到达或观测窗口超时，然后结束本次观测。
   * @returns 事件到达返回 true，观测窗口内未到达返回 false。
   * @author zhenghq
   */
  finish(): Promise<boolean>
}

/**
 * 内部模拟复制事件到达的最长等待时间。
 * @author zhenghq
 */
const SYNTHETIC_COPY_OBSERVATION_TIMEOUT_MS = 120

/**
 * 一次待观测的内部模拟复制事件状态。
 * @author zhenghq
 */
interface PendingSyntheticCopy {
  observed: boolean
  finishPromise?: Promise<boolean>
  resolveFinish?: (observed: boolean) => void
  timeout?: ReturnType<typeof setTimeout>
}

/**
 * 判断剪贴板是否已经出现内部取词捕获到的有效内容。
 * @param currentText 当前剪贴板文本。
 * @param hasImage 当前剪贴板是否包含图片。
 * @param sentinel 内部取词写入的哨兵文本。
 * @returns 是否已经捕获到文字或图片。
 * @author zhenghq
 */
export function hasClipboardCaptureCompleted(
  currentText: string,
  hasImage: boolean,
  sentinel: string
): boolean {
  return hasImage || Boolean(currentText && currentText !== sentinel)
}

/** 一次剪贴板读取到的原始状态。 */
export interface ClipboardCaptureState {
  /** 当次读取到的剪贴板文本。 */
  text: string
  /** 当次读取时剪贴板是否包含图片。 */
  hasImage: boolean
}

/** 复制兜底最终采用的捕获状态及其来源。 */
export interface ResolvedClipboardCapture extends ClipboardCaptureState {
  /** polled 表示轮询阶段命中，late 表示稳定期内晚到命中，timeout 表示两阶段均无有效内容。 */
  status: 'polled' | 'late' | 'timeout'
}

/**
 * 判定复制兜底的最终捕获结果：轮询命中优先，其次采纳剪贴板稳定期内晚到的内容。
 * 轮询已命中时不得被稳定期内容覆盖，避免把用户随后主动复制的内容当成本次选区。
 * @param polled 轮询循环结束时读取到的剪贴板状态。
 * @param settled 剪贴板稳定期结束后重新读取到的剪贴板状态。
 * @param sentinel 内部取词写入的哨兵文本。
 * @returns 最终采用的文本、图片标志与命中来源；哨兵文本一律不作为结果返回。
 * @author zhenghq
 */
export function resolveCapturedClipboardState(
  polled: ClipboardCaptureState,
  settled: ClipboardCaptureState,
  sentinel: string
): ResolvedClipboardCapture {
  /**
   * 剔除哨兵文本，避免内部写入的占位值被当作选中文字。
   * @param state 待归一化的剪贴板状态。
   * @param status 本次状态对应的命中来源。
   * @returns 归一化后的捕获结果。
   * @author zhenghq
   */
  const normalize = (
    state: ClipboardCaptureState,
    status: ResolvedClipboardCapture['status']
  ): ResolvedClipboardCapture => ({
    text: state.text && state.text !== sentinel ? state.text : '',
    hasImage: state.hasImage,
    status
  })

  if (hasClipboardCaptureCompleted(polled.text, polled.hasImage, sentinel)) {
    return normalize(polled, 'polled')
  }
  if (hasClipboardCaptureCompleted(settled.text, settled.hasImage, sentinel)) {
    return normalize(settled, 'late')
  }
  return { text: '', hasImage: false, status: 'timeout' }
}

/**
 * 判断快捷键是否为系统标准复制组合，避免翻译快捷键抢占复制功能。
 * @param accelerator Electron 快捷键描述。
 * @returns 是否为 Ctrl+C、Command+C 或其常见别名。
 * @author zhenghq
 */
export function isCopyShortcut(accelerator: string): boolean {
  const normalized = accelerator.replace(/\s+/gu, '').toLowerCase()
  const parts = normalized.split('+')
  if (parts.length !== 2 || !parts.includes('c')) return false

  const modifier = parts.find((part) => part !== 'c') ?? ''
  return new Set([
    'ctrl',
    'control',
    'cmd',
    'command',
    'commandorcontrol',
    'cmdorctrl'
  ]).has(modifier)
}

/**
 * 判断内部取词完成后是否应恢复旧剪贴板，用户主动复制成功时保留用户的新内容。
 * @param externalCopyObserved 取词期间是否观测到用户复制快捷键。
 * @param currentText 当前剪贴板文本。
 * @param sentinel 内部取词写入的哨兵文本。
 * @param currentHasImage 当前剪贴板是否包含图片。
 * @param capturedText 本次内部取词已经捕获到的文本。
 * @returns 是否应恢复取词前的剪贴板内容。
 * @author zhenghq
 */
export function shouldRestoreClipboard(
  externalCopyObserved: boolean,
  currentText: string,
  sentinel: string,
  currentHasImage = false,
  capturedText?: string
): boolean {
  if (!hasClipboardCaptureCompleted(currentText, currentHasImage, sentinel)) return true
  if (externalCopyObserved) return false
  if (capturedText !== undefined && !currentHasImage && currentText !== capturedText) return false
  return true
}

/**
 * 判断内部取词被中止时是否应恢复旧剪贴板。
 * 用户主动复制会先递增复制版本，此时必须保留前台应用即将写入或已经写入的新内容。
 * @param externalCopyObserved 取词期间是否观测到用户复制快捷键。
 * @returns 未发生用户复制时返回 true，否则返回 false。
 * @author zhenghq
 */
export function shouldRestoreClipboardAfterAbort(externalCopyObserved: boolean): boolean {
  return !externalCopyObserved
}

/**
 * 区分内部模拟复制与用户主动复制，避免内部取词覆盖用户刚复制的内容。
 * @author zhenghq
 */
export class CopyShortcutGuard {
  private externalCopyVersion = 0
  private nextExpectationId = 0
  private readonly pendingSyntheticCopies = new Map<number, PendingSyntheticCopy>()

  /**
   * 返回当前用户复制事件版本号。
   * @returns 当前用户复制事件版本号。
   * @author zhenghq
   */
  getExternalCopyVersion(): number {
    return this.externalCopyVersion
  }

  /**
   * 标记即将发送一次内部模拟复制按键，供全局键盘监听排除该事件。
   * @returns 可用于结束本次观测窗口的句柄。
   * @author zhenghq
   */
  expectSyntheticCopyShortcut(timeoutMs = SYNTHETIC_COPY_OBSERVATION_TIMEOUT_MS): SyntheticCopyExpectation {
    const expectationId = ++this.nextExpectationId
    const pending: PendingSyntheticCopy = { observed: false }
    this.pendingSyntheticCopies.set(expectationId, pending)
    pending.timeout = setTimeout(() => {
      this.pendingSyntheticCopies.delete(expectationId)
      pending.resolveFinish?.(false)
    }, timeoutMs)

    return {
      finish: async () => {
        const active = this.pendingSyntheticCopies.get(expectationId)
        if (!active) return false
        if (active.observed) {
          this.pendingSyntheticCopies.delete(expectationId)
          return true
        }
        if (!active.finishPromise) {
          active.finishPromise = new Promise<boolean>((resolve) => {
            active.resolveFinish = resolve
          })
        }
        return active.finishPromise
      }
    }
  }

  /**
   * 记录一次全局复制快捷键；优先消费内部模拟事件，否则记为用户主动复制。
   * @returns 用户主动复制返回 true，内部模拟复制返回 false。
   * @author zhenghq
   */
  observeCopyShortcut(): boolean {
    const syntheticEntry = [...this.pendingSyntheticCopies.entries()]
      .find(([, pending]) => !pending.observed)
    if (syntheticEntry) {
      const [expectationId, pending] = syntheticEntry
      pending.observed = true
      if (pending.timeout) clearTimeout(pending.timeout)
      if (pending.resolveFinish) {
        this.pendingSyntheticCopies.delete(expectationId)
        pending.resolveFinish(true)
      }
      return false
    }
    this.externalCopyVersion += 1
    return true
  }

  /**
   * 判断指定版本之后是否发生过用户主动复制。
   * @param version 取词开始前记录的用户复制事件版本号。
   * @returns 指定版本之后是否发生过用户主动复制。
   * @author zhenghq
   */
  hasExternalCopySince(version: number): boolean {
    return this.externalCopyVersion !== version
  }
}
