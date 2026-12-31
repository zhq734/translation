import type { ScreenshotAnnotation, ScreenshotAnnotationPoint, ScreenshotAnnotationRect, ScreenshotBlurAnnotation, ScreenshotHighlightAnnotation, ScreenshotMosaicAnnotation, ScreenshotSpotlightAnnotation } from '../../../../../shared/types'
import { computeArrowHeadPoints } from '../domain/annotationGeometry'
import { getEffectiveCornerRadius } from '../domain/annotationFactory'

/** Canvas 区域标注渲染可选配置。 */
export interface AnnotationRenderOptions {
  /** 从原图采样指定区域颜色的函数；未提供时使用默认马赛克填充色。 */
  sampleColor?: (x: number, y: number, size?: number) => string
  /** 从底图重绘指定区域并应用模糊的函数；未提供时模糊区域退化为半透明遮罩。 */
  drawSourceRegion?: (
    ctx: CanvasRenderingContext2D,
    bounds: ScreenshotAnnotationRect,
    radius: number
  ) => void
  /** 当前选区逻辑尺寸；聚光灯依赖它绘制区域外的四块遮罩。 */
  viewport?: { width: number; height: number }
}

/**
 * 将 ImageData 按像素块大小原地像素化，每个块填充块内平均颜色。
 * @param data RGBA 像素数据。
 * @param width 图片宽度。
 * @param height 图片高度。
 * @param blockSize 像素块边长。
 * @returns 无返回值。
 * @author zhenghq
 */
export function pixelateImageData(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  blockSize: number
): void {
  const size = Math.max(1, Math.round(blockSize))
  for (let blockY = 0; blockY < height; blockY += size) {
    for (let blockX = 0; blockX < width; blockX += size) {
      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let count = 0
      for (let y = blockY; y < Math.min(height, blockY + size); y += 1) {
        for (let x = blockX; x < Math.min(width, blockX + size); x += 1) {
          const offset = (y * width + x) * 4
          r += data[offset] ?? 0
          g += data[offset + 1] ?? 0
          b += data[offset + 2] ?? 0
          a += data[offset + 3] ?? 255
          count += 1
        }
      }
      const averageR = Math.round(r / count)
      const averageG = Math.round(g / count)
      const averageB = Math.round(b / count)
      const averageA = Math.round(a / count)
      for (let y = blockY; y < Math.min(height, blockY + size); y += 1) {
        for (let x = blockX; x < Math.min(width, blockX + size); x += 1) {
          const offset = (y * width + x) * 4
          data[offset] = averageR
          data[offset + 1] = averageG
          data[offset + 2] = averageB
          data[offset + 3] = averageA
        }
      }
    }
  }
}

/**
 * 将一组标注绘制到 Canvas 上下文。
 * @param ctx Canvas 2D 上下文。
 * @param annotations 待绘制的标注集合。
 * @param options 马赛克采样配置。
 * @returns 无返回值。
 * @author zhenghq
 */
