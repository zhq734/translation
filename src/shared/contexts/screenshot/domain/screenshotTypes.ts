/**
 * 截图动作、标注与贴图相关共享类型。
 * @author zhenghq
 */

import type { OcrEngineId, OcrErrorCode, OcrSelectionBounds } from '../../ocr/domain/ocrTypes.ts'

/** 截图动作类型：文字识别、翻译、复制图片或保存到本地。
 * @author zhenghq
 */
/** 截图动作提示的语义状态，供提示窗口选择图标与配色，避免依赖文案关键词判断。 */
export type ScreenshotToastKind = 'success' | 'warning' | 'error'

export type ScreenshotOcrAction = 'recognize' | 'translate' | 'copy-image' | 'save-image'

/** 截图动作细分错误码：在 OCR 错误码基础上扩展剪贴板与文件写入失败。
 * @author zhenghq
 */
export type ScreenshotOcrErrorCode =
  | OcrErrorCode
  | 'invalid-selection'
  | 'snapshot-expired'
  | 'clipboard-write-failed'
  | 'save-failed'
  | 'invalid-export-payload'

/** 截图动作请求负载：只携带选区矩形与请求元数据，不包含原始图片字节。
 * @author zhenghq
 */
export interface ScreenshotOcrActionRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 本次动作类型。 */
  action: ScreenshotOcrAction
  /** Renderer 生成的请求 ID，用于隔离旧回调。 */
  requestId: string
  /** 用户当前调整后的选区矩形（截图窗口内逻辑坐标）。 */
  bounds: OcrSelectionBounds
}

/** 截图文字识别结果事件负载：只包含文本、引擎与错误状态，不包含原始 PNG。
 * @author zhenghq
 */
export interface ScreenshotOcrRecognizeResult {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 对应请求的 ID。 */
  requestId: string
  /** 识别是否成功且返回了可用文本。 */
  ok: boolean
  /** 清洗后的 OCR 原文（成功时携带）。 */
  text?: string
  /** 实际产出 OCR 原文的引擎（成功时携带）。 */
  engine?: OcrEngineId
  /** 失败或空结果时的细分错误码。 */
  code?: ScreenshotOcrErrorCode
  /** 用户可读的错误描述（失败时携带）。 */
  error?: string
}

/** 截图图片复制/保存动作反馈事件负载。
 * @author zhenghq
 */
export interface ScreenshotOcrActionResult {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 对应请求的 ID。 */
  requestId: string
  /** 本次动作类型，仅复制图片或保存到本地。 */
  action: 'copy-image' | 'save-image'
  /** 动作是否成功；用户取消保存对话框时亦为 true。 */
  ok: boolean
  /** 用户是否取消了保存对话框（仅保存动作）。 */
  canceled?: boolean
  /** 实际写入的本地路径（保存成功时携带）。 */
  filePath?: string
  /** 失败时的细分错误码。 */
  code?: ScreenshotOcrErrorCode
  /** 用户可读的错误描述（失败时携带）。 */
  error?: string
}

/** 截图标注工具类型：基础图形、画笔、文字、马赛克、高亮、模糊与聚光灯。
 * @author zhenghq
 */
export type ScreenshotAnnotationTool =
  | 'rect'
  | 'ellipse'
  | 'arrow'
  | 'brush'
  | 'text'
  | 'mosaic'
  | 'highlight'
  | 'blur'
  | 'spotlight'

/** 标注坐标点，以当前选区左上角为原点的逻辑坐标。
 * @author zhenghq
 */
export interface ScreenshotAnnotationPoint {
  /** 相对选区左上角的 x 坐标。 */
  x: number
  /** 相对选区左上角的 y 坐标。 */
  y: number
}

/** 标注矩形区域，以当前选区左上角为原点的逻辑坐标。
 * @author zhenghq
 */
export interface ScreenshotAnnotationRect extends ScreenshotAnnotationPoint {
  /** 区域宽度。 */
  width: number
  /** 区域高度。 */
  height: number
}

/** 标注样式状态：新建标注时复制这些值，之后修改不影响历史标注。
 * @author zhenghq
 */
