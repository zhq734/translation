import { clipboard, screen, systemPreferences } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { uIOhook, UiohookKey } from '../infrastructure/uiohookRuntime'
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
import { copyShortcutGuard } from './copyShortcutState'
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
} from '../infrastructure/nativeReaderHost'
import {
  createMacosAxAddonLoader,
  type MacosAxAddon,
  type MacosAxAddonLoadFailure
} from '../infrastructure/macosAxAddon'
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

import {
  execFileP,
  sleep,
  SELECTION_INSPECTION_TIMEOUT_MS,
  MACOS_COPY_SCRIPT_TIMEOUT_MS,
  MACOS_COMMAND_PRESERVE_WINDOW_MS,
  MODIFIER_RELEASE_SETTLE_MS,
  WM_COPY_SCRIPT_TIMEOUT_MS,
  PermissionError,
  runMacosAxAddonOperation,
  warmChromiumAccessibility,
  performChromiumEnhancedAx,
  type MacosAxAddonOutcome
} from '../infrastructure/nativeSelectionReader'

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
export async function tryWmCopyPoll(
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
export async function performMacosAxCopy(pid: number, signal?: AbortSignal): Promise<MacosAxCopyStatus> {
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

