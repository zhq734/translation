/**
 * 主进程 OCR 选区裁剪与动作处理。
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
import { copyFile, open as openFile, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { loadSettings, saveSettings, getSettings } from '../../settings/application/settings'
import {
  isCurrentScreenshotRequest,
  normalizeScreenshotActionRequest
} from '../../../ipc/ocrIpc'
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
import {
  captureRegionAsPng,
  ScreenCaptureError,
  type CaptureBounds
} from '../../capture/infrastructure/screenCapture'
import {
  cropBgraSelectionPng,
  resolveSnapshotCropRect
} from '../infrastructure/ocrSnapshotImage'
import { recognizeAdaptiveOcr } from './adaptiveOcr'
import {
  buildOcrSessionResultKey,
  OcrSessionResultCache
} from '../infrastructure/ocrSessionResultCache'
import { buildScreenshotSaveFileName, validateAnnotatedExportPayload } from '../../capture/application/screenshotExportPayload'
import { OcrEngineError, type OcrRecognizeResult } from '../../../../shared/contexts/ocr/domain/ocrEngine'
import { cleanOcrText } from '../../../../shared/contexts/ocr/domain/ocrText'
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
import { OCR_TIMEOUT_MS } from '../../core/application/mainConstants'
import { activeScreenshotOcrRequests, ocrSessionResultCache, t } from '../../core/application/mainRuntimeState'
import { captureMacRegionAsPng, captureWindowsOcrRegion, logOcrCaptureDiagnostic } from './ocrPreviewCapture'
import type { OcrSnapshot } from './ocrPreviewCapture'
import { ScreenshotSelectionError, finishScreenshotSession, normalizeOcrSelectionBounds } from './ocrSelectionSession'
import { showScreenshotToast } from './ocrSelectionWindow'
import { submitOcrSelection } from './ocrTranslationFlow'
import { createOcrDispatcher, resolveOcrEnginePreference } from './ocrWebImage'



/**
 * 从内存快照中裁出选区并编码为原始分辨率 PNG。
 * 先用 Chromium 原生 crop 取出选区，再只对选区做通道转换与 PNG 编码，
 * 不对整屏调用 decodePng / encodePng。
 * @param snapshot 当前内存快照。
 * @param bounds 用户选区（全局屏幕坐标）。
 * @returns 保持原始分辨率的选区 PNG 字节。
 * @author zhenghq
 */
export function cropSnapshotSelectionPng(
  snapshot: OcrSnapshot,
  bounds: CaptureBounds
): Buffer {
  if (snapshot.pixels) {
    return cropBgraSelectionPng(
      snapshot.pixels.data,
      snapshot.pixels.width,
      snapshot.pixels.height,
      snapshot.source,
      bounds,
      snapshot.bounds
    )
  }
  const { width, height } = snapshot.image.getSize()
  const rect = resolveSnapshotCropRect(snapshot.source, bounds, snapshot.bounds, width, height)
  // 直接使用 Chromium 原生 nativeImage 裁剪与 PNG 编码，绕过 getBitmap() 在 Retina
  // 显示器上返回物理像素与 getSize() 逻辑点数不匹配导致的像素错乱问题。
  return snapshot.image.crop(rect).toPNG()
}


/**
 * 采集 OCR 框选区域 PNG。macOS 优先使用 ScreenCaptureKit，Windows 优先使用 GDI，
 * 其余平台使用 Electron desktopCapturer。
 * @param bounds 全局屏幕坐标下的框选区域。
 * @param settings 当前设置。
 * @returns PNG 图片字节。
 * @author zhenghq
 */
export async function captureOcrSelectionPng(bounds: CaptureBounds, settings: Settings): Promise<Buffer> {
  if (process.platform === 'darwin') {
    const captured = await captureMacRegionAsPng(bounds)
    await logOcrCaptureDiagnostic(captured.png, bounds, captured.source)
    return captured.png
  }
  if (process.platform === 'win32') {
    // Windows 优先 GDI 原生采集；失败回退 helper exe / PowerShell，避免 DXGI 行错位彩条。
    const captured = await captureWindowsOcrRegion(bounds)
    await logOcrCaptureDiagnostic(captured.png, bounds, captured.source)
    return captured.png
  }
  const image = await captureRegionAsPng(bounds, { ocrScale: 1 }, {
    getSources: (options) => desktopCapturer.getSources(options as SourcesOptions),
    getDisplayNearestPoint: (point) => screen.getDisplayNearestPoint(point),
    getPrimaryDisplay: () => screen.getPrimaryDisplay(),
    platform: process.platform
  })
  await logOcrCaptureDiagnostic(image.png, bounds, 'electron-desktopCapturer')
  return image.png
}


