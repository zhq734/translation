/**
 * OCR 面板翻译流式增量辅助函数。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'

let ocrPanelTranslationSequence = 0

/**
 * 发起 OCR 面板翻译，在调用前订阅请求专属增量，并在结束后释放监听。
 * @param channel 截图面板或独立结果窗口的翻译通道。
 * @param payload 原文和可选截图会话号。
 * @param onDelta 接收当前请求的译文增量。
 * @returns 完整译文，失败时透传错误。
 * @author zhenghq
 */
export async function invokeOcrPanelTranslation(
  channel: 'ocr-selection:panel-translate' | 'ocr-result:translate',
  payload: { text: string; sessionId?: number },
  onDelta: (delta: string) => void
): Promise<string> {
  const requestId = `ocr-panel-${++ocrPanelTranslationSequence}`
  /** 仅转发本请求的合法增量。@param _event IPC 事件。@param value 增量负载。@returns 无返回值。@author zhenghq */
  const listener = (_event: unknown, value: { requestId: string; delta: string }): void => {
    if (value?.requestId === requestId && typeof value.delta === 'string') onDelta(value.delta)
  }
  ipcRenderer.on('ocr-panel:translation-delta', listener)
  try {
    return await ipcRenderer.invoke(channel, { ...payload, requestId })
  } finally {
    ipcRenderer.removeListener('ocr-panel:translation-delta', listener)
  }
}
