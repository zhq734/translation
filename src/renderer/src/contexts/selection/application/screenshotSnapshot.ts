/**
 * 截图快照采样与带标注导出负载构建。
 * @author zhenghq
 */
import type { OcrSelectionBounds, OcrSelectionSnapshotPayload, ScreenshotAnnotatedExportRequest, ScreenshotAnnotationRect, ScreenshotOcrActionRequest } from '../../../../../shared/types'
import { SCREENSHOT_ANNOTATION_LIMITS, computeAnnotationPreviewSize, computeExportCanvasSize, computeExportScale, drawAnnotations } from '../../../screenshotAnnotation'
import { MIN_SELECTION_SIZE, SNAPSHOT_SAMPLER_MAX_SIDE } from '../domain/selectionModel'
import { ocrAnnotationCanvas, ocrSnapshot } from '../infrastructure/selectionDom'
import { getOverlaySize, hasOcrSnapshotImage } from './selectionGeometry'
import { annotationController, selectionState } from './selectionState'

/**
 * 生成截图动作请求负载，绑定当前选区矩形与唯一请求 ID。
 * @param action 动作类型。
 * @returns 请求负载；当前选区无效时返回 null。
 * @author zhenghq
 */
export function buildScreenshotActionRequest(
  action: ScreenshotOcrActionRequest['action']
): ScreenshotOcrActionRequest | null {
  if (!selectionState.ocrMode || !selectionState.currentRect) return null
  if (selectionState.currentRect.width < MIN_SELECTION_SIZE || selectionState.currentRect.height < MIN_SELECTION_SIZE) return null
  selectionState.screenshotRequestSeq += 1
  return {
    action,
    sessionId: selectionState.currentOcrSessionId,
    requestId: `screenshot-${Date.now()}-${selectionState.screenshotRequestSeq}`,
    bounds: { ...selectionState.currentRect }
  }
}

/**
 * 解码主进程 IPC 传来的 PNG，调用方绘制完成后应关闭位图。
 * @param png 结构化克隆产生的 Uint8Array。
 * @returns 解码后的位图，解码失败时拒绝。
 * @author zhenghq
 */
export function decodeScreenshotPng(png: Uint8Array): Promise<ImageBitmap> {
  // IPC 传输的是 ArrayBuffer 上的视图，不需要另切一份字节数组。
  return createImageBitmap(new Blob([png as Uint8Array<ArrayBuffer>], { type: 'image/png' }))
}

/**
 * 从源画布复制指定区域，应用高斯模糊后绘回目标画布。
 * @param target 目标画布上下文。
 * @param source 原始底图画布。
 * @param bounds 待模糊区域（目标画布逻辑坐标）。
 * @param radius 高斯模糊半径（逻辑像素）。
 * @param scaleX 源图到目标画布的水平缩放比例。
 * @param scaleY 源图到目标画布的垂直缩放比例。
 * @param offsetX 源图中选区左上角的水平像素偏移。
 * @param offsetY 源图中选区左上角的垂直像素偏移。
 * @returns 无返回值。
 * @author zhenghq
 */
export function drawBlurredSourceRegion(
  target: CanvasRenderingContext2D,
  source: CanvasImageSource,
  bounds: ScreenshotAnnotationRect,
  radius: number,
  scaleX: number,
  scaleY: number,
  offsetX = 0,
  offsetY = 0
): void {
  if (!bounds || bounds.width <= 0 || bounds.height <= 0) return
  const sourceX = offsetX + bounds.x * scaleX
  const sourceY = offsetY + bounds.y * scaleY
  const sourceWidth = bounds.width * scaleX
  const sourceHeight = bounds.height * scaleY
  if (sourceWidth <= 0 || sourceHeight <= 0) return
  const patch = document.createElement('canvas')
  patch.width = Math.max(1, Math.ceil(sourceWidth))
  patch.height = Math.max(1, Math.ceil(sourceHeight))
  try {
    const patchContext = patch.getContext('2d')
    if (!patchContext) return
    patchContext.filter = `blur(${Math.max(0, radius) * Math.max(scaleX, scaleY)}px)`
    patchContext.drawImage(source, sourceX, sourceY, sourceWidth, sourceHeight, 0, 0, patch.width, patch.height)
    target.drawImage(patch, bounds.x, bounds.y, bounds.width, bounds.height)
  } finally {
    patch.width = patch.height = 0
  }
}