/**
 * 从已采集的 OCR 屏幕快照中裁剪用户确认的区域，并保持原始分辨率。
 *
 * 本入口是翻译流程的专用路径，成功裁剪后会消费（释放）快照；识别、复制图片与保存图片
 * 走的 cropCurrentOcrSelectionPng / cropCurrentOcrSelectionPngFast 只读不消费，
 * 保证同一会话内这些动作可以多次读取同一份快照。
 * @param bounds 用户确认的全局屏幕坐标区域。
 * @returns 原始分辨率的裁剪 PNG 图片字节。
 * @author zhenghq
 */
export async function cropOcrSnapshotSelection(bounds: CaptureBounds): Promise<Buffer> {
  const snapshot = latestOcrSnapshot
  if (!snapshot) {
    throw new ScreenCaptureError('no-source', t('error.screenshotExpired'))
  }
  // 只裁选区再编码：整屏 decodePng / encodePng 在 2K/4K 上各要数百毫秒，属于纯浪费。
  const png = cropSnapshotSelectionPng(snapshot, bounds)
  latestOcrSnapshot = null
  await logOcrCaptureDiagnostic(png, bounds, `${snapshot.source}-crop`)
  return png
}


/**
 * 从当前 OCR 屏幕快照中裁剪用户当前调整后的选区，不消费快照、不重新截屏。
 * 识别、复制图片和保存图片统一走此入口，保证三个动作针对同一选区；
 * OCR 放大由后续识别入口统一执行。
 * @param value Renderer 提交的选区矩形（截图窗口内逻辑坐标）。
 * @returns 保持原始分辨率的裁剪 PNG 图片字节。
 * @author zhenghq
 */
export function cropCurrentOcrSelectionPng(value: unknown): Buffer {
  const bounds = normalizeOcrSelectionBounds(value)
  if (!bounds) {
    throw new ScreenshotSelectionError('invalid-selection', t('error.invalidSelection'))
  }
  const snapshot = latestOcrSnapshot
  if (!snapshot) {
    throw new ScreenshotSelectionError('snapshot-expired', t('error.screenshotExpired'))
  }
  return cropSnapshotSelectionPng(snapshot, bounds)
}


/**
 * 从当前 OCR 屏幕快照中快速裁剪用户当前调整后的选区：
 * 使用 Chromium 原生 nativeImage 裁剪并编码 PNG，不做 OCR 放大预处理，
 * 避免主线程被 JS 版 PNG 解码与双线性缩放阻塞，供复制/保存动作使用。
 * @param value Renderer 提交的选区矩形（截图窗口内逻辑坐标）。
 * @returns 原分辨率裁剪后的 PNG 图片字节。
 * @author zhenghq
 */
export function cropCurrentOcrSelectionPngFast(value: unknown): Buffer {
  const bounds = normalizeOcrSelectionBounds(value)
  if (!bounds) {
    throw new ScreenshotSelectionError('invalid-selection', t('error.invalidSelection'))
  }
  const snapshot = latestOcrSnapshot
  if (!snapshot) {
    throw new ScreenshotSelectionError('snapshot-expired', t('error.screenshotExpired'))
  }
  const { width, height } = snapshot.image.getSize()
  const cropRect = resolveSnapshotCropRect(snapshot.source, bounds, snapshot.bounds, width, height)
  return snapshot.image.crop(cropRect).toPNG()
}


/**
 * 判断截图窗口是否仍然持有指定请求：窗口未销毁且请求未被取消/关闭清理。
 * @param requestId Renderer 生成的请求 ID。
 * @returns 请求是否仍然有效。
 * @author zhenghq
 */
export function isScreenshotOcrRequestActive(requestId: string, sessionId: number): boolean {
  return activeScreenshotOcrRequests.get(requestId) === sessionId &&
    sessionId === ocrSelectionSessionSeq &&
    Boolean(ocrSelectionWin && !ocrSelectionWin.isDestroyed())
}


/**
 * 校验截图覆盖窗口 IPC 来源。
 * @param event IPC 事件。
 * @returns 来源为当前 OCR 覆盖窗口时返回 true。
 * @author zhenghq
 */
