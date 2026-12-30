import type { ScreenshotAnnotation, ScreenshotAnnotationStyle, ScreenshotAnnotationTool } from '../../../../../shared/types'

/** 数值范围定义，统一描述最小值、最大值与默认值。 */
interface NumericRange {
  min: number
  max: number
  default: number
}

/** 截图标注数量、文本、笔迹点数与导出尺寸限制。 */
export const SCREENSHOT_ANNOTATION_LIMITS = {
  /** 单张截图允许保留的最大标注数量。 */
  maxAnnotations: 200,
  /** 单条画笔/马赛克笔迹允许保留的最大点数。 */
  maxBrushPoints: 800,
  /** 单条文字标注允许的最大字符数。 */
  maxTextLength: 200,
  /** 导出画布允许的最大像素数。 */
  maxExportPixels: 16_000_000,
  /** 导出 PNG 允许的最大字节数。 */
  maxExportBytes: 24 * 1024 * 1024,
  /** 形状与画笔线宽范围。 */
  strokeWidth: { min: 1, max: 16, default: 3 },
  /** 文字字号范围。 */
  fontSize: { min: 12, max: 48, default: 18 },
  /** 马赛克笔刷直径范围。 */
  mosaicBrushSize: { min: 12, max: 80, default: 28 },
  /** 马赛克像素块边长范围。 */
  mosaicBlockSize: { min: 4, max: 32, default: 10 },
  /** 高斯模糊半径范围。 */
  blurRadius: { min: 2, max: 40, default: 12 },
  /** 矩形填充透明度范围。 */
  fillOpacity: { min: 0.05, max: 1, default: 0.25 },
  /** 矩形圆角半径范围。 */
  cornerRadius: { min: 0, max: 64, default: 0 }
} as const satisfies Record<string, number | NumericRange>

/** 截图标注预置颜色，保证默认颜色可用且全部为合法十六进制值。 */
export const SCREENSHOT_ANNOTATION_PRESET_COLORS = [
  '#ff3b30',
  '#ff9500',
  '#ffcc00',
  '#34c759',
  '#0a84ff',
  '#5e5ce6',
  '#ffffff',
  '#000000'
] as const

/** 截图标注默认样式。 */
export const DEFAULT_SCREENSHOT_ANNOTATION_STYLE: ScreenshotAnnotationStyle = {
  color: SCREENSHOT_ANNOTATION_PRESET_COLORS[0],
  strokeWidth: SCREENSHOT_ANNOTATION_LIMITS.strokeWidth.default,
  fontSize: SCREENSHOT_ANNOTATION_LIMITS.fontSize.default,
  bold: false,
  mosaicBrushSize: SCREENSHOT_ANNOTATION_LIMITS.mosaicBrushSize.default,
  mosaicBlockSize: SCREENSHOT_ANNOTATION_LIMITS.mosaicBlockSize.default,
  blurRadius: SCREENSHOT_ANNOTATION_LIMITS.blurRadius.default,
  filled: false,
  fillOpacity: SCREENSHOT_ANNOTATION_LIMITS.fillOpacity.default,
  cornerRadius: SCREENSHOT_ANNOTATION_LIMITS.cornerRadius.default
}

/** 判断两个标注点之间的最小距离，用于过滤空操作与抽稀。 */
export const MIN_POINT_DISTANCE = 2

/**
 * 深拷贝标注集合中的可变坐标与点集，避免变换历史被后续拖动污染。
 * @param annotations 原始标注集合。
 * @returns 独立快照。
 * @author zhenghq
 */
export function snapshotAnnotations(annotations: ScreenshotAnnotation[]): ScreenshotAnnotation[] {
  return annotations.map((annotation) => {
    if (annotation.type === 'text') {
      return { ...annotation, position: { ...annotation.position } }
    }
    if (annotation.type === 'arrow') {
      return { ...annotation, start: { ...annotation.start }, end: { ...annotation.end } }
    }
    if (annotation.type === 'brush' || annotation.type === 'mosaic') {
      return { ...annotation, points: annotation.points.map((point) => ({ ...point })) }
    }
    return { ...annotation, bounds: { ...annotation.bounds } }
  })
}

