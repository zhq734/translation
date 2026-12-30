/**
 * 选区和聚光灯几何布局。
 * @author zhenghq
 */
import type { OcrSelectionBounds } from '../../../../../shared/types'
import type { DragState } from '../domain/selectionModel'
import { ANNOTATION_SELECTION_EDGE_SIZE, clamp } from '../domain/selectionModel'
import { ocrOverlay, ocrResizeHandles, ocrSnapshot } from '../infrastructure/selectionDom'
import { selectionState } from './selectionState'

/**
 * 获取当前 OCR 覆盖层可用尺寸。
 * @returns 覆盖层宽高。
 * @author zhenghq
 */
export function getOverlaySize(): { width: number; height: number } {
  return {
    width: Math.max(1, ocrOverlay.clientWidth || window.innerWidth),
    height: Math.max(1, ocrOverlay.clientHeight || window.innerHeight)
  }
}

/**
 * 判断快照画面是否已经可用。
 * @returns 快照画布是否已写入有效像素。
 * @author zhenghq
 */
export function hasOcrSnapshotImage(): boolean {
  return selectionState.ocrSnapshotState === 'ready' && ocrSnapshot.width > 0 && ocrSnapshot.height > 0
}

/**
 * 将矩形限制在当前覆盖层内部。
 * @param rect 待限制的选区矩形。
 * @returns 限制后的选区矩形。
 * @author zhenghq
 */
export function clampRectToOverlay(rect: OcrSelectionBounds): OcrSelectionBounds {
  const size = getOverlaySize()
  const width = Math.max(0, Math.min(rect.width, size.width))
  const height = Math.max(0, Math.min(rect.height, size.height))
  return {
    x: clamp(rect.x, 0, Math.max(0, size.width - width)),
    y: clamp(rect.y, 0, Math.max(0, size.height - height)),
    width,
    height
  }
}

/**
 * 根据拖拽起点和当前点计算规范化选区。
 * @param start 拖拽起点。
 * @param end 当前鼠标位置。
 * @returns 规范化后的选区。
 * @author zhenghq
 */
export function buildSelectionRect(
  start: { x: number; y: number },
  end: { x: number; y: number }
): OcrSelectionBounds {
  const x = Math.min(start.x, end.x)
  const y = Math.min(start.y, end.y)
  return clampRectToOverlay({
    x,
    y,
    width: Math.abs(end.x - start.x),
    height: Math.abs(end.y - start.y)
  })
}

/**
 * 根据拖拽状态移动当前选区。
 * @param state 拖拽状态。
 * @param point 当前指针坐标。
 * @returns 移动后的选区。
 * @author zhenghq
 */
export function moveSelectionRect(state: DragState, point: { x: number; y: number }): OcrSelectionBounds {
  const dx = point.x - state.start.x
  const dy = point.y - state.start.y
  return clampRectToOverlay({
    ...state.initial,
    x: state.initial.x + dx,
    y: state.initial.y + dy
  })
}

/**
 * 根据拖拽控制点缩放当前选区。
 * @param state 拖拽状态。
 * @param point 当前指针坐标。
 * @returns 缩放后的选区。
 * @author zhenghq
 */
export function resizeSelectionRect(state: DragState, point: { x: number; y: number }): OcrSelectionBounds {
  const dx = point.x - state.start.x
  const dy = point.y - state.start.y
  const handle = state.handle ?? 'se'
  let left = state.initial.x
  let top = state.initial.y
  let right = state.initial.x + state.initial.width
  let bottom = state.initial.y + state.initial.height

  if (handle.includes('w')) left += dx
  if (handle.includes('e')) right += dx
  if (handle.includes('n')) top += dy
  if (handle.includes('s')) bottom += dy

  return buildSelectionRect({ x: left, y: top }, { x: right, y: bottom })
}

/**
 * 更新选区调整点显示状态。
 * @returns 无返回值。
 * @author zhenghq
 */
export function updateResizeHandlePositions(): void {
  // 快捷 OCR 只展示选区边框，不提供移动或缩放控制点。
  const hidden = !selectionState.currentRect || selectionState.quickOcrAutoTranslate
  for (const handle of ocrResizeHandles) {
    handle.hidden = hidden
  }
}

/**
 * 获取鼠标事件在窗口内的坐标。
 * @param event 鼠标事件。
 * @returns 当前坐标。
 * @author zhenghq
 */
export function getEventPoint(event: MouseEvent): { x: number; y: number } {
  return {
    x: clamp(event.clientX, 0, getOverlaySize().width),
    y: clamp(event.clientY, 0, getOverlaySize().height)
  }
}

/**
 * 判断坐标是否位于当前选区边缘热区内。
 * @param point 覆盖层坐标。
 * @returns 是否命中选区边缘。
 * @author zhenghq
 */
export function isNearSelectionEdge(point: { x: number; y: number }): boolean {
  if (!selectionState.currentRect) return false
  const { x, y, width, height } = selectionState.currentRect
  const horizontal = point.x >= x - ANNOTATION_SELECTION_EDGE_SIZE && point.x <= x + width + ANNOTATION_SELECTION_EDGE_SIZE
  const vertical = point.y >= y - ANNOTATION_SELECTION_EDGE_SIZE && point.y <= y + height + ANNOTATION_SELECTION_EDGE_SIZE
  const nearLeft = Math.abs(point.x - x) <= ANNOTATION_SELECTION_EDGE_SIZE
  const nearRight = Math.abs(point.x - (x + width)) <= ANNOTATION_SELECTION_EDGE_SIZE
  const nearTop = Math.abs(point.y - y) <= ANNOTATION_SELECTION_EDGE_SIZE
  const nearBottom = Math.abs(point.y - (y + height)) <= ANNOTATION_SELECTION_EDGE_SIZE
  return horizontal && (nearTop || nearBottom) || vertical && (nearLeft || nearRight)
}
