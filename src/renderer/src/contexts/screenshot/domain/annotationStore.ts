import type { ScreenshotAnnotation } from '../../../../../shared/types'
import { SCREENSHOT_ANNOTATION_LIMITS, snapshotAnnotations } from './annotationModel'

/**
 * 标注历史存储，负责正式标注集合、撤销与重做。
 * @author zhenghq
 */
export class ScreenshotAnnotationStore {
  private undoStack: ScreenshotAnnotation[][] = []
  private redoStack: ScreenshotAnnotation[][] = []
  private items: ScreenshotAnnotation[] = []

  /**
   * 获取当前正式标注集合。
   * @returns 当前标注数组。
   */
  get annotations(): ScreenshotAnnotation[] {
    return this.items
  }

  /**
   * 获取当前是否可撤销。
   * @returns 是否可撤销。
   */
  get canUndo(): boolean {
    return this.undoStack.length > 0
  }

  /**
   * 获取当前是否可重做。
   * @returns 是否可重做。
   */
  get canRedo(): boolean {
    return this.redoStack.length > 0
  }

  /**
   * 判断当前是否没有任何标注。
   * @returns 是否为空。
   */
  isEmpty(): boolean {
    return this.items.length === 0
  }

  /**
   * 添加一条标注并清空重做栈。
   * @param annotation 待添加的标注。
   * @returns 无返回值。
   */
  add(annotation: ScreenshotAnnotation): void {
    if (this.items.length >= SCREENSHOT_ANNOTATION_LIMITS.maxAnnotations) return
    this.undoStack.push(this.snapshot())
    this.items = [...this.items, annotation]
    this.redoStack = []
  }

  /**
   * 替换指定标注并记录撤销历史。
   * @param index 标注索引。
   * @param annotation 新标注。
   * @returns 是否替换成功。
   * @author zhenghq
   */
  replace(index: number, annotation: ScreenshotAnnotation): boolean {
    if (index < 0 || index >= this.items.length) return false
    this.undoStack.push(this.snapshot())
    this.items = this.items.map((item, itemIndex) => itemIndex === index ? annotation : item)
    this.redoStack = []
    return true
  }

  /**
   * 记录外部已经完成的标注变更，供拖动等连续交互建立单次撤销记录。
   * @param previous 变更前的标注快照。
   * @returns 无返回值。
   * @author zhenghq
   */
  commitExternalChange(previous: ScreenshotAnnotation[]): void {
    this.undoStack.push(previous)
    this.redoStack = []
  }

  /**
   * 撤销最近一次标注变更。
   * @returns 是否执行了撤销。
   */
  undo(): boolean {
    const previous = this.undoStack.pop()
    if (!previous) return false
    this.redoStack.push(this.snapshot())
    this.items = previous
    return true
  }

  /**
   * 重做最近一次被撤销的标注变更。
   * @returns 是否执行了重做。
   */
  redo(): boolean {
    const next = this.redoStack.pop()
    if (!next) return false
    this.undoStack.push(this.snapshot())
    this.items = next
    return true
  }

  /**
   * 清空全部标注，支持通过撤销恢复。
   * @returns 是否实际清空了标注。
   */
  clear(): boolean {
    if (this.items.length === 0) return false
    this.undoStack.push(this.snapshot())
    this.items = []
    this.redoStack = []
    return true
  }

  /**
   * 重置标注存储，用于新截图会话或重新框选。
   * @returns 无返回值。
   */
  reset(): void {
    this.items = []
    this.undoStack = []
    this.redoStack = []
  }

  /**
   * 创建当前标注集合的快照，避免历史记录被后续数组修改污染。
   * @returns 标注数组快照。
   */
  private snapshot(): ScreenshotAnnotation[] {
    return snapshotAnnotations(this.items)
  }
}
