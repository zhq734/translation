/** 鼠标位置与事件时间。 */
export interface PointerSample {
  x: number
  y: number
  time: number
}

/**
 * 使用 JavaScript 观测时间创建鼠标样本，避免不同系统原生事件时间单位不一致。
 * @param point 原生鼠标事件坐标及其原始时间。
 * @param observedAt JavaScript 收到事件时的毫秒时间戳。
 * @returns 使用统一毫秒时间的鼠标样本。
 * @author zhenghq
 */
export function createObservedPointerSample(
  point: { x: number; y: number; time?: number },
  observedAt: number
): PointerSample {
  return { x: point.x, y: point.y, time: observedAt }
}

const WINDOWS_POINTER_DRIFT_TOLERANCE = 24

/**
 * 在 Windows 上从原始坐标和转换后的 DIP 坐标中选择最接近当前光标的坐标，异常时回退到当前光标。
 * @param rawPoint 全局钩子返回的原始鼠标坐标。
 * @param convertedPoint 通过 Electron 转换得到的 DIP 坐标。
 * @param cursorPoint Electron 当前返回的光标 DIP 坐标。
 * @returns 可供 Electron 窗口定位使用的稳定 DIP 坐标。
 * @author zhenghq
 */
export function resolveWindowsPointerPoint(
  rawPoint: { x: number; y: number },
  convertedPoint: { x: number; y: number },
  cursorPoint: { x: number; y: number }
): { x: number; y: number } {
  const rawDx = rawPoint.x - cursorPoint.x
  const rawDy = rawPoint.y - cursorPoint.y
  const rawDrift = Math.sqrt(rawDx * rawDx + rawDy * rawDy)
  const convertedDx = convertedPoint.x - cursorPoint.x
  const convertedDy = convertedPoint.y - cursorPoint.y
  const convertedDrift = Math.sqrt(convertedDx * convertedDx + convertedDy * convertedDy)
  const candidate = rawDrift <= convertedDrift
    ? { point: rawPoint, drift: rawDrift }
    : { point: convertedPoint, drift: convertedDrift }
  return candidate.drift <= WINDOWS_POINTER_DRIFT_TOLERANCE ? candidate.point : cursorPoint
}

/** 一次划词拖拽的几何信息。 */
export interface SelectionGesture {
  start: PointerSample
  end: PointerSample
  distance: number
  durationMs: number
  /** 当前鼠标事件的连续点击次数。 */
  clicks: number
  /** 用于放置“译”按钮的选区右上角近似坐标。 */
  anchor: { x: number; y: number }
}

import type { TriggerMode } from '../../../types'
import { normalizeReportedClicks } from './selectionInteraction'
import type { NativeSelectionReadResult } from '../../platform/domain/platformCapture'
import { createTranslator, type Locale, type Translator } from '../../../i18n/index'
import type { SelectionFailureReason } from './selectionCaptureCoordinator'

/** 划词完成后主进程需要执行的动作。 */
export type SelectionAction = 'show-button' | 'translate' | 'ignore'

/** 应用自有窗口在屏幕坐标系中的矩形区域。 */
export interface ScreenBounds {
  x: number
  y: number
  width: number
  height: number
}

/**
 * 判断屏幕坐标是否位于指定矩形区域内部。
 * @param point 待判断的屏幕坐标。
 * @param bounds 目标矩形区域；窗口不可见时传入 null 或 undefined。
 * @returns 坐标位于矩形内部时返回 true，区域缺失时返回 false。
 * @author zhenghq
 */
export function isPointInsideBounds(
  point: { x: number; y: number },
  bounds: ScreenBounds | null | undefined
): boolean {
  if (!bounds) return false
  return point.x >= bounds.x &&
    point.x <= bounds.x + bounds.width &&
    point.y >= bounds.y &&
    point.y <= bounds.y + bounds.height
}

/**
 * 判断划词手势是否发生在应用自有窗口内部。
 * 起点或终点任意一端落在自有窗口内即视为应用内交互，不应触发跨应用取词。
 * @param gesture 当前划词手势。
 * @param windowBounds 当前可见的应用自有窗口区域列表，不可见窗口以 null 占位。
 * @returns 手势属于应用内交互时返回 true。
 * @author zhenghq
 */
export function isSelectionGestureInsideOwnWindows(
  gesture: Pick<SelectionGesture, 'start' | 'end'>,
  windowBounds: readonly (ScreenBounds | null | undefined)[]
): boolean {
  return windowBounds.some((bounds) =>
    isPointInsideBounds(gesture.start, bounds) || isPointInsideBounds(gesture.end, bounds)
  )
}

