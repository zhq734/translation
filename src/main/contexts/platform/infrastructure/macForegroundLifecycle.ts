/**
 * macOS 前台应用交还。
 *
 * 背景：应用内**最后一个 key window** 一旦隐藏，macOS 会把应用内下一个窗口（通常是设置页）
 * 提升为 key window；若应用当时仍是前台应用，被提升的窗口会直接落到其它应用之上，
 * 用户表现为「截图复制后设置页自动弹出」「弹窗消失后设置页弹到最前」。
 * 因此凡是不再需要占用前台的时机，都要先把前台交还给用户原本在用的应用。
 *
 * 读取走 `lsappinfo`：无需辅助功能/自动化授权，也不会像 `osascript` 那样拉起脚本解释器。
 * 与 `captureDiagnostics.queryFrontmostApp()` 的区别：后者走 System Events，只用于诊断打点。
 *
 * 本模块同时持有「待交还应用」这一跨模块状态：截图覆盖窗口与翻译弹窗都会消费它，
 * 因为两者属于同一次前台占用——覆盖窗口收起后弹窗接管 key window，最终由弹窗交还。
 *
 * @author zhenghq
 */
import { BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import {
  buildFrontmostWindowSnapshot,
  resolveWindowCaptureTarget,
  type FrontmostWindowSnapshot,
  type ScreenPoint,
  type WindowLocateOutcome
} from '../../../../shared/contexts/platform/domain/macosWindowSnapshot'
import {
  enumerateMacosWindows,
  isExactWindowActivationConfirmed,
  type MacosWindowActivationResult
} from './macosWindowActivation'
import { warmChromiumAccessibility } from '../../../capture'
import {
  activateFrontmostSnapshot,
  FRONTMOST_APP_SNAPSHOT_TIMEOUT_MS,
  FRONT_RETURN_POLL_INTERVAL_MS,
  FRONT_RETURN_TIMEOUT_MS,
  isMacAppActiveByEvents,
  isProcessAlive,
  logFrontDiagnostic,
  parseFrontmostAppSnapshot,
  POST_HIDE_FRONT_RECHECK_DELAY_MS,
  readFrontmostAppSnapshot,
  restoreFrontmostForPopup,
  yieldFrontmostApp,
  type FrontmostAppSnapshot
} from './macForegroundSystem'

/**
 * 待交还的前台应用。
 *
 * 只在「本应用尚未占用前台」时写入，隐藏应用内 key window 时消费一次。
 * 跨覆盖窗口与翻译弹窗共享：截图流程先记下源应用，弹窗最后隐藏时再交还。
 */
let pendingReturnApp: FrontmostAppSnapshot | null = null

/**
 * 待交还应用记录的刷新请求序号。
 *
 * 允许刷新覆盖旧记录后，可能出现两次异步读取并发：先发起的读取若后返回，
 * 会用旧应用覆盖新记录，重新引入「交还给上一个应用」的问题。每次刷新分配
 * 单调递增序号，返回时只有仍是最新请求才允许写入；显式丢弃记录也会自增序号，
 * 使在途读取失效，避免被丢弃的旧记录复活。
 */
let frontmostRecordRequestId = 0

/**
 * 读取系统当前最前应用并写入待交还记录。
 *
 * 记录不得依赖任何焦点 / 激活判定：后台的设置页或阅读器仍可能报告持有焦点
 * （macOS 已知行为），据此跳过会让收尾失去可靠的 `open -b` 交还目标，
 * 只能落到实测不稳定的 `app.hide() → app.show()` 兜底。记录成本极低，
 * 漏记的代价却很高，因此无记录时一律读取系统最前应用。
 *
 * 读到的最前应用就是本应用自身时不记录：此时没有可交还的目标，
 * 强行激活自己反而会把设置页顶到最前（由 `parseFrontmostAppSnapshot` 负责排除）。
 * @returns 无返回值。
 * @author zhenghq
 */
function recordFrontmostAppFromSystem(): void {
  if (pendingReturnApp) return
  try {
    const asn = execFileSync('lsappinfo', ['front'], {
      encoding: 'utf8',
      timeout: FRONTMOST_APP_SNAPSHOT_TIMEOUT_MS
    }).trim()
    if (!asn) return
    const info = execFileSync('lsappinfo', ['info', asn], {
      encoding: 'utf8',
      timeout: FRONTMOST_APP_SNAPSHOT_TIMEOUT_MS
    })
    const snapshot = parseFrontmostAppSnapshot(info, process.pid)
    if (snapshot) {
      pendingReturnApp = snapshot
      logFrontDiagnostic(`记录源应用 bundleId=${snapshot.bundleId} pid=${snapshot.pid}`)
    }
  } catch {
    // 读取失败时保持既有记录不变，收尾会退化到安全让出路径。
  }
}

/**
 * 记录待交还的前台应用（仅 macOS）。
 * @param snapshot 本应用占用前台前的最前应用快照；为 null 时忽略。
 * @returns 无返回值。
 * @author zhenghq
 */
export function rememberFrontmostApp(snapshot: FrontmostAppSnapshot | null): void {
  if (process.platform !== 'darwin' || !snapshot) return
  // 显式写入视为最新权威记录：自增序号使仍在途的异步读取失效，
  // 避免较慢的旧快照随后覆盖这次写入。
  frontmostRecordRequestId += 1
  pendingReturnApp = snapshot
}

/**
 * 在「本应用尚未占用前台」时异步记录待交还应用，并等待记录完成（仅 macOS）。
 *
 * 打开网页阅读器等会立刻调用 `show()/focus()` 的窗口前必须等待本函数返回：
 * 快照读取走子进程，若不等它结束，`show()` 已经把本应用激活成最前应用，
 * 读到的就是本应用自己，关闭窗口时便没有可交还的目标。
 * 每次调用都会读取系统当前最前应用并覆盖旧记录，语义同同步入口：
 * 跨应用切换后必须把前台交还给用户当前正在使用的应用，而不是上一轮的源应用。
 * @returns 记录流程完成时结束的 Promise。
 * @author zhenghq
 */
export async function rememberFrontmostAppIfInactiveAsync(): Promise<void> {
  if (process.platform !== 'darwin') return
  // 同同步入口：不得以应用级激活状态或应用内焦点作为跳过记录的理由。
  const requestId = ++frontmostRecordRequestId
  const snapshot = await readFrontmostAppSnapshot()
  if (!snapshot) return
  // 同同步入口：本次读取已被更新请求取代时不得覆盖最新记录。
  if (requestId !== frontmostRecordRequestId) return
  rememberFrontmostApp(snapshot)
  logFrontDiagnostic(`记录源应用 bundleId=${snapshot.bundleId} pid=${snapshot.pid}`)
}

/**
 * 按屏幕坐标记录待交还应用的源窗口快照。
 *
 * 在应用尚未占用前台时读取最前应用，再枚举其普通窗口并按坐标匹配。
 * 单窗口坐标未命中时可写入应用级快照；多窗口坐标未命中、窗口枚举失败或
 * 快照失效时必须保留 failed 语义，禁止后续用 open -b 猜测同进程窗口。
 * 枚举失败时窗口数量保持未知，不能伪装成成功枚举得到的 0。
 * @param point 划词锚点或快捷键触发时的鼠标坐标。
 * @returns 记录结果；非 macOS 或最前应用读取失败时返回 null。
 * @author zhenghq
 */
export async function rememberFrontmostWindowAtPoint(
  point: ScreenPoint
): Promise<{
  snapshot: FrontmostWindowSnapshot
  windowLocate: WindowLocateOutcome
  windowCount?: number
  windowMatched: boolean
} | null> {
  if (process.platform !== 'darwin') return null
  const requestId = ++frontmostRecordRequestId
  const appSnapshot = await readFrontmostAppSnapshot()
  if (!appSnapshot || requestId !== frontmostRecordRequestId) return null

  let windowList: Awaited<ReturnType<typeof enumerateMacosWindows>> | null
  try {
    windowList = await enumerateMacosWindows(appSnapshot.pid)
  } catch {
    windowList = null
  }
  if (requestId !== frontmostRecordRequestId) return null

  const target = resolveWindowCaptureTarget({
    windows: windowList?.windows ?? null,
    pid: appSnapshot.pid,
    point
  })
  const snapshot = buildFrontmostWindowSnapshot({
    bundleId: appSnapshot.bundleId,
    pid: appSnapshot.pid,
    window: target.window,
    capturedAt: Date.now(),
    windowLocate: target.outcome
  })
  pendingReturnApp = snapshot
  logFrontDiagnostic(
    `记录源窗口 bundleId=${snapshot.bundleId} pid=${snapshot.pid} ` +
    `windowLocate=${target.outcome} windowCount=${target.windowCount ?? 'unknown'} ` +
    `windowMatched=${target.windowMatched}`
  )
  // Chromium 的完整 AX 树有约 2 秒延迟。记录源窗口时即后台预热，
  // 让用户完成划词并点击“译”时树通常已经可用，同时不阻塞快照返回。
  void warmChromiumAccessibility(snapshot.bundleId, snapshot.pid)
  return {
    snapshot,
    windowLocate: target.outcome,
    windowCount: target.windowCount,
    windowMatched: target.windowMatched
  }
}

/**
 * 丢弃待交还记录（仅 macOS）。
 *
 * 本应用已经因为用户点击其它应用而失去最前状态时，记录即失效；
 * 留着它会让下一次隐藏窗口错误地把用户当前正在用的应用换掉。
 * @returns 无返回值。
 * @author zhenghq
 */
export function forgetFrontmostApp(): void {
  // 自增序号使在途读取失效，避免刚丢弃的旧记录随后被异步结果重新写回。
  frontmostRecordRequestId += 1
  pendingReturnApp = null
}

/**
 * 在取词前把 macOS key window 交还给源应用。
 *
 * 优先使用记录的源应用快照精确激活；没有记录、目标已退出或激活未确认时，
 * 对当前持有 key window 的自有窗口执行 blur 作为兜底，至少保证随后注入的
 * Command+C 不会继续打在自家窗口上。本函数只交还 key window，不消费
 * pendingReturnApp：记录仍需留给窗口隐藏时的应用级前台交还流程。
 * @returns 源窗口已精确确认取得前台时返回 true；仅 blur 兜底、无需处理或无法确认时返回 false。
 * @author zhenghq
 */
export async function handBackKeyWindowToFrontmostApp(): Promise<boolean> {
  if (process.platform !== 'darwin') return false
  const focusedBefore = BrowserWindow.getFocusedWindow()
  const ownWindowFocusedBefore = Boolean(
    focusedBefore && !focusedBefore.isDestroyed() && focusedBefore.isVisible()
  )
  const appActiveBefore = isMacAppActiveByEvents()
  const target = pendingReturnApp
  // 没有自有 key window、没有应用级前台占用、也没有源应用记录时无需交还。
  if (!ownWindowFocusedBefore && !appActiveBefore && !target) return false
  let activationOutcome: MacosWindowActivationResult['outcome'] | undefined
  if (target && isProcessAlive(target.pid)) {
    const activation = await activateFrontmostSnapshot(target)
    activationOutcome = activation.outcome
    const activationRequested = activation.activated
    // activated 只代表已发出动作；确认超时时仍必须继续 blur，不能把未确认
    // 的 raise 当成 key window 已经交还。
    const confirmed = activation.confirmed
    if (!activationRequested) {
      logFrontDiagnostic(`取词前无法激活源应用，退化为 blur：bundleId=${target.bundleId}`)
    } else {
      logFrontDiagnostic(
        `取词前开始交还 key window：bundleId=${target.bundleId} pid=${target.pid} ` +
        `windowLocate=${activationOutcome}`
      )
      // 精确窗口激活已确认目标窗口在前台时可直接返回；应用级 open -b 只有
      // 发出动作，没有可跨进程确认的结果，仍需继续走下方失活轮询。
      if (!ownWindowFocusedBefore && isExactWindowActivationConfirmed(activation)) {
        logFrontDiagnostic(`取词前精确交还 key window 成功：bundleId=${target.bundleId}`)
        return true
      }
      const handedBack = await new Promise<boolean>((resolve) => {
        let finished = false
        const finish = (confirmed: boolean): void => {
          if (finished) return
          finished = true
          resolve(confirmed)
        }
        const deadline = Date.now() + FRONT_RETURN_TIMEOUT_MS
        const poll = (): void => {
          const focused = BrowserWindow.getFocusedWindow()
          const ownWindowFocused = Boolean(
            focused && !focused.isDestroyed() && focused.isVisible()
          )
          // 应用级失活是比 BrowserWindow 焦点更权威的信号；但只有本次开始前
          // 应用确实处于最前时才要求它失活，避免启动阶段事件状态未就绪造成误判。
          const appHandedBack = !appActiveBefore || !isMacAppActiveByEvents()
          if (!ownWindowFocused && appHandedBack) {
            finish(true)
            return
          }
          if (Date.now() >= deadline) {
            finish(false)
            return
          }
          setTimeout(poll, FRONT_RETURN_POLL_INTERVAL_MS)
        }
        poll()
      })
      // 应用级 open -b 后的失活轮询只能证明本应用已让出前台，不能证明源应用
      // 的目标窗口已成为 key window。此处不能返回 true，否则调用方会设置
      // windowActivationSettled，让复制链路跳过自己的窗口确认。
      if (handedBack) {
        logFrontDiagnostic(
          `取词前已让出前台但未精确确认源窗口：bundleId=${target.bundleId}`
        )
      }
      logFrontDiagnostic(`取词前精确交还 key window 超时，退化为 blur：bundleId=${target.bundleId}`)
    }
  } else if (target) {
    logFrontDiagnostic(`取词前无法激活源应用，退化为 blur：bundleId=${target.bundleId}`)
  } else {
    logFrontDiagnostic('取词前没有源应用记录，退化为 blur 自有 key window')
  }
  const focusedNow = BrowserWindow.getFocusedWindow()
  if (focusedNow && !focusedNow.isDestroyed() && focusedNow.isVisible()) {
    focusedNow.blur()
  }
  const focusedAfter = BrowserWindow.getFocusedWindow()
  // blur 只保证自有窗口不再持有 key window，不能证明源窗口已成为前台。
  // 调用方若据此设置 windowActivationSettled，会跳过复制前的窗口确认。
  void focusedAfter
  return false
}

/**
 * 在隐藏「本应用当前 key window」前把 macOS 前台交还出去，随后执行收尾动作。
 *
 * 顺序不能颠倒：先激活源应用、确认本应用确实失去最前状态，再隐藏窗口。
 * 若先隐藏，系统会立刻把应用内下一个窗口（通常是设置页）提升为 key window 并顶到最前，
 * 即使随后的激活请求 50ms 后能纠正回来，用户仍会看到设置页闪一下（真机采样验证过）。
 *
 * 只有「即将隐藏的窗口正是本应用当前 key window」才交还：
 * 隐藏非 key window 不会触发系统提升，此时交还反而会抢走用户正在使用的窗口。
 * 非激活弹窗且没有其它可见内部页面接管焦点时，仍须按应用级状态交还源应用。
 * 若可见内部页面已经持有焦点，则保留用户当前页面，不把它误当成外部取词。
 * 兜底定时器保证激活未生效时也会继续收尾，不会让窗口一直留在屏上。
 * @param keyWindow 即将隐藏的窗口。
 * @param run 交还成功后的收尾动作（通常就是隐藏窗口）。
 * @param onHandBackFailed 交还未能完成（拿不到源应用、激活无效或超时）时的退化动作，缺省与 run 相同。
 * @param keyWindowIsPopup 即将隐藏的是否为翻译弹窗；弹窗以 showInactive 显示时
 *   不会持有 key window，但本应用仍可能因点击“译”处于最前，必须走交还/让出路径，
 *   不能与原生对话框持有 key window 的场景混为一谈。
 * @param onFrontRecheckComplete 弹窗隐藏后的前台复核完成回调；参数表示复核触发的
 *   再次交还是否成功。无需再次交还时以 true 调用，异常或超时以 false 调用。
 * @param isCurrent 弹窗关闭轮次是否仍有效；用于取消旧轮次的原生恢复及延迟复核。
 * @returns 无返回值。
 * @author zhenghq
 */
export function handBackFrontmostThen(
  keyWindow: BrowserWindow | null,
  run: () => void,
  onHandBackFailed?: () => void,
  keyWindowIsPopup = false,
  onFrontRecheckComplete?: (restored: boolean) => void,
  isCurrent: () => boolean = () => true
): void {
  if (!isCurrent()) return
  const fallback = onHandBackFailed ?? run
  if (process.platform !== 'darwin') {
    run()
    return
  }
  /**
   * 执行无需应用级交还的弹窗收尾，并释放关闭入口取得的焦点保护。
   * @param reason 跳过应用级交还的诊断原因。
   * @param afterRun 收尾后需要执行的诊断动作。
   * @returns 无返回值。
   * @author zhenghq
   */
  const finishPopupWithoutAppYield = (
    reason: string,
    afterRun?: () => void
  ): void => {
    if (!isCurrent()) return
    logFrontDiagnostic(`popup-fallback-without-app-yield reason=${reason}`)
    // 焦点保护在弹窗关闭开始时就已挂起；无需交还的提前返回路径同样必须在
    // hide() 后释放，否则设置页会永久无法成为 key window。
    try {
      fallback()
      afterRun?.()
    } finally {
      if (keyWindowIsPopup) onFrontRecheckComplete?.(false)
    }
  }
  /**
   * 判断焦点是否已由其它可见内部页面接管，不把隐藏、最小化窗口当成切换目标。
   * @returns 应保留当前内部页面焦点时返回 true。
   * @author zhenghq
   */
  const hasFocusedInternalPage = (): boolean => {
    const window = BrowserWindow.getFocusedWindow()
    return Boolean(keyWindowIsPopup && isMacAppActiveByEvents() && window &&
      window !== keyWindow && !window.isDestroyed() && window.isVisible() && !window.isMinimized())
  }
  /**
   * 在每次原生恢复前复核关闭轮次与用户焦点意图。
   * @returns 本轮仍可向外部源应用交还焦点时返回 true。
   * @author zhenghq
   */
  const canRestorePopup = (): boolean => isCurrent() && !hasFocusedInternalPage()
  if (hasFocusedInternalPage()) {
    // 当前内部页面仍在使用；旧源记录不应被之后的关闭消费。
    forgetFrontmostApp()
    finishPopupWithoutAppYield('internal-page-holds-key-window')
    return
  }
  const focused = BrowserWindow.getFocusedWindow()
  // 本应用已不在最前：隐藏窗口不会提升应用内其它窗口，记录也已失效。
  if (focused === null) {
    // 弹窗以非激活方式显示且设置页被临时设为不可聚焦时，getFocusedWindow() 同样
    // 返回 null，但本应用仍可能是最前应用。若按原生对话框分支直接 run()，失败提示
    // 隐藏后本应用仍在最前，恢复设置页可聚焦性时它会被系统提升到最前（必现）。
    // 该场景必须继续走下方交还/安全让出逻辑，不能落进原生对话框分支。
    if (keyWindowIsPopup && isMacAppActiveByEvents()) {
      logFrontDiagnostic('弹窗隐藏前检测到本应用仍最前，继续交还前台')
    } else {
      // 原生对话框（如 dialog.showMessageBox）不是 BrowserWindow：对话框存在时
      // getFocusedWindow() 同样返回 null，但应用仍处于最前，对话框自身持有 key window。
      // 此时隐藏弹窗不会提升其它窗口，必须保留记录，供对话框关闭后 handBackFrontmostApp 消费；
      // 若在这里丢弃记录，对话框关闭时网页翻译窗口就会被系统提升到最前。
      if (isMacAppActiveByEvents()) {
        if (keyWindowIsPopup) {
          finishPopupWithoutAppYield('native-dialog-holds-key-window', () => {
            logFrontDiagnostic('跳过交还：原生对话框持有 key window，保留记录')
          })
        } else {
          run()
          logFrontDiagnostic('跳过交还：原生对话框持有 key window，保留记录')
        }
        return
      }
      // 该分支每次隐藏窗口都会走到，但 pendingReturnApp 多数时候本就是 null
      // （例如非激活显示的弹窗从未记录源应用）。只有确实丢弃了记录才输出日志，
      // 否则「丢弃过期记录」会变成误导性的空操作噪声，掩盖真实诊断信息。
      const discarded = pendingReturnApp
      forgetFrontmostApp()
      if (keyWindowIsPopup) {
        finishPopupWithoutAppYield('app-inactive', () => {
          if (discarded) {
            logFrontDiagnostic(
              `跳过交还：应用已不在最前，丢弃过期记录 bundleId=${discarded.bundleId}`
            )
          }
        })
        return
      }
      run()
      if (discarded) {
        logFrontDiagnostic(
          `跳过交还：应用已不在最前，丢弃过期记录 bundleId=${discarded.bundleId}`
        )
      }
      return
    }
  }
  // 弹窗可能因用户点击成为 key window，但 nonactivating panel 不会激活整个应用：
  // 钉住弹窗后用户切换到其它应用，再点击弹窗关闭按钮时本应用仍处于未激活状态。
  // 此时隐藏 key panel 不会把本应用其它窗口顶到最前，前台会自然回到用户当前正在
  // 使用的应用；若仍按划词阶段记录的旧源应用交还，界面会被拽回划词时的源应用。
  if (keyWindowIsPopup && !isMacAppActiveByEvents() && focused === keyWindow) {
    const discarded = pendingReturnApp
    forgetFrontmostApp()
    finishPopupWithoutAppYield('popup-key-window-without-app-active', () => {
      if (discarded) {
        logFrontDiagnostic(
          `跳过交还：应用已不在最前，丢弃过期记录 bundleId=${discarded.bundleId}`
        )
      }
    })
    return
  }
  // 隐藏的不是当前 key window：不会触发提升，记录留给随后真正隐藏 key window 的调用消费。
  // 已排除可见内部页面接管焦点；非激活弹窗仍可能使应用保持最前，不能因为
  // focused 为 null 就跳过交还，否则下一次复制会打回自家窗口。
  // 非弹窗场景仍保留 key window 归属判定，避免隐藏后台窗口时抢走用户焦点。
  const popupNeedsHandBack = keyWindowIsPopup && isMacAppActiveByEvents()
  if (!popupNeedsHandBack &&
      (!keyWindow || keyWindow.isDestroyed() || focused !== keyWindow)) {
    logFrontDiagnostic('跳过交还：即将隐藏的窗口不是当前 key window')
    if (keyWindowIsPopup) {
      finishPopupWithoutAppYield('popup-not-key-window')
    } else {
      run()
    }
    return
  }
  const target = pendingReturnApp
  pendingReturnApp = null
  // 拿不到源应用（读取失败或截图前本应用已是最前）时没有可交还的目标，直接走退化动作。
  if (!target || !isProcessAlive(target.pid)) {
    const reason = target ? `target-exited pid=${target.pid}` : 'missing-source-snapshot'
    if (keyWindowIsPopup) {
      finishPopupWithoutAppYield(`handback-failed reason=${reason}`)
    } else {
      logFrontDiagnostic(`交还退化为安全让出：${reason}`)
      void yieldFrontmostApp(fallback)
    }
    return
  }
  let finished = false
  const startedAt = Date.now()
  /**
   * 根据原生交还结果结束当前关闭，并安排一次有界前台复核。
   * @param handedBack 是否已确认交还。
   * @param successKind 成功路径的诊断分类。
   * @returns 无返回值。
   * @author zhenghq
   */
  const finish = (handedBack: boolean, successKind = 'exact-window-handback'): void => {
    if (finished || !isCurrent()) return
    finished = true
    if (hasFocusedInternalPage()) {
      finishPopupWithoutAppYield('internal-page-took-key-window')
      return
    }
    if (handedBack) {
      logFrontDiagnostic(
        `${successKind}：bundleId=${target.bundleId} 耗时 ${Date.now() - startedAt}ms`
      )
      try {
        run()
      } catch (error) {
        // 隐藏动作异常时也必须结束关闭生命周期，不能让弹窗和焦点保护永久卡住。
        if (keyWindowIsPopup) onFrontRecheckComplete?.(false)
        throw error
      }
      // 隐藏窗口本身会触发 macOS 重新选择 key window。即使隐藏前已确认源应用
      // 在前台，系统也可能把同应用的设置页重新提升为 key window，并让本应用
      // 再次成为最前应用。这里保留本次 target 做一次短延迟复核，避免把恢复
      // 动作无限轮询或依赖已被消费的 pendingReturnApp。
      // 只对翻译弹窗做该复核：OCR 覆盖层与阅读器的关闭可能发生在用户主动
      // 切换应用之后，延迟恢复会错误抢回新焦点。
      if (keyWindowIsPopup) {
        if (!keyWindow || keyWindow.isDestroyed()) {
          onFrontRecheckComplete?.(true)
          return
        }
        setTimeout(() => {
          if (!isCurrent()) return
          if (!isMacAppActiveByEvents()) {
            onFrontRecheckComplete?.(true)
            return
          }
          logFrontDiagnostic(`隐藏后复核到本应用重新置前，再次精确恢复：bundleId=${target.bundleId}`)
          // hide 后系统可能自动选中后台页，不能把这种焦点变化当成显式页面切换。
          // 新显示/内部显式切换由关闭轮次失效保护；当前轮次仍保留原有二次交还。
          void restoreFrontmostForPopup(target, isCurrent)
            .then((restored) => {
              if (!restored) {
                logFrontDiagnostic(`隐藏后再次恢复失败：bundleId=${target.bundleId}`)
              }
              return restored
            })
            .catch(() => {
              logFrontDiagnostic(`隐藏后再次恢复异常：bundleId=${target.bundleId}`)
              return false
            })
            // 焦点保护必须覆盖第二次异步交还；失败或异常时同样释放，避免设置页
            // 永久不可聚焦。回调在 then/catch 之后执行，确保系统重新选 key window
            // 的竞态已经结束。
            .finally(() => {
              if (isCurrent()) onFrontRecheckComplete?.(!isMacAppActiveByEvents())
            })
        }, POST_HIDE_FRONT_RECHECK_DELAY_MS)
      }
      return
    }
    const reason = `deactivation-timeout bundleId=${target.bundleId} timeoutMs=${FRONT_RETURN_TIMEOUT_MS}`
    if (keyWindowIsPopup) {
      finishPopupWithoutAppYield(`handback-failed reason=${reason}`)
    } else {
      logFrontDiagnostic(`交还退化为安全让出：${reason}`)
      void yieldFrontmostApp(fallback)
    }
  }
  // 兜底：激活未生效、目标应用是无窗口的后台应用或轮询异常时也必须收尾，
  // 不能把窗口一直留在屏上拦截鼠标。
  let fallbackTimer: NodeJS.Timeout | undefined
  let deadline = Date.now() + FRONT_RETURN_TIMEOUT_MS
  const pollDeactivated = (): void => {
    // 应用级失活是最权威的「可以安全隐藏」信号：应用失活后系统可能仍让 key window
    // 保持焦点，仅按 getFocusedWindow() 轮询会误判为「仍需等待」，200ms 后
    // 退化为不稳定的安全让出兜底，正是本缺陷的残留通道。
    if (!isMacAppActiveByEvents()) {
      finish(true)
      return
    }
    // getFocusedWindow() 为 null 只能说明没有 BrowserWindow 持有焦点，不能证明本应用
    // 已经失活：设置页失焦、弹窗非激活显示或原生面板持有 key window 时都会出现该状态。
    // 若据此提前隐藏弹窗，系统可能把同应用的设置页提升为 key window。必须继续等待
    // 应用级 did-resign-active 信号，超时后由安全让出兜底。
    if (Date.now() >= deadline) {
      finish(false)
      return
    }
    setTimeout(pollDeactivated, FRONT_RETURN_POLL_INTERVAL_MS)
  }
  // 精确窗口激活可能包含最多 200ms 枚举与 200ms 确认，不能在发出请求后
  // 立刻开始 200ms 兜底计时，否则确认轮询会被提前截断。先等待完整激活结果，
  // 再以统一的应用失活条件确认交还。只有纯应用级快照允许 open -b；
  // 带窗口定位信息的快照必须精确激活，窗口定位失败时不能再猜测同进程窗口。
  if (keyWindowIsPopup) {
    // 弹窗路径必须复用带进程级激活兜底的恢复入口，不能只看 AX 是否发出请求。
    void restoreFrontmostForPopup(target, canRestorePopup).then((restored) => {
      if (restored) {
        finish(true, 'popup-front-restored')
        return
      }
      finish(false)
    }).catch(() => finish(false))
    return
  }
  void activateFrontmostSnapshot(target).then((activation) => {
    if (!activation.activated) {
      finish(false)
      return
    }
    // 激活结果返回后才开始前台失活确认与硬超时，避免精确窗口激活的
    // 枚举/确认耗时挤占交还等待窗口。
    fallbackTimer = setTimeout(() => finish(false), FRONT_RETURN_TIMEOUT_MS)
    deadline = Date.now() + FRONT_RETURN_TIMEOUT_MS
    logFrontDiagnostic(
      `开始交还：bundleId=${target.bundleId} pid=${target.pid} ` +
      `windowLocate=${activation.outcome}`
    )
    pollDeactivated()
  }).catch(() => finish(false))
}

/**
 * 在原生对话框关闭后把 macOS 前台交还给对话框出现前的应用。
 *
 * `dialog.showMessageBox` 会激活本应用；对话框关闭时，应用内下一个窗口（通常是网页阅读器）
 * 会被系统提升为 key window 并顶到最前。此入口不依赖具体 BrowserWindow，调用方可在
 * 对话框 Promise 结束后等待前台交还完成，再继续显示自己的提示。
 * @returns 已确认本应用失去最前状态时返回 true；无需交还或交还超时时返回 false。
 * @author zhenghq
 */
export async function handBackFrontmostApp(): Promise<boolean> {
  if (process.platform !== 'darwin') return Promise.resolve(false)
  // 原生对话框不是 BrowserWindow，关闭后 getFocusedWindow() 可能仍为 null，
  // 但应用仍处于最前；必须依据应用激活状态判断是否真的还需要交还前台。
  if (!isMacAppActiveByEvents()) {
    forgetFrontmostApp()
    logFrontDiagnostic('原生对话框收尾跳过交还：应用激活事件表明本应用不在最前')
    return Promise.resolve(false)
  }
  const target = pendingReturnApp
  pendingReturnApp = null
  // 没有可交还的目标（快照读取失败、源应用已退出，或本应用占用前台前就是自己）时
  // 不能直接收尾：本应用仍是最前应用，随后隐藏或关闭窗口会让系统把应用内下一个
  // 窗口（网页阅读器）提升为 key window 并顶到用户应用之上，因此改用安全退化序列让出前台。
  if (!target || !isProcessAlive(target.pid)) {
    logFrontDiagnostic(
      `原生对话框收尾退化为安全让出：${target ? `目标应用已退出 pid=${target.pid}` : '没有可交还的源应用记录'}`
    )
    return yieldFrontmostApp(() => {})
  }
  const activation = await activateFrontmostSnapshot(target)
  if (!activation.activated) {
    logFrontDiagnostic(`原生对话框收尾退化为安全让出：无法激活 bundleId=${target.bundleId}`)
    return yieldFrontmostApp(() => {})
  }
  const handBackStartedAt = Date.now()
  logFrontDiagnostic(
    `原生对话框收尾开始交还：bundleId=${target.bundleId} pid=${target.pid} ` +
    `windowLocate=${activation.outcome}`
  )

  const handBack = new Promise<boolean>((resolve) => {
    let finished = false
    const finish = (handedBack: boolean): void => {
      if (finished) return
      finished = true
      // 目标应用在超时前没有真正接管前台：改用安全退化序列让出前台，
      // 避免随后隐藏失败提示时把应用内其它窗口（网页阅读器）顶到最前。
      if (!handedBack && isMacAppActiveByEvents()) {
        logFrontDiagnostic('原生对话框收尾交还超时，改用安全让出')
        void yieldFrontmostApp(() => {}).then(() => resolve(false))
        return
      }
      logFrontDiagnostic(
        handedBack
          ? `原生对话框收尾精确交还成功：bundleId=${target.bundleId} 耗时 ${Date.now() - handBackStartedAt}ms`
          : '原生对话框收尾未确认失活且本应用已不在最前，按交还完成处理'
      )
      resolve(handedBack)
    }
    const deadline = Date.now() + FRONT_RETURN_TIMEOUT_MS
    const pollDeactivated = (): void => {
      if (!isMacAppActiveByEvents()) {
        finish(true)
        return
      }
      if (Date.now() >= deadline) {
        finish(false)
        return
      }
      setTimeout(pollDeactivated, FRONT_RETURN_POLL_INTERVAL_MS)
    }
    pollDeactivated()
  })
  return handBack
}