export interface ScreenshotAnnotationStyle {
  /** 当前绘制颜色（小写十六进制，形如 #ff3b30）。 */
  color: string
  /** 形状与画笔线条粗细（像素）。 */
  strokeWidth: number
  /** 文字标注字号（像素）。 */
  fontSize: number
  /** 文字标注是否加粗。 */
  bold: boolean
  /** 马赛克笔刷直径（像素）。 */
  mosaicBrushSize: number
  /** 马赛克像素块边长（像素）。 */
  mosaicBlockSize: number
  /** 高斯模糊半径（像素）。 */
  blurRadius: number
  /** 矩形是否填充。 */
  filled: boolean
  /** 矩形填充透明度，范围 0-1。 */
  fillOpacity: number
  /** 矩形圆角半径（像素）。 */
  cornerRadius: number
}

/** 矩形或椭圆标注。
 * @author zhenghq
 */
export interface ScreenshotShapeAnnotation {
  /** 标注类型。 */
  type: 'rect' | 'ellipse'
  /** 规范化后的图形边界。 */
  bounds: ScreenshotAnnotationRect
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的线宽。 */
  strokeWidth: number
  /** 创建时冻结的填充开关。 */
  filled: boolean
  /** 创建时冻结的填充透明度。 */
  fillOpacity: number
  /** 创建时冻结的圆角半径。 */
  cornerRadius: number
}

/** 箭头标注。
 * @author zhenghq
 */
export interface ScreenshotArrowAnnotation {
  /** 标注类型。 */
  type: 'arrow'
  /** 箭头起点。 */
  start: ScreenshotAnnotationPoint
  /** 箭头终点（箭头头部所在位置）。 */
  end: ScreenshotAnnotationPoint
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的线宽。 */
  strokeWidth: number
}

/** 画笔自由笔迹标注。
 * @author zhenghq
 */
export interface ScreenshotBrushAnnotation {
  /** 标注类型。 */
  type: 'brush'
  /** 抽稀后的笔迹点集合。 */
  points: ScreenshotAnnotationPoint[]
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的笔刷粗细。 */
  strokeWidth: number
}

/** 文字标注。
 * @author zhenghq
 */
export interface ScreenshotTextAnnotation {
  /** 标注类型。 */
  type: 'text'
  /** 文字左上角位置。 */
  position: ScreenshotAnnotationPoint
  /** 归一化后的文字内容（非空且受最大长度限制）。 */
  text: string
  /** 创建时冻结的颜色。 */
  color: string
  /** 创建时冻结的字号。 */
  fontSize: number
  /** 创建时冻结的加粗状态。 */
  bold: boolean
}

/** 马赛克标注：按笔刷经过的点对原图区域做像素化。
 * @author zhenghq
 */
export interface ScreenshotMosaicAnnotation {
  /** 标注类型。 */
  type: 'mosaic'
  /** 抽稀后的笔刷轨迹点集合。 */
  points: ScreenshotAnnotationPoint[]
  /** 创建时冻结的笔刷直径。 */
  brushSize: number
  /** 创建时冻结的像素块边长。 */
  blockSize: number
}

/** 高亮标注：以半透明正片叠底覆盖指定区域，不遮挡底层文字。 */
export interface ScreenshotHighlightAnnotation {
  /** 标注类型。 */
  type: 'highlight'
  /** 高亮区域边界。 */
  bounds: ScreenshotAnnotationRect
  /** 创建时冻结的高亮颜色。 */
  color: string
  /** 创建时冻结的透明度。 */
  opacity: number
}

/** 高斯模糊标注：对指定区域重新采样并做模糊处理。 */
export interface ScreenshotBlurAnnotation {
  /** 标注类型。 */
  type: 'blur'
  /** 模糊区域边界。 */
  bounds: ScreenshotAnnotationRect
  /** 创建时冻结的模糊半径。 */
  radius: number
}

/** 聚光灯标注：压暗区域外内容，仅保留指定区域原有亮度。 */
export interface ScreenshotSpotlightAnnotation {
  /** 标注类型。 */
  type: 'spotlight'
  /** 需要保持明亮的区域边界。 */
  bounds: ScreenshotAnnotationRect
  /** 区域外遮罩透明度。 */
  opacity: number
}

/** 截图标注联合类型。
 * @author zhenghq
 */
