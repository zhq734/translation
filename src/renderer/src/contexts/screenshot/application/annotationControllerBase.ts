import type { OcrSelectionBounds, ScreenshotAnnotation, ScreenshotAnnotationPoint, ScreenshotAnnotationRect, ScreenshotAnnotationStyle, ScreenshotAnnotationTool } from '../../../../../shared/types'
import { DEFAULT_SCREENSHOT_ANNOTATION_STYLE, snapshotAnnotations, areAnnotationsEqual } from '../domain/annotationModel'
import { createShapeAnnotation, createArrowAnnotation, createBrushAnnotation, getAnnotationBounds, createMosaicAnnotation, createHighlightAnnotation, createBlurAnnotation, createSpotlightAnnotation } from '../domain/annotationFactory'
import { ScreenshotAnnotationStore } from '../domain/annotationStore'

/** 进行中的笔迹状态。 */
export type StrokeDraft =
  | {
      tool: 'rect' | 'ellipse' | 'arrow' | 'highlight' | 'blur' | 'spotlight'
      start: ScreenshotAnnotationPoint
      current: ScreenshotAnnotationPoint
    }
  | {
      tool: 'brush' | 'mosaic'
      points: ScreenshotAnnotationPoint[]
    }

/** 标注对象八向缩放控制柄。 */
export type ScreenshotAnnotationResizeHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w'

/** 标注对象变换模式。 */
export type AnnotationTransformMode = 'move' | ScreenshotAnnotationResizeHandle

/** 截图标注控制器基类，承载共享状态、选择与历史变换逻辑。 @author zhenghq */
export class ScreenshotAnnotationControllerBase {
  protected readonly store = new ScreenshotAnnotationStore()
  protected selection: OcrSelectionBounds | null = null
  protected activeTool: ScreenshotAnnotationTool | null = null
  protected draft: StrokeDraft | null = null
  protected textPoint: ScreenshotAnnotationPoint | null = null
  protected textEditingIndex: number | null = null
  protected textMoveIndex: number | null = null
  protected textMoveOriginal: ScreenshotAnnotation[] | null = null
  protected selectedIndex: number | null = null
  protected transformMode: AnnotationTransformMode | null = null
  protected transformStartPoint: ScreenshotAnnotationPoint | null = null
  protected transformStartBounds: ScreenshotAnnotationRect | null = null
  protected transformOriginal: ScreenshotAnnotation[] | null = null
  protected transformChanged = false
  protected styleChangeOriginal: ScreenshotAnnotation[] | null = null
  protected nudgeOriginal: ScreenshotAnnotation[] | null = null
  protected currentStyle: ScreenshotAnnotationStyle = { ...DEFAULT_SCREENSHOT_ANNOTATION_STYLE }
  preview: ScreenshotAnnotation | null = null

  /**
   * 获取当前选中的标注对象。
   * @returns 选中的标注；未选中时返回 null。
   * @author zhenghq
   */
  get selectedAnnotation(): ScreenshotAnnotation | null {
    if (this.selectedIndex === null) return null
    return this.store.annotations[this.selectedIndex] ?? null
  }

  /**
   * 清除当前标注对象选择。
   * @returns 无返回值。
   * @author zhenghq
   */
  clearSelection(): void {
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    this.selectedIndex = null
    this.transformMode = null
    this.transformStartPoint = null
    this.transformStartBounds = null
    this.transformOriginal = null
    this.transformChanged = false
  }

  /**
   * 提交本轮连续样式修改，并清空临时快照。
   * @returns 是否有样式变更被提交。
   * @author zhenghq
   */
  commitStyleChange(): boolean {
    const previous = this.styleChangeOriginal
    this.styleChangeOriginal = null
    if (!previous) return false
    this.store.commitExternalChange(previous)
    return true
  }

  /**
   * 开始移动或缩放当前选中对象。
   * @param mode 变换模式，move 表示拖动，其它值表示对应的控制柄。
   * @returns 是否成功开始变换。
   * @author zhenghq
   */
  beginAnnotationTransform(mode: AnnotationTransformMode): boolean {
    const annotation = this.selectedAnnotation
    if (!annotation) return false
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    this.transformMode = mode
    this.transformStartBounds = getAnnotationBounds(annotation)
    this.transformStartPoint = null
    this.transformOriginal = snapshotAnnotations(this.store.annotations)
    this.transformChanged = false
    return true
  }

