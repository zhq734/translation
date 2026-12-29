import { clipboard, screen, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { uIOhook, UiohookKey } from './uiohookRuntime'
import {
  hasClipboardCaptureCompleted,
  shouldRestoreClipboardAfterAbort,
  shouldRestoreClipboard,
  resolveCapturedClipboardState,
  type ResolvedClipboardCapture
} from '../shared/copyShortcutBehavior'
import {
  classifyMacosAxHelperStatus,
  parseNativeSelectionReadOutput,
  parseSelectionPresenceOutput,
  type SelectionPresence
} from '../shared/selectionBehavior'
import { copyShortcutGuard } from './copyShortcutState'
import { isAutoTriggerRunning } from './autoTrigger'
import { translateMain } from './messages'
import {
  getSelectionCapturePlan,
  parseMacosAxCopyOutput,
  parseMacosAxEnhancementOutput,
  parseMacosAxReaderFocusDiagnostic,
  parseMacosAxReaderWindowDiagnostic,
  resolveSelectionCaptureStrategy,
  type MacosAxCopyStatus,
  type MacosAxEnhancementResult,
  type NativeSelectionReadResult
} from '../shared/platformCapture'
import {
  NativeReaderHost,
  resolveMacosAxReaderPath,
  resolveWindowsUiaReaderPath
} from './nativeReaderHost'
import {
  createMacosAxAddonLoader,
  type MacosAxAddon,
  type MacosAxAddonLoadFailure
} from './macosAxAddon'
import { parseNativeReaderResponseLine, type NativeReaderResult } from '../shared/nativeReaderProtocol'
import {
  resolveCopyRetryPlan,
  shouldReleaseHotkeyModifiersBeforeCopy,
  shouldRetryCopyInjection,
  type HotkeyModifier
} from '../shared/hotkeyCaptureTiming'
import {
  shouldUseWlPasteForLinux,
  resolveWlPasteReadOutcome,
  WL_PASTE_TIMEOUT_MS
} from '../shared/waylandSelection'
import type { SelectionCaptureOutcome, CaptureDiagnosticLevel, SelectionFailureReason } from '../shared/selectionCaptureCoordinator'
import type { SelectionCaptureContext } from '../shared/selectionCaptureCoordinator'
import type { FrontmostWindowSnapshot } from '../shared/macosWindowSnapshot'
import type { WindowBounds } from '../shared/macosWindowSnapshot'
import { createWindowsForegroundTracker } from './windowsForeground'
import {
  activateMacosApplication,
  activateMacosApplicationAndConfirmWindow,
  activateMacosWindowSnapshot,
  enumerateMacosWindows,
  isFailedWindowActivation,
  retryMacosNativeSelectionAfterApplicationActivation,
  type MacosWindowActivationResult
} from './macosWindowActivation'
import { chromiumProcessDetector } from './chromiumProcessDetector'

const execFileP = promisify(execFile)
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** 主进程 AX addon 单例；加载失败时旧 CLI helper 继续作为兼容降级。 */
const macosAxAddonLoader = createMacosAxAddonLoader({
  resourcesPath: typeof process.resourcesPath === 'string' && process.resourcesPath
    ? process.resourcesPath
    : undefined
})
const CLIPBOARD_STABILITY_DELAY_MS = 120
/** Chromium 应用 bundle id 白名单；用于限定 Chromium 专用 AX 门禁。 */
const CHROMIUM_BUNDLE_ID_PATTERN =
  /^(com\.google\.chrome|com\.microsoft\.edge|com\.brave\.browser|org\.chromium\.Chromium)$/i
/**
 * 判断 bundle id 是否属于 Chromium 应用。
 * @param bundleId 源应用 bundle id。
 * @returns 命中 Chromium 白名单时返回 true。
 * @author zhenghq
 */
function isChromiumBundleId(bundleId?: string): boolean {
  return Boolean(bundleId && CHROMIUM_BUNDLE_ID_PATTERN.test(bundleId))
}
/** 单次命令（helper 或脚本）允许的最长耗时。 */
export const SELECTION_INSPECTION_TIMEOUT_MS = 1500
/** 原生直读在选区刚建立时的最大尝试次数（含首次）。 */
export const NATIVE_SELECTION_RETRY_COUNT = 2
const NATIVE_SELECTION_RETRY_DELAY_MS = 40
/**
 * Chromium 增强 AX 后在同一轮内允许的重读次数（含首次）。
 * Chromium/Electron 的完整 AX 模式有约 2 秒防抖，本轮不做长等待；
 * 首次增强主要依赖后续取词命中，短探测命中则直接返回。
 */
export const CHROMIUM_AX_ENHANCE_RETRY_COUNT = 1
/** Chromium 增强 AX 后单次短探测前的等待时间（毫秒）。 */
export const CHROMIUM_AX_ENHANCE_RETRY_DELAY_MS = 80
/** Chromium 门禁命中后等待页面异步写剪贴板的最长时间（毫秒）。 */
export const CHROMIUM_LATE_SETTLE_TIMEOUT_MS = 600
/** Chromium 门禁迟读的轮询间隔（毫秒）。 */
export const CHROMIUM_LATE_SETTLE_POLL_INTERVAL_MS = 50
/** macOS 模拟复制脚本的最长执行时间，防止偶发阻塞让取词一直等不到复制键。 */
const MACOS_COPY_SCRIPT_TIMEOUT_MS = 2000
/** macOS 快捷键触发后保留 Command 已按下状态的短窗口，超时后按已释放处理。 */
const MACOS_COMMAND_PRESERVE_WINDOW_MS = 500
/** 释放快捷键修饰键后等待前台应用处理释放事件的时间（毫秒）。 */
const MODIFIER_RELEASE_SETTLE_MS = 24
/** Windows 快捷键路径在 helper 可用时的直读超时上限（毫秒）。 */
const NATIVE_DIRECT_READ_TIMEOUT_MS = 300
/** Windows WM_COPY 向焦点控件发送复制消息的超时（毫秒）。 */
const WM_COPY_TIMEOUT_MS = 500
/** Windows WM_COPY PowerShell 脚本进程的最长执行时间；需覆盖 PowerShell 冷启动。 */
const WM_COPY_SCRIPT_TIMEOUT_MS = 2000
/** 哨兵回读校验不一致时的重试次数。 */
const SENTINEL_VERIFY_RETRY_COUNT = 1

/** 进程内 AX 调用结果；只有 unavailable 允许回退旧 CLI helper。 */
type MacosAxAddonOutcome<T> =
  | { state: 'completed'; value: T }
  | { state: 'unavailable'; failure: MacosAxAddonLoadFailure }
  | { state: 'failed'; reason: 'aborted' | 'timeout' | 'error' }

/**
 * 将 addon 加载失败分类转换为固定日志标签。
 * @param failure addon 加载失败分类。
 * @returns 可安全写入日志的固定标签。
 * @author zhenghq
 */
function resolveMacosAxAddonFailureLabel(failure: MacosAxAddonLoadFailure): string {
  if (failure === 'missing') return 'addon-missing'
  if (failure === 'load-error') return 'addon-load-error'
  return 'addon-invalid-export'
}

/**
 * 在固定超时与取消信号约束下执行进程内 AX 操作。
 *
 * Node-API 工作线程本身无法取消，因此超时或中止后只放弃等待，不再次执行
 * 同一 AX 动作。调用方仅在返回 unavailable 时回退 CLI helper，避免重复 AXPress。
 * @param operation 用于脱敏日志的操作名。
 * @param invoke 实际调用 addon 的函数。
 * @param signal 可选的取消信号。
 * @param timeoutMs 最长等待时间（毫秒）。
 * @returns 完成、addon 不可用或调用失败的结构化结果。
 * @author zhenghq
 */
async function runMacosAxAddonOperation<T>(
  operation: 'read' | 'copy' | 'enhance',
  invoke: (addon: MacosAxAddon) => Promise<T>,
  signal?: AbortSignal,
  timeoutMs = SELECTION_INSPECTION_TIMEOUT_MS
): Promise<MacosAxAddonOutcome<T>> {
  const addon = macosAxAddonLoader.load()
  if (!addon) {
    const failure = macosAxAddonLoader.getLastFailure() ?? 'missing'
    console.log(
      `[capture] macos-ax-addon operation=${operation} status=unavailable ` +
      `reason=${resolveMacosAxAddonFailureLabel(failure)} fallback=helper-fallback elapsedMs=0`
    )
    return { state: 'unavailable', failure }
  }
  if (signal?.aborted) return { state: 'failed', reason: 'aborted' }

  let timeout: NodeJS.Timeout | undefined
  let handleAbort: (() => void) | undefined
  const interrupted = new Promise<MacosAxAddonOutcome<T>>((resolve) => {
    timeout = setTimeout(() => resolve({ state: 'failed', reason: 'timeout' }), timeoutMs)
    handleAbort = () => resolve({ state: 'failed', reason: 'aborted' })
    signal?.addEventListener('abort', handleAbort, { once: true })
  })

  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => invoke(addon))
        .then(
          (value): MacosAxAddonOutcome<T> => ({ state: 'completed', value }),
          (): MacosAxAddonOutcome<T> => ({ state: 'failed', reason: 'error' })
        ),
      interrupted
    ])
  } finally {
    if (timeout) clearTimeout(timeout)
    if (handleAbort) signal?.removeEventListener('abort', handleAbort)
  }
}

/**
 * 将取词上下文转换为窗口激活模块可消费的快照。
 * 缺少应用标识或进程号时返回 null，保持旧的应用级复制行为。
 * @param context 当前取词窗口上下文。
 * @returns 窗口快照；上下文不足时返回 null。
 * @author zhenghq
 */
function toWindowSnapshot(context?: SelectionCaptureContext): FrontmostWindowSnapshot | null {
  if (!context?.bundleId || context.pid === undefined) return null
  return {
    bundleId: context.bundleId,
    pid: context.pid,
    windowNumber: context.windowNumber,
    bounds: context.bounds,
    titleFingerprint: context.titleFingerprint,
    capturedAt: Date.now(),
    windowLocate: context.windowLocate
  }
}

/**
 * 在注入复制快捷键前精确激活源窗口。
 * 应用级快照仍由窗口模块执行 open -b；窗口定位明确失败时返回固定 failed，
 * 由复制链路在写入剪贴板哨兵和注入复制键前安全终止。
 * @param context 当前取词窗口上下文。
 * @returns 激活结果；没有可用窗口上下文时返回 null。
 * @author zhenghq
 */
async function activateWindowBeforeCopy(
  context?: SelectionCaptureContext
): Promise<MacosWindowActivationResult | null> {
  if (process.platform !== 'darwin') return null
  // 入口层 handBackKeyWindowToFrontmostApp() 已完成本轮源窗口激活时，
  // 复制链路必须复用该结果，避免对同一微信多窗口再次 raise/open -b。
  if (context?.windowActivationSettled) {
    console.log('[capture] window-activate skipped=entry-settled')
    return null
  }
  const snapshot = toWindowSnapshot(context)
  if (!snapshot) return null
  try {
    let result = await activateMacosWindowSnapshot(snapshot)
    if (isFailedWindowActivation(result)) {
      // Chrome 的 AX focused/raise 可能不可用。精确激活失败后允许按源进程
      // 做一次不提升全部窗口的兜底，但必须重新确认同一目标窗口位于全局最前；
      // 只确认应用在前台仍不足以保证 Cmd+C 不会落到同进程的其它窗口。
      const fallback = await activateMacosApplicationAndConfirmWindow(snapshot, {
        activateApplication: activateMacosApplication,
        enumerateWindows: enumerateMacosWindows,
        now: Date.now,
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      })
      console.log(
        `[capture] window-activate fallback=${fallback.outcome} ` +
        `windowCount=${fallback.windowCount ?? 'unknown'} windowMatched=${fallback.windowMatched}`
      )
      if (!isFailedWindowActivation(fallback)) result = fallback
    }
    console.log(
      `[capture] window-activate outcome=${result.outcome} ` +
      `windowCount=${result.windowCount ?? 'unknown'} windowMatched=${result.windowMatched}`
    )
    return result
  } catch {
    console.log('[capture] window-activate outcome=failed windowCount=unknown windowMatched=false')
    return {
      activated: false,
      confirmed: false,
      outcome: 'failed',
      windowMatched: false
    }
  }
}

