import type {
  OcrSelectionBounds,
  ScreenshotAnnotation
} from '../../../../../shared/types'
import type { ScreenshotWindowSelectionState } from '../../../../../shared/contexts/screenshot/domain/screenshotWindowSelection'
import { ScreenshotAnnotationController } from '../../../screenshotAnnotation'
import type { DragState } from '../domain/selectionModel'

/**
 * 截图选区页面的跨模块可变状态集合。
 * @author zhenghq
 */
export interface SelectionState {
  /** 是否处于 OCR 截图框选模式。 */
  ocrMode: boolean
  /** 当前选区拖动状态。 */
  dragState: DragState | null
  /** 当前选区矩形。 */
  currentRect: OcrSelectionBounds | null
  /** 当前窗口聚光灯选区状态。 */
  windowSelectionState: ScreenshotWindowSelectionState | null
  /** 当前快捷 OCR 会话是否应在首次有效框选松开后自动识别并翻译。 */
  quickOcrAutoTranslate: boolean
  /** 快捷 OCR 已完成有效框选但仍在等待快照就绪的自动提交标记。 */
  pendingQuickOcrSubmit: boolean
  // 当前 OCR 框选会话序号：与主进程 begin/snapshot 负载一致，用于丢弃跨会话残留事件。
  currentOcrSessionId: number
  /** 当前背景图加载令牌，防止被替换的图片回调污染新会话。 */
  ocrSnapshotLoadToken: number
  /** 当前截图完成动画定时器及其所属会话。 */
  screenshotAutoCloseTimer: number | null
  /** 当前图片动作的局部处理中状态，避免导出期间的普通提示覆盖即时反馈。 */
  screenshotActionPending: 'copy-image' | 'save-image' | 'pin-image' | null
  // 截图“文字识别”进行中标记：防止同一识别请求重复提交。
  screenshotRecognizePending: boolean
  // 当前截图动作请求 ID：仅响应当前请求的结果事件，丢弃旧回调。
  pendingScreenshotRequestId: string | null
  // 截图动作请求自增序号，用于生成唯一请求 ID。
  screenshotRequestSeq: number
  // OCR 侧栏状态：pending 处理中 / ready 展示文本（成功或失败描述）。
  ocrPanelState: 'hidden' | 'pending' | 'ready'
  // OCR 侧栏状态对应的语义信息，供界面语言切换后重新生成本地化描述。
  ocrPanelStatusMode: 'recognizing' | 'complete' | 'completeWithEngine' | 'empty' | 'failed' | null
  /** OCR 侧栏状态对应的识别引擎名称。 */
  ocrPanelStatusEngine: string
  /** 当前截图资源状态：只有完成解码后才允许合成带标注图片。 */
  ocrSnapshotState: 'loading' | 'ready' | 'error'
  /**
   * 主进程是否已持有当前会话的屏幕快照。
   * 快捷 OCR 只需主进程内存中的原图即可裁剪识别，不必等待 Renderer 完成整屏预览解码。
   */
  ocrSnapshotAvailable: boolean
  /** 原始快照对应的逻辑区域；与主进程导出裁剪使用同一个比例来源。 */
  ocrSnapshotBounds: Pick<OcrSelectionBounds, 'width' | 'height'> | null
  // OCR 侧栏用户手动调整的尺寸；为 null 时按默认自适应尺寸布局。
  ocrPanelUserSize: { width: number; height: number } | null
  /** OCR 侧栏是否已固定。 */
  ocrPanelPinned: boolean
  /** OCR 侧栏是否正在展示译文。 */
  ocrPanelShowingTranslation: boolean
  /** OCR 侧栏译文是否仍在加载。 */
  ocrPanelTranslationPending: boolean
  /** OCR 面板内容版本，用于隔离重选、关闭或新会话后的旧翻译回调。@author zhenghq */
  ocrPanelTranslationVersion: number
  /** OCR 侧栏拖动状态。 */
  ocrPanelDragState: { start: { x: number; y: number }; initial: { x: number; y: number } } | null
  // OCR 侧栏尺寸拖拽状态：记录起点与初始尺寸。
  ocrPanelResizeState: {
    start: { x: number; y: number }
    initial: { width: number; height: number }
  } | null
  /** 工具栏手动拖动位置及当前拖动状态。 */
  ocrToolbarUserPosition: boolean
  /** 工具栏拖动状态。 */
  ocrToolbarDragState: { start: { x: number; y: number }; initial: { x: number; y: number } } | null
  /** 工具栏内容尺寸观察器：样式控件显隐或换行后重新校正浮动位置。 */
  ocrToolbarResizeObserver: ResizeObserver | null
  /** 当前标注指针捕获目标。 */
  annotationPointerTarget: HTMLElement | null
  /** 当前文字标注拖动状态。 */
  textMoveState: { annotation: ScreenshotAnnotation } | null
  /** 当前标注对象是否正在通过控制柄或对象内部拖动。 */
  annotationTransformActive: boolean
  /** 当前选区原图采样器，用于预览与导出共享马赛克颜色。 */
  snapshotSampler: ((x: number, y: number, size?: number) => string) | null
}

/** 截图选区页面的共享状态实例。 */
export const selectionState: SelectionState = {
  ocrMode: false,
  dragState: null,
  currentRect: null,
  windowSelectionState: null,
  quickOcrAutoTranslate: false,
  pendingQuickOcrSubmit: false,
  currentOcrSessionId: 0,
  ocrSnapshotLoadToken: 0,
  screenshotAutoCloseTimer: null,
  screenshotActionPending: null,
  screenshotRecognizePending: false,
  pendingScreenshotRequestId: null,
  screenshotRequestSeq: 0,
  ocrPanelState: 'hidden',
  ocrPanelStatusMode: null,
  ocrPanelStatusEngine: '',
  ocrSnapshotState: 'loading',
  ocrSnapshotAvailable: false,
  ocrSnapshotBounds: null,
  ocrPanelUserSize: null,
  ocrPanelPinned: false,
  ocrPanelShowingTranslation: false,
  ocrPanelTranslationPending: false,
  ocrPanelTranslationVersion: 0,
  ocrPanelDragState: null,
  ocrPanelResizeState: null,
  ocrToolbarUserPosition: false,
  ocrToolbarDragState: null,
  ocrToolbarResizeObserver: null,
  annotationPointerTarget: null,
  textMoveState: null,
  annotationTransformActive: false,
  snapshotSampler: null
}

/** 截图标注控制器：管理工具、绘制草稿、样式与历史。 */
export const annotationController = new ScreenshotAnnotationController()
