import type { OcrSelectionBounds, ScreenshotAnnotationPoint, ScreenshotAnnotationRect } from '../../../../../shared/types'
import { SCREENSHOT_ANNOTATION_LIMITS, MIN_POINT_DISTANCE } from './annotationModel'

/**
 * 将任意拖拽起止点规范化为左上角原点、正宽高的矩形。
 * @param start 拖拽起点。
 * @param end 拖拽终点。
 * @returns 规范化矩形。
 * @author zhenghq
 */
export function normalizeRectFromPoints(
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint
): ScreenshotAnnotationRect {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  return {
    x,
    y,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  }
}

/**
 * 计算箭头头部两个端点，始终指向终点。
 * @param start 箭头起点。
 * @param end 箭头终点。
 * @param strokeWidth 当前线宽。
 * @returns 箭头头部两个端点。
 * @author zhenghq
 */
export function computeArrowHeadPoints(
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint,
  strokeWidth: number
): [ScreenshotAnnotationPoint, ScreenshotAnnotationPoint] {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  if (!Number.isFinite(length) || length <= 0) {
    return [{ x: end.x, y: end.y }, { x: end.x, y: end.y }]
  }
  const headLength = Math.max(8, strokeWidth * 3)
  const unitX = dx / length
  const unitY = dy / length
  const baseX = end.x - unitX * headLength
  const baseY = end.y - unitY * headLength
  const halfWidth = headLength * 0.45
  const normalX = -unitY
  const normalY = unitX
  return [
    { x: baseX + normalX * halfWidth, y: baseY + normalY * halfWidth },
    { x: baseX - normalX * halfWidth, y: baseY - normalY * halfWidth }
  ]
}

/**
 * 抽稀连续笔迹点，丢弃过近的点、限制最大点数并保留首尾点。
 * @param points 原始点集合。
 * @returns 抽稀后的点集合。
 * @author zhenghq
 */
export function simplifyBrushPoints(
  points: ScreenshotAnnotationPoint[]
): ScreenshotAnnotationPoint[] {
  if (points.length <= 1) return points.map((point) => ({ ...point }))
  const simplified: ScreenshotAnnotationPoint[] = [{ ...points[0]! }]
  for (const point of points.slice(1)) {
    const last = simplified[simplified.length - 1]!
    if (Math.hypot(point.x - last.x, point.y - last.y) >= MIN_POINT_DISTANCE) {
      simplified.push({ ...point })
    }
  }
  const last = points[points.length - 1]!
  const simplifiedLast = simplified[simplified.length - 1]!
  if (simplifiedLast.x !== last.x || simplifiedLast.y !== last.y) {
    simplified.push({ ...last })
  }
  if (simplified.length <= SCREENSHOT_ANNOTATION_LIMITS.maxBrushPoints) return simplified
  const capped: ScreenshotAnnotationPoint[] = []
  const step = (simplified.length - 1) / (SCREENSHOT_ANNOTATION_LIMITS.maxBrushPoints - 1)
  for (let index = 0; index < SCREENSHOT_ANNOTATION_LIMITS.maxBrushPoints; index += 1) {
    capped.push({ ...simplified[Math.round(index * step)]! })
  }
  return capped
}

/**
 * 将覆盖层坐标转换为当前选区相对坐标。
 * @param point 覆盖层坐标。
 * @param selection 当前选区。
 * @returns 选区相对坐标。
 * @author zhenghq
 */
export function toSelectionRelativePoint(
  point: ScreenshotAnnotationPoint,
  selection: OcrSelectionBounds
): ScreenshotAnnotationPoint {
  return {
    x: point.x - selection.x,
    y: point.y - selection.y
  }
}

/**
 * 判断点是否位于当前选区内部。
 * @param point 覆盖层坐标。
 * @param selection 当前选区。
 * @returns 是否位于选区内部。
 * @author zhenghq
 */
export function isPointInsideSelection(
  point: ScreenshotAnnotationPoint,
  selection: OcrSelectionBounds
): boolean {
  return (
    point.x >= selection.x &&
    point.x <= selection.x + selection.width &&
    point.y >= selection.y &&
    point.y <= selection.y + selection.height
  )
}

/**
 * 将选区相对坐标裁剪到选区边界内。
 * @param point 选区相对坐标。
 * @param selection 当前选区。
 * @returns 裁剪后的相对坐标。
 * @author zhenghq
 */
export function clampPointToSelection(
  point: ScreenshotAnnotationPoint,
  selection: Pick<OcrSelectionBounds, 'width' | 'height'>
): ScreenshotAnnotationPoint {
  return {
    x: Math.min(selection.width, Math.max(0, point.x)),
    y: Math.min(selection.height, Math.max(0, point.y))
  }
}

/**
 * 计算导出时从覆盖层逻辑尺寸到原图像素尺寸的缩放比例。
 * @param logicalSize 覆盖层逻辑尺寸。
 * @param naturalSize 原始截图自然尺寸。
 * @returns 横纵缩放比例；非法输入回退为 1。
 * @author zhenghq
 */
export function computeExportScale(
  logicalSize: { width: number; height: number },
  naturalSize: { width: number; height: number }
): { scaleX: number; scaleY: number } {
  const scaleX = naturalSize.width / logicalSize.width
  const scaleY = naturalSize.height / logicalSize.height
  return {
    scaleX: Number.isFinite(scaleX) && scaleX > 0 ? scaleX : 1,
    scaleY: Number.isFinite(scaleY) && scaleY > 0 ? scaleY : 1
  }
}

/**
 * 按导出比例计算导出画布尺寸，并限制在最大像素数范围内。
 * @param bounds 当前选区逻辑矩形。
 * @param scale 导出缩放比例。
 * @param maxPixels 像素预算，默认使用导出上限。
 * @returns 导出画布尺寸与实际使用的比例。
 * @author zhenghq
 */
export function computeExportCanvasSize(
  bounds: Pick<OcrSelectionBounds, 'width' | 'height'>,
  scale: { scaleX: number; scaleY: number },
  maxPixels: number = SCREENSHOT_ANNOTATION_LIMITS.maxExportPixels
): { width: number; height: number; scaleX: number; scaleY: number } {
  let width = Math.max(1, Math.round(bounds.width * scale.scaleX))
  let height = Math.max(1, Math.round(bounds.height * scale.scaleY))
  const pixels = width * height
  if (pixels > maxPixels) {
    const shrink = Math.sqrt(maxPixels / pixels)
    width = Math.min(maxPixels, Math.max(1, Math.floor(width * shrink)))
    height = Math.min(Math.floor(maxPixels / width), Math.max(1, Math.floor(height * shrink)))
  }
  return {
    width,
    height,
    scaleX: width / bounds.width,
    scaleY: height / bounds.height
  }
}

/**
 * 限制单层标注预览的像素缓冲（RGBA 约 8 MB），不改变导出分辨率或标注坐标。
 * @param bounds 当前选区逻辑矩形。
 * @param dpr 屏幕设备像素比。
 * @returns 预览画布尺寸和实际绘制比例。
 * @author zhenghq
 */
export function computeAnnotationPreviewSize(bounds: Pick<OcrSelectionBounds, 'width' | 'height'>, dpr: number) {
  return computeExportCanvasSize(bounds, { scaleX: dpr, scaleY: dpr }, 2_000_000)
}
