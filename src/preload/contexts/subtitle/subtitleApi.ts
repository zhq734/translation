/**
 * 实时字幕相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  RealtimeSubtitleDragHitArea,
  RealtimeSubtitleMouseInteractionScope,
  RealtimeSubtitlePointerPoint,
  RealtimeSubtitleSnapshot,
  RealtimeSubtitleViewModel,
  RealtimeSubtitleWindowAppearance,
  RealtimeSubtitleWindowMoveRequest
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const subtitleApi = {
  /**
   * 启动实时字幕采集与翻译。
   * @returns 启动后的字幕快照。
   * @author zhenghq
   */
  startRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:start'),
  /**
   * 停止实时字幕采集并释放音频资源。
   * @returns 停止后的字幕快照。
   * @author zhenghq
   */
  stopRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:stop'),
  /**
   * 暂停实时字幕识别。
   * @returns 暂停后的字幕快照。
   * @author zhenghq
   */
  pauseRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:pause'),
  /**
   * 恢复实时字幕识别。
   * @returns 恢复后的字幕快照。
   * @author zhenghq
   */
  resumeRealtimeSubtitle: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:resume'),
  /**
   * 读取实时字幕当前状态。
   * @returns 当前字幕快照。
   * @author zhenghq
   */
  getRealtimeSubtitleStatus: (): Promise<RealtimeSubtitleSnapshot> =>
    ipcRenderer.invoke('subtitle:get-status'),
  /**
   * 打开 macOS 屏幕录制权限设置页。
   * @returns 打开完成后的 Promise。
   * @author zhenghq
   */
  openRealtimeSubtitleScreenRecordingSettings: (): Promise<void> =>
    ipcRenderer.invoke('subtitle:open-screen-recording-settings'),
  /**
   * 订阅实时字幕快照。
   * @param callback 字幕快照回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitleUpdate(callback: (snapshot: RealtimeSubtitleSnapshot) => void) {
    const listener = (_event: unknown, snapshot: RealtimeSubtitleSnapshot): void => callback(snapshot)
    ipcRenderer.on('subtitle:update', listener)
    return () => ipcRenderer.removeListener('subtitle:update', listener)
  },
  /**
   * 订阅字幕窗专用视图模型。
   * @param callback 视图模型回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitleViewModel(callback: (viewModel: RealtimeSubtitleViewModel) => void) {
    const listener = (_event: unknown, viewModel: RealtimeSubtitleViewModel): void => callback(viewModel)
    ipcRenderer.on('subtitle:view-model', listener)
    return () => ipcRenderer.removeListener('subtitle:view-model', listener)
  },
  /**
   * 订阅字幕窗外观设置。
   * @param callback 外观设置回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitleAppearance(
    callback: (appearance: RealtimeSubtitleWindowAppearance) => void
  ) {
    const listener = (_event: unknown, appearance: RealtimeSubtitleWindowAppearance): void =>
      callback(appearance)
    ipcRenderer.on('subtitle:appearance', listener)
    return () => ipcRenderer.removeListener('subtitle:appearance', listener)
  },
  /**
   * 订阅主进程轮询到的全局指针位置。
   * @param callback 指针位置回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onRealtimeSubtitlePointerPoint(callback: (point: RealtimeSubtitlePointerPoint) => void) {
    const listener = (_event: unknown, point: RealtimeSubtitlePointerPoint): void => {
      if (
        Number.isFinite(point?.x) &&
        Number.isFinite(point.y) &&
        typeof point.insideDragArea === 'boolean'
      ) callback(point)
    }
    ipcRenderer.on('subtitle:pointer-point', listener)
    return () => ipcRenderer.removeListener('subtitle:pointer-point', listener)
  },
  /**
   * 切换字幕窗局部鼠标交互，使点击穿透模式下仍可操作右上角工具栏。
   * @param active 是否进入交互状态。
   * @param scope 交互范围。
   * @returns 无返回值。
   * @author zhenghq
   */
  setRealtimeSubtitleMouseInteraction(
    active: boolean,
    scope: RealtimeSubtitleMouseInteractionScope = 'toolbar'
  ): void {
    ipcRenderer.send('subtitle:mouse-interaction', active, scope)
  },
  /**
   * 将字幕窗移动到新的全局位置。
   * @param request 窗口拖动请求。
   * @returns 无返回值。
   * @author zhenghq
   */
  moveRealtimeSubtitleWindow(request: RealtimeSubtitleWindowMoveRequest): void {
    ipcRenderer.send('subtitle:move-window', request)
  },
  /**
   * 同步拖拽按钮真实矩形，让主进程在点击穿透模式下准确放行鼠标。
   * @param area 相对字幕窗口内容区的拖拽按钮矩形。
   * @returns 无返回值。
   * @author zhenghq
   */
  setRealtimeSubtitleDragHitArea(area: RealtimeSubtitleDragHitArea): void {
    ipcRenderer.send('subtitle:drag-hit-area', area)
  },
  /**
   * 同步字幕卡片真实矩形，让主进程只拦截字幕框内部的鼠标事件。
   * @param area 相对字幕窗口内容区的字幕卡片矩形。
   * @returns 无返回值。
   * @author zhenghq
   */
  setRealtimeSubtitleCardHitArea(area: RealtimeSubtitleDragHitArea): void {
    ipcRenderer.send('subtitle:card-hit-area', area)
  },
} satisfies Partial<Api>
