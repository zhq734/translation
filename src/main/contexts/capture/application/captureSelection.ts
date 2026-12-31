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
  readSelectionByNative,
  readSelectionByNativeWithRetry,
  isTrustedNativeSelection
} from '../infrastructure/nativeSelectionReader'
import { captureByCopy } from './captureByCopy'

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