/** 按 PID 复用正在进行的 Chromium AX 增强请求，避免并发重复设置属性。 */
const chromiumAxEnhancementRequests = new Map<number, Promise<boolean>>()
/** 已成功增强的 Chromium PID；进程退出前不再重复请求，避免重置 2 秒防抖。 */
const chromiumAxEnhancementsAccepted = new Set<number>()

/**
 * 等待指定时长，并在取消信号触发时立即结束等待。
 * @param delayMs 等待时长（毫秒）。
 * @param signal 可选的取消信号。
 * @returns 等待结束后的 Promise。
 * @author zhenghq
 */
function waitForAbortableDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
  if (delayMs <= 0 || signal?.aborted) return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    const timer = setTimeout(finish, delayMs)

    /**
     * 清理定时器与取消监听并结束等待。
     * @returns 无返回值。
     * @author zhenghq
     */
    function finish(): void {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', finish)
      resolve()
    }

    signal?.addEventListener('abort', finish, { once: true })
    if (signal?.aborted) finish()
  })
}

/**
 * 通过 AX helper 为 Chromium 请求完整辅助功能树。
 * 同一 PID 的并发请求复用同一个 Promise，成功后不再重复设置属性；
 * 属性生效可能有约 2 秒延迟，因此调用方不得同步等待增强完成。
 * @param pid 目标应用进程号。
 * @param signal 用于在取词失效后中止 helper 的取消信号。
 * @returns 系统接受属性时返回 true。
 * @author zhenghq
 */
async function performChromiumEnhancedAx(
  pid: number,
  signal?: AbortSignal
): Promise<boolean> {
  if (chromiumAxEnhancementsAccepted.has(pid)) return true
  const inFlight = chromiumAxEnhancementRequests.get(pid)
  if (inFlight) return inFlight

  const request = requestChromiumEnhancedAx(pid, signal)
  chromiumAxEnhancementRequests.set(pid, request)
  try {
    return await request
  } finally {
    chromiumAxEnhancementRequests.delete(pid)
  }
}

/**
 * 实际调用 helper 设置 Chromium AX 增强属性。
 * @param pid 目标应用进程号。
 * @param signal 用于在取词失效后中止 helper 的取消信号。
 * @returns 系统接受属性时返回 true。
 * @author zhenghq
 */
async function requestChromiumEnhancedAx(
  pid: number,
  signal?: AbortSignal
): Promise<boolean> {
  const addonOutcome = await performMacosAxEnhancementViaAddon(pid, signal)
  if (addonOutcome.state === 'completed') {
    const result = addonOutcome.value
    console.log(
      `[capture] chromium-enhanced-ax enhancedAx=${result.accepted ? 'enhanced-ui' : 'rejected'} ` +
      `mode=${result.mode} pid=${pid}` +
      (result.reason ? ` reason=${result.reason}` : '')
    )
    if (result.accepted) chromiumAxEnhancementsAccepted.add(pid)
    return result.accepted
  }
  if (addonOutcome.state === 'failed') {
    console.log(
      `[capture] chromium-enhanced-ax enhancedAx=rejected mode=none pid=${pid} ` +
      `reason=addon-${addonOutcome.reason}`
    )
    return false
  }

  const helperPath = resolveMacosAxReaderPath({
    resourcesPath: typeof process.resourcesPath === 'string' && process.resourcesPath
      ? process.resourcesPath
      : undefined
  })
  if (!helperPath) return false
  try {
    const { stdout } = await execFileP(
      helperPath,
      ['--enhance', String(pid)],
      { timeout: SELECTION_INSPECTION_TIMEOUT_MS, signal }
    )
    const result = parseMacosAxEnhancementOutput(stdout)
    console.log(
      `[capture] chromium-enhanced-ax enhancedAx=${result.accepted ? 'enhanced-ui' : 'rejected'} ` +
      `mode=${result.mode} pid=${pid}` +
      (result.reason ? ` reason=${result.reason}` : '')
    )
    if (result.accepted) chromiumAxEnhancementsAccepted.add(pid)
    return result.accepted
  } catch {
    console.log(
      `[capture] chromium-enhanced-ax enhancedAx=rejected mode=none pid=${pid} reason=helper-error`
    )
    return false
  }
}

/**
 * 通过主进程 N-API addon 为 Chromium 请求完整辅助功能树。
 * @param pid 目标应用进程号。
 * @param signal 用于在请求失效后停止等待的取消信号。
 * @returns addon 结果；addon 不可用时由调用方回退旧 helper。
 * @author zhenghq
 */
async function performMacosAxEnhancementViaAddon(
  pid: number,
  signal?: AbortSignal
): Promise<MacosAxAddonOutcome<MacosAxEnhancementResult>> {
  return runMacosAxAddonOperation(
    'enhance',
    (addon) => addon.enhanceAccessibility(pid),
    signal
  )
}

/**
 * 为已记录为源窗口的 Chromium/Electron 应用后台预热 AX 树。
 * 通过 bundle id 快速路径或进程可执行文件探测识别 Chromium 内核；调用后立即
 * 返回，不阻塞划词入口或窗口快照。探测失败时静默跳过，不影响普通 AX 与复制兜底。
 * @param bundleId 源应用 bundle id。
 * @param pid 源应用进程号。
 * @returns 无返回值。
 * @author zhenghq
 */
export function warmChromiumAccessibility(bundleId?: string, pid?: number): void {
  if (process.platform !== 'darwin' || pid === undefined) return
  void chromiumProcessDetector
    .isChromiumLikeProcess(bundleId, pid)
    .then((chromiumLike) => {
      if (chromiumLike) void performChromiumEnhancedAx(pid)
    })
    .catch(() => {
      // 进程探测属于优化路径，失败时保持普通 AX + 受控复制兜底。
    })
}

/**
 * Windows 常驻 UIA helper 宿主单例；非 Windows 平台或 helper 不存在时为 null。
 * 惰性初始化，首次调用 readSelectionByNative 时才创建。
 * @author zhenghq
 */
let windowsReaderHost: NativeReaderHost | null = null

/**
 * 获取 Windows 常驻 helper 宿主单例；helper 可执行文件不存在时返回 null。
 * @returns helper 宿主或 null。
 * @author zhenghq
 */
function getWindowsReaderHost(): NativeReaderHost | null {
  if (process.platform !== 'win32') return null
  if (windowsReaderHost) return windowsReaderHost
  const helperPath = resolveWindowsUiaReaderPath(process.resourcesPath as string | undefined)
  if (!helperPath) return null
  windowsReaderHost = new NativeReaderHost()
  return windowsReaderHost
}

/**
 * 将 helper 直读结果转换为 NativeSelectionReadResult。
 * @param result helper 直读结果。
 * @returns 规范化后的直读结果。
 * @author zhenghq
 */
function convertHelperResult(result: NativeReaderResult): NativeSelectionReadResult {
  return {
    status: result.status,
    text: result.text ?? '',
    reason: result.reason
  }
}

/**
 * 为原生直读结果补齐窗口定位诊断。
 *
 * helper 明确返回诊断时直接采用；没有诊断但本次请求携带窗口编号时，
 * 只能保守标记为应用级退化，不能仅凭“请求了窗口”就推断精确命中。
 * @param native 原生直读结果。
 * @param context 本次取词的源窗口上下文。
 * @returns 带窗口诊断字段的原生直读结果。
 * @author zhenghq
 */
function withWindowDiagnostics(
  native: NativeSelectionReadResult,
  context?: SelectionCaptureContext
): NativeSelectionReadResult {
  const hasWindowContext = context?.windowNumber !== undefined || context?.bounds !== undefined
  if (native.windowLocate !== undefined || !hasWindowContext) return native
  return {
    ...native,
    windowLocate: 'app-fallback',
    windowMatched: false
  }
}

/**
 * 判断原生直读结果是否可作为本次取词的可靠文本。
 *
 * 无窗口上下文的旧调用仍接受 PRESENT；一旦调用方提供窗口编号或边界，
 * 就必须由 helper 精确匹配目标窗口，禁止把系统级焦点或应用级回退读到的
 * 同进程其它窗口文本误当成当前选区。
 * @param native 原生直读结果。
 * @param context 本次取词的源窗口上下文。
 * @returns 结果非空且窗口约束满足时返回 true。
 * @author zhenghq
 */
function isTrustedNativeSelection(
  native: NativeSelectionReadResult | null | undefined,
  context?: SelectionCaptureContext
): boolean {
  if (!native || native.status !== 'present' || !native.text.trim()) return false
  const hasWindowContext = context?.windowNumber !== undefined || context?.bounds !== undefined
  if (!hasWindowContext) return true
  return native.windowLocate === 'exact' && native.windowMatched === true
}

/**
 * macOS 常驻 AX helper 直读：调用预编译的 macos-ax-reader 二进制读取选区文本。
 * 传入窗口编号或边界时优先读取该窗口内焦点元素的选区；无效窗口由 helper 回退旧路径。
 * @param signal 用于在请求失效后中止子进程的取消信号。
 * @param windowNumber 可选目标窗口编号。
 * @param pid 可选目标进程号；与窗口编号同时传入时绕过短暂焦点漂移。
 * @param bounds 可选目标窗口边界；窗口编号在 AX 中缺失时用于二级匹配。
 * @param selectionPoint 本次划选的固定屏幕坐标。
 * @param titleFingerprint 可选窗口标题哈希指纹；用于消除同边界窗口歧义。
 * @returns 直读结果；helper 不存在或不可用时返回 null 以触发降级。
 * @author zhenghq
 */
