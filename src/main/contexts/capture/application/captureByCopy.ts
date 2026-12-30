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
  CHROMIUM_AX_ENHANCE_RETRY_COUNT,
  CHROMIUM_AX_ENHANCE_RETRY_DELAY_MS,
  CHROMIUM_LATE_SETTLE_TIMEOUT_MS,
  CHROMIUM_LATE_SETTLE_POLL_INTERVAL_MS,
  CLIPBOARD_STABILITY_DELAY_MS,
  MACOS_COPY_SCRIPT_TIMEOUT_MS,
  WM_COPY_TIMEOUT_MS,
  SENTINEL_VERIFY_RETRY_COUNT,
  isChromiumBundleId,
  toWindowSnapshot,
  activateWindowBeforeCopy,
  performChromiumEnhancedAx,
  waitForAbortableDelay,
  isTrustedNativeSelection,
  readSelectionViaMacosHelper
} from '../infrastructure/nativeSelectionReader'
import { simulateCopy, tryWmCopyPoll, performMacosAxCopy } from './clipboardCopy'

/**
 * 通过模拟复制快捷键从剪贴板读取当前选中文字，并在用户未主动复制时恢复取词前的剪贴板内容。
 * @param signal 用于在用户粘贴或点击其他位置时中止取词。
 * @param timeoutMs 等待前台应用写入剪贴板的最长时间。
 * @returns 结构化取词结果：成功时携带文本；超时或无可复制内容时携带失败原因。
 * @author zhenghq
 */
export async function captureByCopy(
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
