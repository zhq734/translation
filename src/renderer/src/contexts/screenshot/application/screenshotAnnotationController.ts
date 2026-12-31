import type { OcrSelectionBounds, ScreenshotAnnotation, ScreenshotAnnotationPoint, ScreenshotAnnotationRect, ScreenshotAnnotationStyle, ScreenshotAnnotationTool, ScreenshotTextAnnotation } from '../../../../../shared/types'
import { snapshotAnnotations, normalizeAnnotationColor, normalizeStrokeWidth, normalizeFontSize, normalizeMosaicBrushSize, normalizeMosaicBlockSize, normalizeBlurRadius, normalizeFillOpacity, normalizeCornerRadius, normalizeMosaicIntensity } from '../domain/annotationModel'
import { toSelectionRelativePoint, isPointInsideSelection, clampPointToSelection } from '../domain/annotationGeometry'
import { createTextAnnotation, getTextAnnotationBounds, getAnnotationBounds } from '../domain/annotationFactory'
import { ScreenshotAnnotationControllerBase } from './annotationControllerBase'

/** 截图标注控制器，维护工具状态、绘制预览、文字编辑与历史。 */
export class ScreenshotAnnotationController extends ScreenshotAnnotationControllerBase {

  /**
   * 获取当前激活的标注工具。
   * @returns 当前工具；未激活时为 null。
   */
  get tool(): ScreenshotAnnotationTool | null {
    return this.activeTool
  }

  /**
   * 获取当前正式标注集合。
   * @returns 当前标注数组。
   */
  get annotations(): ScreenshotAnnotation[] {
    return this.store.annotations
  }

  /**
   * 获取当前应绘制到标注画布上的标注集合。
   * 正在编辑的文字由透明输入框负责显示，需从画布集合中排除以避免重影。
   * @returns 可用于显示层绘制的标注数组。
   * @author zhenghq
   */
  get visibleAnnotations(): ScreenshotAnnotation[] {
    if (this.textEditingIndex === null) return this.store.annotations
    return this.store.annotations.filter((_, index) => index !== this.textEditingIndex)
  }

  /**
   * 查找命中指定坐标的文字标注，按绘制顺序从上层向下层匹配。
   * @param point 选区内相对坐标。
   * @returns 命中的文字标注；未命中时返回 null。
   * @author zhenghq
   */
  findTextAt(point: ScreenshotAnnotationPoint): ScreenshotTextAnnotation | null {
    for (const annotation of [...this.store.annotations].reverse()) {
      if (annotation.type !== 'text') continue
      const bounds = getTextAnnotationBounds(annotation)
      if (point.x >= bounds.x && point.x <= bounds.x + bounds.width &&
          point.y >= bounds.y && point.y <= bounds.y + bounds.height) return annotation
    }
    return null
  }

  /**
   * 查找命中指定坐标的标注对象，按绘制顺序从上层向下层匹配。
   * @param point 选区内相对坐标。
   * @returns 命中的标注；未命中时返回 null。
   * @author zhenghq
   */
  findAnnotationAt(point: ScreenshotAnnotationPoint): ScreenshotAnnotation | null {
    for (let index = this.store.annotations.length - 1; index >= 0; index -= 1) {
      const annotation = this.store.annotations[index]!
      const bounds = getAnnotationBounds(annotation)
      if (
        point.x >= bounds.x - 2 &&
        point.x <= bounds.x + bounds.width + 2 &&
        point.y >= bounds.y - 2 &&
        point.y <= bounds.y + bounds.height + 2
      ) {
        return annotation
      }
    }
    return null
  }

  /**
   * 获取选中对象的包围盒。
   * @returns 选中对象边界；未选中时返回 null。
   * @author zhenghq
   */
  get selectedAnnotationBounds(): ScreenshotAnnotationRect | null {
    const annotation = this.selectedAnnotation
    return annotation ? getAnnotationBounds(annotation) : null
  }

  /**
   * 选中指定标注对象。
   * @param annotation 待选中的标注。
   * @returns 是否成功选中。
   * @author zhenghq
   */
  selectAnnotation(annotation: ScreenshotAnnotation): boolean {
    const index = this.store.annotations.indexOf(annotation)
    if (index < 0) return false
    if (this.selectedIndex !== index) this.commitStyleChange()
    this.selectedIndex = index
    this.syncStyleFromAnnotation(annotation)
    return true
  }

  /**
   * 删除当前选中的标注对象，并记录一次撤销历史。
   * @returns 是否删除了对象。
   * @author zhenghq
   */
  deleteSelectedAnnotation(): boolean {
    if (this.selectedIndex === null) return false
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    const previous = snapshotAnnotations(this.store.annotations)
    this.store.commitExternalChange(previous)
    this.store.annotations.splice(this.selectedIndex, 1)
    this.selectedIndex = null
    return true
  }