async function readSelectionViaMacosHelper(
  signal?: AbortSignal,
  windowNumber?: number,
  pid?: number,
  bounds?: SelectionCaptureContext['bounds'],
  titleFingerprint?: string,
  selectionPoint?: SelectionCaptureContext['selectionPoint']
): Promise<NativeSelectionReadResult | null> {
  const addonOutcome = await readSelectionViaMacosAxAddon(
    signal,
    windowNumber,
    pid,
    bounds,
    titleFingerprint,
    selectionPoint
  )
  if (addonOutcome.state === 'completed') return addonOutcome.value
  if (addonOutcome.state === 'failed') return null

  const helperPath = resolveMacosAxReaderPath({
    resourcesPath: typeof process.resourcesPath === 'string' && process.resourcesPath
      ? process.resourcesPath
      : undefined
  })
  if (!helperPath) {
    console.log('[capture] macos-ax-helper status=UNAVAILABLE elapsedMs=0 fallback=true reason=helper-missing')
    return null
  }
  const startedAt = Date.now()
  try {
    const args = windowNumber === undefined && bounds === undefined
      ? []
      : [
          windowNumber === undefined ? '-' : String(windowNumber),
          pid === undefined ? '-' : String(pid),
          bounds === undefined ? '-' : JSON.stringify(bounds),
          titleFingerprint ?? '-',
          selectionPoint === undefined ? '-' : JSON.stringify(selectionPoint)
        ]
    const { stdout, stderr } = await execFileP(
      helperPath,
      args,
      { timeout: SELECTION_INSPECTION_TIMEOUT_MS, signal }
    )
    const windowDiagnostics = parseMacosAxReaderWindowDiagnostic(stderr)
    const focusStatus = parseMacosAxReaderFocusDiagnostic(stderr)
    console.log(
      `[capture] macos-ax-helper status=${classifyMacosAxHelperStatus(stdout)} ` +
      `elapsedMs=${Date.now() - startedAt} fallback=false ` +
      `windowLocate=${windowDiagnostics.windowLocate ?? 'unknown'} ` +
      `windowCount=${windowDiagnostics.windowCount ?? 'unknown'} ` +
      `windowMatched=${windowDiagnostics.windowMatched ?? 'unknown'} ` +
      `focus=${focusStatus ?? 'unknown'}`
    )
    return {
      ...parseNativeSelectionReadOutput(stdout),
      ...windowDiagnostics,
      focusStatus
    }
  } catch (error) {
    console.log(
      `[capture] macos-ax-helper status=UNKNOWN elapsedMs=${Date.now() - startedAt} ` +
      `fallback=true reason=${signal?.aborted ? 'aborted' : 'helper-error'}`
    )
    return null
  }
}

/**
 * 通过主进程 N-API addon 读取 AX 选区。
 * @param signal 用于在请求失效后停止等待的取消信号。
 * @param windowNumber 可选目标窗口编号。
 * @param pid 可选目标进程号。
 * @param bounds 可选目标窗口边界。
 * @param selectionPoint 本次划选的固定屏幕坐标。
 * @param titleFingerprint 可选窗口标题哈希指纹。
 * @returns addon 结果；addon 不可用时由调用方回退旧 helper。
 * @author zhenghq
 */
async function readSelectionViaMacosAxAddon(
  signal?: AbortSignal,
  windowNumber?: number,
  pid?: number,
  bounds?: SelectionCaptureContext['bounds'],
  titleFingerprint?: string,
  selectionPoint?: SelectionCaptureContext['selectionPoint']
): Promise<MacosAxAddonOutcome<NativeSelectionReadResult>> {
  const startedAt = Date.now()
  const outcome = await runMacosAxAddonOperation(
    'read',
    (addon) => addon.readSelection({
      windowNumber,
      pid,
      bounds,
      titleFingerprint,
      selectionPoint
    }),
    signal
  )
  if (outcome.state === 'completed') {
    const result = outcome.value
    console.log(
      `[capture] macos-ax-addon operation=read status=${result.status.toUpperCase()} ` +
      `elapsedMs=${Date.now() - startedAt} fallback=false ` +
      `windowLocate=${result.windowLocate ?? 'unknown'} ` +
      `windowCount=${result.windowCount ?? 'unknown'} ` +
      `windowMatched=${result.windowMatched ?? 'unknown'} ` +
      `focus=${result.focusStatus ?? 'unknown'}` +
      (result.reason ? ` reason=${result.reason}` : '')
    )
  } else if (outcome.state === 'failed') {
    console.log(
      `[capture] macos-ax-addon operation=read status=UNKNOWN ` +
      `elapsedMs=${Date.now() - startedAt} fallback=false reason=${outcome.reason}`
    )
  }
  return outcome
}

/**
 * Windows 常驻 helper 直读：通过 nativeReaderHost 向 UIA helper 发送取词请求。
 * @param signal 用于在请求失效后立即回收阻塞 helper 的取消信号。
 * @returns 直读结果；helper 不存在或不可用时返回 null 以触发降级。
 * @author zhenghq
 */
async function readSelectionViaWindowsHelper(signal?: AbortSignal): Promise<NativeSelectionReadResult | null> {
  const host = getWindowsReaderHost()
  if (!host) return null
  const startedAt = Date.now()
  try {
    const result = await host.readSelection(signal, NATIVE_DIRECT_READ_TIMEOUT_MS)
    console.log(
      `[capture] windows-uia status=${result.status} elapsedMs=${Date.now() - startedAt} ` +
      `fallback=${result.status !== 'present'}`
    )
    if (result.reason === 'helper-disabled') return null
    return convertHelperResult(result)
  } catch (error) {
    const reason = signal?.aborted ? 'helper-aborted'
      : error instanceof Error && /timeout/iu.test(error.message) ? 'helper-timeout' : 'helper-error'
    console.log(
      `[capture] windows-uia status=unknown reason=${reason} ` +
      `elapsedMs=${Date.now() - startedAt} fallback=true`
    )
    // 已执行过 UIA 的失败不能再次冷启动脚本查询同一 API，否则短预算形同虚设。
    return { status: 'unknown', text: '', reason }
  }
}

/**
 * 各修饰键对应的左右两侧全局钩子键码，注入复制键前需要同时释放两侧。
 * 用户可能按住右侧 Ctrl/Alt/Shift 触发快捷键，只释放左侧会残留修饰状态。
 */
const MODIFIER_KEYCODES: Record<HotkeyModifier, number[]> = {
  control: [UiohookKey.Ctrl, UiohookKey.CtrlRight],
  alt: [UiohookKey.Alt, UiohookKey.AltRight],
  shift: [UiohookKey.Shift, UiohookKey.ShiftRight],
  meta: [UiohookKey.Meta, UiohookKey.MetaRight]
}

/** 下一次模拟复制前需要强制释放的快捷键修饰键，由快捷键入口登记。 */
let pendingCopyModifierRelease: HotkeyModifier[] = []
/** macOS 快捷键触发时 Command 仍按下的短期截止时间。 */
let pendingMacOSCommandWasDownUntil = 0

// macOS 通过辅助功能读取前台控件的选中文字；PRESENT 时同时输出选中文本，不读取或修改剪贴板。
const MACOS_SELECTION_PRESENCE = [
  'tell application "System Events"',
  'try',
  'set frontProcess to first application process whose frontmost is true',
  'set focusedElement to value of attribute "AXFocusedUIElement" of frontProcess',
  'set selectedText to value of attribute "AXSelectedText" of focusedElement',
  'if selectedText is missing value then return "UNKNOWN"',
  'if (selectedText as text) is "" then return "EMPTY"',
  'return "PRESENT\n" & (selectedText as text)',
  'on error',
  'return "UNKNOWN"',
  'end try',
  'end tell'
].join('\n')

// Windows 通过 UI Automation TextPattern 检查焦点控件是否存在非空选区；PRESENT 时同时输出文本，不发送 Ctrl+C。
const WINDOWS_SELECTION_PRESENCE = [
  'Add-Type -AssemblyName UIAutomationClient;',
  '$element = [System.Windows.Automation.AutomationElement]::FocusedElement;',
  "if ($null -eq $element) { Write-Output 'UNKNOWN'; exit }",
  '$pattern = $null;',
  "if (-not $element.TryGetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern, [ref]$pattern)) { Write-Output 'UNKNOWN'; exit }",
  '$ranges = ([System.Windows.Automation.TextPattern]$pattern).GetSelection();',
  "if ($null -eq $ranges -or $ranges.Count -eq 0) { Write-Output 'EMPTY'; exit }",
  "$text = ($ranges | ForEach-Object { $_.GetText(-1) }) -join '';",
  "if ([string]::IsNullOrWhiteSpace($text)) { Write-Output 'EMPTY' } else { Write-Output ('PRESENT' + [char]10 + $text) }"
].join(' ')

export class PermissionError extends Error {}

/** wl-paste 不可用提示日志是否已输出，避免每次取词重复刷屏。 */
let wlPasteUnavailableLogged = false

/**
 * Linux 下统一的原生选区读取：Wayland 会话优先调用 wl-paste 读取主选区，
 * wl-paste 不可用、超时或输出为空时回退 Electron `readText('selection')`，
 * 保证 XWayland 桥接场景（X11 应用划词）仍能读到内容；X11 会话保持原路径不变。
 * @param signal 用于在请求失效后中止 wl-paste 进程的取消信号。
 * @returns 读取到的选区文本；无选区或读取失败时返回空串。
 * @author zhenghq
 */
async function readLinuxSelectionByNative(signal?: AbortSignal): Promise<string> {
  if (shouldUseWlPasteForLinux(process.platform, process.env)) {
    try {
      const { stdout } = await execFileP(
        'wl-paste',
        ['--primary', '--no-newline'],
        { timeout: WL_PASTE_TIMEOUT_MS, signal }
      )
      const outcome = resolveWlPasteReadOutcome({ ok: true, text: stdout })
      if (outcome.kind === 'text') return outcome.text
    } catch (error) {
      // wl-paste 主选区为空、超时或被取消时静默回退；仅命令缺失时提示一次安装建议。
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'ENOENT' && !wlPasteUnavailableLogged) {
        wlPasteUnavailableLogged = true
        console.warn(
          '[capture] wl-paste 不可用：Wayland 会话建议安装 wl-clipboard 以支持原生应用划词取词'
        )
      }
    }
  }
  return clipboard.readText('selection')
}

/**
 * 在不模拟复制快捷键的前提下检查前台应用当前是否存在选中文字。
 * Linux 读取主选区，macOS 使用辅助功能属性，Windows 使用 UI Automation；无法确认时返回 unknown。
 * @returns 当前系统选区状态。
 * @author zhenghq
 */
export async function inspectSelectedTextPresence(): Promise<SelectionPresence> {
  try {
    if (process.platform === 'linux') {
      const text = await readLinuxSelectionByNative()
      return text.trim() ? 'present' : 'empty'
    }

    if (process.platform === 'darwin') {
      const { stdout } = await execFileP(
        'osascript',
        ['-e', MACOS_SELECTION_PRESENCE],
        { timeout: SELECTION_INSPECTION_TIMEOUT_MS }
      )
      return parseSelectionPresenceOutput(stdout)
    }

    if (process.platform === 'win32') {
      const { stdout } = await execFileP('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        WINDOWS_SELECTION_PRESENCE
      ], {
        timeout: SELECTION_INSPECTION_TIMEOUT_MS,
        windowsHide: true
      })
      return parseSelectionPresenceOutput(stdout)
    }
  } catch {
    return 'unknown'
  }

  return 'unknown'
}

/**
 * 在不模拟复制快捷键的前提下原生直读当前前台应用的选中文字。
 * 优先调用常驻 helper（macOS AX 二进制 / Windows UIA helper），helper 不可用时降级到现有脚本路径。
 * macOS 使用辅助功能属性，Windows 使用 UI Automation，Linux 读取主选区；均不触碰剪贴板。
 * @param signal 用于在请求失效后中止原生命令的取消信号。
 * @returns 直读结果，包含状态、选中文本与可能的失败原因。
 * @author zhenghq
 */