/** 不发送复制快捷键时检查到的系统选区状态。 */
export type SelectionPresence = 'present' | 'empty' | 'unknown'

/**
 * 根据取词失败原因与图片选区标志生成用户可见的提示文案。
 * 图片选区优先提示图片不可翻译；空选区沿用既有文案，超时与不支持分别给出新文案。
 * @param reason 取词失败原因（empty/timeout/unsupported/permission）。
 * @param hasImage 是否捕获到图片选区（仅图片、无可翻译文本）。
 * @param locale 当前界面语言或翻译器。
 * @returns 对应的提示文案。
 * @author zhenghq
 */
export function resolveSelectionCaptureFailureMessage(
  reason: SelectionFailureReason | undefined,
  hasImage = false,
  locale: Locale | Translator = 'en-US'
): string {
  const translator: Translator = typeof locale === 'string' ? createTranslator(locale) : locale
  if (hasImage) return translator.t('selection.captureFailure.imageOnly')
  switch (reason) {
    case 'timeout':
      return translator.t('selection.captureFailure.timeout')
    case 'unsupported':
      return translator.t('selection.captureFailure.unsupported')
    case 'permission':
      return translator.t('selection.captureFailure.permission')
    case 'api-disabled':
      return translator.t('selection.captureFailure.apiDisabled')
    case 'clipboard-locked':
      return translator.t('selection.captureFailure.clipboardLocked')
    case 'empty':
    default:
      return translator.t('selection.captureFailure.empty')
  }
}

/**
 * 根据拖拽起点和终点生成划词几何信息。
 * 连续点击次数统一经 normalizeReportedClicks 归一化：底层 hook 在 macOS 上会被非左键事件
 * 污染 clicks，缺失、0、负数与 1 一律归一为 1，其余按至少两次点击处理。
 * @param start 鼠标按下位置。
 * @param end 鼠标松开位置。
 * @param clicks 当前鼠标事件的连续点击次数。
 * @returns 拖拽距离、持续时间及选区右上角锚点。
 * @author zhenghq
 */
export function getSelectionGesture(
  start: PointerSample,
  end: PointerSample,
  clicks = 1
): SelectionGesture {
  const dx = end.x - start.x
  const dy = end.y - start.y
  return {
    start,
    end,
    distance: Math.sqrt(dx * dx + dy * dy),
    durationMs: Math.max(0, end.time - start.time),
    clicks: normalizeReportedClicks(clicks),
    anchor: {
      x: Math.max(start.x, end.x),
      y: Math.min(start.y, end.y)
    }
  }
}

/**
 * 划词手势判定阈值。
 * @author zhenghq
 */
export interface SelectionGestureTriggerOptions {
  minDragDistance: number
  minHoldMs: number
  maxHoldMs: number
}

/**
 * 判断鼠标动作是否应进入选区捕获，双击选词无需达到拖拽距离与按住时长。
 * @param gesture 当前鼠标动作的几何与时长信息。
 * @param clicks 当前鼠标事件的连续点击次数。
 * @param options 划词拖拽判定阈值。
 * @returns 是否应捕获当前选区。
 * @author zhenghq
 */
export function shouldTriggerSelectionGesture(
  gesture: SelectionGesture,
  clicks: number,
  options: SelectionGestureTriggerOptions
): boolean {
  if (clicks >= 2) return true
  if (gesture.distance < options.minDragDistance) return false
  return gesture.durationMs >= options.minHoldMs && gesture.durationMs <= options.maxHoldMs
}

/**
 * 将系统选区检查命令的输出转换为统一状态，无法识别时返回 unknown。
 * 直读脚本以首行作为状态标记、其余行作为选中文本；因此只解析首行，
 * 避免多行选中文本中出现 EMPTY/UNKNOWN 字样时把非空选区误判为空。
 * @param output 系统命令输出的选区状态标记。
 * @returns 规范化后的选区状态。
 * @author zhenghq
 */
export function parseSelectionPresenceOutput(output: unknown): SelectionPresence {
  const raw = String(output ?? '').trim()
  if (!raw) return 'unknown'
  const marker = raw.split(/\r?\n/u)[0].trim().toUpperCase()
  if (marker === 'PRESENT') return 'present'
  if (marker === 'EMPTY') return 'empty'
  if (marker === 'UNKNOWN') return 'unknown'
  return 'unknown'
}

