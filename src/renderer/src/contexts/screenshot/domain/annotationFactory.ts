import type { ScreenshotAnnotation, ScreenshotAnnotationPoint, ScreenshotAnnotationRect, ScreenshotAnnotationStyle, ScreenshotArrowAnnotation, ScreenshotBlurAnnotation, ScreenshotBrushAnnotation, ScreenshotHighlightAnnotation, ScreenshotMosaicAnnotation, ScreenshotShapeAnnotation, ScreenshotSpotlightAnnotation, ScreenshotTextAnnotation } from '../../../../../shared/types'
import { MIN_POINT_DISTANCE, normalizeFillOpacity, normalizeCornerRadius, normalizeAnnotationText } from './annotationModel'
import { normalizeRectFromPoints, simplifyBrushPoints } from './annotationGeometry'

/**
 * 创建矩形或椭圆标注，规范化边界并冻结当前样式。
 * @param type 标注类型。
 * @param start 拖拽起点（选区相对坐标）。
 * @param end 拖拽终点（选区相对坐标）。
 * @param style 当前标注样式。
 * @returns 新标注；位移过小时返回 null。
 * @author zhenghq
 */
export function createShapeAnnotation(
  type: 'rect' | 'ellipse',
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint,
  style: ScreenshotAnnotationStyle
): ScreenshotShapeAnnotation | null {
  const bounds = normalizeRectFromPoints(start, end)
  if (bounds.width < MIN_POINT_DISTANCE || bounds.height < MIN_POINT_DISTANCE) return null
  return {
    type,
    bounds,
    color: style.color,
    strokeWidth: style.strokeWidth,
    filled: type === 'rect' && style.filled,
    fillOpacity: normalizeFillOpacity(style.fillOpacity),
    cornerRadius: type === 'rect' ? normalizeCornerRadius(style.cornerRadius) : 0
  }
}

/**
 * 创建箭头标注，冻结当前颜色与线宽。
 * @param start 箭头起点（选区相对坐标）。
 * @param end 箭头终点（选区相对坐标）。
 * @param style 当前标注样式。
 * @returns 新标注；位移过小时返回 null。
 * @author zhenghq
 */
export function createArrowAnnotation(
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint,
  style: ScreenshotAnnotationStyle
): ScreenshotArrowAnnotation | null {
  if (Math.hypot(end.x - start.x, end.y - start.y) < MIN_POINT_DISTANCE) return null
  return {
    type: 'arrow',
    start: { ...start },
    end: { ...end },
    color: style.color,
    strokeWidth: style.strokeWidth
  }
}

/**
 * 创建画笔标注，抽稀点集合并冻结当前颜色与笔刷粗细。
 * @param points 笔迹点集合。
 * @param style 当前标注样式。
 * @returns 新标注；空笔迹返回 null。
 * @author zhenghq
 */
export function createBrushAnnotation(
  points: ScreenshotAnnotationPoint[],
  style: ScreenshotAnnotationStyle
): ScreenshotBrushAnnotation | null {
  const simplified = simplifyBrushPoints(points)
  if (simplified.length === 0) return null
  return {
    type: 'brush',
    points: simplified,
    color: style.color,
    strokeWidth: style.strokeWidth
  }
}

/**
 * 创建文字标注，归一化文本并冻结当前文字样式。
 * @param position 文字位置（选区相对坐标）。
 * @param text 用户输入文本。
 * @param style 当前标注样式。
 * @returns 新标注；空文本返回 null。
 * @author zhenghq
 */
export function createTextAnnotation(
  position: ScreenshotAnnotationPoint,
  text: string,
  style: ScreenshotAnnotationStyle
): ScreenshotTextAnnotation | null {
  const normalized = normalizeAnnotationText(text)
  if (!normalized) return null
  return {
    type: 'text',
    position: { ...position },
    text: normalized,
    color: style.color,
    fontSize: style.fontSize,
    bold: style.bold
  }
}

/**
 * 计算文字标注的命中区域。
 * @param annotation 文字标注。
 * @param measureLine 可选的单行宽度测量函数；未提供时使用字符数估算。
 * @returns 覆盖全部文字行的矩形。
 * @author zhenghq
 */
export function getTextAnnotationBounds(
  annotation: ScreenshotTextAnnotation,
  measureLine: (line: string) => number = (line) => line.length * annotation.fontSize * 0.75
): ScreenshotAnnotationRect {
  const lines = annotation.text.split('\n')
  return {
    x: annotation.position.x,
    y: annotation.position.y,
    width: Math.max(1, ...lines.map((line) => measureLine(line))),
    height: Math.max(1, lines.length * annotation.fontSize * 1.3)
  }
}

/**
 * 计算矩形实际可用的圆角半径，避免半径超过短边的一半。
 * @param bounds 矩形边界。
 * @param cornerRadius 期望圆角半径。
 * @returns 合法的实际圆角半径。
 * @author zhenghq
 */
