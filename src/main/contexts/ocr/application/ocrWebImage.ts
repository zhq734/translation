/**
 * 主进程网页图片源与 OCR 调度。
 * @author zhenghq
 */
import { getOptionalComponents, prepareOptionalComponent, registerOptionalComponentIpc } from '../../core/application/optionalComponentService'
import { createOptionalPaddleEngine } from '../infrastructure/paddleRuntime'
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
import { basename, dirname, isAbsolute, join } from 'node:path'
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  MicrosoftCheckStatus,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  DeepLxConfigPatch,
  Settings,
  DeepLxStatus,
  MacOSQuarantineResult,
  OcrEnginePreference,
  UpdateStatus,
  ManualTranslateRequest,
  TranslationOrigin,
  TranslationProviderId,
  TranslatePayload,
  TranslateDeltaPayload,
  DocumentFileSelectionResult,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch
} from '../../../../shared/types'
import type { WebImageCandidate } from '../../../../shared/contexts/webReader/domain/webPageTranslation'
import {
  captureRegionAsPng,
  ScreenCaptureError,
  type CaptureBounds
} from '../../capture/infrastructure/screenCapture'
import type { OcrDispatcher, OcrEnginePreferenceState } from './ocrDispatcher'
import { createWebImageSource, type WebImageResponse, type WebImageSource } from '../../webReader/application/webImageSource'
import { isWindows7CompatibilityRuntime } from '../../platform/infrastructure/platformCompatibility'
import { OcrEngineError, type OcrRecognizeResult } from '../../../../shared/contexts/ocr/domain/ocrEngine'
import type {
  OcrErrorCode,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrStatus,
  RealtimeSubtitleWindowMoveRequest,
  RealtimeSubtitleDragHitArea,
  ScreenshotExportImageRequest,
  ScreenshotOcrActionRequest,
  ScreenshotOcrErrorCode,
  ScreenshotToastKind,
  WebPagePdfExportResult,
  WebTranslationMode,
  WebTranslationRunRequest,
  WebViewBounds
} from '../../../../shared/types'
import { ocrEnginePreferenceState, t } from '../../core/application/mainRuntimeState'



/**
 * 将 OCR 异常转换为弹窗可展示的细分错误码。
 * @param error 待分类的异常。
 * @returns OCR 错误码。
 * @author zhenghq
 */
export function resolveOcrErrorCode(error: unknown): OcrErrorCode {
  if (error instanceof ScreenCaptureError && error.code === 'permission') return 'permission'
  if (error instanceof OcrEngineError) return error.code
  return 'engine-unavailable'
}


/** 单张网页图片允许的最大字节数（8 MB）。 */
export const WEB_IMAGE_MAX_BYTES = 8 * 1024 * 1024

/** 单张网页图片允许的最大像素数（1600 万）。 */
export const WEB_IMAGE_MAX_PIXELS = 16_000_000

/** 网页图片网络请求超时（毫秒）。 */
export const WEB_IMAGE_REQUEST_TIMEOUT_MS = 15_000


/**
 * 为远程网页创建图片取图器：优先使用阅读器独立 Session 请求图片地址，
 * 失败或不可请求时回退到远程 View 的区域截图。
 * @param view 远程网页视图。
 * @param signal 任务取消信号。
 * @returns 图片取图器。
 * @author zhenghq
 */
