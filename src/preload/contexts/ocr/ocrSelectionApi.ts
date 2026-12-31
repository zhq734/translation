/**
 * 截图 OCR 框选与结果面板相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import { invokeOcrPanelTranslation } from './ocrPanelTranslation'
import type {
  Api,
  OcrPanelPinRequest,
  OcrSelectionBeginPayload,
  OcrSelectionBounds,
  OcrSelectionFailedPayload,
  OcrSelectionReadyPayload,
  OcrSelectionSnapshotPayload,
  PopupAutoSizeRequest,
  ScreenshotAnnotatedExportRequest,
  ScreenshotExportImageRequest,
  ScreenshotExportImageResult,
  ScreenshotOcrActionResult,
  ScreenshotOcrActionRequest,
  ScreenshotOcrRecognizeResult
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const ocrSelectionApi = {
  /**
   * 请求主进程打开 OCR 框选窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  openOcrSelection() {
    ipcRenderer.send('ocr-selection:open')
  },
  /**
   * 请求主进程读取剪贴板图片并进行 OCR 翻译。
   * @returns 无返回值。
   * @author zhenghq
   */
  translateClipboardImage() {
    ipcRenderer.send('ocr-clipboard:translate')
  },
  /**
   * 订阅 OCR 框选模式开始通知：覆盖窗口已显示但屏幕快照尚未就绪。
   * @param callback 框选开始回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrSelectionBegin(callback: (payload: OcrSelectionBeginPayload) => void) {
    const listener = (_event: unknown, payload: OcrSelectionBeginPayload): void => callback(payload)
    ipcRenderer.on('ocr-selection:begin', listener)
    return () => ipcRenderer.removeListener('ocr-selection:begin', listener)
  },
  /**
   * 确认 Renderer 已清理旧截图会话并完成新会话初始化。
   * @param payload 当前截图会话序号。
   * @returns 无返回值。
   * @author zhenghq
   */
  confirmOcrSelectionReady(payload: OcrSelectionReadyPayload) {
    ipcRenderer.send('ocr-selection:ready', payload)
  },
  /**
   * 订阅 OCR 屏幕快照就绪通知，用于填充覆盖层背景图。
   * @param callback 快照就绪回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrSelectionSnapshot(callback: (payload: OcrSelectionSnapshotPayload) => void) {
    const listener = (_event: unknown, payload: OcrSelectionSnapshotPayload): void => callback(payload)
    ipcRenderer.on('ocr-selection:snapshot', listener)
    return () => ipcRenderer.removeListener('ocr-selection:snapshot', listener)
  },
  /**
   * 订阅 OCR 屏幕采集失败通知，覆盖窗口需立即退出框选模式。
   * @param callback 采集失败回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrSelectionFailed(callback: (payload: OcrSelectionFailedPayload) => void) {
    const listener = (_event: unknown, payload: OcrSelectionFailedPayload): void => callback(payload)
    ipcRenderer.on('ocr-selection:failed', listener)
    return () => ipcRenderer.removeListener('ocr-selection:failed', listener)
  },
  /**
   * 提交 OCR 框选截图区域。
   * @param bounds 框选区域。
   * @returns 无返回值。
   * @author zhenghq
   */
  submitOcrSelection(bounds: OcrSelectionBounds) {
    ipcRenderer.send('ocr-selection:submit', bounds)
  },
  /**
   * 取消 OCR 框选。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelOcrSelection() {
    ipcRenderer.send('ocr-selection:cancel')
  },
  /**
   * 请求对当前截图选区执行文字识别，不关闭截图窗口。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  recognizeOcrSelection(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:recognize', request)
  },
  /**
   * 请求将当前截图选区送入现有 OCR 翻译流程。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  translateOcrSelection(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:translate', request)
  },
  /** 将识别结果转为独立置顶窗口；参数为结果数据，返回创建完成状态。@author zhenghq */
  pinOcrPanel(payload: OcrPanelPinRequest): Promise<void> {
    return ipcRenderer.invoke('ocr-selection:panel-pin', payload)
  },
  /** 获取独立 OCR 窗口数据；返回当前窗口数据或空值。@author zhenghq */
  getPinnedOcrPanel(): Promise<OcrPanelPinRequest | null> {
    return ipcRenderer.invoke('ocr-result:init')
  },
  /** 通知独立 OCR 内容首帧已就绪；无参数和返回值。@author zhenghq */
  notifyPinnedOcrPanelReady(): void {
    ipcRenderer.send('ocr-result:ready')
  },
  /** 翻译独立窗口原文；参数为原文与增量回调，返回完整译文。@author zhenghq */
  translatePinnedOcrText(text: string, onDelta: (delta: string) => void): Promise<string> {
    return invokeOcrPanelTranslation('ocr-result:translate', { text }, onDelta)
  },
  /** 设置独立窗口置顶状态；参数为状态，无返回值。@author zhenghq */
  setPinnedOcrPanel(pinned: boolean): void {
    ipcRenderer.send('ocr-result:set-pinned', pinned)
  },
  /** 缩放独立 OCR 窗口并保留当前位置；参数为目标逻辑尺寸，无返回值。@author zhenghq */
  resizePinnedOcrPanel(size: PopupAutoSizeRequest): void {
    ipcRenderer.send('ocr-result:resize', size)
  },
  /** 关闭独立 OCR 窗口；无返回值。@author zhenghq */
  closePinnedOcrPanel(): void {
    ipcRenderer.send('ocr-result:close')
  },
  /** 在截图面板翻译文字。@param text OCR 原文。@param sessionId 当前会话。@param onDelta 增量回调。@returns 完整译文。@author zhenghq */
  translateOcrPanelText(text: string, sessionId: number, onDelta: (delta: string) => void): Promise<string> {
    return invokeOcrPanelTranslation('ocr-selection:panel-translate', { text, sessionId }, onDelta)
  },
  /**
   * 请求将当前截图选区图片复制到系统剪贴板。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  copyOcrSelectionImage(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:copy-image', request)
  },
  /**
   * 请求将当前截图选区图片保存到本地磁盘。
   * @param request 截图动作请求负载。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveOcrSelectionImage(request: ScreenshotOcrActionRequest) {
    ipcRenderer.send('ocr-selection:save-image', request)
  },
  /**
   * 请求将 Renderer 合成的带标注 PNG 复制到系统剪贴板。
   * @param request 带标注导出请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  copyAnnotatedOcrSelectionImage(request: ScreenshotAnnotatedExportRequest) {
    ipcRenderer.send('ocr-selection:copy-annotated-image', request)
  },
  /**
   * 请求将 Renderer 合成的带标注 PNG 保存到本地磁盘。
   * @param request 带标注导出请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  saveAnnotatedOcrSelectionImage(request: ScreenshotAnnotatedExportRequest) {
    ipcRenderer.send('ocr-selection:save-annotated-image', request)
  },
  /**
   * 请求主进程按当前选区返回原始分辨率 PNG，供带标注导出合成底图。
   * @param request 原图导出请求负载。
   * @returns 原始分辨率选区 PNG 字节。
   * @author zhenghq
   */
  requestOcrSelectionExportImage(
    request: ScreenshotExportImageRequest
  ): Promise<ScreenshotExportImageResult> {
    return ipcRenderer.invoke('ocr-selection:export-image', request)
  },
  /**
   * 订阅截图文字识别结果事件。
   * @param callback 识别结果回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrRecognizeResult(callback: (result: ScreenshotOcrRecognizeResult) => void) {
    const listener = (_event: unknown, result: ScreenshotOcrRecognizeResult): void =>
      callback(result)
    ipcRenderer.on('ocr-selection:recognize-result', listener)
    return () => ipcRenderer.removeListener('ocr-selection:recognize-result', listener)
  },
  /**
   * 订阅截图图片复制/保存动作反馈事件。
   * @param callback 动作反馈回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onOcrActionResult(callback: (result: ScreenshotOcrActionResult) => void) {
    const listener = (_event: unknown, result: ScreenshotOcrActionResult): void =>
      callback(result)
    ipcRenderer.on('ocr-selection:action-result', listener)
    return () => ipcRenderer.removeListener('ocr-selection:action-result', listener)
  },
} satisfies Partial<Api>