export function drawAnnotations(
  ctx: CanvasRenderingContext2D,
  annotations: ScreenshotAnnotation[],
  options: AnnotationRenderOptions = {}
): void {
  for (const annotation of annotations) {
    ctx.save()
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    switch (annotation.type) {
      case 'rect': {
        ctx.strokeStyle = annotation.color
        ctx.lineWidth = annotation.strokeWidth
        ctx.beginPath()
        traceRoundedRect(
          ctx,
          annotation.bounds,
          getEffectiveCornerRadius(annotation.bounds, annotation.cornerRadius)
        )
        if (annotation.filled) {
          ctx.globalAlpha = annotation.fillOpacity
          ctx.fillStyle = annotation.color
          ctx.fill()
          ctx.globalAlpha = 1
        }
        ctx.stroke()
        break
      }
      case 'ellipse':
        ctx.strokeStyle = annotation.color
        ctx.lineWidth = annotation.strokeWidth
        ctx.beginPath()
        ctx.ellipse(
          annotation.bounds.x + annotation.bounds.width / 2,
          annotation.bounds.y + annotation.bounds.height / 2,
          annotation.bounds.width / 2,
          annotation.bounds.height / 2,
          0,
          0,
          Math.PI * 2
        )
        ctx.stroke()
        break
      case 'arrow': {
        ctx.strokeStyle = annotation.color
        ctx.lineWidth = annotation.strokeWidth
        ctx.beginPath()
        ctx.moveTo(annotation.start.x, annotation.start.y)
        ctx.lineTo(annotation.end.x, annotation.end.y)
        const [left, right] = computeArrowHeadPoints(
          annotation.start,
          annotation.end,
          annotation.strokeWidth
        )
        ctx.moveTo(annotation.end.x, annotation.end.y)
        ctx.lineTo(left.x, left.y)
        ctx.moveTo(annotation.end.x, annotation.end.y)
        ctx.lineTo(right.x, right.y)
        ctx.stroke()
        break
      }
      case 'brush':
        ctx.strokeStyle = annotation.color
        ctx.fillStyle = annotation.color
        ctx.lineWidth = annotation.strokeWidth
        ctx.beginPath()
        if (annotation.points.length === 1) {
          const point = annotation.points[0]!
          ctx.arc(point.x, point.y, annotation.strokeWidth / 2, 0, Math.PI * 2)
          ctx.fill()
          break
        }
        ctx.moveTo(annotation.points[0]!.x, annotation.points[0]!.y)
        for (const point of annotation.points.slice(1)) {
          ctx.lineTo(point.x, point.y)
        }
        ctx.stroke()
        break
      case 'text':
        ctx.fillStyle = annotation.color
        ctx.font = `${annotation.bold ? '700' : '400'} ${annotation.fontSize}px -apple-system, 'PingFang SC', 'Helvetica Neue', sans-serif`
        ctx.textBaseline = 'top'
        // Canvas 的 fillText 不会解释换行符，按行绘制才能让输入框中的换行原样导出。
        annotation.text.split('\n').forEach((line, index) => {
          ctx.fillText(
            line,
            annotation.position.x,
            annotation.position.y + index * annotation.fontSize * 1.3
          )
        })
        break
      case 'mosaic':
        drawMosaicAnnotation(ctx, annotation, options)
        break
      case 'highlight':
        drawHighlightAnnotation(ctx, annotation)
        break
      case 'blur':
        drawBlurAnnotation(ctx, annotation, options)
        break
      case 'spotlight':
        drawSpotlightAnnotation(ctx, annotation, options.viewport)
        break
    }
    ctx.restore()
  }
}

/**
 * 沿圆角矩形路径描边，圆角为 0 时退化为普通矩形。
 * @param ctx Canvas 2D 上下文。
 * @param bounds 矩形边界。
 * @param radius 已限制范围的圆角半径。
 * @returns 无返回值。
 * @author zhenghq
 */
function traceRoundedRect(
  ctx: CanvasRenderingContext2D,
  bounds: ScreenshotAnnotationRect,
  radius: number
): void {
  if (radius <= 0) {
    ctx.rect(bounds.x, bounds.y, bounds.width, bounds.height)
    return
  }
  const { x, y, width, height } = bounds
  const right = x + width
  const bottom = y + height
  ctx.moveTo(x + radius, y)
  ctx.lineTo(right - radius, y)
  ctx.quadraticCurveTo(right, y, right, y + radius)
  ctx.lineTo(right, bottom - radius)
  ctx.quadraticCurveTo(right, bottom, right - radius, bottom)
  ctx.lineTo(x + radius, bottom)
  ctx.quadraticCurveTo(x, bottom, x, bottom - radius)
  ctx.lineTo(x, y + radius)
  ctx.quadraticCurveTo(x, y, x + radius, y)
  ctx.closePath()
}

