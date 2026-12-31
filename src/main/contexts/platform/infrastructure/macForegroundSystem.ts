/**
 * macOS 前台应用快照、应用激活事件跟踪与安全激活基础能力。
 * @author zhenghq
 */
import { app, BrowserWindow } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { FrontmostWindowSnapshot, WindowBounds, WindowLocateOutcome } from '../../../../shared/contexts/platform/domain/macosWindowSnapshot'
import {
  activateMacosApplication,
  activateMacosApplicationAndWaitForDeactivation,
  activateMacosWindowSnapshot,
  enumerateMacosWindows,
  isExactWindowActivationConfirmed,
  raiseMacosWindow,
  readFocusedMacosWindowNumber,
  readFrontmostMacosWindowNumber,
  type MacosWindowActivationResult
} from './macosWindowActivation'
import { restoreSelectionButtonIfPending } from '../../selection/application/selectionButton'

const execFileP = promisify(execFile)

/** 前台应用快照查询超时（毫秒）。lsappinfo 正常在 10ms 内返回。 */
export const FRONTMOST_APP_SNAPSHOT_TIMEOUT_MS = 500

/** 交还前台时轮询「本应用是否已失去最前状态」的间隔（毫秒）。 */
export const FRONT_RETURN_POLL_INTERVAL_MS = 16

/** 交还前台的兜底超时（毫秒）：激活未生效时也必须继续后续动作，不能卡住窗口隐藏。 */
export const FRONT_RETURN_TIMEOUT_MS = 200

/** 隐藏窗口后复核源应用是否仍在前台的有界延迟（毫秒）。 */
export const POST_HIDE_FRONT_RECHECK_DELAY_MS = 48

/** 安全让出前台的兜底超时（毫秒）：app.hide() 生效较慢时最长等待时间，超时也必须收尾。 */
const FRONT_YIELD_TIMEOUT_MS = 400

/** 前台交还与安全让出流程的日志前缀，便于从主进程日志中筛选诊断记录。 */
const FRONT_DIAGNOSTIC_PREFIX = '[macForeground]'

/**
 * 输出前台交还 / 让出流程的诊断日志。
 *
 * 这些路径此前完全静默，真机复现「后台窗口被顶到最前」或「弹窗关不掉」时
 * 无法判断实际走了精确交还、交还超时退化还是无记录退化，必须补齐可观测性。
 * @param message 日志内容。
 * @returns 无返回值。
 * @author zhenghq
 */
export function logFrontDiagnostic(message: string): void {
  console.log(`${FRONT_DIAGNOSTIC_PREFIX} ${message}`)
}

/** 前台应用快照。 */
export interface FrontmostAppSnapshot {
  /** 应用 bundle id，用于重新激活该应用。 */
  bundleId: string
  /** 应用进程号，用于确认它到交还时仍在运行。 */
  pid: number
  /** 窗口编号；应用级快照时缺失。 */
  windowNumber?: number
  /** 窗口边界；应用级快照时缺失。 */
  bounds?: WindowBounds
  /** 窗口标题哈希指纹；只用于本地匹配，不得写入诊断导出。 */
  titleFingerprint?: string
  /** 快照采集时间戳（毫秒）；应用级快照可缺失。 */
  capturedAt?: number
  /** 入口记录阶段的窗口定位结果；failed 表示不得退化为 open -b。 */
  windowLocate?: WindowLocateOutcome
}

/**
 * 判断快照是否携带可用于精确窗口激活的定位信息。
 * @param snapshot 前台应用或窗口快照。
 * @returns 存在窗口编号或边界时返回 true。
 * @author zhenghq
 */
function hasWindowLocator(snapshot: FrontmostAppSnapshot | null): boolean {
  return Boolean(snapshot && (snapshot.windowNumber !== undefined || snapshot.bounds))
}

/**
 * 将可选的窗口字段补齐为窗口激活模块要求的快照类型。
 * `capturedAt` 仅用于快照语义，不参与窗口匹配；旧调用缺失时以当前时间补齐。
 * @param snapshot 前台应用或窗口快照。
 * @returns 窗口激活模块可直接使用的快照。
 * @author zhenghq
 */