/**
 * 判断两个标注对象的几何数据是否完全一致，用于过滤无位移变换历史。
 * @param left 待比较的标注对象。
 * @param right 另一个标注对象。
 * @returns 几何位置与尺寸是否一致。
 * @author zhenghq
 */
export function areAnnotationsEqual(left: ScreenshotAnnotation, right: ScreenshotAnnotation): boolean {
  if (left.type !== right.type) return false
  if (left.type === 'text' && right.type === 'text') {
    return left.position.x === right.position.x && left.position.y === right.position.y &&
      left.fontSize === right.fontSize
  }
  if (left.type === 'arrow' && right.type === 'arrow') {
    return left.start.x === right.start.x && left.start.y === right.start.y &&
      left.end.x === right.end.x && left.end.y === right.end.y
  }
  if ((left.type === 'brush' || left.type === 'mosaic') &&
      (right.type === 'brush' || right.type === 'mosaic')) {
    return left.points.length === right.points.length && left.points.every((point, index) => {
      const other = right.points[index]
      return Boolean(other && point.x === other.x && point.y === other.y)
    })
  }
  if (!('bounds' in left) || !('bounds' in right)) return false
  return left.bounds.x === right.bounds.x && left.bounds.y === right.bounds.y &&
    left.bounds.width === right.bounds.width && left.bounds.height === right.bounds.height
}

/**
 * 判断未知值是否为受支持的截图标注工具。
 * @param value 待校验的值。
 * @returns 是否为合法标注工具。
 * @author zhenghq
 */
export function isScreenshotAnnotationTool(value: unknown): value is ScreenshotAnnotationTool {
  return (
    value === 'rect' ||
    value === 'ellipse' ||
    value === 'arrow' ||
    value === 'brush' ||
    value === 'text' ||
    value === 'mosaic' ||
    value === 'highlight' ||
    value === 'blur' ||
    value === 'spotlight'
  )
}

/**
 * 将颜色归一化为小写十六进制颜色；非法输入回退默认颜色。
 * @param value 待归一化的颜色值。
 * @returns 小写十六进制颜色。
 * @author zhenghq
 */
export function normalizeAnnotationColor(value: unknown): string {
  if (typeof value !== 'string') return DEFAULT_SCREENSHOT_ANNOTATION_STYLE.color
  const trimmed = value.trim().toLowerCase()
  if (/^#[0-9a-f]{6}$/u.test(trimmed)) return trimmed
  if (/^#[0-9a-f]{3}$/u.test(trimmed)) {
    const [, r, g, b] = trimmed
    return `#${r}${r}${g}${g}${b}${b}`
  }
  return DEFAULT_SCREENSHOT_ANNOTATION_STYLE.color
}

/**
 * 按指定范围归一化数值，非法输入回退默认值，结果始终为整数。
 * @param value 待归一化的值。
 * @param range 数值范围。
 * @returns 归一化后的整数。
 * @author zhenghq
 */
export function normalizeNumericValue(value: unknown, range: NumericRange): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return range.default
  return Math.round(Math.min(range.max, Math.max(range.min, numeric)))
}

/**
 * 归一化形状与画笔线宽。
 * @param value 待归一化的线宽。
 * @returns 合法线宽。
 * @author zhenghq
 */
export function normalizeStrokeWidth(value: unknown): number {
  return normalizeNumericValue(value, SCREENSHOT_ANNOTATION_LIMITS.strokeWidth)
}

/**
 * 归一化文字标注字号。
 * @param value 待归一化的字号。
 * @returns 合法字号。
 * @author zhenghq
 */
export function normalizeFontSize(value: unknown): number {
  return normalizeNumericValue(value, SCREENSHOT_ANNOTATION_LIMITS.fontSize)
}

