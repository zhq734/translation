/** 浮动控件的逻辑坐标。 */
export interface ScreenshotFloatingPosition {
  x: number
  y: number
}

/** 浮动控件和视口的实测逻辑尺寸。 */
export interface ScreenshotFloatingSize {
  width: number
  height: number
}

/** 选区或 OCR 内容区域的逻辑矩形。 */
export interface ScreenshotFloatingRect extends ScreenshotFloatingPosition, ScreenshotFloatingSize {}

/** 截图工具栏布局输入；手动位置优先于自动锚定和面板避让。 */
export interface ScreenshotToolbarLayoutInput {
  selection: ScreenshotFloatingRect
  toolbar: ScreenshotFloatingSize
  viewport: ScreenshotFloatingSize
  manualPosition?: ScreenshotFloatingPosition
  panel?: ScreenshotFloatingRect
}

/**
 * 将浮动位置夹紧到视口，空间不足时缩减边距而不产生负坐标。
 * @param position 期望逻辑位置。
 * @param size 控件实际宽高；超屏控件需由调用方限宽限高。
 * @param viewport 可用视口尺寸。
 * @returns 夹紧且取整后的逻辑位置。
 * @author zhenghq
 */
export function clampScreenshotFloatingPosition(
  position: ScreenshotFloatingPosition,
  size: ScreenshotFloatingSize,
  viewport: ScreenshotFloatingSize
): ScreenshotFloatingPosition {
  const availableX = Math.max(0, Math.floor(viewport.width - size.width))
  const availableY = Math.max(0, Math.floor(viewport.height - size.height))
  const marginX = Math.min(8, Math.floor(availableX / 2))
  const marginY = Math.min(8, Math.floor(availableY / 2))
  return {
    x: Math.max(marginX, Math.min(Math.round(position.x), availableX - marginX)),
    y: Math.max(marginY, Math.min(Math.round(position.y), availableY - marginY))
  }
}

/**
 * 按实测尺寸将工具栏置于选区右下，底部不足时翻至上方并避让 OCR 面板。
 * @param input 选区、控件和视口尺寸，以及可选手动位置与 OCR 面板矩形。
 * @returns 屏内工具栏位置；手动拖动不触发自动避让，无避让空位时保持锚定位置。
 * @author zhenghq
 */
export function resolveScreenshotToolbarPosition(
  input: ScreenshotToolbarLayoutInput
): ScreenshotFloatingPosition {
  const { selection, toolbar, viewport, manualPosition, panel } = input
  if (manualPosition) return clampScreenshotFloatingPosition(manualPosition, toolbar, viewport)
  const below = selection.y + selection.height + 8
  const position = clampScreenshotFloatingPosition({
    x: selection.x + selection.width - toolbar.width,
    y: below + toolbar.height <= viewport.height - 8 ? below : selection.y - toolbar.height - 8
  }, toolbar, viewport)
  if (!panel || position.x + toolbar.width <= panel.x || position.x >= panel.x + panel.width ||
      position.y + toolbar.height <= panel.y || position.y >= panel.y + panel.height) return position

  const candidates = [
    { x: position.x, y: panel.y - toolbar.height - 8 },
    { x: position.x, y: panel.y + panel.height + 8 },
    { x: panel.x - toolbar.width - 8, y: position.y },
    { x: panel.x + panel.width + 8, y: position.y }
  ]
  for (const candidate of candidates) {
    const clamped = clampScreenshotFloatingPosition(candidate, toolbar, viewport)
    if (clamped.x + toolbar.width <= panel.x || clamped.x >= panel.x + panel.width ||
        clamped.y + toolbar.height <= panel.y || clamped.y >= panel.y + panel.height) return clamped
  }
  return position
}

/**
 * 将尺寸提示锚定选区左上方，贴顶时回退到左上内部并夹紧到屏内。
 * @param selection 当前逻辑选区。
 * @param badge 提示显示后的实际尺寸。
 * @param viewport 可用视口尺寸。
 * @returns 尺寸提示的屏内逻辑位置。
 * @author zhenghq
 */
export function resolveScreenshotSelectionSizePosition(
  selection: ScreenshotFloatingRect,
  badge: ScreenshotFloatingSize,
  viewport: ScreenshotFloatingSize
): ScreenshotFloatingPosition {
  const above = selection.y - badge.height - 8
  return clampScreenshotFloatingPosition({ x: selection.x, y: above >= 8 ? above : selection.y + 8 }, badge, viewport)
}