function toFrontmostWindowSnapshot(snapshot: FrontmostAppSnapshot): FrontmostWindowSnapshot {
  return {
    ...snapshot,
    capturedAt: snapshot.capturedAt ?? Date.now()
  }
}

/**
 * 本应用当前是否为 macOS 最前应用。
 *
 * 不能用 `BrowserWindow.getFocusedWindow()` 代替：`dialog.showMessageBox` 等原生对话框
 * 不属于 `BrowserWindow`，对话框存在时该方法返回 null，但本应用仍处于最前。
 * Electron 33 未提供 `app.isActive()`，因此通过应用激活事件自行跟踪。
 */
// 初值取 false：只有确实收到获得激活事件或存在持有焦点的自有窗口时才认为本应用在最前，
// 避免启动阶段误判为「仍在最前」而跳过前台交还或保留过期的待交还记录。
let macAppActive = false

if (process.platform === 'darwin') {
  app.on('did-become-active', () => {
    macAppActive = true
  })
  app.on('did-resign-active', () => {
    macAppActive = false
  })
}

/**
 * 返回仅由 macOS 应用激活事件跟踪的最前状态。
 *
 * 不使用 `BrowserWindow.getFocusedWindow()` 回退：应用失活后系统可能仍让
 * key window 保持焦点，导致该信号误报为 true。判断「自有窗口的矩形能否
 * 吞掉这次全局鼠标事件」时不能容忍这种误报，必须使用纯事件状态。
 * @returns 最近一次应用激活事件表明本应用处于最前时返回 true。
 * @author zhenghq
 */
export function isMacAppActiveByEvents(): boolean {
  return macAppActive
}

/**
 * 判断当前 macOS key window 是否由本应用的自有窗口持有。
 *
 * 取词前只检查翻译弹窗是不够的：设置页、网页阅读器等自有普通窗口同样可能
 * 持有 key window。此时注入的 Command+C 会打在自家窗口上，源应用收不到复制
 * 指令，剪贴板哨兵不变，最终表现为「取词超时」。因此必须在注入复制键前读取
 * 真实 key window 归属，只要属于本应用的任意可见窗口就需要先交还。
 * @returns 自有可见窗口当前持有 key window 时返回 true。
 * @author zhenghq
 */
export function isOwnWindowHoldingKeyWindow(): boolean {
  if (process.platform !== 'darwin') return false
  const focused = BrowserWindow.getFocusedWindow()
  const ownWindowFocused = Boolean(focused && !focused.isDestroyed() && focused.isVisible())
  if (ownWindowFocused) return true
  // 存在待交还记录本身不代表需要再次激活源应用：微信仍在前台时，记录只是
  // 结果弹窗关闭后的收尾目标。此时再调用 open -b 会把同进程的另一个窗口
  // 带到最前，随后 Cmd+C 落在错误窗口并超时。只有应用激活事件表明本应用
  // 仍占用前台、却没有可聚焦的自有窗口时，才需要走交还兜底。
  return isMacAppActiveByEvents()
}

/**
 * 从 `lsappinfo info <asn>` 的输出解析应用快照。
 *
 * 注意 `-only bundleID` 打印的键名是 `CFBundleIdentifier`，与完整输出的 `bundleID=` 不同，
 * 这里解析的是完整输出。
 * @param output `lsappinfo info` 的完整输出。
 * @param selfPid 本应用进程号，用于排除本应用自己。
 * @returns 解析出的快照；字段缺失或指向本应用时为 null。
 * @author zhenghq
 */
export function parseFrontmostAppSnapshot(output: string, selfPid: number): FrontmostAppSnapshot | null {
  const bundleId = /bundleID="([^"]+)"/u.exec(output)?.[1]
  const pid = Number(/pid = (\d+)/u.exec(output)?.[1])
  if (!bundleId || !Number.isInteger(pid) || pid <= 0) return null
  // 最前应用就是本应用时没有可交还的目标：强行激活自己反而会把设置页顶到最前。
  if (pid === selfPid) return null
  return { bundleId, pid }
}