  /**
   * 获取当前样式状态。
   * @returns 当前样式。
   */
  get style(): ScreenshotAnnotationStyle {
    return this.currentStyle
  }

  /**
   * 获取文字编辑框当前位置。
   * @returns 文字编辑位置；未编辑时为 null。
   */
  get textEditorPoint(): ScreenshotAnnotationPoint | null {
    return this.textPoint
  }

  /**
   * 获取当前文字编辑框的初始内容。
   * @returns 正在编辑的文字；新建文字时返回空字符串。
   * @author zhenghq
   */
  get textEditorValue(): string {
    if (this.textEditingIndex === null) return ''
    const annotation = this.store.annotations[this.textEditingIndex]
    return annotation?.type === 'text' ? annotation.text : ''
  }

  /**
   * 获取当前是否可撤销。
   * @returns 是否可撤销。
   */
  get canUndo(): boolean {
    return this.store.canUndo
  }

  /**
   * 获取当前是否可重做。
   * @returns 是否可重做。
   */
  get canRedo(): boolean {
    return this.store.canRedo
  }

  /**
   * 更新当前选区，选区移动时标注保持相对坐标不变。
   * @param selection 当前选区。
   * @returns 无返回值。
   */
  setSelection(selection: OcrSelectionBounds | null): void {
    this.selection = selection ? { ...selection } : null
  }

  /**
   * 选择或取消标注工具；再次选择同一工具时取消标注模式。
   * @param tool 待激活工具。
   * @returns 无返回值。
   */
  setTool(tool: ScreenshotAnnotationTool | null): void {
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    this.cancelAnnotationInput()
    this.activeTool = this.activeTool === tool ? null : tool
  }

  /**
   * 重置当前截图会话的工具状态并清理标注数据。
   * @returns 无返回值。
   * @author zhenghq
   */
  resetForNewSession(): void {
    this.cancelAnnotationInput()
    this.activeTool = null
    this.resetForNewSelection(null)
  }

  /**
   * 退出当前标注工具，但保留已有标注与样式。
   * @returns 是否成功退出工具。
   * @author zhenghq
   */
  deactivateTool(): boolean {
    if (!this.activeTool) return false
    this.cancelAnnotationInput()
    this.activeTool = null
    return true
  }

  /**
   * 判断当前是否处于标注交互模式。
   * @returns 是否接管指针输入。
   */
  isAnnotating(): boolean {
    return this.activeTool !== null
  }

  /**
   * 判断当前是否存在正在进行的绘制草稿，即使起点和终点尚未形成有效预览。
   * @returns 是否正在绘制。
   * @author zhenghq
   */
  isDrawing(): boolean {
    return this.draft !== null
  }

