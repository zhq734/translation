import { translateMain } from '../../core/application/messages'
/** 全局交互基线；只保存坐标和版本，不记录按键内容。@author zhenghq */
let revision = 0
let running = false
let pointer: { x: number; y: number } | null = null
let pointerVersion = 0
let syntheticKey: number | null = null
let syntheticObserved = false
let syntheticModifiers = new Set<number>()
let syntheticReject: ((error: Error) => void) | null = null
let syntheticFinish: (() => void) | null = null
let pickerHit: ((point: { x: number; y: number }) => boolean) | null = null
let menuOpen: (() => boolean) | null = null
let invalidated: (() => void) | null = null

/** 返回交互基线；无参数，返回状态快照。@author zhenghq */
export function inputCompatibilityActivity() {
  return { revision, running, pointer, pointerVersion }
}

/** 配置胶囊命中与失效回调；参数为检测方法和清理回调，无返回值。@author zhenghq */
export function configureInputCompatibilityActivity(hit: NonNullable<typeof pickerHit>, menu: NonNullable<typeof menuOpen>, cancel: () => void): void {
  pickerHit = hit; menuOpen = menu; invalidated = cancel
}

/** 记录钩子生命周期，中断后旧会话不可复活；参数为运行状态，无返回值。@author zhenghq */
export function inputCompatibilityHookState(active: boolean): void {
  running = active; revision++; invalidated?.()
  if (!active) syntheticReject?.(new Error(translateMain('capture.inputCompatibility.stopped')))
}

/** 记录真实键鼠，胶囊点击和已匹配的注入事件除外；参数为事件，无返回值。@author zhenghq */
export function observeInputCompatibilityActivity(event: { keycode: number; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean } | { x: number; y: number }): void {
  if ('keycode' in event) {
    if (syntheticModifiers.delete(event.keycode)) return
    if (event.keycode === syntheticKey && !syntheticObserved) {
      syntheticObserved = true; syntheticFinish?.(); return
    }
    // 原生菜单占用键盘焦点，方向键只改变菜单选择，不写入微信。
    if (menuOpen?.() && !event.metaKey && !event.ctrlKey && !event.altKey &&
        [1, 28, 57, 57416, 57424, 57419, 57421].includes(event.keycode)) return
  } else {
    if (pickerHit?.(event) || menuOpen?.()) return
    pointer = { x: event.x, y: event.y }; pointerVersion++
  }
  revision++; invalidated?.()
}

/** 单个注入按键必须由全局监听确认；参数为键码和注入方法，返回确认完成信号。@author zhenghq */
export async function injectInputCompatibilityKey(key: number, inject: () => void, modifiers: number[] = []): Promise<void> {
  if (!running || syntheticKey !== null) throw new Error(translateMain('capture.inputCompatibility.unavailable'))
  syntheticKey = key; syntheticObserved = false; syntheticModifiers = new Set(modifiers)
  const baseline = revision
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await new Promise<void>((resolve, reject) => {
      syntheticFinish = resolve; syntheticReject = reject
      timer = setTimeout(() => reject(new Error(translateMain('capture.inputCompatibility.unobserved'))), 500)
      // 在 Promise 内注入，异常立即进入同一拒绝路径，不留下未处理的超时拒绝。
      inject()
    })
    if (!running || revision !== baseline) throw new Error(translateMain('capture.inputCompatibility.activityChanged'))
  } finally {
    if (timer) clearTimeout(timer)
    syntheticKey = null; syntheticFinish = null; syntheticReject = null; syntheticModifiers.clear()
  }
}
