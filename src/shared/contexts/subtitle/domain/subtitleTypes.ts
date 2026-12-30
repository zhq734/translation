/**
 * 实时字幕窗口拖动相关共享类型。
 * @author zhenghq
 */



/** 实时字幕窗口拖动请求：Renderer 使用全局屏幕坐标驱动窗口移动。 */
export interface RealtimeSubtitleWindowMoveRequest {
  /** 指针当前全局 x 坐标。 */
  screenX: number
  /** 指针当前全局 y 坐标。 */
  screenY: number
  /** 指针相对字幕窗口左上角的 x 偏移。 */
  pointerOffsetX: number
  /** 指针相对字幕窗口左上角的 y 偏移。 */
  pointerOffsetY: number
}

/** 实时字幕拖拽按钮相对字幕窗口内容区的矩形。 */
export interface RealtimeSubtitleDragHitArea {
  /** 相对窗口内容区左侧的 x 坐标。 */
  x: number
  /** 相对窗口内容区顶部的 y 坐标。 */
  y: number
  /** 可命中区域宽度。 */
  width: number
  /** 可命中区域高度。 */
  height: number
}