export function createWebReaderImageSource(view: BrowserView, signal?: AbortSignal): WebImageSource {
  const requestImage = async (url: string, requestSignal?: AbortSignal): Promise<WebImageResponse> => {
    const request = net.request({ url, session: view.webContents.session, useSessionCookies: true })
    return await new Promise<WebImageResponse>((resolve, reject) => {
      const timer = setTimeout(() => {
        request.abort()
        reject(new Error(t('error.imageRequestTimeout')))
      }, WEB_IMAGE_REQUEST_TIMEOUT_MS)
      const finish = (): void => { clearTimeout(timer) }
      requestSignal?.addEventListener('abort', () => {
        finish()
        request.abort()
        reject(new Error(t('error.imageRequestCancelled')))
      }, { once: true })
      request.on('error', (error) => { finish(); reject(error) })
      request.on('response', (response) => {
        const chunks: Buffer[] = []
        response.on('data', (chunk: Buffer) => chunks.push(Buffer.from(chunk)))
        response.on('error', (error) => { finish(); reject(error) })
        response.on('end', () => {
          finish()
          resolve({
            bytes: Buffer.concat(chunks),
            contentType: String(response.headers['content-type'] ?? '')
          })
        })
      })
      request.end()
    })
  }
  /**
   * 读取远程页面当前滚动位置与视口尺寸。
   * @returns 视口滚动位置与尺寸。
   * @author zhenghq
   */
  const resolveViewport = async (): Promise<{ scrollX: number; scrollY: number; width: number; height: number }> => {
    return await view.webContents.executeJavaScript(`(() => ({
      scrollX: window.scrollX,
      scrollY: window.scrollY,
      width: window.innerWidth,
      height: window.innerHeight
    }))()`, true) as { scrollX: number; scrollY: number; width: number; height: number }
  }

  /**
   * 直接导出页面内 canvas 位图。
   *
   * Google Docs 等应用把整页正文画在 canvas 上，canvas 高度通常大于视口，
   * 区域截图只能截到可见的一小段；直接读取 canvas 位图可以拿到完整页面。
   * 跨域污染导致导出失败时返回 null，由调用方回退区域截图。
   *
   * @param candidate 图片候选。
   * @returns 位图字节与像素尺寸；无法导出时返回 null。
   * @author zhenghq
   */
  const readCanvasImage = async (candidate: WebImageCandidate): Promise<WebImageResponse | null> => {
    const anchor = JSON.stringify({
      selector: candidate.selector,
      shadowPath: candidate.shadowPath ?? []
    })
    const exported = await view.webContents.executeJavaScript(`(() => {
      const anchor = ${anchor};
      let element = null;
      try { element = document.querySelector(anchor.selector); } catch {}
      if (element && anchor.shadowPath.length > 0) {
        let current = element.shadowRoot;
        for (const index of anchor.shadowPath) {
          if (!current?.childNodes?.[index]) { current = null; break; }
          current = current.childNodes[index];
        }
        element = current;
      }
      if (!element || element.tagName !== 'CANVAS') return null;
      try {
        const dataUrl = element.toDataURL('image/png');
        if (typeof dataUrl !== 'string' || dataUrl.indexOf('data:image/png;base64,') !== 0) return null;
        return { base64: dataUrl.slice('data:image/png;base64,'.length), width: element.width, height: element.height };
      } catch {
        return null;
      }
    })()`, true) as { base64: string; width: number; height: number } | null
    if (!exported?.base64) return null
    const bytes = Buffer.from(exported.base64, 'base64')
    if (bytes.length === 0) return null
    return { bytes, contentType: 'image/png', width: exported.width, height: exported.height }
  }

  /**
   * 把候选滚动到页面内任意可滚动祖先的可见区域。
   *
   * `window.scrollTo` 只能影响文档滚动，Google Docs 这类应用的正文位于内层
   * `overflow: auto` 容器中，必须滚动真正的滚动祖先才能让候选进入可见区域。
   * 原始滚动位置保存在页面全局变量中，由 `restoreRevealed` 恢复。
   *
   * @param candidate 图片候选。
   * @returns 可见矩形（视口坐标）；无法进入可见区域时返回 null。
   * @author zhenghq
   */
  const revealVisibleRect = async (candidate: WebImageCandidate): Promise<{ x: number; y: number; width: number; height: number } | null> => {
    const anchor = JSON.stringify({
      selector: candidate.selector,
      shadowPath: candidate.shadowPath ?? [],
      x: Math.round(candidate.rect.x),
      y: Math.round(candidate.rect.y),
      width: Math.round(candidate.rect.width),
      height: Math.round(candidate.rect.height)
    })
    return await view.webContents.executeJavaScript(`(async () => {
      const anchor = ${anchor};
      const resolve = () => {
        let element = null;
        try { element = document.querySelector(anchor.selector); } catch {}
        if (element && anchor.shadowPath.length > 0) {
          let current = element.shadowRoot;
          for (const index of anchor.shadowPath) {
            if (!current?.childNodes?.[index]) return null;
            current = current.childNodes[index];
          }
          element = current;
        }
        return element?.nodeType === Node.ELEMENT_NODE ? element : null;
      };
      const scrollableAncestors = (element) => {
        const list = [];
        let current = element.parentElement;
        while (current && current !== document.documentElement) {
          const style = getComputedStyle(current);
          if (/(auto|scroll|overlay)/.test(style.overflowY) && current.scrollHeight > current.clientHeight + 1) list.push(current);
          current = current.parentElement;
        }
        return list;
      };
      const restore = [];
      const element = resolve();
      if (!element) return null;
      for (const scroller of scrollableAncestors(element)) {
        restore.push({ scroller, scrollTop: scroller.scrollTop, scrollLeft: scroller.scrollLeft });
      }
      // 同时记录文档滚动位置，避免无内层滚动容器时 window.scrollTo 无法还原。
      window.__selectionTranslatorWebImageReveal = {
        windowScroll: { scrollX: window.scrollX, scrollY: window.scrollY },
        scrollers: restore
      };
      const viewport = { scrollX: window.scrollX, scrollY: window.scrollY };
      if (restore.length === 0) {
        const targetY = Math.max(0, anchor.y - Math.round(window.innerHeight / 3));
        window.scrollTo({ left: viewport.scrollX, top: targetY, behavior: 'instant' });
      } else {
        // 逐层把候选对齐到各自滚动容器顶部，外层容器同样需要滚动。
        for (const scroller of restore) {
          const scrollerRect = scroller.scroller.getBoundingClientRect();
          const elementRect = element.getBoundingClientRect();
          scroller.scroller.scrollTop += Math.round(elementRect.top - scrollerRect.top);
        }
      }
      // 页面被隐藏时 requestAnimationFrame 可能永不触发，改用定时器等待合成器提交新画面。
      await new Promise((resolve) => setTimeout(resolve, 32));
      const rect = element.getBoundingClientRect();
      let clip = { top: 0, left: 0, right: window.innerWidth, bottom: window.innerHeight };
      let current = element.parentElement;
      while (current) {
        const style = getComputedStyle(current);
        if (/(auto|scroll|overlay|hidden)/.test(style.overflowY) || /(auto|scroll|overlay|hidden)/.test(style.overflowX)) {
          const clipRect = current.getBoundingClientRect();
          clip = {
            top: Math.max(clip.top, clipRect.top),
            left: Math.max(clip.left, clipRect.left),
            right: Math.min(clip.right, clipRect.right),
            bottom: Math.min(clip.bottom, clipRect.bottom)
          };
        }
        current = current.parentElement;
      }
      const top = Math.max(rect.top, clip.top);
      const left = Math.max(rect.left, clip.left);
      const right = Math.min(rect.right, clip.right);
      const bottom = Math.min(rect.bottom, clip.bottom);
      if (right - left < 1 || bottom - top < 1) return null;
      return { x: Math.round(left), y: Math.round(top), width: Math.round(right - left), height: Math.round(bottom - top) };
    })()`, true) as { x: number; y: number; width: number; height: number } | null
  }

  /**
   * 恢复 `revealVisibleRect` 改变的滚动位置。
   * @returns 恢复完成后的 Promise。
   * @author zhenghq
   */
  const restoreRevealed = async (): Promise<void> => {
    await view.webContents.executeJavaScript(`(() => {
      const restore = window.__selectionTranslatorWebImageReveal;
      window.__selectionTranslatorWebImageReveal = null;
      if (!restore) return;
      for (const item of restore.scrollers || []) {
        if (!item?.scroller) continue;
        item.scroller.scrollTop = item.scrollTop;
        item.scroller.scrollLeft = item.scrollLeft;
      }
      const windowScroll = restore.windowScroll;
      if (windowScroll) {
        window.scrollTo({ left: windowScroll.scrollX, top: windowScroll.scrollY, behavior: 'instant' });
      }
    })()`, true)
  }

  return createWebImageSource({
    requestImage,
    captureRegion: async (rect, captureSignal) => {
      if (captureSignal?.aborted) throw new Error(t('error.imageCaptureCancelled'))
      const image = await view.webContents.capturePage(rect)
      return image.toPNG()
    },
    resolveViewport,
    readCanvasImage,
    revealVisibleRect,
    restoreRevealed,
    scrollIntoView: async (rect) => {
      return await view.webContents.executeJavaScript(`(async () => {
        const targetY = Math.max(0, ${JSON.stringify(Math.round(rect.y))} - Math.round(window.innerHeight / 3));
        // 页面可能声明 scroll-behavior: smooth，平滑动画结束前读取视口会取到错误区域，
        // 因此强制即时滚动，并在滚动位置稳定后再交由截图读取。
        window.scrollTo({ left: window.scrollX, top: targetY, behavior: 'instant' });
        // capturePage 在滚动后立即调用会返回滚动前的旧帧，等待两次绘制确保合成器已提交新画面。
        await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        // 页面底部图片可能受最大滚动距离限制而无法到达目标位置，
        // 因此以候选矩形是否进入视口作为成功判据，而非精确匹配目标滚动值。
        const top = ${JSON.stringify(Math.round(rect.y))} - window.scrollY;
        const left = ${JSON.stringify(Math.round(rect.x))} - window.scrollX;
        return top + ${JSON.stringify(Math.round(rect.height))} > 0 && top < window.innerHeight &&
          left + ${JSON.stringify(Math.round(rect.width))} > 0 && left < window.innerWidth;
      })()`, true) as boolean
    },
    restoreScroll: async (scrollX, scrollY) => {
      await view.webContents.executeJavaScript(
        `window.scrollTo({ left: ${JSON.stringify(Math.round(scrollX))}, top: ${JSON.stringify(Math.round(scrollY))}, behavior: 'instant' })`,
        true
      )
    },
    maxBytes: WEB_IMAGE_MAX_BYTES,
    maxPixels: WEB_IMAGE_MAX_PIXELS,
    signal
  })
}