  /**
   * 更新当前对象变换，坐标以选区相对坐标传入。
   * @param point 当前指针位置。
   * @param shiftKey 是否保持宽高比。
   * @returns 无返回值。
   * @author zhenghq
   */
  updateAnnotationTransform(point: ScreenshotAnnotationPoint, shiftKey = false): void {
    const annotation = this.selectedAnnotation
    const startBounds = this.transformStartBounds
    const mode = this.transformMode
    if (!annotation || !startBounds || !mode || !this.selection) return
    // 对象变换接口接收选区相对坐标，调用方负责把 PointerEvent 的覆盖层坐标换算后再传入。
    const relative = point
    if (!this.transformStartPoint) this.transformStartPoint = relative
    const deltaX = relative.x - this.transformStartPoint.x
    const deltaY = relative.y - this.transformStartPoint.y
    if (mode === 'move') {
      this.moveAnnotationToStart(annotation, deltaX, deltaY)
    } else {
      this.resizeAnnotation(annotation, startBounds, mode, relative, shiftKey)
    }
    const original = this.transformOriginal?.[this.selectedIndex ?? -1]
    if (original && !areAnnotationsEqual(annotation, original)) this.transformChanged = true
  }

  /**
   * 在撤销或重做替换标注数组后校正选择索引，避免选中悬空或错误对象。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected syncSelectionAfterHistoryChange(): void {
    if (this.selectedIndex === null) return
    if (!this.store.annotations[this.selectedIndex]) {
      this.selectedIndex = null
      this.transformMode = null
      this.transformStartPoint = null
      this.transformStartBounds = null
      this.transformOriginal = null
      this.transformChanged = false
      return
    }
    this.syncStyleFromAnnotation(this.store.annotations[this.selectedIndex]!)
  }

  /**
   * 将选中对象的当前样式同步到样式状态，保证后续控件调整从对象真实值继续。
   * @param annotation 当前选中的标注对象。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected syncStyleFromAnnotation(annotation: ScreenshotAnnotation): void {
    if (annotation.type === 'text') {
      this.currentStyle = {
        ...this.currentStyle,
        color: annotation.color,
        fontSize: annotation.fontSize,
        bold: annotation.bold
      }
      return
    }
    if (annotation.type === 'rect') {
      this.currentStyle = {
        ...this.currentStyle,
        color: annotation.color,
        strokeWidth: annotation.strokeWidth,
        filled: annotation.filled,
        fillOpacity: annotation.fillOpacity,
        cornerRadius: annotation.cornerRadius
      }
      return
    }
    if (annotation.type === 'ellipse' || annotation.type === 'arrow' || annotation.type === 'brush') {
      this.currentStyle = {
        ...this.currentStyle,
        color: annotation.color,
        strokeWidth: annotation.strokeWidth
      }
      return
    }
    if (annotation.type === 'mosaic') {
      this.currentStyle = {
        ...this.currentStyle,
        mosaicBrushSize: annotation.brushSize,
        mosaicBlockSize: annotation.blockSize
      }
      return
    }
    if (annotation.type === 'blur') {
      this.currentStyle = { ...this.currentStyle, blurRadius: annotation.radius }
      return
    }
    if (annotation.type === 'highlight') {
      this.currentStyle = { ...this.currentStyle, color: annotation.color }
    }
  }

  /**
   * 结束对象变换，仅在位置或尺寸变化时提交一次撤销历史。
   * @returns 是否发生了有效变换。
   * @author zhenghq
   */
  endAnnotationTransform(): boolean {
    const changed = this.transformChanged && this.transformOriginal !== null
    if (changed) this.store.commitExternalChange(this.transformOriginal!)
    this.transformMode = null
    this.transformStartPoint = null
    this.transformStartBounds = null
    this.transformOriginal = null
    this.transformChanged = false
    return changed
  }