export function getEffectiveCornerRadius(
  bounds: ScreenshotAnnotationRect,
  cornerRadius: number
): number {
  const radius = normalizeCornerRadius(cornerRadius)
  return Math.min(radius, Math.max(0, Math.min(bounds.width, bounds.height) / 2))
}

/**
 * 计算任意标注对象的包围盒，供命中测试、选择框和缩放复用。
 * @param annotation 待计算的标注。
 * @param measureLine 可选的文字单行宽度测量函数。
 * @returns 覆盖整个标注的包围盒。
 * @author zhenghq
 */
export function getAnnotationBounds(
  annotation: ScreenshotAnnotation,
  measureLine?: (line: string) => number
): ScreenshotAnnotationRect {
  if (annotation.type === 'text') {
    return getTextAnnotationBounds(annotation, measureLine)
  }
  if (annotation.type === 'arrow') {
    const padding = Math.max(2, annotation.strokeWidth)
    const x = Math.min(annotation.start.x, annotation.end.x) - padding
    const y = Math.min(annotation.start.y, annotation.end.y) - padding
    return {
      x,
      y,
      width: Math.abs(annotation.end.x - annotation.start.x) + padding * 2,
      height: Math.abs(annotation.end.y - annotation.start.y) + padding * 2
    }
  }
  if (annotation.type === 'brush' || annotation.type === 'mosaic') {
    const padding = annotation.type === 'brush'
      ? annotation.strokeWidth
      : annotation.brushSize / 2
    const xs = annotation.points.map((point) => point.x)
    const ys = annotation.points.map((point) => point.y)
    const minX = Math.min(...xs)
    const maxX = Math.max(...xs)
    const minY = Math.min(...ys)
    const maxY = Math.max(...ys)
    return {
      x: minX - padding,
      y: minY - padding,
      width: Math.max(1, maxX - minX + padding * 2),
      height: Math.max(1, maxY - minY + padding * 2)
    }
  }
  return { ...annotation.bounds }
}

/**
 * 创建马赛克标注，抽稀轨迹点并冻结当前笔刷与像素块设置。
 * @param points 马赛克轨迹点集合。
 * @param style 当前标注样式。
 * @returns 新标注；空轨迹返回 null。
 * @author zhenghq
 */
export function createMosaicAnnotation(
  points: ScreenshotAnnotationPoint[],
  style: ScreenshotAnnotationStyle
): ScreenshotMosaicAnnotation | null {
  const simplified = simplifyBrushPoints(points)
  if (simplified.length === 0) return null
  return {
    type: 'mosaic',
    points: simplified,
    brushSize: style.mosaicBrushSize,
    blockSize: style.mosaicBlockSize
  }
}

/**
 * 创建高亮区域标注，冻结当前颜色与固定透明度。
 * @param start 拖拽起点（选区相对坐标）。
 * @param end 拖拽终点（选区相对坐标）。
 * @param style 当前标注样式。
 * @returns 新标注；位移过小时返回 null。
 * @author zhenghq
 */
export function createHighlightAnnotation(
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint,
  style: ScreenshotAnnotationStyle
): ScreenshotHighlightAnnotation | null {
  const bounds = normalizeRectFromPoints(start, end)
  if (bounds.width < MIN_POINT_DISTANCE || bounds.height < MIN_POINT_DISTANCE) return null
  return {
    type: 'highlight',
    bounds,
    color: style.color,
    opacity: 0.55
  }
}

/**
 * 创建高斯模糊区域标注，冻结当前模糊半径。
 * @param start 拖拽起点（选区相对坐标）。
 * @param end 拖拽终点（选区相对坐标）。
 * @param style 当前标注样式。
 * @returns 新标注；位移过小时返回 null。
 * @author zhenghq
 */
export function createBlurAnnotation(
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint,
  style: ScreenshotAnnotationStyle
): ScreenshotBlurAnnotation | null {
  const bounds = normalizeRectFromPoints(start, end)
  if (bounds.width < MIN_POINT_DISTANCE || bounds.height < MIN_POINT_DISTANCE) return null
  return {
    type: 'blur',
    bounds,
    radius: style.blurRadius
  }
}

/**
 * 创建聚光灯区域标注，冻结区域外遮罩透明度。
 * @param start 拖拽起点（选区相对坐标）。
 * @param end 拖拽终点（选区相对坐标）。
 * @param style 当前标注样式。
 * @returns 新标注；位移过小时返回 null。
 * @author zhenghq
 */
export function createSpotlightAnnotation(
  start: ScreenshotAnnotationPoint,
  end: ScreenshotAnnotationPoint,
  style: ScreenshotAnnotationStyle
): ScreenshotSpotlightAnnotation | null {
  const bounds = normalizeRectFromPoints(start, end)
  if (bounds.width < MIN_POINT_DISTANCE || bounds.height < MIN_POINT_DISTANCE) return null
  return {
    type: 'spotlight',
    bounds,
    opacity: 0.62
  }
}