/**
 * 采集当前最前应用的快照（bundle id 与进程号）。
 *
 * 必须在「本应用成为前台应用之前」调用（例如覆盖窗口显示前、弹窗激活前），
 * 否则读到的会是本应用自己。
 * @returns 最前应用快照；读取失败或最前应用是本应用时为 null。
 * @author zhenghq
 */
export async function readFrontmostAppSnapshot(): Promise<FrontmostAppSnapshot | null> {
  try {
    const { stdout: frontStdout } = await execFileP('lsappinfo', ['front'], {
      timeout: FRONTMOST_APP_SNAPSHOT_TIMEOUT_MS
    })
    const asn = frontStdout.trim()
    if (!asn) return null
    const { stdout: infoStdout } = await execFileP('lsappinfo', ['info', asn], {
      timeout: FRONTMOST_APP_SNAPSHOT_TIMEOUT_MS
    })
    return parseFrontmostAppSnapshot(infoStdout, process.pid)
  } catch {
    return null
  }
}

/**
 * 判断指定进程是否仍在运行。
 * @param pid 进程号。
 * @returns 进程仍存在时返回 true。
 * @author zhenghq
 */
export function isProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM 表示进程存在但当前无权发信号，同样视为仍在运行。
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

/**
 * 激活快照中的应用，把 macOS 前台交还给它。
 *
 * 用 `open -b` 而不是隐藏本应用：本应用所有窗口全程留在屏上，
 * 正在展示的提示胶囊不会闪一下（`app.hide()` 会隐藏全部窗口，真机采样验证过）。
 * 只有目标应用仍在运行才会执行：否则 `open -b` 会把它重新启动，用户会看到已关闭的应用被拉起。
 * @param snapshot 目标应用快照。
 * @returns 已发出激活请求时返回 true。
 * @author zhenghq
 */
export function activateFrontmostApp(snapshot: FrontmostAppSnapshot | null): boolean {
  if (!snapshot || !isProcessAlive(snapshot.pid)) return false
  execFile('open', ['-b', snapshot.bundleId], () => {})
  return true
}

/**
 * 激活源应用；有窗口定位信息时优先精确激活对应窗口。
 *
 * 只有不带窗口编号或边界的纯应用级快照才允许退化为 `open -b`。只要快照带有
 * 窗口定位信息，即使当前只枚举到一个窗口也必须精确确认或 raise 目标窗口，
 * 避免 Chrome for Testing 被额外拉起应用入口、微信被切到同进程其它窗口。
 * 入口已尝试窗口定位且结果为 failed 时，应用级激活同样会切错窗口，因此必须
 * 返回 failed，由调用方的失活轮询、安全让出或 blur 兜底。
 * 该辅助函数保持同步函数 `activateFrontmostApp` 的源码契约不变，同时让异步
 * 交还路径统一消费完整的窗口激活结果。
 * @param snapshot 源应用或源窗口快照。
 * @param canRestore 可选的关闭轮次与焦点意图校验，必须在异步查询后的置前动作前复核。
 * @returns 是否发出激活、是否确认前台以及窗口定位结果。
 * @author zhenghq
 */