export function isOcrSelectionSender(event: Electron.IpcMainEvent | Electron.IpcMainInvokeEvent): boolean {
  return Boolean(
    ocrSelectionWin &&
    !ocrSelectionWin.isDestroyed() &&
    BrowserWindow.fromWebContents(event.sender) === ocrSelectionWin
  )
}


/**
 * 将截图动作异常转换为细分错误码。
 * @param error 捕获到的异常。
 * @returns 截图动作细分错误码。
 * @author zhenghq
 */
export function resolveScreenshotActionErrorCode(error: unknown): ScreenshotOcrErrorCode {
  if (error instanceof ScreenshotSelectionError) return error.code
  if (error instanceof OcrEngineError) return error.code
  if (error instanceof ScreenCaptureError) {
    return error.code === 'permission' ? 'permission' : 'snapshot-expired'
  }
  return 'engine-unavailable'
}


/**
 * 向截图窗口发送文字识别结果，仅在请求仍有效时写回，避免旧回调覆盖新会话。
 * @param result 识别结果事件负载。
 * @returns 无返回值。
 * @author zhenghq
 */
export function sendScreenshotRecognizeResult(result: {
  requestId: string
  sessionId?: number
  ok: boolean
  text?: string
  engine?: 'system' | 'paddle' | 'tesseract'
  code?: ScreenshotOcrErrorCode
  error?: string
}): void {
  const sessionId = result.sessionId ?? ocrSelectionSessionSeq
  if (!isScreenshotOcrRequestActive(result.requestId, sessionId)) return
  ocrSelectionWin?.webContents.send('ocr-selection:recognize-result', { ...result, sessionId })
}


/**
 * 向截图窗口发送图片复制/保存动作反馈，仅在请求仍有效时写回。
 * @param result 动作反馈事件负载。
 * @returns 无返回值。
 * @author zhenghq
 */
export function sendScreenshotActionResult(result: {
  requestId: string
  sessionId?: number
  action: 'copy-image' | 'save-image'
  ok: boolean
  canceled?: boolean
  filePath?: string
  code?: ScreenshotOcrErrorCode
  error?: string
}): void {
  const sessionId = result.sessionId ?? ocrSelectionSessionSeq
  if (!isScreenshotOcrRequestActive(result.requestId, sessionId)) return
  ocrSelectionWin?.webContents.send('ocr-selection:action-result', { ...result, sessionId })
}


/**
 * 处理截图“文字识别”动作：裁剪当前选区并执行 OCR，只回传文本、引擎与错误状态。
 * 截图窗口保持打开，原始 PNG 不发送给 Renderer。
 * @param value Renderer 提交的截图动作请求负载。
 * @returns 识别流程完成后的 Promise。
 * @author zhenghq
 */
export async function recognizeOcrSelectionAction(value: unknown): Promise<void> {
  const request = normalizeScreenshotActionRequest(value)
  if (!request || !isCurrentScreenshotRequest(request, ocrSelectionSessionSeq)) return
  const settings = getSettings()
  try {
    // 先归一化到全局屏幕坐标，缓存键与翻译动作使用同一坐标系；
    // 若等到识别结束后再归一化，期间窗口移动会让两边键不一致而永远无法命中。
    const sessionBounds = normalizeOcrSelectionBounds(request.bounds)
    const png = cropCurrentOcrSelectionPng(request.bounds)
    const dispatcher = await createOcrDispatcher(settings)
    const ocr = await recognizeAdaptiveOcr(
      {
        imageBytes: png,
        maxScale: settings.ocrScale,
        language: settings.ocrLang
      },
      {
        recognize: (preparedImageBytes) =>
          dispatcher.recognize({
            imageBytes: preparedImageBytes,
            language: settings.ocrLang,
            timeoutMs: OCR_TIMEOUT_MS
          }, resolveOcrEnginePreference(settings))
      }
    )
    const text = cleanOcrText(ocr.text ?? '')
    // 只有非空文本才写入会话缓存：空结果可能是引擎瞬时波动，
    // 缓存它会让后续翻译直接判空，失去重试机会。
    if (text) {
      if (sessionBounds) {
        ocrSessionResultCache.set(
          buildOcrSessionResultKey(request.sessionId, sessionBounds, settings),
          // 缓存原始识别结果：翻译管道会重新清洗并计算质量分，
          // 若提前写入清洗文本会丢失弹窗用于排查的 ocrRawText。
          ocr
        )
      }
    }
    sendScreenshotRecognizeResult(
      text
        ? { requestId: request.requestId, sessionId: request.sessionId, ok: true, text, engine: ocr.engine }
        : { requestId: request.requestId, sessionId: request.sessionId, ok: false, code: 'empty', error: t('error.noRecognizedText') }
    )
  } catch (error) {
    sendScreenshotRecognizeResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      ok: false,
      code: resolveScreenshotActionErrorCode(error),
      error: error instanceof Error ? error.message : t('error.ocrFailed')
    })
  } finally {
    activeScreenshotOcrRequests.delete(request.requestId)
  }
}