/**
 * 归一化马赛克笔刷直径。
 * @param value 待归一化的笔刷直径。
 * @returns 合法笔刷直径。
 * @author zhenghq
 */
export function normalizeMosaicBrushSize(value: unknown): number {
  return normalizeNumericValue(value, SCREENSHOT_ANNOTATION_LIMITS.mosaicBrushSize)
}

/**
 * 归一化马赛克像素块边长。
 * @param value 待归一化的像素块边长。
 * @returns 合法像素块边长。
 * @author zhenghq
 */
export function normalizeMosaicBlockSize(value: unknown): number {
  if (value === 'weak') return 6
  if (value === 'strong') return 16
  return normalizeNumericValue(value, SCREENSHOT_ANNOTATION_LIMITS.mosaicBlockSize)
}

/**
 * 归一化高斯模糊半径。
 * @param value 待归一化的模糊半径。
 * @returns 合法模糊半径。
 * @author zhenghq
 */
export function normalizeBlurRadius(value: unknown): number {
  return normalizeNumericValue(value, SCREENSHOT_ANNOTATION_LIMITS.blurRadius)
}

/**
 * 归一化矩形填充透明度。
 * @param value 待归一化的透明度。
 * @returns 限制在合法范围内的透明度。
 * @author zhenghq
 */
export function normalizeFillOpacity(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return SCREENSHOT_ANNOTATION_LIMITS.fillOpacity.default
  return Math.min(
    SCREENSHOT_ANNOTATION_LIMITS.fillOpacity.max,
    Math.max(SCREENSHOT_ANNOTATION_LIMITS.fillOpacity.min, numeric)
  )
}

/**
 * 归一化矩形圆角半径。
 * @param value 待归一化的圆角半径。
 * @returns 合法圆角半径。
 * @author zhenghq
 */
export function normalizeCornerRadius(value: unknown): number {
  return normalizeNumericValue(value, SCREENSHOT_ANNOTATION_LIMITS.cornerRadius)
}

/**
 * 将用户可感知的马赛克强度档位映射为像素块大小。
 * @param value 强度档位：weak / medium / strong，或直接数字。
 * @returns 有限范围内的像素块边长。
 * @author zhenghq
 */
export function normalizeMosaicIntensity(value: unknown): number {
  if (value === '1' || value === 1) return 6
  if (value === '2' || value === 2) return 10
  if (value === '3' || value === 3) return 16
  return normalizeMosaicBlockSize(value)
}

/**
 * 归一化标注样式对象，补齐缺失字段并限制所有样式值在合法范围内。
 * @param value 待归一化的样式对象。
 * @returns 完整且安全的样式对象。
 * @author zhenghq
 */
export function normalizeAnnotationStyle(value: unknown): ScreenshotAnnotationStyle {
  const raw = (value && typeof value === 'object' ? value : {}) as Partial<ScreenshotAnnotationStyle>
  return {
    color: normalizeAnnotationColor(raw.color),
    strokeWidth: normalizeStrokeWidth(raw.strokeWidth),
    fontSize: normalizeFontSize(raw.fontSize),
    bold: Boolean(raw.bold),
    mosaicBrushSize: normalizeMosaicBrushSize(raw.mosaicBrushSize),
    mosaicBlockSize: normalizeMosaicBlockSize(raw.mosaicBlockSize),
    blurRadius: normalizeBlurRadius(raw.blurRadius),
    filled: Boolean(raw.filled),
    fillOpacity: normalizeFillOpacity(raw.fillOpacity),
    cornerRadius: normalizeCornerRadius(raw.cornerRadius)
  }
}

/**
 * 归一化文字标注内容，去除首尾空白并限制最大长度。
 * @param value 待归一化的文本。
 * @returns 合法文本；无效或空白输入返回空字符串。
 * @author zhenghq
 */
export function normalizeAnnotationText(value: unknown): string {
  if (typeof value !== 'string') return ''
  const normalized = value.slice(0, SCREENSHOT_ANNOTATION_LIMITS.maxTextLength)
  return normalized.trim() ? normalized : ''
}