export async function readSelectionByNative(
  signal?: AbortSignal,
  context?: SelectionCaptureContext
): Promise<NativeSelectionReadResult> {
  try {
    if (signal?.aborted) return { status: 'unknown', text: '', reason: 'unknown' }

    if (process.platform === 'linux') {
      const text = await readLinuxSelectionByNative(signal)
      return text.trim() ? { status: 'present', text } : { status: 'empty', text: '' }
    }

    if (process.platform === 'darwin') {
      // 优先调用常驻 AX helper（毫秒级冷启动），不可用时降级到 osascript 脚本。
      const helperResult = await readSelectionViaMacosHelper(
        signal,
        context?.windowNumber,
        context?.pid,
        context?.bounds,
        context?.titleFingerprint,
        context?.selectionPoint
      )
      if (helperResult) return withWindowDiagnostics(helperResult, context)
      const { stdout } = await execFileP(
        'osascript',
        ['-e', MACOS_SELECTION_PRESENCE],
        { timeout: SELECTION_INSPECTION_TIMEOUT_MS, signal }
      )
      return withWindowDiagnostics(parseNativeSelectionReadOutput(stdout), context)
    }

    if (process.platform === 'win32') {
      // 优先调用常驻 UIA helper，不可用时降级到 PowerShell 脚本。
      const helperResult = await readSelectionViaWindowsHelper(signal)
      if (helperResult) return helperResult
      const { stdout } = await execFileP('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-WindowStyle',
        'Hidden',
        '-Command',
        WINDOWS_SELECTION_PRESENCE
      ], {
        timeout: SELECTION_INSPECTION_TIMEOUT_MS,
        signal,
        windowsHide: true
      })
      return parseNativeSelectionReadOutput(stdout)
    }
  } catch {
    return { status: 'unknown', text: '', reason: 'unknown' }
  }

  return { status: 'unknown', text: '', reason: 'unknown' }
}

/**
 * 在选区刚建立时短暂重试原生直读，覆盖 AX/UIA 首次读取尚未同步完成的情况。
 * 全部尝试均只读取原生选区，不发送复制快捷键、不读取或修改系统剪贴板。
 * @param signal 用于在请求失效后停止后续重试的取消信号。
 * @returns 最后一次原生直读结果；仅实际读到非空文本时为 present。
 * @author zhenghq
 */
async function readSelectionByNativeWithRetry(
  signal?: AbortSignal,
  context?: SelectionCaptureContext
): Promise<NativeSelectionReadResult> {
  let result = await readSelectionByNative(signal, context)
  for (let attempt = 1; attempt < NATIVE_SELECTION_RETRY_COUNT; attempt += 1) {
    if (signal?.aborted || (result.status === 'present' && result.text.trim())) return result
    // 阻塞或失败的 UIA 不属于选区刚建立的同步延迟，不应在后台预取中立即重试。
    if (process.platform === 'win32' && /^helper-(?:timeout|error|aborted)$/u.test(result.reason ?? '')) return result
    await sleep(NATIVE_SELECTION_RETRY_DELAY_MS)
    if (signal?.aborted) return result
    result = await readSelectionByNative(signal, context)
  }
  return result
}

/**
 * 检测当前应用是否已获得「辅助功能」权限，并按需触发 macOS 系统授权提示。
 * @param prompt 未授权时是否触发系统授权提示；轮询恢复流程必须传 false 避免重复弹窗。
 * @returns 是否已获得辅助功能权限。
 * @author zhenghq
 */
export async function checkAccessibilityPermission(prompt = true): Promise<boolean> {
  const strategy = resolveSelectionCaptureStrategy(process.platform)
  if (strategy === 'macos-command-copy') {
    return systemPreferences.isTrustedAccessibilityClient(prompt)
  }
  return strategy !== 'unsupported'
}

/**
 * 登记下一次模拟复制前需要强制释放的快捷键修饰键。
 * Windows 的全局快捷键在按键按下阶段回调，用户此时仍按住 Alt、Ctrl 等键，
 * 直接注入 Ctrl+C 会被前台应用识别成 Ctrl+Alt+C 等错误组合，导致取词超时。
 * @param modifiers 触发快捷键时按住的修饰键列表；传空数组表示无需释放。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setPendingCopyModifierRelease(modifiers: HotkeyModifier[]): void {
  pendingCopyModifierRelease = shouldReleaseHotkeyModifiersBeforeCopy(process.platform)
    ? [...modifiers]
    : []
}

/**
 * 登记 macOS 全局快捷键触发时 Command 是否仍处于按下状态。
 * 状态只在短窗口内有效，避免原生直读成功后残留状态影响后续划词按钮取词。
 * @param wasDown 触发快捷键是否包含 Command 修饰键。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setPendingMacOSCommandWasDown(wasDown: boolean): void {
  pendingMacOSCommandWasDownUntil = wasDown
    ? Date.now() + MACOS_COMMAND_PRESERVE_WINDOW_MS
    : 0
}

/**
 * 在注入复制快捷键前释放已登记的快捷键修饰键，并等待前台应用处理释放事件。
 * 同时释放左右两侧修饰键，覆盖用户使用右侧 Ctrl/Alt/Shift 触发快捷键的情况；
 * 释放后清空登记，避免影响后续由划词按钮等入口触发的取词。
 * @returns 释放完成后的 Promise。
 * @author zhenghq
 */
async function releasePendingCopyModifiers(): Promise<void> {
  const modifiers = pendingCopyModifierRelease
  pendingCopyModifierRelease = []
  if (modifiers.length === 0) return

  for (const modifier of modifiers) {
    for (const keycode of MODIFIER_KEYCODES[modifier]) {
      try {
        uIOhook.keyToggle(keycode, 'up')
      } catch {
        // 单个修饰键释放失败不应中断取词，后续复制注入仍会尝试。
      }
    }
  }
  console.log(`[capture] modifier-release keys=${modifiers.join(',')}`)
  await sleep(MODIFIER_RELEASE_SETTLE_MS)
}

// 用 CGEvent 发送 Cmd+C（keycode 55 = Command 键，keycode 8 = C 键）。
// 用户未按住 Command 时显式发送其按下和释放，避免部分前台应用把 C 事件当成普通字符。
// 用户已按住左、右任一 Command 时只发送带修饰键标志的 C，避免误释放物理按键。
// 已按住的修饰键状态由全局快捷键入口短时传递；不再在脚本内查询系统按键状态，
// 该查询 API 在部分 macOS 环境会无限阻塞等待 hiservices XPC 回复，使复制键无法发出而取词超时。
// 事件之间留出短间隔，避免 Electron 自绘编辑器丢弃同一 tick 内连续到达的瞬时 Cmd+C。
const JXA_COPY = [
  "ObjC.import('CoreGraphics');",
  'var s=$.CGEventSourceCreate($.kCGEventSourceStateCombinedSessionState);',
  "var env=$.NSProcessInfo.processInfo.environment;",
  "var commandWasDown=env.objectForKey('commandWasDown')&&env.objectForKey('commandWasDown').js==='1';",
  "var targetPid=Number(env.objectForKey('targetPid')&&env.objectForKey('targetPid').js||0);",
  'var post=function(event){if(targetPid>0){$.CGEventPostToPid(targetPid,event);}else{$.CGEventPost($.kCGHIDEventTap,event);}};',
  'if(!commandWasDown){',
  'var commandDown=$.CGEventCreateKeyboardEvent(s,55,true);',
  '$.CGEventSetFlags(commandDown,$.kCGEventFlagMaskCommand);',
  'post(commandDown);',
  '$.NSThread.sleepForTimeInterval(0.015);',
  '}',
  'var d=$.CGEventCreateKeyboardEvent(s,8,true);',
  '$.CGEventSetFlags(d,$.kCGEventFlagMaskCommand);',
  'post(d);',
  '$.NSThread.sleepForTimeInterval(0.015);',
  'var u=$.CGEventCreateKeyboardEvent(s,8,false);',
  '$.CGEventSetFlags(u,$.kCGEventFlagMaskCommand);',
  'post(u);',
  '$.NSThread.sleepForTimeInterval(0.015);',
  'if(!commandWasDown){',
  'var commandUp=$.CGEventCreateKeyboardEvent(s,55,false);',
  '$.CGEventSetFlags(commandUp,0);',
  'post(commandUp);',
  '}'
].join('')

/**
 * 返回 macOS 全局快捷键触发时 Command 是否仍可能处于按下状态。
 * 短窗口过期后按已释放处理，按钮入口也会显式清空，避免不同取词路径相互污染。
 * @returns Command 仍可能处于按下状态时返回 true。
 * @author zhenghq
 */
function isMacOSCommandKeyDown(): boolean {
  return Date.now() <= pendingMacOSCommandWasDownUntil
}

/**
 * Windows WM_COPY 中间层：向焦点控件发送 WM_COPY 消息并轮询剪贴板。
 * 相比全局 Ctrl+C，WM_COPY 不会干扰用户的按键状态，适合按住鼠标点击按钮时使用。
 * @param signal 用于在请求失效后中止轮询的取消信号。
 * @param timeoutMs 等待剪贴板写入的最长时间。
 * @param sentinel 写入剪贴板用于检测内容变更的哨兵值。
 * @returns 读到的文本；超时或不可用时返回 null。
 * @author zhenghq
 */
async function tryWmCopyPoll(
  signal: AbortSignal | undefined,
  timeoutMs: number,
  sentinel: string
): Promise<string | null> {
  if (process.platform !== 'win32' || signal?.aborted) return null
  const startedAt = Date.now()
  try {
    // 直接查询前台线程焦点 HWND，不重复调用可能挂起的 UI Automation。
    // PowerShell 的反斜杠不转义引号，C# 定义必须放在单引号字符串中。
    const psScript = [
      "$ErrorActionPreference = 'Stop'",
      `Add-Type -Namespace User32 -Name User32 -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
      [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
      [StructLayout(LayoutKind.Sequential)] public struct GUITHREADINFO {
        public uint cbSize; public uint flags;
        public IntPtr hwndActive; public IntPtr hwndFocus; public IntPtr hwndCapture;
        public IntPtr hwndMenuOwner; public IntPtr hwndMoveSize; public IntPtr hwndCaret;
        public int left; public int top; public int right; public int bottom;
      }
      [DllImport("user32.dll")] [return: MarshalAs(UnmanagedType.Bool)]
      public static extern bool GetGUIThreadInfo(uint threadId, ref GUITHREADINFO info);
      [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam, uint fuFlags, uint uTimeout, ref IntPtr lpdwResult);'`,
      '$foreground = [User32.User32]::GetForegroundWindow()',
      'if ($foreground -eq [IntPtr]::Zero) { exit 1 }',
      '[uint32]$targetPid = 0',
      '$threadId = [User32.User32]::GetWindowThreadProcessId($foreground, [ref]$targetPid)',
      'if ($threadId -eq 0) { exit 1 }',
      '$guiInfo = New-Object User32.User32+GUITHREADINFO',
      '$guiInfo.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($guiInfo)',
      'if (-not [User32.User32]::GetGUIThreadInfo($threadId, [ref]$guiInfo)) { exit 1 }',
      '$hwnd = $guiInfo.hwndFocus',
      'if ($hwnd -eq [IntPtr]::Zero) { exit 1 }',
      // SMTO_ABORTIFHUNG：目标窗口挂起时立即放弃并回退全局 Ctrl+C；SMTO_BLOCK 会被挂起窗口拖满超时。
      '$copyResult = [IntPtr]::Zero',
      '$sent = [User32.User32]::SendMessageTimeout($hwnd, 0x0301, [IntPtr]::Zero, [IntPtr]::Zero, 0x0002, 500, [ref]$copyResult)',
      'if ($sent -eq [IntPtr]::Zero) { exit 1 }'
    ].join('\n')
    await execFileP('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript
    ], { timeout: WM_COPY_SCRIPT_TIMEOUT_MS, windowsHide: true, signal })

    // 轮询剪贴板，等待 WM_COPY 写入内容。
    const start = Date.now()
    while (!signal?.aborted && Date.now() - start < timeoutMs) {
      const current = clipboard.readText()
      if (current !== sentinel && current.trim()) return current
      await sleep(40)
    }
    console.log(`[capture] windows-wm-copy status=no-text elapsedMs=${Date.now() - startedAt} fallback=true`)
  } catch {
    // WM_COPY 不可用或超时，返回 null 让调用方回退到全局 Ctrl+C。
    console.log(
      `[capture] windows-wm-copy status=${signal?.aborted ? 'aborted' : 'unavailable'} ` +
      `elapsedMs=${Date.now() - startedAt} fallback=true`
    )
  }
  return null
}
/**
 * 在 macOS 使用 CGEvent 注入 Cmd+C，在 Windows 使用已加载的 uiohook 原生模块注入 Ctrl+C。
 * Windows 不再为每次取词冷启动 PowerShell 和动态编译 P/Invoke，以缩短快捷键与按钮取词耗时。
 * macOS 需要「辅助功能」权限（Accessibility）。
 * @param targetPid 可选的 macOS 目标进程号；重试时定向投递，首轮保持全局事件注入。
 * @returns 模拟复制完成后的 Promise。
 * @author zhenghq
 */