/**
 * 处理截图“翻译”动作：沿用现有截图 OCR 翻译流程，隐藏截图窗口并打开翻译窗口。
 * @param value Renderer 提交的截图动作请求负载。
 * @returns 翻译流程完成后的 Promise。
 * @author zhenghq
 */
export async function translateOcrSelectionAction(value: unknown): Promise<void> {
  const request = normalizeScreenshotActionRequest(value)
  if (!request || !isCurrentScreenshotRequest(request, ocrSelectionSessionSeq)) return
  activeScreenshotOcrRequests.clear()
  await submitOcrSelection(request.bounds)
}

/**
 * 处理截图“复制图片”动作：将当前选区 PNG 写入系统图片剪贴板，成功后退出截图。
 * @param value Renderer 提交的截图动作请求负载。
 * @returns 复制流程完成后的 Promise。
 * @author zhenghq
 */
export async function copyOcrSelectionImageAction(value: unknown): Promise<void> {
  const request = normalizeScreenshotActionRequest(value)
  if (!request || !isCurrentScreenshotRequest(request, ocrSelectionSessionSeq)) return
  try {
    // 复制图片使用原分辨率与 Chromium 原生裁剪，跳过 OCR 放大预处理以保持主线程响应。
    const png = cropCurrentOcrSelectionPngFast(request.bounds)
    clipboard.writeImage(nativeImage.createFromBuffer(png))
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'copy-image',
      ok: true
    })
    // 复制成功后结束截图会话：先释放快照与全局划词监听，
    // 提示由独立 toast 窗口展示，覆盖窗口由 Renderer 收到回执后淡出关闭。
    showScreenshotToast(t('toast.copiedToClipboard'), 1500)
    finishScreenshotSession()
  } catch (error) {
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'copy-image',
      ok: false,
      code: error instanceof ScreenshotSelectionError || error instanceof ScreenCaptureError
        ? resolveScreenshotActionErrorCode(error)
        : 'clipboard-write-failed',
      error: error instanceof Error ? error.message : t('error.copyImageFailed')
    })
  } finally {
    activeScreenshotOcrRequests.delete(request.requestId)
  }
}


/**
 * 处理截图“保存到本地”动作：先弹出系统保存对话框，用户确认路径后再裁剪当前选区并写入 PNG，
 * 避免大图编码阻塞保存地址框的显示；取消对话框不视为错误并保持窗口打开，保存成功后退出截图。
 * @param value Renderer 提交的截图动作请求负载。
 * @returns 保存流程完成后的 Promise。
 * @author zhenghq
 */
export async function saveOcrSelectionImageAction(value: unknown): Promise<void> {
  const request = normalizeScreenshotActionRequest(value)
  if (!request || !isCurrentScreenshotRequest(request, ocrSelectionSessionSeq)) return
  try {
    const win = ocrSelectionWin && !ocrSelectionWin.isDestroyed() ? ocrSelectionWin : undefined
    const result = win
      ? await dialog.showSaveDialog(win, {
          defaultPath: buildScreenshotSaveFileName(),
          filters: [{ name: t('screenshot.pngFilter'), extensions: ['png'] }]
        })
      : await dialog.showSaveDialog({
          defaultPath: buildScreenshotSaveFileName(),
        filters: [{ name: t('screenshot.pngFilter'), extensions: ['png'] }]
      })
    // 保存对话框阻塞期间窗口可能已关闭或请求已失效，仅写回仍有效的请求。
    if (result.canceled || !result.filePath) {
      sendScreenshotActionResult({
        requestId: request.requestId,
        sessionId: request.sessionId,
        action: 'save-image',
        ok: true,
        canceled: true
      })
      return
    }
    if (!isScreenshotOcrRequestActive(request.requestId, request.sessionId)) return
    // 用户确认路径后再执行同步裁剪和 PNG 编码，避免保存地址框出现前被大图处理阻塞。
    // 保存图片使用原分辨率与 Chromium 原生裁剪，跳过 OCR 放大预处理。
    const png = cropCurrentOcrSelectionPngFast(request.bounds)
    await writeFile(result.filePath, png)
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'save-image',
      ok: true,
      filePath: result.filePath
    })
    // 保存成功后结束截图会话：先释放快照与全局划词监听，
    // 提示由独立 toast 窗口展示，覆盖窗口由 Renderer 收到回执后淡出关闭。
    showScreenshotToast(t('toast.savedToDisk'), 1500)
    finishScreenshotSession()
  } catch (error) {
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'save-image',
      ok: false,
      code: error instanceof ScreenshotSelectionError || error instanceof ScreenCaptureError
        ? resolveScreenshotActionErrorCode(error)
        : 'save-failed',
      error: error instanceof Error ? error.message : t('error.saveImageFailed')
    })
  } finally {
    activeScreenshotOcrRequests.delete(request.requestId)
  }
}