/**
 * 绘制高亮区域，使用正片叠底保留底层文字的可读性。
 * @param ctx Canvas 2D 上下文。
 * @param annotation 高亮标注。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawHighlightAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: ScreenshotHighlightAnnotation
): void {
  ctx.globalCompositeOperation = 'multiply'
  ctx.globalAlpha = annotation.opacity
  ctx.fillStyle = annotation.color
  ctx.fillRect(
    annotation.bounds.x,
    annotation.bounds.y,
    annotation.bounds.width,
    annotation.bounds.height
  )
}

/**
 * 绘制高斯模糊区域；优先从底图采样，缺少底图能力时使用降级遮罩。
 * @param ctx Canvas 2D 上下文。
 * @param annotation 模糊标注。
 * @param options 区域标注渲染配置。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawBlurAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: ScreenshotBlurAnnotation,
  options: AnnotationRenderOptions
): void {
  if (options.drawSourceRegion) {
    options.drawSourceRegion(ctx, annotation.bounds, annotation.radius)
    return
  }
  ctx.globalAlpha = 0.58
  ctx.fillStyle = 'rgba(96, 96, 96, 1)'
  ctx.fillRect(
    annotation.bounds.x,
    annotation.bounds.y,
    annotation.bounds.width,
    annotation.bounds.height
  )
}

/**
 * 绘制聚光灯遮罩，将选区四周压暗而保留目标区域原亮度。
 * @param ctx Canvas 2D 上下文。
 * @param annotation 聚光灯标注。
 * @param viewport 当前选区逻辑尺寸。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawSpotlightAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: ScreenshotSpotlightAnnotation,
  viewport?: { width: number; height: number }
): void {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) return
  const { x, y, width, height } = annotation.bounds
  const right = Math.max(0, viewport.width - x - width)
  const bottom = Math.max(0, viewport.height - y - height)
  ctx.globalCompositeOperation = 'source-over'
  ctx.globalAlpha = annotation.opacity
  ctx.fillStyle = '#000000'
  // 用四块矩形拼出中空遮罩，避免 destination-out 误擦除已绘制的其它标注。
  ctx.fillRect(0, 0, viewport.width, Math.max(0, y))
  ctx.fillRect(0, y + height, viewport.width, bottom)
  ctx.fillRect(0, y, Math.max(0, x), height)
  ctx.fillRect(x + width, y, right, height)
}

/**
 * 计算马赛克笔刷轨迹覆盖到的像素块集合。
 * @param points 笔刷轨迹点集合。
 * @param brushSize 笔刷直径。
 * @param blockSize 马赛克像素块边长。
 * @returns 去重后的像素块左上角坐标集合。
 * @author zhenghq
 */
export function computeMosaicBlocks(
  points: ScreenshotAnnotationPoint[],
  brushSize: number,
  blockSize: number
): ScreenshotAnnotationPoint[] {
  const normalizedBlockSize = Math.max(1, Math.round(blockSize))
  const radius = Math.max(1, brushSize) / 2
  const blocks = new Map<string, { x: number; y: number }>()
  for (const point of points) {
    const minX = Math.floor((point.x - radius) / normalizedBlockSize)
    const maxX = Math.floor((point.x + radius) / normalizedBlockSize)
    const minY = Math.floor((point.y - radius) / normalizedBlockSize)
    const maxY = Math.floor((point.y + radius) / normalizedBlockSize)
    for (let y = minY; y <= maxY; y += 1) {
      for (let x = minX; x <= maxX; x += 1) {
        const blockCenterX = x * normalizedBlockSize + normalizedBlockSize / 2
        const blockCenterY = y * normalizedBlockSize + normalizedBlockSize / 2
        if (Math.hypot(blockCenterX - point.x, blockCenterY - point.y) > radius) continue
        blocks.set(`${x}:${y}`, {
          x: x * normalizedBlockSize,
          y: y * normalizedBlockSize
        })
      }
    }
  }
  return Array.from(blocks.values())
}

/**
 * 绘制马赛克标注，只处理笔刷覆盖到的像素块。
 * @param ctx Canvas 2D 上下文。
 * @param annotation 马赛克标注。
 * @param options 马赛克采样配置。
 * @returns 无返回值。
 * @author zhenghq
 */
function drawMosaicAnnotation(
  ctx: CanvasRenderingContext2D,
  annotation: ScreenshotMosaicAnnotation,
  options: AnnotationRenderOptions
): void {
  const blockSize = Math.max(1, Math.round(annotation.blockSize))
  const blocks = computeMosaicBlocks(annotation.points, annotation.brushSize, blockSize)
  // 马赛克必须是不透明覆盖层，否则底层文字会透过半透明颜色重新显现。
  ctx.globalAlpha = 1
  for (const block of blocks) {
    ctx.fillStyle = options.sampleColor?.(
      block.x + blockSize / 2,
      block.y + blockSize / 2,
      blockSize
    ) ?? 'rgba(128, 128, 128, 1)'
    ctx.fillRect(block.x, block.y, blockSize, blockSize)
  }
}