  /**
   * 更新当前标注颜色。
   * @param value 待设置颜色。
   * @returns 无返回值。
   */
  setColor(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      color: normalizeAnnotationColor(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新当前线宽或画笔粗细。
   * @param value 待设置线宽。
   * @returns 无返回值。
   */
  setStrokeWidth(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      strokeWidth: normalizeStrokeWidth(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新当前文字字号。
   * @param value 待设置字号。
   * @returns 无返回值。
   */
  setFontSize(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      fontSize: normalizeFontSize(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新当前文字加粗状态。
   * @param value 是否加粗。
   * @returns 无返回值。
   */
  setBold(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      bold: Boolean(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新马赛克笔刷直径。
   * @param value 待设置笔刷直径。
   * @returns 无返回值。
   */
  setMosaicBrushSize(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      mosaicBrushSize: normalizeMosaicBrushSize(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新马赛克像素块边长。
   * @param value 待设置像素块边长。
   * @returns 无返回值。
   */
  setMosaicBlockSize(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      mosaicBlockSize: normalizeMosaicBlockSize(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新当前马赛克强度档位。
   * @param value weak / medium / strong 或数字强度值。
   * @returns 无返回值。
   * @author zhenghq
   */
  setMosaicIntensity(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      mosaicBlockSize: normalizeMosaicIntensity(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新高斯模糊半径。
   * @param value 待设置模糊半径。
   * @returns 无返回值。
   * @author zhenghq
   */
  setBlurRadius(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = {
      ...this.currentStyle,
      blurRadius: normalizeBlurRadius(value)
    }
    this.applyStyleToSelection()
  }

  /**
   * 更新矩形填充开关。
   * @param value 是否填充。
   * @returns 无返回值。
   * @author zhenghq
   */
  setFilled(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = { ...this.currentStyle, filled: Boolean(value) }
    this.applyStyleToSelection()
  }

  /**
   * 更新矩形填充透明度。
   * @param value 待设置的透明度。
   * @returns 无返回值。
   * @author zhenghq
   */
  setFillOpacity(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = { ...this.currentStyle, fillOpacity: normalizeFillOpacity(value) }
    this.applyStyleToSelection()
  }

  /**
   * 更新矩形圆角半径。
   * @param value 待设置的圆角半径。
   * @returns 无返回值。
   * @author zhenghq
   */
  setCornerRadius(value: unknown): void {
    this.beginStyleChange()
    this.currentStyle = { ...this.currentStyle, cornerRadius: normalizeCornerRadius(value) }
    this.applyStyleToSelection()
  }

  /**
   * 在第一次样式修改前记录选中对象快照，使连续调整只生成一次撤销记录。
   * @returns 无返回值。
   * @author zhenghq
   */
  private beginStyleChange(): void {
    if (this.selectedAnnotation && !this.styleChangeOriginal) {
      this.styleChangeOriginal = snapshotAnnotations(this.store.annotations)
    }
  }

  /**
   * 将当前样式应用到选中对象，矩形额外同步填充与圆角。
   * @returns 无返回值。
   * @author zhenghq
   */
  private applyStyleToSelection(): void {
    const annotation = this.selectedAnnotation
    if (!annotation) return
    if (annotation.type === 'text') {
      annotation.color = this.currentStyle.color
      annotation.fontSize = this.currentStyle.fontSize
      annotation.bold = this.currentStyle.bold
    } else if (annotation.type === 'rect') {
      annotation.color = this.currentStyle.color
      annotation.strokeWidth = this.currentStyle.strokeWidth
      annotation.filled = this.currentStyle.filled
      annotation.fillOpacity = this.currentStyle.fillOpacity
      annotation.cornerRadius = this.currentStyle.cornerRadius
    } else if (annotation.type === 'ellipse') {
      annotation.color = this.currentStyle.color
      annotation.strokeWidth = this.currentStyle.strokeWidth
    } else if (annotation.type === 'arrow' || annotation.type === 'brush') {
      annotation.color = this.currentStyle.color
      annotation.strokeWidth = this.currentStyle.strokeWidth
    } else if (annotation.type === 'mosaic') {
      annotation.brushSize = this.currentStyle.mosaicBrushSize
      annotation.blockSize = this.currentStyle.mosaicBlockSize
    } else if (annotation.type === 'blur') {
      annotation.radius = this.currentStyle.blurRadius
    } else if (annotation.type === 'highlight') {
      annotation.color = this.currentStyle.color
    }
  }

  /**
   * 开始一次图形、画笔、马赛克或区域效果绘制。
   * @param point 覆盖层坐标。
   * @returns 是否成功开始绘制。
   */
  beginStroke(point: ScreenshotAnnotationPoint): boolean {
    const tool = this.activeTool
    if (!this.selection || !tool || tool === 'text') return false
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    if (!isPointInsideSelection(point, this.selection)) return false
    const relative = toSelectionRelativePoint(point, this.selection)
    const clamped = clampPointToSelection(relative, this.selection)
    if (tool === 'brush' || tool === 'mosaic') {
      this.draft = { tool, points: [clamped] }
    } else {
      this.draft = { tool, start: clamped, current: clamped }
    }
    this.preview = this.buildPreview()
    return true
  }

  /**
   * 更新进行中的绘制预览。
   * @param point 当前覆盖层坐标。
   * @returns 无返回值。
   */
  updateStroke(point: ScreenshotAnnotationPoint): void {
    if (!this.selection || !this.draft) return
    const relative = toSelectionRelativePoint(point, this.selection)
    const clamped = clampPointToSelection(relative, this.selection)
    const draft = this.draft
    if ('points' in draft) {
      const last = draft.points[draft.points.length - 1]
      if (!last || Math.hypot(clamped.x - last.x, clamped.y - last.y) >= 0.5) {
        draft.points.push(clamped)
      }
    } else {
      draft.current = clamped
    }
    this.preview = this.buildPreview()
  }

  /**
   * 结束当前绘制并提交正式标注。
   * @returns 是否提交了标注。
   */
  endStroke(): boolean {
    const annotation = this.buildPreview()
    this.draft = null
    this.preview = null
    if (!annotation) return false
    this.store.add(annotation)
    return true
  }

  /**
   * 取消当前未完成的绘制预览。
   * @returns 是否存在被取的绘制。
   */
  cancelStroke(): boolean {
    if (!this.draft && !this.preview) return false
    this.draft = null
    this.preview = null
    return true
  }

  /**
   * 在指定位置开始文字标注编辑。
   * @param point 覆盖层坐标。
   * @returns 是否成功进入文字编辑。
   */
  beginText(point: ScreenshotAnnotationPoint): boolean {
    if (!this.selection || this.activeTool !== 'text') return false
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    if (!isPointInsideSelection(point, this.selection)) return false
    const relative = toSelectionRelativePoint(point, this.selection)
    this.textPoint = clampPointToSelection(relative, this.selection)
    this.textEditingIndex = null
    return true
  }

  /**
   * 开始编辑已有文字标注。
   * @param annotation 待编辑的文字标注。
   * @returns 是否成功进入编辑状态。
   * @author zhenghq
   */
  beginTextEdit(annotation: ScreenshotTextAnnotation): boolean {
    if (!this.selection || this.activeTool !== 'text') return false
    const index = this.store.annotations.indexOf(annotation)
    if (index < 0) return false
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    this.textPoint = { ...annotation.position }
    this.textEditingIndex = index
    return true
  }

  /**
   * 提交文字标注。
   * @param value 用户输入文本。
   * @returns 是否提交了标注。
   */
  commitText(value: string): boolean {
    if (!this.textPoint) return false
    const annotation = createTextAnnotation(this.textPoint, value, this.currentStyle)
    if (!annotation) {
      this.textPoint = null
      this.textEditingIndex = null
      return false
    }
    if (this.textEditingIndex === null) {
      this.store.add(annotation)
    } else {
      const existing = this.store.annotations[this.textEditingIndex]
      if (existing?.type === 'text') {
        this.store.replace(this.textEditingIndex, { ...existing, text: annotation.text })
      }
    }
    this.textPoint = null
    this.textEditingIndex = null
    return true
  }

  /**
   * 开始拖动已有文字标注。
   * @param annotation 待拖动的文字标注。
   * @returns 是否成功开始拖动。
   * @author zhenghq
   */
  beginTextMove(annotation: ScreenshotTextAnnotation): boolean {
    const index = this.store.annotations.indexOf(annotation)
    if (index < 0) return false
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    this.textMoveIndex = index
    this.textMoveOriginal = this.store.annotations.map((item) => item.type === 'text'
      ? { ...item, position: { ...item.position } }
      : item)
    return true
  }

  /**
   * 更新正在拖动的文字标注位置。
   * @param point 覆盖层中的目标坐标。
   * @returns 无返回值。
   * @author zhenghq
   */
  updateTextPosition(point: ScreenshotAnnotationPoint): void {
    if (!this.selection || this.textMoveIndex === null) return
    const annotation = this.store.annotations[this.textMoveIndex]
    if (!annotation || annotation.type !== 'text') return
    const relative = toSelectionRelativePoint(point, this.selection)
    annotation.position = clampPointToSelection(relative, this.selection)
  }

  /**
   * 结束文字拖动并记录一次撤销历史。
   * @returns 是否发生了位置变化。
   * @author zhenghq
   */
  endTextMove(): boolean {
    if (this.textMoveIndex === null || !this.textMoveOriginal) return false
    const index = this.textMoveIndex
    const current = this.store.annotations[index]
    const original = this.textMoveOriginal[index]
    const changed = Boolean(current && original && current.type === 'text' && original.type === 'text' &&
      (current.position.x !== original.position.x || current.position.y !== original.position.y))
    if (changed) this.store.commitExternalChange(this.textMoveOriginal)
    this.textMoveIndex = null
    this.textMoveOriginal = null
    return changed
  }

  /**
   * 取消当前文字标注编辑。
   * @returns 是否存在被取消的文字编辑。
   */
  cancelText(): boolean {
    if (!this.textPoint) return false
    this.textPoint = null
    this.textEditingIndex = null
    return true
  }

  /**
   * 取消所有未完成的标注输入，包括绘制预览与文字编辑。
   * @returns 是否存在被取消的输入。
   */
  cancelAnnotationInput(): boolean {
    const canceled = this.cancelStroke() || this.cancelText()
    return canceled
  }

  /**
   * 撤销最近一次标注变更。
   * @returns 是否执行了撤销。
   */
  undo(): boolean {
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    const changed = this.store.undo()
    this.syncSelectionAfterHistoryChange()
    return changed
  }

  /**
   * 重做最近一次被撤销的标注变更。
   * @returns 是否执行了重做。
   */
  redo(): boolean {
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    const changed = this.store.redo()
    this.syncSelectionAfterHistoryChange()
    return changed
  }

  /**
   * 清空全部标注，支持撤销恢复。
   * @returns 是否实际清空了标注。
   */
  clearAnnotations(): boolean {
    this.commitStyleChange()
    this.commitNudge()
    this.endAnnotationTransform()
    this.clearSelection()
    return this.store.clear()
  }
}
