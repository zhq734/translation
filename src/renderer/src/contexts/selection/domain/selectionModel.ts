/**
 * 截图选区领域模型与纯几何工具。
 * @author zhenghq
 */
import type { OcrSelectionBounds } from '../../../../../shared/types'

export const MIN_SELECTION_SIZE = 8

/** 马赛克取色最多使用 1 MiB 的 RGBA 采样数据，不影响原图或标注导出分辨率。 */
export const SNAPSHOT_SAMPLER_MAX_SIDE = 512

export const OCR_PANEL_GAP = 12

/** 空白处按下后判定为新一次框选的最小拖动距离，避免单击误清旧选区。 */
export const OCR_DRAW_THRESHOLD = 3

/** OCR 侧栏手动调整时的最小尺寸。 */
export const OCR_PANEL_MIN_WIDTH = 160

export const OCR_PANEL_MIN_HEIGHT = 120

/** 标注工具激活时仍可响应选区边缘缩放的热区宽度。 */
export const ANNOTATION_SELECTION_EDGE_SIZE = 6

export type DragHandle = 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw'

export type DragState = {
  type: 'draw' | 'move' | 'resize'
  start: { x: number; y: number }
  initial: OcrSelectionBounds
  handle?: DragHandle
  /** draw 类型是否已越过拖动阈值并真正开始绘制新选区。 */
  activated?: boolean
}

/**
 * 将数值限制在给定区间内。
 * @param value 待限制的数值。
 * @param min 最小值。
 * @param max 最大值。
 * @returns 限制后的数值。
 * @author zhenghq
 */
export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(value, max))
}
