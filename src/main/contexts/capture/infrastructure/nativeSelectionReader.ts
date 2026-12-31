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
} from '../../../../shared/contexts/capture/domain/copyShortcutBehavior'
import {
  classifyMacosAxHelperStatus,
  parseNativeSelectionReadOutput,
  parseSelectionPresenceOutput,
  type SelectionPresence
} from '../../../../shared/contexts/selection/domain/selectionBehavior'
import { copyShortcutGuard } from '../application/copyShortcutState'
import { isAutoTriggerRunning } from '../../translation/application/autoTrigger'
import { translateMain } from '../../core/application/messages'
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
} from '../../../../shared/contexts/platform/domain/platformCapture'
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
import { parseNativeReaderResponseLine, type NativeReaderResult } from '../../../../shared/contexts/capture/domain/nativeReaderProtocol'
import {
  resolveCopyRetryPlan,
  shouldReleaseHotkeyModifiersBeforeCopy,
  shouldRetryCopyInjection,
  type HotkeyModifier
} from '../../../../shared/contexts/settings/domain/hotkeyCaptureTiming'
import {
  shouldUseWlPasteForLinux,
  resolveWlPasteReadOutcome,
  WL_PASTE_TIMEOUT_MS
} from '../../../../shared/contexts/platform/domain/waylandSelection'
import type { SelectionCaptureOutcome, CaptureDiagnosticLevel, SelectionFailureReason } from '../../../../shared/contexts/selection/domain/selectionCaptureCoordinator'
import type { SelectionCaptureContext } from '../../../../shared/contexts/selection/domain/selectionCaptureCoordinator'
import type { FrontmostWindowSnapshot } from '../../../../shared/contexts/platform/domain/macosWindowSnapshot'
import type { WindowBounds } from '../../../../shared/contexts/platform/domain/macosWindowSnapshot'
import { createWindowsForegroundTracker } from '../../platform/infrastructure/windowsForeground'
import {
  activateMacosApplication,
  activateMacosApplicationAndConfirmWindow,
  activateMacosWindowSnapshot,
  enumerateMacosWindows,
  isFailedWindowActivation,
  retryMacosNativeSelectionAfterApplicationActivation,
  type MacosWindowActivationResult
} from '../../platform/infrastructure/macosWindowActivation'
import { chromiumProcessDetector } from '../../platform/infrastructure/chromiumProcessDetector'

export const execFileP = promisify(execFile)
export const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
/** 主进程 AX addon 单例；加载失败时旧 CLI helper 继续作为兼容降级。 */
const macosAxAddonLoader = createMacosAxAddonLoader({
  resourcesPath: typeof process.resourcesPath === 'string' && process.resourcesPath
    ? process.resourcesPath
    : undefined
})
export const CLIPBOARD_STABILITY_DELAY_MS = 120
/** Chromium 应用 bundle id 白名单；用于限定 Chromium 专用 AX 门禁。 */
const CHROMIUM_BUNDLE_ID_PATTERN =
  /^(com\.google\.chrome|com\.microsoft\.edge|com\.brave\.browser|org\.chromium\.Chromium)$/i
/**
 * 判断 bundle id 是否属于 Chromium 应用。
 * @param bundleId 源应用 bundle id。
 * @returns 命中 Chromium 白名单时返回 true。
 * @author zhenghq
 */
export function isChromiumBundleId(bundleId?: string): boolean {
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
export const MACOS_COPY_SCRIPT_TIMEOUT_MS = 2000
/** macOS 快捷键触发后保留 Command 已按下状态的短窗口，超时后按已释放处理。 */
export const MACOS_COMMAND_PRESERVE_WINDOW_MS = 500
/** 释放快捷键修饰键后等待前台应用处理释放事件的时间（毫秒）。 */
export const MODIFIER_RELEASE_SETTLE_MS = 24
/** Windows 快捷键路径在 helper 可用时的直读超时上限（毫秒）。 */
const NATIVE_DIRECT_READ_TIMEOUT_MS = 300
/** Windows WM_COPY 向焦点控件发送复制消息的超时（毫秒）。 */
export const WM_COPY_TIMEOUT_MS = 500
/** Windows WM_COPY PowerShell 脚本进程的最长执行时间；需覆盖 PowerShell 冷启动。 */
export const WM_COPY_SCRIPT_TIMEOUT_MS = 2000
/** 哨兵回读校验不一致时的重试次数。 */
export const SENTINEL_VERIFY_RETRY_COUNT = 1

/** 进程内 AX 调用结果；只有 unavailable 允许回退旧 CLI helper。 */
export type MacosAxAddonOutcome<T> =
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
export async function runMacosAxAddonOperation<T>(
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
export function toWindowSnapshot(context?: SelectionCaptureContext): FrontmostWindowSnapshot | null {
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
export async function activateWindowBeforeCopy(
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
export function waitForAbortableDelay(delayMs: number, signal?: AbortSignal): Promise<void> {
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
export async function performChromiumEnhancedAx(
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
export function isTrustedNativeSelection(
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
export async function readSelectionViaMacosHelper(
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
export async function readSelectionByNativeWithRetry(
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