export async function simulateCopy(targetPid?: number): Promise<void> {
  const strategy = resolveSelectionCaptureStrategy(process.platform)
  if (strategy === 'linux-primary-selection') return
  if (strategy === 'unsupported') {
    throw new Error(translateMain('capture.error.unsupportedPlatform', { platform: process.platform }))
  }

  try {
    if (strategy === 'macos-command-copy') {
      // 已按住的 Command 状态由 Node 侧提供，脚本内禁止再查询系统按键状态，
      // 该查询在部分 macOS 环境会无限阻塞，导致复制键迟迟发不出而取词超时。
      const commandWasDown = isMacOSCommandKeyDown()
      await execFileP(
        'osascript',
        ['-l', 'JavaScript', '-e', JXA_COPY],
        {
          env: {
            ...process.env,
            commandWasDown: commandWasDown ? '1' : '0',
            targetPid: targetPid && targetPid > 0 ? String(targetPid) : '0'
          },
          timeout: MACOS_COPY_SCRIPT_TIMEOUT_MS
        }
      )
    } else {
      await releasePendingCopyModifiers()
      uIOhook.keyTap(UiohookKey.C, [UiohookKey.Ctrl])
    }
  } catch (e) {
    const err = e as Error & { stderr?: string }
    const msg = String(err?.stderr ?? err?.message ?? err)
    if (/assistive|not allowed|-25211|-1719|1002/i.test(msg)) {
      throw new PermissionError(translateMain('capture.error.accessibilityPermissionRequired'))
    }
    throw new Error(translateMain('capture.error.copySimulationFailed', { message: msg }))
  }
}

/**
 * 读取当前外部输入控件的全部文本，并恢复用户原有剪贴板内容。
 * @returns 输入控件文本与真实边界；无法确认控件时抛错，绝不使用鼠标位置冒充。
 * @author zhenghq
 */
export async function captureFocusedInput(): Promise<{ text: string; bounds: WindowBounds | null }> {
  // 全局 keydown 先于第三次空格写入到达；先让源控件消费按键，再读取或全选。
  await sleep(80)
  focusedInputWindow.remember()
  focusedInputSnapshot = await readFocusedInput()
  if (!focusedInputSnapshot) throw new Error('Cannot identify editable source input; original content preserved')
  if (focusedInputSnapshot?.text !== undefined) {
    return { text: normalizeFocusedInputText(focusedInputSnapshot.text).replace(/ {3}$/u, ''), bounds: focusedInputSnapshot.bounds }
  }
  const originalImage = clipboard.readImage()
  const hadImage = !originalImage.isEmpty()
  const originalText = clipboard.readText()
  const sentinel = `__selection_translator_triple_space_${Date.now()}__`
  try {
    clipboard.clear()
    clipboard.writeText(sentinel)
    uIOhook.keyTap(UiohookKey.A, process.platform === 'darwin' ? [UiohookKey.Meta] : [UiohookKey.Ctrl])
    await sleep(40)
    const copy = copyShortcutGuard.expectSyntheticCopyShortcut()
    try {
      uIOhook.keyTap(UiohookKey.C, process.platform === 'darwin' ? [UiohookKey.Meta] : [UiohookKey.Ctrl])
    } finally {
      await copy.finish()
    }
    const startedAt = Date.now()
    while (Date.now() - startedAt < 900) {
      const text = clipboard.readText()
      if (text !== sentinel) return { text: normalizeFocusedInputText(text).replace(/ {3}$/u, ''), bounds: focusedInputSnapshot?.bounds ?? null }
      await sleep(40)
    }
    return { text: '', bounds: focusedInputSnapshot?.bounds ?? null }
  } finally {
    // 复制不应让原文在整个网络请求期间保持全选，迟到空格会直接覆盖选区。
    try {
      uIOhook.keyTap(UiohookKey.ArrowRight)
    } finally {
      if (hadImage) clipboard.writeImage(originalImage)
      else clipboard.writeText(originalText)
    }
  }
}

/**
 * 将译文粘贴到当前外部输入控件，并恢复用户原有剪贴板内容。
 * @param text 要粘贴的译文。
 * @param isCurrent 判断翻译会话是否仍有效，失效时取消回填。
 * @returns 粘贴注入完成后的 Promise。
 * @author zhenghq
 */
export async function replaceFocusedInput(text: string, isCurrent: () => boolean = () => true): Promise<void> {
  if (!isCurrent()) return
  if (!focusedInputSnapshot) throw new Error('Cannot identify source input; original content preserved')
  const snapshot = focusedInputSnapshot
  if (focusedInputSnapshot?.pid && process.platform === 'darwin') {
    if (!await activateMacosApplication(focusedInputSnapshot.pid)) throw new Error('Cannot focus source input')
  } else if (process.platform === 'win32') {
    if (!focusedInputWindow.restore()) throw new Error('Cannot focus source input')
    focusedInputWindow.remember()
  }
  await sleep(80)
  const focused = await readFocusedInput()
  if (!isCurrent() || snapshot !== focusedInputSnapshot) return
  const mismatch = !focused || focused.pid !== snapshot.pid ? 'focus'
    : JSON.stringify(focused.bounds) !== JSON.stringify(snapshot.bounds) ? 'bounds'
    : snapshot.text !== undefined && (focused.text === undefined ||
      normalizeFocusedInputText(focused.text) !== normalizeFocusedInputText(snapshot.text)) ? 'text' : null
  if (mismatch) throw new Error(`Source input changed (${mismatch}); original content preserved`)
  const originalImage = clipboard.readImage()
  const hadImage = !originalImage.isEmpty()
  const originalText = clipboard.readText()
  try {
    uIOhook.keyTap(UiohookKey.A, process.platform === 'darwin' ? [UiohookKey.Meta] : [UiohookKey.Ctrl])
    await sleep(40)
    if (!isCurrent() || snapshot !== focusedInputSnapshot) {
      uIOhook.keyTap(UiohookKey.ArrowRight)
      return
    }
    clipboard.writeText(text)
    uIOhook.keyTap(UiohookKey.V, process.platform === 'darwin' ? [UiohookKey.Meta] : [UiohookKey.Ctrl])
    await sleep(180)
    // 粘贴已发生，即使切换了语言也须记住已写入内容；新三击会话则不得污染。
    if (snapshot !== focusedInputSnapshot) return
    snapshot.text = text
    const pasted = await readFocusedInput()
    if (snapshot !== focusedInputSnapshot) return
    // 富文本粘贴可自动增高或追加尾换行；仅确认同处控件接收到本次译文后更新基线。
    if (pasted && pasted.pid === snapshot.pid && pasted.bounds.x === snapshot.bounds.x &&
        pasted.bounds.y === snapshot.bounds.y && pasted.bounds.width === snapshot.bounds.width &&
        pasted.text !== undefined && [normalizeFocusedInputText(text), `${normalizeFocusedInputText(text)}\n`]
          .includes(normalizeFocusedInputText(pasted.text))) {
      snapshot.text = pasted.text
      snapshot.bounds = pasted.bounds
    }
  } finally {
    if (hadImage) clipboard.writeImage(originalImage)
    else clipboard.writeText(originalText)
  }
}

/** 当前三击会话的源输入快照；只在内存保存，防止语言切换向其它控件回填。 */
let focusedInputSnapshot: { pid: number; bounds: WindowBounds; text?: string } | null = null
const focusedInputWindow = createWindowsForegroundTracker({ platform: process.platform })

/** 统一 AX/UIA 的空格和换行编码，不裁剪用户空白；参数为文本，返回可比较文本。@author zhenghq */
function normalizeFocusedInputText(text: string): string {
  return text.replace(/\u00a0/gu, ' ').replace(/\r\n?/gu, '\n')
}

/** 通过现有原生 helper 只读获取焦点输入区域；无参数，返回快照或 null。@author zhenghq */
async function readFocusedInput(): Promise<typeof focusedInputSnapshot> {
  const helper = process.platform === 'darwin'
    ? resolveMacosAxReaderPath({ resourcesPath: process.resourcesPath })
    : process.platform === 'win32' ? resolveWindowsUiaReaderPath(process.resourcesPath) : null
  if (!helper) return null
  try {
    let { stdout } = await execFileP(helper, ['--focused-input'], { timeout: 1200 })
    let value = JSON.parse(stdout)
    // QQ 等内核首次启用 AX 有防抖延迟；仅同轮重读一次，不能接受等待期间切换的应用。
    if (!value?.bounds && value?.reason === 'focus-unavailable' && process.platform === 'darwin' &&
        Number.isInteger(value?.pid) && value.pid > 0 && value.pid !== process.pid &&
        await chromiumProcessDetector.isChromiumLikeProcess(undefined, value.pid) &&
        await performChromiumEnhancedAx(value.pid)) {
      const pid = value.pid
      await sleep(2200)
      ;({ stdout } = await execFileP(helper, ['--focused-input'], { timeout: 1200 }))
      value = JSON.parse(stdout)
      if (value?.pid !== pid) {
        console.warn('[triple-space] input-read reason=focus-changed')
        return null
      }
    }
    const bounds = value?.bounds
    // 仅输出白名单原因及数值错误码，绝不把 helper 响应或用户文本写入日志。
    if (!bounds) {
      const reason = ['permission', 'focus-unavailable', 'focus-changed', 'non-editable', 'secure-input', 'bounds-unavailable']
        .includes(value?.reason) ? value.reason : 'invalid-response'
      const errors = ['systemError', 'applicationError', 'windowError']
        .filter((key) => Number.isInteger(value?.[key]))
        .map((key) => `${key}=${value[key]}`).join(' ')
      console.warn(`[triple-space] input-read reason=${reason}${errors ? ` ${errors}` : ''}`)
    }
    if (!Number.isInteger(value?.pid) || value.pid <= 0 || value.pid === process.pid) return null
    if (!bounds && process.platform === 'darwin') warmChromiumAccessibility(undefined, value.pid)
    if (!bounds || !['x', 'y', 'width', 'height'].every((key) => typeof bounds[key] === 'number' && Number.isFinite(bounds[key])) ||
        bounds.width <= 0 || bounds.height <= 0) return null
    const rectangle = { x: bounds.x, y: bounds.y, width: bounds.width, height: bounds.height }
    return {
      pid: value.pid,
      bounds: process.platform === 'win32' ? screen.screenToDipRect(null, rectangle) : rectangle,
      text: typeof value.text === 'string' ? value.text : undefined
    }
  } catch {
    console.warn('[triple-space] input-read reason=helper-error')
    return null
  }
}