export async function activateFrontmostSnapshot(
  snapshot: FrontmostAppSnapshot,
  canRestore?: () => boolean
): Promise<MacosWindowActivationResult> {
  if ((canRestore && !canRestore()) || !isProcessAlive(snapshot.pid)) {
    return { activated: false, confirmed: false, outcome: 'failed', windowMatched: false }
  }
  if (!hasWindowLocator(snapshot)) {
    if (snapshot.windowLocate === 'failed') {
      return { activated: false, confirmed: false, outcome: 'failed', windowMatched: false }
    }
    const activated = activateFrontmostApp(snapshot)
    return {
      activated,
      confirmed: activated,
      outcome: activated ? 'app-fallback' : 'failed',
      windowMatched: false
    }
  }
  const target = toFrontmostWindowSnapshot(snapshot)
  if (!canRestore) return activateMacosWindowSnapshot(target)
  // 不能只在整个激活算法前后检查：枚举与 AX 查询期间可能打开新弹窗或内部页面。
  // 通过既有依赖接口守住真正有副作用的动作，不改变其它入口的激活算法。
  return activateMacosWindowSnapshot(target, {
    enumerateWindows: enumerateMacosWindows,
    /** 查询全局最前窗口；无参数，返回窗口编号或空值。 @author zhenghq */
    readFrontmostWindowNumber: () => readFrontmostMacosWindowNumber(process.pid),
    readFocusedWindowNumber: readFocusedMacosWindowNumber,
    /** 提升仍有效轮次的源窗口；参数为进程与窗口号，返回是否已发出请求。 @author zhenghq */
    raiseWindow: (pid, windowNumber) => canRestore()
      ? raiseMacosWindow(pid, windowNumber)
      : Promise.resolve(false),
    /** 激活仍有效轮次的源应用；参数为应用标识，返回是否已发出请求。 @author zhenghq */
    openApplication: (bundleId) => canRestore() && activateFrontmostApp({ ...snapshot, bundleId }),
    isProcessAlive,
    now: Date.now,
    /** 等待原生确认轮询；参数为毫秒数，返回等待完成信号。 @author zhenghq */
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  })
}

/**
 * 恢复翻译弹窗关闭后应交还的源应用。
 *
 * 精确窗口激活只有在目标窗口已确认时才可直接结束；若 AX raise 已发出但未确认，
 * 或窗口定位失败，则继续按记录的应用进程执行不提升全部窗口的进程级激活。
 * Chrome 多窗口场景下，进程级激活不依赖 AX，可避免直接进入 app.hide()/app.show()
 * 后把后台设置页重新提升到最前。
 * @param target 弹窗出现前记录的源应用快照。
 * @param canRestore 异步边界后是否仍允许本轮激活；新弹窗或内部页面接管时返回 false。
 * @returns 精确窗口已确认，或进程级激活并确认本应用失活时返回 true。
 * @author zhenghq
 */
export async function restoreFrontmostForPopup(
  target: FrontmostAppSnapshot,
  canRestore: () => boolean = () => true
): Promise<boolean> {
  if (!canRestore()) return false
  const activation = await activateFrontmostSnapshot(target, canRestore)
  if (!canRestore()) return false
  if (isExactWindowActivationConfirmed(activation)) return true

  logFrontDiagnostic(
    `弹窗源应用恢复未精确确认，尝试进程级激活：bundleId=${target.bundleId} ` +
    `pid=${target.pid} windowLocate=${activation.outcome}`
  )
  return activateMacosApplicationAndWaitForDeactivation(target.pid, {
    activateApplication: activateMacosApplication,
    isAppActive: isMacAppActiveByEvents,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  })
}

/**
 * 在没有可交还源应用时安全让出 macOS 最前状态。
 *
 * 直接隐藏应用内 key window 会让系统把应用内下一个窗口（网页阅读器或设置页）
 * 提升为 key window，只要本应用仍是最前应用，该窗口就会盖到用户原本在用的应用之上。
 * 这里改用「隐藏应用→等待系统把前台还给其它应用→非激活恢复应用→执行收尾」，
 * 窗口只会在屏上短暂消失，收尾后的窗口层级仍保持在用户应用之后。
 * 恢复必须早于收尾：app.hide() 隐藏整个应用期间，弹窗的 isVisible() 也返回 false，
 * 收尾函数会命中可见性短路分支而跳过真正的 win.hide()；随后的 app.show() 再把弹窗
 * 恢复可见，表现为点关闭关不掉。
 * 先等待真正失活再收尾是必须的：真机 CGWindowList 采样验证过，
 * 未等待失活就收尾时阅读器仍会被顶到最前（表现为闪一下并抢占前台）。
 * @param run 失活后要执行的收尾动作（隐藏窗口或降级为非激活显示）。
 * @returns 实际执行了安全让出流程时返回 true；无需让出时返回 false。
 * @author zhenghq
 */
