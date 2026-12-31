/**
 * 主进程 OCR 预览快照采集。
 * @author zhenghq
 */
import {
  app,
  Tray,
  Menu,
  nativeImage,
  net,
  globalShortcut,
  ipcMain,
  clipboard,
  shell,
  BrowserWindow,
  desktopCapturer,
  safeStorage,
  screen,
  dialog,
  utilityProcess,
  type NativeImage,
  type SourcesOptions,
  type BrowserView
} from 'electron'
import { createHash } from 'node:crypto'
import { copyFile, open as openFile, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, isAbsolute, join } from 'node:path'
import {
  captureRegionAsPng,
  ScreenCaptureError,
  type CaptureBounds
} from '../../capture/infrastructure/screenCapture'
import {
  captureWindowsOcrPngPreferGdi,
  captureWindowsOcrPreviewPreferGdi,
  warmUpWindowsGdiCapture,
  type WindowsPixelCapture,
  type WindowsPreviewCapture
} from '../../capture/infrastructure/windowsGdiCapture'
import {
  captureWindowsRegionAsPng,
  prewarmWindowsCaptureHelper,
  type WindowsScreenCaptureDeps
} from '../../capture/infrastructure/windowsScreenCapture'
import { execFileP, spawnP } from '../../core/application/mainConstants'
import { t } from '../../core/application/mainRuntimeState'



/**
 * 记录 OCR 输入图片诊断信息，但不把截图图片持久化到本地。
 * @param imageBytes 实际送入 OCR 的 PNG 字节。
 * @param bounds 框选区域。
 * @param source 截图来源。
 * @returns 诊断记录完成后的 Promise。
 * @author zhenghq
 */
export async function logOcrCaptureDiagnostic(imageBytes: Buffer, bounds: CaptureBounds, source: string): Promise<void> {
  const sha1 = createHash('sha1').update(imageBytes).digest('hex').slice(0, 12)
  console.log('[ocr] 截图完成', {
    source,
    bytes: imageBytes.length,
    sha1,
    bounds
  })
}


/**
 * 使用 macOS ScreenCaptureKit 采集框选区域，避免 Electron desktopCapturer 截到自身遮罩缓存；
 * helper 不可用时保留 screencapture 作为兼容降级。
 * @param bounds 全局屏幕坐标下的框选区域。
 * @returns PNG 图片字节与实际采集来源标识。
 * @author zhenghq
 */
export async function captureMacRegionAsPng(
  bounds: CaptureBounds
): Promise<{ png: Buffer; source: string }> {
  if (macosScreenCapture) {
    try {
      return {
        png: await macosScreenCapture.capture(bounds),
        source: 'macos-screen-capture-kit'
      }
    } catch (error) {
      console.log('[ocr] ScreenCaptureKit 截图失败，回退 screencapture', {
        message: error instanceof Error ? error.message : String(error)
      })
    }
  }
  const path = join(
    tmpdir(),
    `selection-translator-ocr-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.png`
  )
  const rect = [
    Math.round(bounds.x),
    Math.round(bounds.y),
    Math.max(1, Math.round(bounds.width)),
    Math.max(1, Math.round(bounds.height))
  ].join(',')
  try {
    await execFileP('screencapture', ['-x', '-R', rect, path], { timeout: 5000 })
    return { png: await readFile(path), source: 'macos-screencapture' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/permission|privacy|denied|not authorized/i.test(message)) {
      throw new ScreenCaptureError('permission', t('error.screenRecordingPermission'))
    }
    throw new ScreenCaptureError('no-source', t('error.screenCaptureFailedDetail', { message }))
  } finally {
    await unlink(path).catch(() => undefined)
  }
}


/**
 * 采集 Windows 指定显示器区域：优先 koffi GDI 原生直采，绑定或采集失败时
 * 回退既有 helper exe / PowerShell 路径，保证单点绑定错误不会让截屏整体不可用。
 * @param bounds 目标显示器矩形（虚拟屏幕坐标）。
 * @returns PNG 字节与采集来源标识（回退时来源体现降级）。
 * @author zhenghq
 */
export async function captureWindowsOcrRegion(bounds: CaptureBounds): Promise<{ png: Buffer; source: string }> {
  return await captureWindowsOcrPngPreferGdi(bounds, resolveWindowsCaptureScale(bounds), buildWindowsOcrCaptureDeps())
}


