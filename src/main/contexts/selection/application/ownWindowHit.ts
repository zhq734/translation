/**
 * 主进程自有窗口命中判定。
 * @author zhenghq
 */
import {
  forgetFrontmostApp,
  handBackFrontmostApp,
  handBackKeyWindowToFrontmostApp,
  handBackFrontmostThen,
  isMacAppActiveByEvents,
  isOwnWindowHoldingKeyWindow,
  readFrontmostAppSnapshot,
  rememberFrontmostApp,
  rememberFrontmostAppIfInactiveAsync,
  rememberFrontmostWindowAtPoint
} from '../../../macForeground'
import {
  decideSelectionAction,
  resolveSelectionCaptureFailureMessage,
  resolveLanguagePair,
  isSelectionGestureInsideOwnWindows,
  isPointInsideBounds,
  type ScreenBounds,
  type SelectionGesture
} from '../../../../shared/contexts/selection/domain/selectionBehavior'
import {
  findOwnWindowHit,
  resolveAppFrontmostForExclusion,
  resolveOwnWindowExclusion,
  type OwnWindowCandidate
} from '../../../../shared/contexts/selection/domain/selectionOwnWindow'



/**
 * 收集当前自有窗口候选，供应用级门禁与矩形排除共同判定。
 * 只统计承载用户交互的普通窗口；翻译弹窗与“译”按钮有各自的命中判定，
 * 需要保留原有的点击消费与选区失效行为，不能并入这里统一忽略。
 * @returns 设置页与网页阅读器的候选信息。
 * @author zhenghq
 */
export function collectOwnWindowCandidates(): OwnWindowCandidate[] {
  const settingsFocused = Boolean(
    settingsWin &&
    !settingsWin.isDestroyed() &&
    settingsWin.isVisible() &&
    settingsWin.isFocused()
  )
  const settingsBounds = settingsFocused && settingsWin ? settingsWin.getBounds() : null
  const webReaderFocused = Boolean(webReader?.isWindowFocused())
  const documentWorkspaceFocused = Boolean(documentWorkspace?.isWindowFocused())
  return [
    { name: 'settings', focused: settingsFocused, bounds: settingsBounds },
    {
      name: 'webReader',
      focused: webReaderFocused,
      bounds: webReaderFocused ? (webReader?.getVisibleBounds() ?? null) : null
    },
    {
      name: 'documentWorkspace',
      focused: documentWorkspaceFocused,
      bounds: documentWorkspaceFocused
        ? (documentWorkspace?.getVisibleBounds() ?? null)
        : null
    }
  ]
}


/**
 * 解析当前可用于排除划词的自有窗口与应用级门禁状态。
 *
 * 全局钩子无法区分事件来源，设置窗口、网页阅读器等窗口内的点击与拖动
 * 若不排除会被误判为跨应用划词，进而反复触发取词并打断真正的划词流程。
 * 但必须先做应用级门禁：macOS 在应用失活后仍可能让 key window 保持 `isFocused() === true`，
 * 此时后台窗口的整块矩形会吞掉用户在其他应用里的划词起点，表现为划词完全无响应。
 * @returns 应用级门禁状态与通过门禁的自有窗口列表。
 * @author zhenghq
 */
export function resolveOwnWindowExclusionState(): {
  appFrontmost: boolean
  windows: readonly OwnWindowCandidate[]
} {
  const appFrontmost = resolveAppFrontmostForExclusion(process.platform, isMacAppActiveByEvents())
  return { appFrontmost, windows: resolveOwnWindowExclusion(appFrontmost, collectOwnWindowCandidates()) }
}


/**
 * 收集当前可排除划词的自有窗口矩形。
 * @returns 允许按矩形排除划词的自有窗口边界列表。
 * @author zhenghq
 */
export function getFocusedOwnWindowBounds(): ScreenBounds[] {
  return resolveOwnWindowExclusionState()
    .windows
    .map((candidate) => candidate.bounds)
    .filter((bounds): bounds is ScreenBounds => bounds !== null)
}


/**
 * 判断屏幕坐标是否位于当前持有焦点的应用自有窗口内部。
 * @param point 待判断的屏幕坐标。
 * @returns 坐标位于持有焦点的自有窗口内部时返回 true。
 * @author zhenghq
 */
export function isPointInsideFocusedOwnWindow(point: { x: number; y: number }): boolean {
  return findOwnWindowHit(point, resolveOwnWindowExclusionState().windows) !== null
}