export type ScreenshotAnnotation =
  | ScreenshotShapeAnnotation
  | ScreenshotArrowAnnotation
  | ScreenshotBrushAnnotation
  | ScreenshotTextAnnotation
  | ScreenshotMosaicAnnotation
  | ScreenshotHighlightAnnotation
  | ScreenshotBlurAnnotation
  | ScreenshotSpotlightAnnotation

/** 带标注图片导出动作：仅复制图片与保存到本地。
 * @author zhenghq
 */
export type ScreenshotAnnotatedExportAction = 'copy-image' | 'save-image'

/** 带标注图片导出请求负载：Renderer 已在本地合成 PNG，主进程只负责校验与写入。
 * @author zhenghq
 */
export interface ScreenshotAnnotatedExportRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 导出动作类型。 */
  action: ScreenshotAnnotatedExportAction
  /** Renderer 生成的请求 ID，用于隔离旧回调。 */
  requestId: string
  /** 导出对应的选区矩形（截图窗口内逻辑坐标）。 */
  bounds: OcrSelectionBounds
  /** 合成图片像素宽度。 */
  width: number
  /** 合成图片像素高度。 */
  height: number
  /** 合成后的 PNG 字节。 */
  png: Uint8Array
}

/** 原始分辨率原图导出请求：只携带会话与当前选区，不包含任何图片字节。 */
export interface ScreenshotExportImageRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** 用户当前调整后的选区矩形（截图窗口内逻辑坐标）。 */
  bounds: OcrSelectionBounds
}

/** 原始分辨率原图导出结果。 */
export interface ScreenshotExportImageResult {
  /** 原始分辨率选区 PNG 字节。 */
  png: Uint8Array
}

/** 创建贴图请求：接收 Renderer 已合成的带标注 PNG。 */
export interface ScreenshotPinCreateRequest {
  /** 所属截图会话序号。 */
  sessionId: number
  /** Renderer 生成的请求 ID。 */
  requestId: string
  /** 合成图片像素宽度。 */
  width: number
  /** 合成图片像素高度。 */
  height: number
  /** 截图选区逻辑宽度；用于在 Retina 等高 DPI 屏幕上保持原始显示大小。 */
  displayWidth: number
  /** 截图选区逻辑高度；用于在 Retina 等高 DPI 屏幕上保持原始显示大小。 */
  displayHeight: number
  /** 合成后的 PNG 字节。 */
  png: Uint8Array
}

/** 贴图创建结果：只回传状态与数量，不暴露窗口对象。 */
export interface ScreenshotPinCreateResult {
  /** 是否成功创建。 */
  ok: boolean
  /** 当前贴图数量。 */
  count: number
  /** 失败时的用户可读描述。 */
  error?: string
}

/** 贴图窗口初始化负载。 */
export interface ScreenshotPinInitPayload {
  /** 贴图实例标识。 */
  pinId: number
  /** 图片 data URL。 */
  dataUrl: string
  /** 初始窗口宽度（逻辑像素）。 */
  width: number
  /** 初始窗口高度（逻辑像素）。 */
  height: number
  /** 初始缩放倍率。 */
  scale: number
  /** 初始透明度。 */
  opacity: number
  /** 是否显示边框。 */
  bordered: boolean
}

/** 贴图拖动请求：Renderer 使用 screenX/screenY 发送全局屏幕坐标。 */
export interface ScreenshotPinDragRequest {
  /** 贴图实例标识。 */
  pinId: number
  /** 指针当前全局 x 坐标。 */
  screenX: number
  /** 指针当前全局 y 坐标。 */
  screenY: number
  /** 指针相对贴图窗口左上角的 x 偏移。 */
  pointerOffsetX?: number
  /** 指针相对贴图窗口左上角的 y 偏移。 */
  pointerOffsetY?: number
}

/** 贴图滚轮请求。 */
export interface ScreenshotPinWheelRequest {
  /** 贴图实例标识。 */
  pinId: number
  /** 垂直滚动量。 */
  deltaY: number
  /** 是否按住 Ctrl/Cmd，用于调整透明度。 */
  modifier: boolean
}

/** 贴图右键菜单请求。 */
export interface ScreenshotPinContextMenuRequest {
  /** 贴图实例标识。 */
  pinId: number
}
