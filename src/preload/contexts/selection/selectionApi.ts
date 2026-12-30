/**
 * 划词选择相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type { Api } from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const selectionApi = {
  /**
   * 翻译当前选中文字。
   * @returns 无返回值。
   * @author zhenghq
   */
  translateSelection() {
    ipcRenderer.send('selection:translate')
  },
  /** 订阅划词译按钮显示事件；参数为回调，返回取消订阅方法。@author zhenghq */
  onSelectionButtonShow(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('selection:button:show', listener)
    return () => ipcRenderer.removeListener('selection:button:show', listener)
  },
  /** 订阅外部输入框语言选择器打开事件；参数为回调，返回取消订阅方法。@author zhenghq */
  onTripleSpaceLanguagePickerShow(callback: (targetLang: string) => void) {
    const listener = (_event: unknown, targetLang: string): void => callback(targetLang)
    ipcRenderer.on('selection:language-picker:show', listener)
    return () => ipcRenderer.removeListener('selection:language-picker:show', listener)
  },
  /** 订阅外部输入框翻译状态；参数为回调，返回取消订阅方法。@author zhenghq */
  onTripleSpaceLanguagePickerUpdate(callback: (payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }) => void) {
    const listener = (_event: unknown, payload: { targetLang: string; loading?: boolean; translation?: string; error?: string; providerLabel?: string }): void => callback(payload)
    ipcRenderer.on('selection:language-picker:update', listener)
    return () => ipcRenderer.removeListener('selection:language-picker:update', listener)
  },
  /** 发送经主进程校验的目标语言变化；参数为目标语言，无返回值。@author zhenghq */
  changeTripleSpaceTargetLanguage(targetLang: string) {
    ipcRenderer.send('selection:language-picker:change', targetLang)
  },
  /** 打开三击空格原生菜单；参数为可选模型菜单类型，无返回值。@author zhenghq */
  openTripleSpaceLanguageMenu(kind?: 'model') {
    ipcRenderer.send('selection:language-picker:open', kind)
  },
} satisfies Partial<Api>