/**
 * 解析原生直读选区命令的输出，取首行状态标记，其余行作为选中文本。
 * 与 parseSelectionPresenceOutput 不同，本函数将多行文本视为内容而非状态行，
 * 供取词管线直接消费直读文本。
 * @param output 系统命令输出。
 * @returns 规范化后的直读结果，包含状态与文本。
 * @author zhenghq
 */
export function parseNativeSelectionReadOutput(output: unknown): NativeSelectionReadResult {
  const raw = String(output ?? '')
  const normalized = raw.replace(/\r\n?/gu, '\n').trim()
  if (!normalized) return { status: 'unknown', text: '' }

  const lines = normalized.split('\n')
  const status = (lines[0] ?? '').trim().toUpperCase()
  const text = lines.slice(1).join('\n').trim()
  if (status === 'PRESENT') {
    return text ? { status: 'present', text } : { status: 'empty', text: '' }
  }
  if (status === 'EMPTY') return { status: 'empty', text: '' }
  if (status === 'UNKNOWN REASON=API-DISABLED') {
    return { status: 'unknown', text: '', reason: 'api-disabled' }
  }
  if (status === 'UNKNOWN') return { status: 'unknown', text: '' }
  return { status: 'unknown', text: '' }
}

/** macOS AX helper 输出的状态分类。 */
export type MacosAxHelperStatus = 'PRESENT' | 'EMPTY' | 'UNKNOWN' | 'PERMISSION'

/**
 * 将 macOS AX helper 的原始输出归类为可记录的稳定状态标签。
 *
 * `parseNativeSelectionReadOutput` 会把 PERMISSION 归一化为 unknown，导致日志无法
 * 区分「AX 对网页选区返回 EMPTY」与「缺少辅助功能权限」。这里只读取首行状态标记，
 * 不解析也不返回任何选中文字内容，确保日志不泄露文本。
 * @param output helper 的标准输出。
 * @returns 状态分类；无法识别时返回 UNKNOWN。
 * @author zhenghq
 */
export function classifyMacosAxHelperStatus(output: unknown): MacosAxHelperStatus {
  const firstLine = String(output ?? '').replace(/\r\n?/gu, '\n').trim().split('\n')[0]?.trim().toUpperCase()
  if (firstLine === 'PRESENT') return 'PRESENT'
  if (firstLine === 'EMPTY') return 'EMPTY'
  if (firstLine === 'PERMISSION') return 'PERMISSION'
  return 'UNKNOWN'
}

/**
 * 根据触发方式决定本次划词是显示按钮、直接翻译还是等待快捷键。
 * 按钮模式不受翻译弹窗可见状态影响，每次划词都必须等待用户点击“译”按钮。
 * @param popupVisible 翻译弹窗是否仍然打开，保留此参数用于统一决策接口。
 * @param triggerMode 用户选择的触发方式。
 * @returns 当前划词动作。
 * @author zhenghq
 */
export function decideSelectionAction(
  popupVisible: boolean,
  triggerMode: TriggerMode
): SelectionAction {
  void popupVisible
  if (triggerMode === 'hotkey') return 'ignore'
  if (triggerMode === 'auto') return 'translate'
  return 'show-button'
}

/**
 * 判断文本是否更接近中文内容，用于自动选择中英文目标语言。
 * @param text 待判断的文本。
 * @returns 文本是否以中文为主。
 * @author zhenghq
 */
function isChineseText(text: string): boolean {
  const chineseCount = (text.match(/[\u3400-\u9fff]/g) ?? []).length
  const latinCount = (text.match(/[A-Za-z]/g) ?? []).length
  return chineseCount > 0 && chineseCount >= latinCount
}

/**
 * 根据用户偏好和文本内容解析本次翻译实际使用的语言对。
 * @param text 待翻译文本。
 * @param sourcePreference 源语言偏好，auto 表示自动检测。
 * @param targetPreference 目标语言偏好，auto 表示自动中英互译。
 * @returns 本次请求使用的源语言和目标语言。
 * @author zhenghq
 */
export function resolveLanguagePair(
  text: string,
  sourcePreference: string,
  targetPreference: string
): { sourceLang: string; targetLang: string } {
  const sourceLang = sourcePreference || 'auto'
  if (targetPreference && targetPreference.toLowerCase() !== 'auto') {
    return { sourceLang, targetLang: targetPreference.toUpperCase() }
  }

  const sourceIsChinese = /^zh(?:-|$)/i.test(sourceLang) ||
    (sourceLang.toLowerCase() === 'auto' && isChineseText(text))
  return {
    sourceLang,
    targetLang: sourceIsChinese ? 'EN' : 'ZH'
  }
}