/**
 * 判断屏幕坐标是否落在当前可见的设置窗口内部。
 *
 * 该判定不依赖窗口焦点：设置窗口的 focus 事件可能晚于全局 mousedown 到达，
 * 此时 `isFocused()` 仍为 false，但点击确实发生在应用内部，不能按弹窗外部点击
 * 处理。调用方必须同时确认处于设置打开保护期；保护期会在设置窗口失焦、隐藏或
 * 销毁时解除，因此后台设置窗口不会长期吞掉其它应用里的真实点击。
 * @param point 待判断的屏幕坐标。
 * @returns 坐标位于可见设置窗口内部时返回 true。
 * @author zhenghq
 */
export function isPointInsideVisibleSettingsWindow(point: { x: number; y: number }): boolean {
  if (!settingsWin || settingsWin.isDestroyed() || !settingsWin.isVisible()) return false
  return isPointInsideBounds(point, settingsWin.getBounds())
}


/**
 * 判断可见设置窗口能否作为本次指针点击的真实目标。
 *
 * 后台设置窗口可能仍保持可见并与 Chrome/IntelliJ 的划词区域重叠，仅按矩形
 * 命中会在外部划词时误调用 setFocusable(true)，让 macOS 立即把设置页提到最前。
 * 只有应用激活事件确认本应用在最前，且设置页确实是当前 key window 时，
 * 全局钩子才能把本次按下视为设置页点击。应用刚切换、焦点尚未同步的首次点击
 * 由设置页 renderer 的 pointerdown 回执兜底，不依赖全局矩形。
 * @param point 待判断的屏幕坐标。
 * @returns 本次按下可安全视为设置页真实点击时返回 true。
 * @author zhenghq
 */
export function canTreatVisibleSettingsWindowAsPointerTarget(point: { x: number; y: number }): boolean {
  if (!isPointInsideVisibleSettingsWindow(point)) return false
  if (process.platform !== 'darwin') return true
  return isMacAppActiveByEvents() && Boolean(
    settingsWin && !settingsWin.isDestroyed() && settingsWin.isFocused()
  )
}


/**
 * 判断屏幕坐标是否落在当前可见的网页阅读器窗口内部。
 *
 * 阅读器的 focus 事件可能晚于全局 mousedown 到达，此时 `isFocused()` 仍为 false，
 * 但点击确实发生在应用内部，不能按翻译弹窗外部点击处理。否则弹窗的关闭收尾
 * 可能走前台交还退化路径，把刚打开的阅读器一起隐藏。
 * @param point 待判断的屏幕坐标。
 * @returns 坐标位于可见网页阅读器窗口内部时返回 true。
 * @author zhenghq
 */
export function isPointInsideVisibleWebReaderWindow(point: { x: number; y: number }): boolean {
  const bounds = webReader?.getVisibleBounds()
  return bounds !== null && bounds !== undefined && isPointInsideBounds(point, bounds)
}


/**
 * 描述自有窗口命中详情，定位划词被内部窗口矩形静默吞掉的具体来源。
 * 仅矩形判定无法区分是设置页还是网页阅读器，也无法确认应用是否真的在最前，
 * 因此日志需要同时给出窗口名、边界与应用激活状态。
 * @param point 待判断的屏幕坐标。
 * @returns 命中描述；未命中任何自有窗口时返回 null。
 * @author zhenghq
 */
export function describeFocusedOwnWindowHit(point: { x: number; y: number }): string | null {
  const state = resolveOwnWindowExclusionState()
  const hit = findOwnWindowHit(point, state.windows)
  if (!hit?.bounds) return null
  const { bounds } = hit
  return `${hit.name} bounds=${bounds.x},${bounds.y},${bounds.width}x${bounds.height} appActive=${state.appFrontmost}`
}


/**
 * 描述被应用级门禁抑制掉的自有窗口命中。
 *
 * 应用失活时若仍命中自有窗口矩形，说明修复前这里会把外部划词起点吞掉；
 * 该日志只在异常状态出现时打印，用于实机确认门禁确实拦截了误判。
 * @param point 待判断的屏幕坐标。
 * @returns 抑制描述；未发生抑制时返回 null。
 * @author zhenghq
 */
export function describeSuppressedOwnWindowHit(point: { x: number; y: number }): string | null {
  // 先做最廉价的布尔判断，应用在最前时（绝大多数点击）直接返回，避免热路径上的多余窗口查询。
  if (resolveAppFrontmostForExclusion(process.platform, isMacAppActiveByEvents())) return null
  const suppressed = findOwnWindowHit(point, resolveOwnWindowExclusion(true, collectOwnWindowCandidates()))
  if (!suppressed?.bounds) return null
  const { bounds } = suppressed
  return `${suppressed.name} bounds=${bounds.x},${bounds.y},${bounds.width}x${bounds.height}`
}