export function yieldFrontmostApp(run: () => void): Promise<boolean> {
  if (process.platform !== 'darwin') {
    run()
    return Promise.resolve(false)
  }
  // 本应用不在最前时隐藏窗口不会提升其它窗口，直接收尾即可，避免整应用闪烁。
  // 用应用激活事件状态而非窗口焦点：窗口焦点会因失活后残留的 key window 而误报，
  // 使收尾被判定为「仍需让出」，白白走一遍整应用隐藏。
  if (!isMacAppActiveByEvents()) {
    logFrontDiagnostic('无需让出前台：应用激活事件表明本应用不在最前')
    run()
    return Promise.resolve(false)
  }
  return new Promise<boolean>((resolve) => {
    let finished = false
    const startedAt = Date.now()
    // app.hide() 会隐藏整个应用，app.show() 又会恢复应用内全部窗口。
    // 必须先记录每个窗口原本是否可见，避免安全让出把已关闭的弹窗或后台窗口
    // 重新显示出来；恢复过程也不得逐窗口调用 showInactive()/focus()/moveTop()，
    // 否则 macOS 会把设置页重新排到用户当前应用之上。
    const visibilitySnapshots = BrowserWindow.getAllWindows().map((window) => ({
      window,
      wasVisible: !window.isDestroyed() && window.isVisible()
    }))
    const finish = (): void => {
      if (finished) return
      finished = true
      // app.show() 走 unhideWithoutActivation：只整体恢复窗口可见性，不激活应用，
      // 也不会把窗口提到用户当前应用之上。原本可见的窗口必须依赖这一步恢复，
      // 不能再逐窗口非激活显示；showInactive() 在 macOS 上等价于置前。
      app.show()
      for (const snapshot of visibilitySnapshots) {
        if (snapshot.window.isDestroyed()) continue
        if (!snapshot.wasVisible) {
          // 原本隐藏的窗口必须无条件再次隐藏，不能只在其当前仍可见时才处理。
          // app.show() 的可见性变化可能异步生效，条件式 hide 会漏掉随后重新显示的窗口。
          snapshot.window.hide()
          continue
        }
      }
      // 整应用隐藏期间弹窗的 isVisible() 同样为 false，收尾函数会因可见性短路
      // 跳过真正的 win.hide()，必须先非激活恢复应用再收尾，否则随后的整体恢复
      // 会把弹窗重新显示出来，用户表现为「点关闭后弹窗关不掉」。
      run()
      // app.hide() 会连“译”按钮一起隐藏；若划词发生在这段窗口期，showInactive
      // 会被整体隐藏吞掉。恢复应用可见性后按待处理锚点重放一次按钮显示。
      restoreSelectionButtonIfPending()
      resolve(true)
    }
    logFrontDiagnostic('开始安全让出前台：app.hide() → 等待失活 → app.show() → 收尾')
    // app.hide() 会把应用内所有窗口（含正在展示的提示弹窗）一起隐藏，
    // 因此显隐次序固定为「先隐藏应用→等待失活→非激活恢复应用→收尾」。
    app.hide()
    const deadline = Date.now() + FRONT_YIELD_TIMEOUT_MS
    const poll = (): void => {
      // 必须用事件状态：app.hide() 后残留的窗口焦点会让窗口焦点判断持续误报 true，
      // 轮询会一路走到 400ms 超时，收尾时序退化为不确定。
      if (!isMacAppActiveByEvents()) {
        logFrontDiagnostic(`确认本应用失活，耗时 ${Date.now() - startedAt}ms`)
        finish()
        return
      }
      if (Date.now() >= deadline) {
        logFrontDiagnostic(`等待失活超时（${FRONT_YIELD_TIMEOUT_MS}ms），仍继续收尾`)
        finish()
        return
      }
      setTimeout(poll, FRONT_RETURN_POLL_INTERVAL_MS)
    }
    poll()
  })
}
