/**
 * 单词音标与发音相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  PronunciationAudioResult,
  PronunciationResult
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const pronunciationApi = {
  /**
   * 查询单个英文单词的 IPA 音标。
   * @param word 已由 Renderer 识别出的英文单词。
   * @returns 主进程返回的脱敏音标结果。
   * @author zhenghq
   */
  lookupPronunciation: (word: string, requestId?: string): Promise<PronunciationResult> =>
    ipcRenderer.invoke('pronunciation:lookup', word, requestId),
  /**
   * 下载当前音标结果中已登记的词典音频。
   * @param word 当前查询词。
   * @param variantId 主进程返回的变体标识。
   * @returns 临时音频字节或脱敏错误。
   * @author zhenghq
   */
  fetchPronunciationAudio: (
    word: string,
    variantId: string,
    requestId?: string
  ): Promise<PronunciationAudioResult> =>
    ipcRenderer.invoke('pronunciation:audio', word, variantId, requestId),
  /**
   * 取消当前音标查询或音频下载。
   * @param requestId Renderer 生成的请求 ID。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelPronunciationRequest(requestId: string): void {
    ipcRenderer.send('pronunciation:cancel', requestId)
  },
  /**
   * 通知主进程暂停或恢复音标交互期间的自动隐藏。
   * @param active 是否处于音标交互状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  setPronunciationInteraction(active: boolean): void {
    ipcRenderer.send('pronunciation:interaction', active)
  },
} satisfies Partial<Api>