/**
 * 按需读取选区原图并合成 PNG；无标注且不需要图片时只返回裁剪请求。
 * @param action 复制或保存动作。
 * @param includePng 贴图时即使没有标注也需要生成 PNG。
 * @returns 原图或带标注请求；无效或已过期时返回 null。
 * @author zhenghq
 */
export async function buildAnnotatedExportPayload(
  action: ScreenshotAnnotatedExportRequest['action'],
  includePng = false
): Promise<ScreenshotOcrActionRequest | ScreenshotAnnotatedExportRequest | null> {
  const request = buildScreenshotActionRequest(action)
  if (!request || !hasOcrSnapshotImage()) return null
  const annotations = annotationController.annotations
  if (!includePng && annotations.length === 0) return request
  const rect = selectionState.currentRect
  const token = selectionState.ocrSnapshotLoadToken
  const canvas = document.createElement('canvas')
  let exportImage: ImageBitmap | undefined
  try {
    const result = await window.api.requestOcrSelectionExportImage({
      sessionId: request.sessionId,
      bounds: request.bounds
    })
    if (token !== selectionState.ocrSnapshotLoadToken || rect !== selectionState.currentRect) return null
    const image = exportImage = await decodeScreenshotPng(result.png)
    if (token !== selectionState.ocrSnapshotLoadToken || rect !== selectionState.currentRect) return null
    const { bounds } = request
    const exportScale = computeExportScale(bounds, image)
    const canvasSize = computeExportCanvasSize(bounds, exportScale)
    canvas.width = canvasSize.width
    canvas.height = canvasSize.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(image, 0, 0, canvasSize.width, canvasSize.height)
    ctx.setTransform(canvasSize.scaleX, 0, 0, canvasSize.scaleY, 0, 0)
    drawAnnotations(ctx, annotations, {
      sampleColor: sampleSnapshotColor,
      drawSourceRegion: (target, region, radius) => {
        drawBlurredSourceRegion(target, image, region, radius, exportScale.scaleX, exportScale.scaleY)
      },
      viewport: { width: bounds.width, height: bounds.height }
    })
    image.close()
    exportImage = undefined
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
    canvas.width = canvas.height = 0
    if (!blob || blob.size === 0 || blob.size > SCREENSHOT_ANNOTATION_LIMITS.maxExportBytes ||
        token !== selectionState.ocrSnapshotLoadToken || rect !== selectionState.currentRect) return null
    const png = new Uint8Array(await blob.arrayBuffer())
    return { ...request, action, width: canvasSize.width, height: canvasSize.height, png }
  } finally {
    exportImage?.close()
    canvas.width = canvas.height = 0
  }
}

/**
 * 同步标注预览画布，限制 backing store 大小并将画布移动到当前选区位置。
 * @param canvas 当前确实需要绘制的图层。
 * @param rect 图层对应的选区。
 * @returns 无返回值。
 * @author zhenghq
 */
export function syncAnnotationCanvas(canvas: HTMLCanvasElement, rect: OcrSelectionBounds): void {
  const dpr = Math.max(1, window.devicePixelRatio || 1)
  canvas.style.left = `${rect.x}px`
  canvas.style.top = `${rect.y}px`
  canvas.style.width = `${rect.width}px`
  canvas.style.height = `${rect.height}px`
  const { width, height } = computeAnnotationPreviewSize(rect, dpr)
  if (canvas.width !== width) canvas.width = width
  if (canvas.height !== height) canvas.height = height
  canvas.hidden = false
}