/**
 * 处理带标注截图“复制图片”动作：校验 Renderer 合成的 PNG 后写入系统剪贴板。
 * @param value Renderer 提交的带标注导出请求。
 * @returns 复制流程完成后的 Promise。
 * @author zhenghq
 */
export async function copyAnnotatedOcrSelectionImageAction(value: unknown): Promise<void> {
  const validated = validateAnnotatedExportPayload(value)
  if (!validated.ok) {
    sendScreenshotActionResult({
      requestId: typeof (value as { requestId?: unknown })?.requestId === 'string'
        ? (value as { requestId: string }).requestId
        : '',
      action: 'copy-image',
      ok: false,
      code: 'invalid-export-payload',
      error: validated.error
    })
    return
  }
  const request = validated.request
  if (!isCurrentScreenshotRequest(request, ocrSelectionSessionSeq)) return
  try {
    clipboard.writeImage(nativeImage.createFromBuffer(request.png))
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'copy-image',
      ok: true
    })
    showScreenshotToast(t('toast.copiedToClipboard'), 1500)
    finishScreenshotSession()
  } catch (error) {
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'copy-image',
      ok: false,
      code: 'clipboard-write-failed',
      error: error instanceof Error ? error.message : t('error.copyImageFailed')
    })
  } finally {
    activeScreenshotOcrRequests.delete(request.requestId)
  }
}


/**
 * 处理带标注截图“保存到本地”动作：校验 PNG、弹出保存对话框并写入文件。
 * @param value Renderer 提交的带标注导出请求。
 * @returns 保存流程完成后的 Promise。
 * @author zhenghq
 */
export async function saveAnnotatedOcrSelectionImageAction(value: unknown): Promise<void> {
  const validated = validateAnnotatedExportPayload(value)
  if (!validated.ok) {
    sendScreenshotActionResult({
      requestId: typeof (value as { requestId?: unknown })?.requestId === 'string'
        ? (value as { requestId: string }).requestId
        : '',
      action: 'save-image',
      ok: false,
      code: 'invalid-export-payload',
      error: validated.error
    })
    return
  }
  const request = validated.request
  if (!isCurrentScreenshotRequest(request, ocrSelectionSessionSeq)) return
  try {
    const win = ocrSelectionWin && !ocrSelectionWin.isDestroyed() ? ocrSelectionWin : undefined
    const result = win
      ? await dialog.showSaveDialog(win, {
          defaultPath: buildScreenshotSaveFileName(),
          filters: [{ name: t('screenshot.pngFilter'), extensions: ['png'] }]
        })
      : await dialog.showSaveDialog({
          defaultPath: buildScreenshotSaveFileName(),
          filters: [{ name: t('screenshot.pngFilter'), extensions: ['png'] }]
        })
    if (result.canceled || !result.filePath) {
      sendScreenshotActionResult({
        requestId: request.requestId,
        sessionId: request.sessionId,
        action: 'save-image',
        ok: true,
        canceled: true
      })
      return
    }
    if (!isScreenshotOcrRequestActive(request.requestId, request.sessionId)) return
    await writeFile(result.filePath, request.png)
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'save-image',
      ok: true,
      filePath: result.filePath
    })
    showScreenshotToast(t('toast.savedToDisk'), 1500)
    finishScreenshotSession()
  } catch (error) {
    sendScreenshotActionResult({
      requestId: request.requestId,
      sessionId: request.sessionId,
      action: 'save-image',
      ok: false,
      code: 'save-failed',
      error: error instanceof Error ? error.message : t('error.saveImageFailed')
    })
  } finally {
    activeScreenshotOcrRequests.delete(request.requestId)
  }
}