/**
 * 通过 macOS AX 菜单栏执行目标应用的原生“复制”命令。
 *
 * 部分应用（如 ynote）能观测到注入的 Cmd+C，却不会消费该快捷键。此时直接
 * AXPress 唯一启用的 Command+C 菜单项，可以绕过快捷键消费链路触发复制，
 * 且不会提升同应用的其它窗口。helper 只返回固定状态，日志不包含菜单标题。
 * @param pid 目标应用进程号。
 * @param signal 用于在取词失效后中止 helper 的取消信号。
 * @returns AX 菜单复制动作的固定状态。
 * @author zhenghq
 */
async function performMacosAxCopy(pid: number, signal?: AbortSignal): Promise<MacosAxCopyStatus> {
  if (process.platform !== 'darwin' || !Number.isInteger(pid) || pid <= 0 || signal?.aborted) {
    return 'unavailable'
  }
  const addonOutcome = await performMacosAxCopyViaAddon(pid, signal)
  if (addonOutcome.state === 'completed') {
    const status = addonOutcome.value
    console.log(`[capture] ax-copy-menu status=${status} elapsedMs=0 source=addon`)
    return status
  }
  if (addonOutcome.state === 'failed') {
    console.log(
      `[capture] ax-copy-menu status=unknown elapsedMs=0 source=addon ` +
      `reason=${addonOutcome.reason}`
    )
    return 'unknown'
  }

  const helperPath = resolveMacosAxReaderPath({
    resourcesPath: typeof process.resourcesPath === 'string' && process.resourcesPath
      ? process.resourcesPath
      : undefined
  })
  if (!helperPath) {
    console.log('[capture] ax-copy-menu status=unavailable elapsedMs=0 reason=helper-missing')
    return 'unavailable'
  }

  const startedAt = Date.now()
  try {
    const { stdout } = await execFileP(
      helperPath,
      ["--copy", String(pid)],
      { timeout: SELECTION_INSPECTION_TIMEOUT_MS, signal }
    )
    const status = parseMacosAxCopyOutput(stdout)
    console.log(`[capture] ax-copy-menu status=${status} elapsedMs=${Date.now() - startedAt}`)
    return status
  } catch {
    console.log(
      `[capture] ax-copy-menu status=unknown elapsedMs=${Date.now() - startedAt} ` +
      `reason=${signal?.aborted ? 'aborted' : 'helper-error'}`
    )
    return 'unknown'
  }
}

/**
 * 通过主进程 N-API addon 执行目标应用的原生 Command+C 菜单动作。
 * @param pid 目标应用进程号。
 * @param signal 用于在请求失效后停止等待的取消信号。
 * @returns addon 结果；addon 不可用时由调用方回退旧 helper。
 * @author zhenghq
 */
async function performMacosAxCopyViaAddon(
  pid: number,
  signal?: AbortSignal
): Promise<MacosAxAddonOutcome<MacosAxCopyStatus>> {
  return runMacosAxAddonOperation(
    'copy',
    (addon) => addon.performCopy(pid),
    signal
  )
}


/**
 * 通过模拟复制快捷键从剪贴板读取当前选中文字，并在用户未主动复制时恢复取词前的剪贴板内容。
 * @param signal 用于在用户粘贴或点击其他位置时中止取词。
 * @param timeoutMs 等待前台应用写入剪贴板的最长时间。
 * @returns 结构化取词结果：成功时携带文本；超时或无可复制内容时携带失败原因。
 * @author zhenghq
 */