/**
 * 隐藏空图层并释放它的像素缓冲。
 * @param canvas 不再需要绘制的标注画布。
 * @returns 无返回值。
 * @author zhenghq
 */
export function releaseAnnotationCanvas(canvas: HTMLCanvasElement): void {
  canvas.hidden = true
  if (canvas.width !== 0) canvas.width = 0
  if (canvas.height !== 0) canvas.height = 0
}

/**
 * 获取正式标注画布上下文，用实际像素比例绘制逻辑坐标。
 * @returns 画布上下文。
 * @author zhenghq
 */
export function getCommittedAnnotationContext(): CanvasRenderingContext2D | null {
  const ctx = ocrAnnotationCanvas.getContext('2d')
  if (!ctx || !selectionState.currentRect) return null
  const { scaleX, scaleY } = computeExportScale(selectionState.currentRect, ocrAnnotationCanvas)
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0)
  return ctx
}

/**
 * 从预览截图指定位置采样颜色，用于马赛克块显示。
 * @param x 选区相对 x 坐标。
 * @param y 选区相对 y 坐标。
 * @param size 马赛克块的逻辑像素边长。
 * @returns 采样颜色。
 * @author zhenghq
 */
export function sampleSnapshotColor(x: number, y: number, size?: number): string {
  selectionState.snapshotSampler ??= createSnapshotSampler()
  return selectionState.snapshotSampler?.(x, y, size) ?? 'rgba(128, 128, 128, 0.9)'
}

/**
 * 清空快照画布，释放上一轮会话的整屏位图。
 *
 * 4K 原始像素约 33MB，若不主动缩到 0，复用窗口会一直持有上一轮内存。
 * @returns 无返回值。
 * @author zhenghq
 */
export function clearOcrSnapshotCanvas(): void {
  // 隐藏画布本身：`alpha: false` 的 2D 画布即使一帧都没绘制，合成结果也是不透明纯黑。
  // 仅把 width/height 归零时，CSS 的 100% 宽高仍会把 0×0 画布拉伸成整屏黑块上屏。
  ocrSnapshot.hidden = true
  ocrSnapshot.width = 0
  ocrSnapshot.height = 0
}

/**
 * 把 Windows GDI 直采的原始 BGRA 像素同步贴到快照画布。
 *
 * 这是微信式截图的显示路径：抓屏位图不做任何编码、不降采样、不经过 base64，
 * 因此既没有编码耗时也没有重编码画质损失。Win32 GetDIBits 返回 BGRA 顺序，
 * 而 ImageData 要求 RGBA，这里按 32 位整体交换红蓝通道（比逐字节快约 30%）。
 * @param payload 快照负载，需携带原始像素。
 * @param sessionId 该负载所属会话序号。
 * @param loadToken 该负载的加载令牌。
 * @returns 像素是否成功写入画布。
 * @author zhenghq
 */