/**
 * 解析当前运行环境实际使用的 OCR 引擎偏好。
 * Win7 兼容包只携带 Tesseract.js WASM 运行时，必须忽略用户选择的系统或 PaddleOCR 引擎。
 * @param settings 当前设置。
 * @returns Win7 固定返回 Tesseract，其它平台返回用户设置。
 * @author zhenghq
 */
export function resolveOcrEnginePreference(settings: Settings): OcrEnginePreference {
  return isWindows7CompatibilityRuntime() ? 'tesseract' : settings.ocrEnginePreference
}


/**
 * 创建本次 OCR 调度器，按设置决定是否启用 Tesseract 兜底。
 * @param settings 当前设置。
 * @returns OCR 调度器。
 * @author zhenghq
 */
export async function createOcrDispatcher(settings: Settings): Promise<OcrDispatcher> {
  // Win7 包只保留 Tesseract.js 与 WebAssembly 核心，避免加载任何 OCR 原生模块。
  if (isWindows7CompatibilityRuntime()) {
    const [{ OcrDispatcher }, { TesseractOcrEngine, resolveTesseractLangPath, resolveTesseractWorkerPath }] = await Promise.all([
      import('./ocrDispatcher'),
      import('../infrastructure/tesseractOcr')
    ])
    return new OcrDispatcher({
      platform: process.platform,
      enginePreferenceState: ocrEnginePreferenceState,
      engines: {
        tesseract: new TesseractOcrEngine({
          tessDataPath: join(app.getPath('userData'), 'tessdata'),
          langPath: resolveTesseractLangPath(process.env['TESSERACT_LANG_PATH']),
          bundledLangPath: join(process.resourcesPath, 'tessdata'),
          workerPath: resolveTesseractWorkerPath(process.resourcesPath, app.isPackaged)
        })
      }
    })
  }
  // 仅在现代包中按需加载 OCR 原生依赖，Win7 包完全不触碰这些模块。
  const [{ OcrDispatcher }, { createSystemOcrEngine }, { TesseractOcrEngine }] = await Promise.all([
    import('./ocrDispatcher'),
    import('../infrastructure/systemOcr'),
    import('../infrastructure/tesseractOcr')
  ])
  return new OcrDispatcher({
    platform: process.platform,
    enginePreferenceState: ocrEnginePreferenceState,
    engines: {
      system: createSystemOcrEngine(),
      paddle: createOptionalPaddleEngine(prepareOptionalComponent, app.isPackaged),
      tesseract: settings.ocrTesseractEnabled
        ? new TesseractOcrEngine({ tessDataPath: join(app.getPath('userData'), 'tessdata') })
        : null
    }
  })
}


