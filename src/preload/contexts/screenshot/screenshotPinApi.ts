/**
 * 截图贴图相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  ScreenshotPinContextMenuRequest,
  ScreenshotPinCreateRequest,
  ScreenshotPinCreateResult,
  ScreenshotPinDragRequest,
  ScreenshotPinInitPayload,
  ScreenshotPinWheelRequest
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const screenshotPinApi = {
  /**
   * 将当前带标注截图创建为独立置顶贴图窗口。
   * @param request 贴图创建请求。
   * @returns 创建结果与当前贴图数量。
   * @author zhenghq
   */
  createScreenshotPin(request: ScreenshotPinCreateRequest): Promise<ScreenshotPinCreateResult> {
    return ipcRenderer.invoke('ocr-selection:create-pin', request)
  },
  /**
   * 拖动指定贴图到新的全局位置。
   * @param request 拖动请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  dragScreenshotPin(request: ScreenshotPinDragRequest) {
    ipcRenderer.send('screenshot-pin:drag', request)
  },
  /**
   * 调整指定贴图的缩放或透明度。
   * @param request 滚轮请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  wheelScreenshotPin(request: ScreenshotPinWheelRequest) {
    ipcRenderer.send('screenshot-pin:wheel', request)
  },
  /**
   * 关闭指定贴图。
   * @param pinId 贴图实例标识。
   * @returns 无返回值。
   * @author zhenghq
   */
  closeScreenshotPin(pinId: number) {
    ipcRenderer.send('screenshot-pin:close', pinId)
  },
  /**
   * 打开指定贴图的右键菜单。
   * @param request 菜单请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  showScreenshotPinContextMenu(request: ScreenshotPinContextMenuRequest) {
    ipcRenderer.send('screenshot-pin:context-menu', request)
  },
  /**
   * 订阅贴图窗口初始化负载。
   * @param callback 初始化回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onScreenshotPinInit(callback: (payload: ScreenshotPinInitPayload) => void) {
    const listener = (_event: unknown, payload: ScreenshotPinInitPayload): void => callback(payload)
    ipcRenderer.on('screenshot-pin:init', listener)
    return () => ipcRenderer.removeListener('screenshot-pin:init', listener)
  },
} satisfies Partial<Api>