export function applyRawOcrSnapshot(
  payload: OcrSelectionSnapshotPayload,
  sessionId: number,
  loadToken: number
): boolean {
  const raw = payload.pixels
  if (!raw || raw.width <= 0 || raw.height <= 0) return false
  const expectedBytes = raw.width * raw.height * 4
  if (raw.data.byteLength < expectedBytes) return false
  // 结构化克隆通常给出 4 字节对齐的缓冲；万一未对齐则复制一份，保证 Uint32Array 可用。
  // 结构化克隆产生的是 ArrayBuffer；显式收窄以兼容 TypeScript 的 ArrayBufferLike 类型。
  // 若字节偏移不是 4 的倍数，Uint32Array 无法直接建立在原缓冲上，必须复制到新缓冲再交换通道。
  const rgba = raw.data.byteOffset % 4 === 0
    ? new Uint8ClampedArray(raw.data.buffer as ArrayBuffer, raw.data.byteOffset, expectedBytes)
    : new Uint8ClampedArray(raw.data.slice(0, expectedBytes))
  const words = new Uint32Array(rgba.buffer, rgba.byteOffset, expectedBytes / 4)
  for (let index = 0; index < words.length; index += 1) {
    const value = words[index]!
    // BGRA -> RGBA：保留 G 与 A，交换 R 与 B。
    words[index] = ((value & 0xff00ff00) | ((value & 0xff) << 16) | ((value >>> 16) & 0xff)) >>> 0
  }
  // 写入前再次确认会话与令牌未被新会话取代，避免迟到像素覆盖当前画面。
  if (!selectionState.ocrMode || sessionId !== selectionState.currentOcrSessionId || loadToken !== selectionState.ocrSnapshotLoadToken) return false
  ocrSnapshot.width = raw.width
  ocrSnapshot.height = raw.height
  const ctx = ocrSnapshot.getContext('2d', { alpha: false })
  if (!ctx) return false
  ctx.putImageData(new ImageData(rgba, raw.width, raw.height), 0, 0)
  // 像素写入完成后才让画布参与合成，避免空画布的黑底在窗口上屏瞬间闪出。
  ocrSnapshot.hidden = false
  return true
}

/**
 * 根据当前截图预览创建选区原图采样器。
 * @returns 基于选区相对坐标的采样函数；图片未加载或画布不可用时返回 null。
 * @author zhenghq
 */
export function createSnapshotSampler(): typeof selectionState.snapshotSampler {
  if (!selectionState.currentRect || !hasOcrSnapshotImage()) {
    return null
  }
  const canvas = document.createElement('canvas')
  const ratio = Math.min(1, SNAPSHOT_SAMPLER_MAX_SIDE / Math.max(selectionState.currentRect.width, selectionState.currentRect.height))
  const width = canvas.width = Math.max(1, Math.round(selectionState.currentRect.width * ratio))
  const height = canvas.height = Math.max(1, Math.round(selectionState.currentRect.height * ratio))
  const ratioX = width / selectionState.currentRect.width
  const ratioY = height / selectionState.currentRect.height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) return null
  const scale = computeExportScale(getOverlaySize(), {
    width: ocrSnapshot.width,
    height: ocrSnapshot.height
  })
  ctx.drawImage(
    ocrSnapshot,
    selectionState.currentRect.x * scale.scaleX,
    selectionState.currentRect.y * scale.scaleY,
    selectionState.currentRect.width * scale.scaleX,
    selectionState.currentRect.height * scale.scaleY,
    0,
    0,
    canvas.width,
    canvas.height
  )
  const data = ctx.getImageData(0, 0, width, height).data
  canvas.width = canvas.height = 0
  return (x: number, y: number, size = 1): string => {
    const left = Math.max(0, Math.min(width - 1, Math.floor((x - size / 2) * ratioX)))
    const top = Math.max(0, Math.min(height - 1, Math.floor((y - size / 2) * ratioY)))
    const right = Math.min(width, Math.max(left + 1, Math.ceil((x + size / 2) * ratioX)))
    const bottom = Math.min(height, Math.max(top + 1, Math.ceil((y + size / 2) * ratioY)))
    let red = 0
    let green = 0
    let blue = 0
    let alpha = 0
    const pixelCount = (right - left) * (bottom - top)
    for (let row = top; row < bottom; row += 1) {
      for (let index = (row * width + left) * 4; index < (row * width + right) * 4; index += 4) {
        red += data[index] ?? 0
        green += data[index + 1] ?? 0
        blue += data[index + 2] ?? 0
        alpha += data[index + 3] ?? 255
      }
    }
    return `rgba(${Math.round(red / pixelCount)}, ${Math.round(green / pixelCount)}, ${Math.round(blue / pixelCount)}, ${(alpha / pixelCount / 255).toFixed(3)})`
  }
}