/**
 * 返回 OCR 引擎与模型资产状态，供设置页展示当前可用性和许可。
 * @returns OCR 状态。
 * @author zhenghq
 */
export async function getOcrStatus(): Promise<OcrStatus> {
  if (isWindows7CompatibilityRuntime()) {
    return {
      win7Compatibility: true,
      systemAvailable: false,
      paddleAvailable: false,
      tesseractAvailable: true,
      modelName: 'Tesseract.js',
      modelVersion: '7.x',
      license: 'Apache-2.0',
      distribution: 'bundled',
      message: t('windows7.ocrTesseractOnly')
    }
  }
  const [{ createSystemOcrEngine }, { resolveBundledOcrModelAssets }, { TesseractOcrEngine }] = await Promise.all([
    import('../infrastructure/systemOcr'),
    import('../infrastructure/ocrModelAssets'),
    import('../infrastructure/tesseractOcr')
  ])
  const installedModels = await getOptionalComponents().installed('paddle-models')
  const paddleModelAssets = resolveBundledOcrModelAssets(app.getAppPath(), installedModels ?? undefined)
  const systemEngine = createSystemOcrEngine()
  const runtimeReady = await prepareOptionalComponent('paddle-runtime', false)
  const tesseractEngine = new TesseractOcrEngine({
    tessDataPath: join(app.getPath('userData'), 'tessdata')
  })
  const [systemAvailable, paddleAvailable, tesseractAvailable] = await Promise.all([
    Promise.resolve(systemEngine?.isAvailable() ?? false).catch(() => false),
    Promise.resolve(Boolean(runtimeReady && paddleModelAssets.ready)),
    Promise.resolve(tesseractEngine.isAvailable(false)).catch(() => false)
  ])
  return {
    systemAvailable,
    paddleAvailable,
    tesseractAvailable,
    modelName: paddleModelAssets.metadata.name,
    modelVersion: paddleModelAssets.metadata.version,
    license: paddleModelAssets.metadata.license,
    distribution: installedModels || !paddleModelAssets.ready ? 'on-demand' : 'bundled',
    message: paddleModelAssets.ready
      ? (paddleAvailable
          ? t('ocr.assetsReady', { name: paddleModelAssets.metadata.name })
          : t('ocr.assetsRuntimeUnavailable', { name: paddleModelAssets.metadata.name }))
      : t('ocr.assetsFallback', { message: paddleModelAssets.message })
  }
}