/**
 * 解析 Windows 采集所用的显示器缩放因子：按选区中心点定位所在显示器。
 * @param bounds 目标区域（虚拟屏幕逻辑坐标）。
 * @returns 显示器缩放因子，取不到时按 1 处理。
 * @author zhenghq
 */
export function resolveWindowsCaptureScale(bounds: CaptureBounds): number {
  const display = screen.getDisplayNearestPoint({
    x: Math.round(bounds.x + bounds.width / 2),
    y: Math.round(bounds.y + bounds.height / 2)
  })
  return display?.scaleFactor ?? 1
}


/**
 * 构造 Windows 采集的可注入依赖：GDI 失败时回退 helper exe / PowerShell 并记录降级日志。
 * 预览路径与最终选区路径共用同一份回退策略，避免两条链路的降级行为出现分歧。
 * @returns Windows 采集依赖。
 * @author zhenghq
 */
export function buildWindowsOcrCaptureDeps(): {
  platform: NodeJS.Platform
  captureFallback(displayBounds: CaptureBounds, scale: number): Promise<Buffer>
  onGdiFailure(message: string): void
} {
  return {
    platform: process.platform,
    captureFallback: (displayBounds, scale) =>
      captureWindowsRegionAsPng(displayBounds, scale, buildWindowsScreenCaptureDeps()),
    onGdiFailure: (message) => {
      // console 已被 appLogger 接管，warn 会同时进入应用日志文件
      console.warn('[ocr] GDI 截屏失败，回退 helper exe / PowerShell', { message })
    }
  }
}


/**
 * 构造 Windows 屏幕采集的 IO 依赖。
 *
 * 采集热路径与空闲预热共用同一份依赖，保证预热写入的 helper exe 缓存路径
 * 与真实回退采集读取的路径完全一致，避免预热与使用落在不同目录而失效。
 * @returns Windows 屏幕采集依赖。
 * @author zhenghq
 */
export function buildWindowsScreenCaptureDeps(): WindowsScreenCaptureDeps {
  return {
    platform: process.platform,
    execFile: execFileP,
    readFile,
    unlink,
    tmpDir: tmpdir,
    spawn: spawnP
  }
}


/**
 * 采集 Windows OCR 预览：优先 GDI 物理像素直采（不做 PNG 编码），
 * koffi 绑定或 GDI 调用失败时回退 helper exe / PowerShell 的 PNG 产物。
 * @param bounds 目标显示器矩形（虚拟屏幕逻辑坐标）。
 * @returns 像素或 PNG 形态的采集结果与来源标识。
 * @author zhenghq
 */
export async function captureWindowsOcrPreview(bounds: CaptureBounds): Promise<WindowsPreviewCapture> {
  return await captureWindowsOcrPreviewPreferGdi(
    bounds,
    resolveWindowsCaptureScale(bounds),
    buildWindowsOcrCaptureDeps()
  )
}


/** OCR 屏幕快照：主进程持有可直接裁剪的内存图像，避免为裁剪重新解码整屏 PNG。 */
export interface OcrSnapshot {
  /** 快照内存图像（物理像素）。 */
  image: NativeImage
  /** Windows GDI 原始 BGRA 像素；OCR 裁剪时优先使用，避免 nativeImage 通道契约差异。 */
  pixels?: WindowsPixelCapture
  /** 快照对应的显示器矩形（全局屏幕逻辑坐标）。 */
  bounds: CaptureBounds
  /** 采集来源标识，决定裁剪坐标换算规则。 */
  source: string
}


/** OCR 预览负载：PNG 字节或 Windows 原始像素，二者互斥。 */
export type OcrPreviewPayload =
  | { png: Uint8Array; pixels?: undefined }
  | { pixels: WindowsPixelCapture; png?: undefined }


/** OCR 预览采集结果：快照本体与分阶段耗时，预览负载构建延迟到窗口显示之后再执行。 */
export interface OcrPreviewCapture {
  /** 主进程持有的内存快照。 */
  snapshot: OcrSnapshot
  /** 屏幕采集耗时（毫秒）。 */
  captureMs: number
  /**
   * 构建供覆盖层背景显示使用的预览负载。
   *
   * 微信式截图不做任何重编码：抓屏得到的位图原样贴到覆盖层上屏。
   * Windows GDI 直采路径直接返回 BGRA 原始像素，既省掉编码耗时，
   * 也不存在降采样或 JPEG 压缩带来的画质损失；实测 4K 主进程序列化约 40ms。
   * 其它路径直接传输无损 PNG 字节。
   * 屏幕像素一旦读取完成，覆盖窗口再显示就不会被采进快照，因此负载构建可以安全地
   * 推迟到窗口显示之后执行，让用户先看到遮罩并开始框选。
   * @returns 预览负载与本次构建耗时（毫秒）。
   */
  buildPreviewPayload(): { preview: OcrPreviewPayload; previewEncodeMs: number }
}