  /**
   * 按像素微调选中对象；连续方向键操作合并为一次撤销记录。
   * @param deltaX 水平位移。
   * @param deltaY 垂直位移。
   * @param accelerated 是否使用加速步长。
   * @returns 是否实际移动了对象。
   * @author zhenghq
   */
  nudgeSelectedAnnotation(deltaX: number, deltaY: number, accelerated = false): boolean {
    const annotation = this.selectedAnnotation
    if (!annotation || !this.selection) return false
    this.commitStyleChange()
    if (!this.nudgeOriginal) this.nudgeOriginal = snapshotAnnotations(this.store.annotations)
    const step = accelerated ? 5 : 1
    this.translateAnnotation(annotation, Math.sign(deltaX) * step, Math.sign(deltaY) * step)
    return true
  }

  /**
   * 提交方向键微调产生的历史记录。
   * @returns 是否提交了微调历史。
   * @author zhenghq
   */
  commitNudge(): boolean {
    if (!this.nudgeOriginal) return false
    this.store.commitExternalChange(this.nudgeOriginal)
    this.nudgeOriginal = null
    return true
  }

  /**
   * 为重新框选重置标注状态。
   * @param selection 新选区。
   * @returns 无返回值。
   */
  resetForNewSelection(selection: OcrSelectionBounds | null): void {
    this.selection = selection ? { ...selection } : null
    this.draft = null
    this.preview = null
    this.textPoint = null
    this.textEditingIndex = null
    this.textMoveIndex = null
    this.textMoveOriginal = null
    this.clearSelection()
    this.styleChangeOriginal = null
    this.nudgeOriginal = null
    this.store.reset()
  }

  /**
   * 构建当前绘制草稿对应的预览标注。
   * @returns 预览标注；草稿为空或无效时返回 null。
   */
  protected buildPreview(): ScreenshotAnnotation | null {
    if (!this.draft) return null
    const draft = this.draft
    if (draft.tool === 'rect' || draft.tool === 'ellipse') {
      return createShapeAnnotation(draft.tool, draft.start, draft.current, this.currentStyle)
    }
    if (draft.tool === 'arrow') {
      return createArrowAnnotation(draft.start, draft.current, this.currentStyle)
    }
    if (draft.tool === 'brush') {
      return createBrushAnnotation(draft.points, this.currentStyle)
    }
    if (draft.tool === 'mosaic') {
      return createMosaicAnnotation(draft.points, this.currentStyle)
    }
    if (draft.tool === 'highlight') {
      return createHighlightAnnotation(draft.start, draft.current, this.currentStyle)
    }
    if (draft.tool === 'blur') {
      return createBlurAnnotation(draft.start, draft.current, this.currentStyle)
    }
    if (draft.tool === 'spotlight') {
      return createSpotlightAnnotation(draft.start, draft.current, this.currentStyle)
    }
    return null
  }

  /**
   * 将标注整体平移并限制在选区内部。
   * @param annotation 待移动的标注。
   * @param deltaX 水平位移。
   * @param deltaY 垂直位移。
   * @returns 无返回值。
   * @author zhenghq
   */
  private translateAnnotation(
    annotation: ScreenshotAnnotation,
    deltaX: number,
    deltaY: number
  ): void {
    if (!this.selection) return
    const bounds = getAnnotationBounds(annotation)
    const x = Math.min(
      Math.max(0, bounds.x + deltaX),
      Math.max(0, this.selection.width - bounds.width)
    )
    const y = Math.min(
      Math.max(0, bounds.y + deltaY),
      Math.max(0, this.selection.height - bounds.height)
    )
    const dx = x - bounds.x
    const dy = y - bounds.y
    if (annotation.type === 'text') {
      annotation.position.x += dx
      annotation.position.y += dy
    } else if (annotation.type === 'arrow') {
      annotation.start.x += dx
      annotation.start.y += dy
      annotation.end.x += dx
      annotation.end.y += dy
    } else if (annotation.type === 'brush' || annotation.type === 'mosaic') {
      for (const point of annotation.points) {
        point.x += dx
        point.y += dy
      }
    } else {
      annotation.bounds.x += dx
      annotation.bounds.y += dy
    }
  }