async function captureByCopy(
  signal?: AbortSignal,
  timeoutMs = 800,
  context?: SelectionCaptureContext
): Promise<SelectionCaptureOutcome> {
  const captureStartedAt = Date.now()
  // Chrome/Chromium 最近一次 AX 直读是否无法确认目标窗口或焦点可读。
  let chromeAxUnavailable = false
  // 本轮是否明确观察到源应用 AX 接口被系统禁用（AXError -25211）。
  let apiDisabledDetected = false
  // 最近一次 AX 菜单复制状态，用于区分应用未提供菜单与系统无法读取菜单。
  let menuItem: MacosAxCopyStatus = 'unknown'
  // 当前失败阶段；只用于脱敏诊断，不参与非 Chrome 平台决策。
  let failurePhase: 'ax-read' | 'menu-copy' | 'shortcut-copy' | 'clipboard' = 'clipboard'
  // Chromium 增强 AX 设置结果；none 表示本轮未尝试。
  let enhancedAx: 'none' | 'enhanced-ui' | 'rejected' = 'none'
  const windowActivation = await activateWindowBeforeCopy(context)
  if (signal?.aborted) return { text: '' }
  // 无法再次确认源窗口时不得继续写哨兵或注入 Cmd+C：同进程的微信/Chrome
  // 窗口可能已经切换，复制键会落到错误窗口。此处安全失败，不修改剪贴板，
  // 也不触发复制重试。
  if (isFailedWindowActivation(windowActivation)) {
    console.log(
      `[capture] copy-finish status=window-activation-failed ` +
      `windowLocate=${windowActivation?.outcome ?? 'failed'} ` +
      `windowCount=${windowActivation?.windowCount ?? 'unknown'} ` +
      `windowMatched=${windowActivation?.windowMatched ?? false} ` +
      `elapsedMs=${Date.now() - captureStartedAt}`
    )
    return {
      text: '',
      reason: 'unknown',
      diagnostics: {
        level: 'failed',
        reason: 'unknown',
        windowLocate: windowActivation?.outcome,
        windowCount: windowActivation?.windowCount,
        windowMatched: windowActivation?.windowMatched
      }
    }
  }
  // Chrome 等应用在源窗口尚未激活时，AX helper 可能返回 UNKNOWN；窗口确认完成后
  // 再直读一次通常已能拿到同一选区。这里只调用 helper，不回退 osascript，也不
  // 触碰剪贴板，避免为了兜底取词再次拉长取词链路或覆盖用户剪贴板。
  if (process.platform === 'darwin' && !signal?.aborted) {
    const nativeStartedAt = Date.now()
    let native = await readSelectionViaMacosHelper(
      signal,
      context?.windowNumber,
      context?.pid,
      context?.bounds,
      context?.titleFingerprint,
      context?.selectionPoint
    )
    let nativeStatus = native?.status ?? 'unknown'
    if (native?.reason === 'api-disabled') apiDisabledDetected = true
    if (nativeStatus === 'unknown' || native?.windowMatched === false) {
      chromeAxUnavailable = true
      failurePhase = 'ax-read'
      // Chromium 首次 AX UNKNOWN 常见原因是辅助功能树未启用；这里只做一次
      // 可取消短探测。完整 AX 模式有约 2 秒防抖，本轮不等待它，未命中立即
      // 进入受控 Cmd+C 兜底；后续取词会复用已预热的 AX 树。
      if (context?.pid !== undefined && !signal?.aborted) {
        const chromiumLike = await chromiumProcessDetector.isChromiumLikeProcess(
          context.bundleId,
          context.pid
        )
        if (chromiumLike && !signal?.aborted) {
          const accepted = await performChromiumEnhancedAx(context.pid, signal)
          enhancedAx = accepted ? 'enhanced-ui' : 'rejected'
          for (let attempt = 0;
               attempt < CHROMIUM_AX_ENHANCE_RETRY_COUNT && !signal?.aborted;
               attempt += 1) {
            await waitForAbortableDelay(CHROMIUM_AX_ENHANCE_RETRY_DELAY_MS, signal)
            if (signal?.aborted) break
            const retried = await readSelectionViaMacosHelper(
              signal,
              context?.windowNumber,
              context.pid,
              context?.bounds,
              context?.titleFingerprint,
              context?.selectionPoint
            )
            const retriedStatus = retried?.status ?? 'unknown'
            if (retried?.reason === 'api-disabled') apiDisabledDetected = true
            console.log(
              `[capture] post-enhance-native-read status=${retriedStatus} ` +
              `attempt=${attempt + 1} elapsedMs=${Date.now() - nativeStartedAt}`
            )
            if (isTrustedNativeSelection(retried, context)) {
              native = retried
              nativeStatus = retriedStatus
              break
            }
            nativeStatus = retriedStatus
          }
        }
      }
      // Safari 等应用的后台窗口可以 raise，但 AXFocusedUIElement 不可读。
      // 首次直读仍未可信时，按源进程激活应用并重新确认同一目标窗口，再做
      // 一次有界重读。最终结果仍走统一可信判断，避免读到同进程其它窗口。
      if (context?.pid !== undefined && !signal?.aborted &&
          !isTrustedNativeSelection(native, context)) {
        const snapshot = toWindowSnapshot(context)
        if (snapshot) {
          const applicationRetry = await retryMacosNativeSelectionAfterApplicationActivation(
            native,
            {
              isTrustedSelection: (result) => isTrustedNativeSelection(result, context),
              isAborted: () => signal?.aborted === true,
              activateAndConfirmWindow: () => activateMacosApplicationAndConfirmWindow(snapshot, {
                activateApplication: activateMacosApplication,
                enumerateWindows: enumerateMacosWindows,
                now: Date.now,
                sleep
              }),
              readSelection: () => readSelectionViaMacosHelper(
                signal,
                context.windowNumber,
                context.pid,
                context.bounds,
                context.titleFingerprint,
                context.selectionPoint
              )
            }
          )
          console.log(
            `[capture] post-application-activate-native-read ` +
            `status=${applicationRetry.result?.status ?? 'unknown'} ` +
            `activation=${applicationRetry.activation?.outcome ?? 'skipped'} ` +
            `elapsedMs=${Date.now() - nativeStartedAt}`
          )
          const retried = applicationRetry.result
          if (retried && isTrustedNativeSelection(retried, context)) {
            native = retried
            nativeStatus = retried.status
            if (retried.reason === 'api-disabled') apiDisabledDetected = true
          } else if (retried) {
            nativeStatus = retried.status
            if (retried.reason === 'api-disabled') apiDisabledDetected = true
          }
        }
      }
    }
    console.log(
      `[capture] post-activate-native-read status=${nativeStatus} ` +
      `elapsedMs=${Date.now() - nativeStartedAt}`
    )
    if (native && isTrustedNativeSelection(native, context)) {
      console.log(
        `[capture] copy-finish status=native-read textLength=${native.text.length} ` +
        `elapsedMs=${Date.now() - captureStartedAt}`
      )
      return {
        text: native.text,
        diagnostics: {
          level: 'native-read',
          windowLocate: native.windowLocate,
          windowCount: native.windowCount,
          windowMatched: native.windowMatched
        }
      }
    }
  }
  const originalImage = clipboard.readImage()
  const hadImage = !originalImage.isEmpty()
  const originalText = clipboard.readText()
  const externalCopyVersion = copyShortcutGuard.getExternalCopyVersion()

  /**
   * 将剪贴板同步恢复为本次取词开始前的内容。
   * @returns 无返回值。
   * @author zhenghq
   */
  const restoreOriginalClipboard = (): void => {
    if (hadImage) clipboard.writeImage(originalImage)
    else clipboard.writeText(originalText)
  }

  /**
   * 在取词被取消时按取消原因决定是否恢复剪贴板，避免覆盖用户刚复制的新内容。
   * @returns 无返回值。
   * @author zhenghq
   */
  const handleAbort = (): void => {
    if (shouldRestoreClipboardAfterAbort(
      copyShortcutGuard.hasExternalCopySince(externalCopyVersion)
    )) {
      restoreOriginalClipboard()
    }
  }

  if (signal?.aborted) return { text: '' }
  if (resolveSelectionCaptureStrategy(process.platform) === 'linux-primary-selection') {
    const text = clipboard.readText('selection')
    console.log(
      `[capture] copy-finish platform=${process.platform} status=${text.trim() ? 'text' : 'empty'} ` +
      `textLength=${text.length} elapsedMs=${Date.now() - captureStartedAt}`
    )
    return text.trim()
      ? { text, diagnostics: { level: 'native-read' } }
      : { text: '', reason: 'empty', diagnostics: { level: 'failed', reason: 'empty' } }
  }
  console.log(`[capture] copy-start platform=${process.platform} timeoutMs=${timeoutMs}`)
  signal?.addEventListener('abort', handleAbort, { once: true })

  const sentinel = `__SELECTION_TRANSLATOR_SENTINEL_${Date.now()}__`
  clipboard.clear()
  clipboard.writeText(sentinel)

  /**
   * 哨兵回读校验：写入哨兵后立即回读，不一致时重试一次，仍失败表示剪贴板被其他程序占用。
   * @returns 校验通过返回 null；校验失败返回 clipboard-locked 失败结果。
   * @author zhenghq
   */
  const verifySentinelWrite = (): SelectionCaptureOutcome | null => {
    for (let attempt = 0; attempt <= SENTINEL_VERIFY_RETRY_COUNT; attempt += 1) {
      const readback = clipboard.readText()
      if (readback === sentinel) return null
      // 回读不一致，重试写入并再次校验。
      if (attempt < SENTINEL_VERIFY_RETRY_COUNT) {
        clipboard.clear()
        clipboard.writeText(sentinel)
      }
    }
    // 哨兵写入后回读仍不一致，剪贴板被其他程序占用。
    console.log(`[capture] clipboard-locked sentinel-readback-mismatch elapsedMs=${Date.now() - captureStartedAt}`)
    restoreOriginalClipboard()
    return {
      text: '',
      reason: 'clipboard-locked' as SelectionFailureReason,
      diagnostics: { level: 'failed', reason: 'clipboard-locked' as SelectionFailureReason }
    }
  }

  // 哨兵写入后回读校验：剪贴板被其他程序占用时直接返回 clipboard-locked。
  const sentinelFailure = verifySentinelWrite()
  if (sentinelFailure) return sentinelFailure

  let text = ''
  let hasImage = false
  // 最终捕获来源：轮询命中、剪贴板稳定期内晚到命中或真实超时，用于诊断日志与失败原因。
  let captureStatus: ResolvedClipboardCapture['status'] = 'timeout'
  // 已发送的复制快捷键次数，用于在首次注入无响应时限次重投。
  let copyAttempts = 0
  // 已完成的独立重试轮次数，用于诊断日志与重试上限判定。
  let copyRetries = 0
  // 本轮模拟复制事件是否被全局事件钩子观测到。
  // undefined 表示未启用事件观测，不能等同于“已观测但未收到事件”。
  let syntheticCopyObserved: boolean | undefined
  /**
   * 发送一次复制快捷键，并在观测窗口内区分内部模拟复制与用户主动复制。
   * @param retryTargetPid 重试时用于定向注入的源进程号；首轮省略以保持全局注入。
   * @returns 注入完成后的 Promise。
   * @author zhenghq
   */
  const injectCopyShortcut = async (retryTargetPid?: number): Promise<void> => {
    if (signal?.aborted) return
    /**
     * 实际注入一次复制快捷键并记录诊断日志。
     * @param observed 本次注入是否登记了内部模拟复制观测。
     * @returns 注入完成后的 Promise。
     * @author zhenghq
     */
    const sendCopyShortcut = async (observed: boolean): Promise<void> => {
      try {
        await simulateCopy(retryTargetPid)
        copyAttempts += 1
        console.log(
          `[capture] copy-shortcut-sent attempt=${copyAttempts} expectationRegistered=${observed} ` +
          `elapsedMs=${Date.now() - captureStartedAt}`
        )
      } catch (error) {
        console.warn(
          `[capture] copy-shortcut-failed error=${error instanceof Error ? error.name : 'unknown'} ` +
          `elapsedMs=${Date.now() - captureStartedAt}`
        )
        throw error
      }
    }

    // 纯快捷键模式不启动全局钩子，观测窗口内不可能收到复制事件，
    // 此时登记观测只会白等超时，直接注入即可。
    const shouldObserveSyntheticCopy = isAutoTriggerRunning()
    if (!shouldObserveSyntheticCopy) {
      await sendCopyShortcut(false)
      return
    }

    // 只有登记观测窗口后才能把状态视为已知；仅首次置 false 可避免首次未收到
    // 事件时仍保留 undefined，同时防止后续观测窗口漏事件覆写已成功观测的结果。
    if (syntheticCopyObserved === undefined) {
      syntheticCopyObserved = false
    }
    const expectation = copyShortcutGuard.expectSyntheticCopyShortcut(
      process.platform === 'darwin' ? MACOS_COPY_SCRIPT_TIMEOUT_MS + 100 : undefined
    )
    try {
      await sendCopyShortcut(true)
    } finally {
      // 同一轮可能注入多次，任一次观测到事件都足以证明 event tap 正常。
      syntheticCopyObserved = (await expectation.finish()) || syntheticCopyObserved === true
      console.log(
        `[capture] copy-event eventObserved=${syntheticCopyObserved} ` +
        `elapsedMs=${Date.now() - captureStartedAt}`
      )
    }
  }

  try {
    // Windows 先尝试 WM_COPY 中间层（不干扰按键状态），无响应再回退到全局 Ctrl+C。
    if (process.platform === 'win32') {
      const wmCopyText = await tryWmCopyPoll(signal, WM_COPY_TIMEOUT_MS, sentinel)
      if (wmCopyText && wmCopyText.trim()) {
        console.log(`[capture] wm-copy-hit textLength=${wmCopyText.length} elapsedMs=${Date.now() - captureStartedAt}`)
        text = wmCopyText
      }
    }
    if (signal?.aborted) return { text: '' }

    if (!text) {
      /**
       * 在给定时限内轮询剪贴板，直到捕获到有效内容、超时或被中止。
       * @param pollTimeoutMs 本轮的轮询时限（毫秒）。
       * @returns 轮询结束后的 Promise。
       * @author zhenghq
       */
      const pollForCapture = async (pollTimeoutMs: number): Promise<void> => {
        const start = Date.now()
        while (!signal?.aborted && Date.now() - start < pollTimeoutMs) {
          text = clipboard.readText()
          hasImage = !clipboard.readImage().isEmpty()
          if (hasClipboardCaptureCompleted(text, hasImage, sentinel)) return
          // 首次注入可能因修饰键仍被按住或前台应用尚未就绪而丢失，等待间隔后补发一次。
          if (shouldRetryCopyInjection(Date.now() - start, copyAttempts)) {
            console.log(`[capture] copy-retry elapsedMs=${Date.now() - captureStartedAt}`)
            await injectCopyShortcut(context?.pid)
            continue
          }
          await sleep(40)
        }
      }

      await injectCopyShortcut()
      await pollForCapture(timeoutMs)

      // 首次轮询超时后优先尝试 AX 菜单复制。ynote 等应用能观测到注入事件，
      // 却不消费瞬时 Cmd+C；AXPress 可直接触发目标应用自己的复制命令。
      let axCopyPerformed = false
      if (!hasClipboardCaptureCompleted(text, hasImage, sentinel)) {
        if (
          !signal?.aborted &&
          !copyShortcutGuard.hasExternalCopySince(externalCopyVersion) &&
          context?.pid !== undefined
        ) {
          menuItem = await performMacosAxCopy(context.pid, signal)
          axCopyPerformed = menuItem === 'performed'
          if (menuItem === 'unavailable') failurePhase = 'menu-copy'
        }
      }

      // Chrome/Chromium 在 AX 树不可读且菜单无法读取时，快捷键大概率不会被
      // 目标窗口消费。这里在菜单尝试后安全停止本轮盲发，避免继续放大等待。
      const shouldBlockChromiumShortcut = process.platform === 'darwin' &&
        isChromiumBundleId(context?.bundleId) &&
        chromeAxUnavailable &&
        menuItem === 'unavailable'
      if (shouldBlockChromiumShortcut) {
        // 豆包等页面会拦截 Cmd+C（copy 事件 preventDefault）并自行异步写剪贴板，
        // 首轮轮询经常等不到写入。门禁禁止继续盲发快捷键，这里只做一次有界
        // 迟读等待晚到写入；不注入按键、不重写哨兵，避免放大剪贴板改写窗口。
        const lateSettleStart = Date.now()
        while (
          !signal?.aborted &&
          Date.now() - lateSettleStart < CHROMIUM_LATE_SETTLE_TIMEOUT_MS
        ) {
          await sleep(CHROMIUM_LATE_SETTLE_POLL_INTERVAL_MS)
          text = clipboard.readText()
          hasImage = !clipboard.readImage().isEmpty()
          if (hasClipboardCaptureCompleted(text, hasImage, sentinel)) break
        }
        console.log(
          `[capture] copy-late-settle ` +
          `hit=${hasClipboardCaptureCompleted(text, hasImage, sentinel)} ` +
          `elapsedMs=${Date.now() - captureStartedAt}`
        )
        // 迟读仍未命中才返回 AX 不可用失败；命中时放行到稳定期与成功返回，
        // 不再进入后续盲发重试轮次。
        if (!hasClipboardCaptureCompleted(text, hasImage, sentinel)) {
          const failureReason: SelectionFailureReason =
            apiDisabledDetected ? 'api-disabled' : 'timeout'
          console.log(
            `[capture] copy-finish status=chromium-ax-unavailable phase=ax-read|menu-copy ` +
            `menu=${menuItem} elapsedMs=${Date.now() - captureStartedAt}`
          )
          return {
            text: '',
            reason: failureReason,
            diagnostics: {
              level: 'failed',
              reason: failureReason,
              ...(syntheticCopyObserved === undefined ? {} : { copyObserved: syntheticCopyObserved }),
              windowLocate: windowActivation?.outcome,
              windowCount: windowActivation?.windowCount,
              windowMatched: windowActivation?.windowMatched
            }
          }
        }
      }

      // 首次轮询超时后追加一次独立、有界的重试轮次：重写哨兵、重新注入复制键。
      // 仅在未中止、未观测到用户主动复制且重试次数未耗尽时才进入，避免无限重试。
      if (!hasClipboardCaptureCompleted(text, hasImage, sentinel)) {
        const plan = resolveCopyRetryPlan({
          attempts: copyAttempts,
          retries: copyRetries,
          elapsedMs: Date.now() - captureStartedAt,
          timeoutMs,
          aborted: Boolean(signal?.aborted),
          externalCopyObserved: copyShortcutGuard.hasExternalCopySince(externalCopyVersion)
        })
        if (plan.retry) {
          copyRetries += 1
          console.log(
            `[capture] copy-fallback-retry retry=${copyRetries} ` +
            `timeoutMs=${plan.retryTimeoutMs} elapsedMs=${Date.now() - captureStartedAt}`
          )
          // 上一轮最后一次轮询读取与超时判定之间存在空窗，应用可能刚异步写入
          // 复制结果。与 macOS AX 复制路径的约束一致：补读命中时不得重写哨兵、
          // 不得重复注入，直接按已捕获放行，避免晚到内容被哨兵覆盖而取词超时。
          text = clipboard.readText()
          hasImage = !clipboard.readImage().isEmpty()
          if (!hasClipboardCaptureCompleted(text, hasImage, sentinel)) {
            if (!axCopyPerformed) {
              // 盲重试前重写哨兵，确保上一轮残留内容不会让重试误判为已捕获。
              // AX 已执行时不得重写，否则可能覆盖应用刚异步写入的复制结果。
              clipboard.clear()
              clipboard.writeText(sentinel)
              const retrySentinelFailure = verifySentinelWrite()
              if (retrySentinelFailure) return retrySentinelFailure
              await injectCopyShortcut(context?.pid)
            }
            await pollForCapture(plan.retryTimeoutMs)
          }
        }
      }
    }
  } finally {
    try {
      if (!signal?.aborted) {
        /**
         * 给紧邻内部取词发生的用户复制留出观测和剪贴板写入时间。
         * @author zhenghq
         */
        await sleep(CLIPBOARD_STABILITY_DELAY_MS)
      }

      if (signal?.aborted) {
        if (shouldRestoreClipboardAfterAbort(
          copyShortcutGuard.hasExternalCopySince(externalCopyVersion)
        )) {
          restoreOriginalClipboard()
        }
      } else {
        const externalCopyObserved = copyShortcutGuard.hasExternalCopySince(externalCopyVersion)
        const currentText = clipboard.readText()
        const currentHasImage = !clipboard.readImage().isEmpty()
        // 轮询超时不代表取词失败：稳定期内前台应用可能刚写入选中文字或图片，
        // 必须用稳定期后的状态参与最终判定，避免把已成功的捕获误报为超时。
        const resolved = resolveCapturedClipboardState(
          { text, hasImage },
          { text: currentText, hasImage: currentHasImage },
          sentinel
        )
        text = resolved.text
        hasImage = resolved.hasImage
        captureStatus = resolved.status
        if (shouldRestoreClipboard(
          externalCopyObserved,
          currentText,
          sentinel,
          currentHasImage,
          text
        )) {
          restoreOriginalClipboard()
        }
      }
    } finally {
      signal?.removeEventListener('abort', handleAbort)
    }
  }

  if (signal?.aborted) {
    console.log(`[capture] copy-finish status=aborted elapsedMs=${Date.now() - captureStartedAt}`)
    return { text: '' }
  }
  if (hasImage) {
    console.log(
      `[capture] copy-finish status=${captureStatus === 'late' ? 'image-late' : 'image'} ` +
      `elapsedMs=${Date.now() - captureStartedAt}`
    )
    const level: CaptureDiagnosticLevel = captureStatus === 'late' ? 'copy-late' : 'copy-polled'
    return {
      text: '',
      hasImage: true,
      diagnostics: {
        level,
        windowLocate: windowActivation?.outcome,
        windowCount: windowActivation?.windowCount,
        windowMatched: windowActivation?.windowMatched
      }
    }
  }
  if (!text) {
    const failureReason: SelectionFailureReason = apiDisabledDetected ? 'api-disabled' : 'timeout'
    console.log(
      `[capture] copy-finish status=timeout attempts=${copyAttempts} retries=${copyRetries} ` +
      `${syntheticCopyObserved === undefined ? '' : `copyObserved=${syntheticCopyObserved} `}` +
      `eventObserved=${syntheticCopyObserved === undefined ? 'unknown' : syntheticCopyObserved} ` +
      `menuItem=${menuItem} phase=${failurePhase} enhancedAx=${enhancedAx} ` +
      `elapsedMs=${Date.now() - captureStartedAt}`
    )
  return {
    text: '',
    reason: failureReason,
    diagnostics: {
      level: 'failed',
      reason: failureReason,
      ...(syntheticCopyObserved === undefined ? {} : { copyObserved: syntheticCopyObserved }),
      eventObserved: syntheticCopyObserved,
      phase: failurePhase,
      windowLocate: windowActivation?.outcome,
      windowCount: windowActivation?.windowCount,
      windowMatched: windowActivation?.windowMatched
    }
  }
  }
  console.log(
    `[capture] copy-finish status=${captureStatus === 'late' ? 'text-late' : 'text'} ` +
    `textLength=${text.length} ` +
    `elapsedMs=${Date.now() - captureStartedAt}`
  )
  const level: CaptureDiagnosticLevel = captureStatus === 'late' ? 'copy-late' : 'copy-polled'
  return {
    text,
    diagnostics: {
      level,
      windowLocate: windowActivation?.outcome,
      windowCount: windowActivation?.windowCount,
      windowMatched: windowActivation?.windowMatched
    }
  }
}

