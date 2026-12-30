/**
 * 翻译弹窗与主界面交互相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  ManualTranslateRequest,
  PopupAutoSizeRequest,
  PopupLanguageInteractionScope,
  TranslateDeltaPayload,
  TranslatePayload
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const popupApi = {
  /**
   * 订阅翻译结果。
   * @param callback 翻译负载回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onResult(callback: (payload: TranslatePayload) => void) {
    const listener = (_event: unknown, payload: TranslatePayload): void => callback(payload)
    ipcRenderer.on('translate:result', listener)
    return () => ipcRenderer.removeListener('translate:result', listener)
  },
  /**
   * 订阅流式翻译增量。
   * @param callback 增量负载回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onTranslateDelta(callback: (payload: TranslateDeltaPayload) => void) {
    const listener = (_event: unknown, payload: TranslateDeltaPayload): void => callback(payload)
    ipcRenderer.on('translate:delta', listener)
    return () => ipcRenderer.removeListener('translate:delta', listener)
  },
  /**
   * 订阅主进程打开手动翻译模式的通知。
   * @param callback 手动翻译打开回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onManualTranslateOpen(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('manual-translate:open', listener)
    return () => ipcRenderer.removeListener('manual-translate:open', listener)
  },
  /**
   * 订阅主进程切回划词翻译模式的通知。
   * @param callback 划词模式打开回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onSelectionMode(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('popup:selection-mode', listener)
    return () => ipcRenderer.removeListener('popup:selection-mode', listener)
  },
  /**
   * 请求主进程显示并固定手动翻译模式。
   * @returns 无返回值。
   * @author zhenghq
   */
  openManualTranslate() {
    ipcRenderer.send('manual-translate:open-request')
  },
  /**
   * 复制文本到系统剪贴板。
   * @param text 待复制文本。
   * @returns 系统剪贴板写入完成；失败时拒绝。
   * @author zhenghq
   */
  copy(text: string): Promise<void> {
    return ipcRenderer.invoke('popup:copy', text)
  },
  /**
   * 读取系统剪贴板中的纯文本。
   * @returns 剪贴板文本；无文本时返回空字符串。
   * @author zhenghq
   */
  readClipboardText(): Promise<string> {
    return ipcRenderer.invoke('clipboard:read-text')
  },
  /**
   * 关闭翻译弹窗。
   * @returns 无返回值。
   * @author zhenghq
   */
  hide() {
    ipcRenderer.send('popup:hide')
  },
  /**
   * 通知主进程语言选择器进入或退出交互保护期。
   * @param active 语言选择器是否正在交互或重译。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPopupLanguageInteraction(active: boolean, scope: PopupLanguageInteractionScope = 'selector'): void {
    ipcRenderer.send('popup:language-interaction', active, scope)
  },
  /**
   * 请求主进程按内容自然尺寸调整弹窗大小。
   * @param size 目标尺寸。
   * @returns 无返回值。
   * @author zhenghq
   */
  resizePopup(size: PopupAutoSizeRequest) {
    ipcRenderer.send('popup:resize', size)
  },
  /**
   * 用户拖动右下角时请求调整弹窗尺寸，不受内容自适应上限约束。
   * @param size 用户目标尺寸。
   * @returns 无返回值。
   * @author zhenghq
   */
  resizePopupManually(size: PopupAutoSizeRequest) {
    ipcRenderer.send('popup:resize-manual', size)
  },
  /**
   * 从翻译弹窗打开设置窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  openSettings() {
    ipcRenderer.send('settings:open')
  },
  /**
   * 通知主进程设置窗口已收到真实指针按下。
   *
   * 后台设置页可能被临时撤销可聚焦性，全局钩子无法可靠区分窗口矩形重叠与
   * 真实点击；由设置页 renderer 回执才能安全恢复输入能力。
   * @returns 无返回值。
   * @author zhenghq
   */
  notifySettingsWindowPointerDown() {
    ipcRenderer.send('settings:pointerdown')
  },
  /**
   * 打开或聚焦独立文档翻译工作台。
   * @returns 无返回值。
   * @author zhenghq
   */
  openDocumentWorkspace() {
    ipcRenderer.send('document:open')
  },
  /**
   * 设置翻译弹窗是否固定。
   * @param pinned 是否固定弹窗。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPinned(pinned: boolean) {
    ipcRenderer.send('popup:set-pinned', pinned)
  },
  /**
   * 订阅翻译弹窗固定状态变化。
   * @param callback 固定状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPinnedChanged(callback: (pinned: boolean) => void) {
    const listener = (_event: unknown, pinned: boolean): void => callback(pinned)
    ipcRenderer.on('popup:pinned', listener)
    return () => ipcRenderer.removeListener('popup:pinned', listener)
  },
  /**
   * 订阅人工调整尺寸后的锁定通知，停止渲染进程内容自适应测量。
   * @param callback 尺寸被人工锁定时的回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPopupSizeLocked(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('popup:size-locked', listener)
    return () => ipcRenderer.removeListener('popup:size-locked', listener)
  },
  /**
   * 订阅主进程完成弹窗隐藏的通知。
   * @param callback 弹窗隐藏后的清理回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onPopupHidden(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('popup:hidden', listener)
    return () => ipcRenderer.removeListener('popup:hidden', listener)
  },
  /**
   * 使用手动语言偏好重新翻译当前文本。
   * @param sourceLang 源语言偏好。
   * @param targetLang 目标语言偏好。
   * @param origin 当前翻译来源。
   * @returns 重新翻译完成后的 Promise。
   * @author zhenghq
   */
  retranslate: (sourceLang: string, targetLang: string, origin?: TranslatePayload['origin']) =>
    ipcRenderer.invoke('popup:retranslate', sourceLang, targetLang, origin),
  /**
   * 请求主进程清空当前划词上下文；无参数。
   * @returns 旧划词请求序号屏障。
   * @author zhenghq
   */
  clearSelectionTranslation: (): Promise<number> => ipcRenderer.invoke('popup:clear-selection'),
  /**
   * 提交手动翻译请求。
   * @param request 手动原文和语言偏好。
   * @returns 翻译流程完成后的 Promise。
   * @author zhenghq
   */
  translateManual: (request: ManualTranslateRequest): Promise<void> =>
    ipcRenderer.invoke('manual-translate:submit', request),
} satisfies Partial<Api>