  /**
   * 基于变换起点平移标注，避免连续指针事件重复叠加位移。
   * @param annotation 待移动的标注。
   * @param deltaX 相对变换起点的水平位移。
   * @param deltaY 相对变换起点的垂直位移。
   * @returns 无返回值。
   * @author zhenghq
   */
  private moveAnnotationToStart(
    annotation: ScreenshotAnnotation,
    deltaX: number,
    deltaY: number
  ): void {
    const start = this.transformOriginal?.[this.selectedIndex ?? -1]
    if (!start || !this.selection) return
    const currentBounds = getAnnotationBounds(annotation)
    const startBounds = getAnnotationBounds(start)
    const x = Math.min(
      Math.max(0, startBounds.x + deltaX),
      Math.max(0, this.selection.width - startBounds.width)
    )
    const y = Math.min(
      Math.max(0, startBounds.y + deltaY),
      Math.max(0, this.selection.height - startBounds.height)
    )
    const dx = x - currentBounds.x
    const dy = y - currentBounds.y
    if (annotation.type === 'text') {
      annotation.position.x += dx
      annotation.position.y += dy
    } else if (annotation.type === 'arrow') {
      annotation.start.x += dx
      annotation.start.y += dy
      annotation.end.x += dx
      annotation.end.y += dy
    } else if (annotation.type === 'brush' || annotation.type === 'mosaic') {
      for (const point of annotation.points) {
        point.x += dx
        point.y += dy
      }
    } else {
      annotation.bounds.x += dx
      annotation.bounds.y += dy
    }
  }

  /**
   * 根据控制柄调整标注尺寸，支持 Shift 等比缩放。
   * @param annotation 待缩放的标注。
   * @param start 变换开始时的边界。
   * @param handle 拖动的控制柄。
   * @param point 当前相对坐标。
   * @param shiftKey 是否保持宽高比。
   * @returns 无返回值。
   * @author zhenghq
   */
  private resizeAnnotation(
    annotation: ScreenshotAnnotation,
    start: ScreenshotAnnotationRect,
    handle: ScreenshotAnnotationResizeHandle,
    point: ScreenshotAnnotationPoint,
    shiftKey: boolean
  ): void {
    if (!this.selection) return
    let left = start.x
    let top = start.y
    let right = start.x + start.width
    let bottom = start.y + start.height
    if (handle.includes('w')) left = Math.min(right - 8, Math.max(0, point.x))
    if (handle.includes('e')) right = Math.max(left + 8, Math.min(this.selection.width, point.x))
    if (handle.includes('n')) top = Math.min(bottom - 8, Math.max(0, point.y))
    if (handle.includes('s')) bottom = Math.max(top + 8, Math.min(this.selection.height, point.y))

    let width = right - left
    let height = bottom - top
    if (shiftKey) {
      const ratio = start.width / Math.max(1, start.height)
      if (width / height > ratio) width = height * ratio
      else height = width / ratio
      if (handle.includes('w')) left = right - width
      if (handle.includes('n')) top = bottom - height
    }
    const next = { x: left, y: top, width, height }
    this.applyBoundsToAnnotation(annotation, start, next)
  }

  /**
   * 将新的包围盒映射回具体标注类型。
   * @param annotation 待修改的标注。
   * @param previous 变换前边界。
   * @param next 变换后边界。
   * @returns 无返回值。
   * @author zhenghq
   */
  private applyBoundsToAnnotation(
    annotation: ScreenshotAnnotation,
    previous: ScreenshotAnnotationRect,
    next: ScreenshotAnnotationRect
  ): void {
    if (annotation.type === 'text') {
      annotation.position = { x: next.x, y: next.y }
      const scale = next.height / Math.max(1, previous.height)
      annotation.fontSize = Math.max(12, Math.min(48, annotation.fontSize * scale))
      return
    }
    if (annotation.type === 'arrow') {
      const scaleX = next.width / Math.max(1, previous.width)
      const scaleY = next.height / Math.max(1, previous.height)
      annotation.start = {
        x: next.x + (annotation.start.x - previous.x) * scaleX,
        y: next.y + (annotation.start.y - previous.y) * scaleY
      }
      annotation.end = {
        x: next.x + (annotation.end.x - previous.x) * scaleX,
        y: next.y + (annotation.end.y - previous.y) * scaleY
      }
      return
    }
    if (annotation.type === 'brush' || annotation.type === 'mosaic') {
      const scaleX = next.width / Math.max(1, previous.width)
      const scaleY = next.height / Math.max(1, previous.height)
      for (const point of annotation.points) {
        point.x = next.x + (point.x - previous.x) * scaleX
        point.y = next.y + (point.y - previous.y) * scaleY
      }
      return
    }
    annotation.bounds = next
  }
}