/**
 * 捕获当前选中文字：优先原生直读，直读不可用或为空时回退到模拟复制，并按原因返回失败结果。
 * Linux 读取主选区，macOS 使用辅助功能属性，Windows 使用 UI Automation；
 * 直读无法覆盖的应用（如不支持 AX/UIA）自动回退到复制兜底。
 * @param signal 用于在用户粘贴或点击其他位置时中止取词。
 * @param timeoutMs 复制兜底等待前台应用写入剪贴板的最长时间。
 * @returns 结构化取词结果：成功时携带文本，失败时携带图片标志或失败原因。
 * @author zhenghq
 */
export async function captureSelectionByNativeOnly(
  signal?: AbortSignal,
  context?: SelectionCaptureContext
): Promise<SelectionCaptureOutcome> {
  if (signal?.aborted) return { text: '' }

  // “译”按钮显示期间的后台预取：只做原生直读，不注入复制键、不写剪贴板，
  // 避免在用户尚未点击按钮时干扰前台应用或占用剪贴板。
  const native = await readSelectionByNativeWithRetry(signal, context)
  if (isTrustedNativeSelection(native, context)) {
    return {
      text: native.text,
      diagnostics: {
        level: 'native-read',
        windowLocate: native.windowLocate,
        windowCount: native.windowCount,
        windowMatched: native.windowMatched
      }
    }
  }
  const reason = native.status === 'empty' ? 'empty' : 'unsupported'
  return {
    text: '',
    reason,
      diagnostics: {
        level: 'failed',
        reason,
        windowLocate: native.windowLocate ??
          (context?.windowNumber === undefined ? 'app-fallback' : 'failed'),
      windowCount: native.windowCount,
      windowMatched: native.windowMatched ?? false
    }
  }
}

/**
 * 执行点击“译”按钮后的专用取词：macOS/Windows 直接复制，Linux 保留主选区读取。
 * 这样可跳过可能耗时 1.5 秒以上的 AX/UIA 直读，尽量在源应用选区失效前发送复制快捷键。
 * @param signal 用于在请求失效后中止取词和恢复剪贴板的取消信号。
 * @param timeoutMs 等待前台应用写入剪贴板的最长时间。
 * @returns 结构化取词结果，包含文本、图片标志或失败原因。
 * @author zhenghq
 */
export async function captureSelectionAfterButtonClick(
  signal?: AbortSignal,
  timeoutMs: number | SelectionCaptureContext = 800,
  context?: SelectionCaptureContext
): Promise<SelectionCaptureOutcome> {
  if (signal?.aborted) return { text: '' }

  const resolvedContext = typeof timeoutMs === 'number' ? context : timeoutMs
  const resolvedTimeoutMs = typeof timeoutMs === 'number' ? timeoutMs : timeoutMs.timeoutMs ?? 800

  const plan = getSelectionCapturePlan(process.platform)
  console.log(
    `[capture] button-capture-start platform=${process.platform} copyFallback=${plan.copyFallback}`
  )
  if (plan.copyFallback) {
    return captureByCopy(signal, resolvedTimeoutMs, resolvedContext)
  }

  if (plan.supportsNativeRead) {
    return captureSelectionByNativeOnly(signal, resolvedContext)
  }

  return { text: '', reason: 'unsupported', diagnostics: { level: 'failed', reason: 'unsupported' } }
}

/**
 * 捕获当前选中文字：优先原生直读，直读不可用或为空时回退到模拟复制，并按原因返回失败结果。
 * Linux 读取主选区，macOS 使用辅助功能属性，Windows 使用 UI Automation；
 * 直读无法覆盖的应用（如不支持 AX/UIA）自动回退到复制兜底。
 * @param signal 用于在用户粘贴或点击其他位置时中止取词。
 * @param timeoutMs 复制兜底等待前台应用写入剪贴板的最长时间。
 * @returns 结构化取词结果，失败时携带图片标志或失败原因。
 * @author zhenghq
 */
export async function captureSelection(
  signal?: AbortSignal,
  timeoutMs: number | SelectionCaptureContext = 800,
  context?: SelectionCaptureContext
): Promise<SelectionCaptureOutcome> {
  if (signal?.aborted) return { text: '' }

  const resolvedContext = typeof timeoutMs === 'number' ? context : timeoutMs
  const resolvedTimeoutMs = typeof timeoutMs === 'number' ? timeoutMs : timeoutMs.timeoutMs ?? 800

  const plan = getSelectionCapturePlan(process.platform)

  // 第一级：平台原生直读，不触碰剪贴板。
  if (plan.supportsNativeRead) {
    // Linux 没有复制兜底，直读失败即终局；选区刚建立时主选区可能尚未同步，
    // 这里复用带短重试的读取入口。有复制兜底的平台保持单次读取，由兜底链路处理。
    const native = plan.copyFallback
      ? await readSelectionByNative(signal, resolvedContext)
      : await readSelectionByNativeWithRetry(signal, resolvedContext)
    if (isTrustedNativeSelection(native, resolvedContext)) {
      return {
        text: native.text,
        diagnostics: {
          level: 'native-read',
          windowLocate: native.windowLocate,
          windowCount: native.windowCount,
          windowMatched: native.windowMatched
        }
      }
    }

    // 第二级：复制兜底（macOS/Windows 注入复制键）。
    if (plan.copyFallback) {
      return captureByCopy(signal, resolvedTimeoutMs, resolvedContext)
    }

    // 无复制兜底（Linux）：直接按直读状态返回。
    const reason = native.status === 'empty' ? 'empty' : 'unsupported'
    return {
      text: '',
      reason,
      diagnostics: {
        level: 'failed',
        reason,
        windowLocate: native.windowLocate ??
          (resolvedContext?.windowNumber === undefined ? 'app-fallback' : 'failed'),
        windowCount: native.windowCount,
        windowMatched: native.windowMatched ?? false
      }
    }
  }

  // 不支持原生直读的平台：仅尝试复制兜底。
  if (plan.copyFallback) {
    return captureByCopy(signal, resolvedTimeoutMs, resolvedContext)
  }
  return { text: '', reason: 'unsupported', diagnostics: { level: 'failed', reason: 'unsupported' } }
}

/**
 * 检测当前应用是否已获得 macOS「屏幕录制」权限。
 *
 * 未授权时系统 screencapture 会被授权弹窗阻塞，直到 OCR 预览采集超时兜底，
 * 用户只能看到「屏幕采集超时」而拿不到真正的授权引导；因此采集前必须先判断状态。
 * @returns 非 macOS 平台或已授权时返回 true。
 * @author zhenghq
 */
export function hasScreenRecordingPermission(): boolean {
  if (process.platform !== 'darwin') return true
  return systemPreferences.getMediaAccessStatus('screen') === 'granted'
}