/**
 * 打开 OCR 选择器后采集一张屏幕快照，后续用户只在这张快照上调整区域。
 * Windows 优先保留 GDI 原始 BGRA；原生绑定失败时回退 helper 或 PowerShell 的 PNG。
 * macOS 使用 ScreenCaptureKit 采集 PNG，Linux 使用 Electron desktopCapturer。
 * @param bounds 需要快照的显示器区域。
 * @returns 内存快照、延迟编码回调与采集耗时。
 * @author zhenghq
 */
export async function captureOcrPreviewSnapshot(bounds: CaptureBounds): Promise<OcrPreviewCapture> {
  const captureStartedAt = Date.now()
  if (process.platform === 'win32') {
    // Windows 优先 koffi GDI 直采物理像素；绑定失败时回退 helper exe / PowerShell，
    // 绕开 desktopCapturer/DXGI 缩略图在高 DPI 下的行错位彩色条纹问题。
    const captured = await captureWindowsOcrPreview(bounds)
    const captureMs = Date.now() - captureStartedAt
    // 整屏 4K 位图上传给 Chromium 约 10ms、PNG 解码更久，旧实现把它放在 win.show() 之前，
    // 直接推迟窗口出现。这里改为惰性建图：屏幕像素已经读进内存，覆盖窗口先上屏，
    // 真正需要 nativeImage 时（快速裁剪等按需动作）才建图，用户观感更快。
    // 注意：预览显示不再需要 nativeImage，原始像素由渲染层直接上屏。
    const createImage = (): NativeImage =>
      captured.kind === 'pixels'
        ? nativeImage.createFromBitmap(
            Buffer.from(
              captured.pixels.data.buffer,
              captured.pixels.data.byteOffset,
              captured.pixels.data.byteLength
            ),
            { width: captured.pixels.width, height: captured.pixels.height }
          )
        : nativeImage.createFromBuffer(captured.png)
    let image: NativeImage | null = null
    const resolveImage = (): NativeImage => {
      image ??= createImage()
      return image
    }
    return {
      snapshot: {
        get image(): NativeImage {
          return resolveImage()
        },
        pixels: captured.kind === 'pixels' ? captured.pixels : undefined,
        bounds,
        source: `${captured.source}-preview`
      },
      captureMs,
      buildPreviewPayload: () => {
        const encodeStartedAt = Date.now()
        // GDI 直采成功时直接下传原始 BGRA 像素：不编码、不降采样，画质与抓屏完全一致，
        // 也没有 PNG/JPEG 编码阻塞主进程的问题（微信截图即此思路）。
        // 回退路径直接传输 PNG，不做重编码。
        if (captured.kind === 'pixels') {
          return {
            preview: { pixels: captured.pixels },
            previewEncodeMs: Date.now() - encodeStartedAt
          }
        }
        return {
          preview: { png: captured.png },
          previewEncodeMs: Date.now() - encodeStartedAt
        }
      }
    }
  }
  const captured = process.platform === 'darwin'
    ? await captureMacRegionAsPng(bounds)
    : {
        ...await captureRegionAsPng(bounds, { ocrScale: 1 }, {
          getSources: (options) => desktopCapturer.getSources(options as SourcesOptions),
          getDisplayNearestPoint: (point) => screen.getDisplayNearestPoint(point),
          getPrimaryDisplay: () => screen.getPrimaryDisplay(),
          platform: process.platform
        }),
        source: 'electron-desktopCapturer'
      }
  const captureMs = Date.now() - captureStartedAt
  let png: Buffer | null = captured.png
  let image: NativeImage | null = null
  return {
    snapshot: {
      /**
       * 首次裁剪时解码原图，随后释放主进程持有的压缩副本。
       * @returns 全分辨率原图。
       * @author zhenghq
       */
      get image(): NativeImage {
        if (!image) {
          image = nativeImage.createFromBuffer(png!)
          png = null
        }
        return image
      },
      bounds,
      source: `${captured.source}-preview`
    },
    captureMs,
    buildPreviewPayload: () => ({ preview: { png: png! }, previewEncodeMs: 0 })
  }
}
