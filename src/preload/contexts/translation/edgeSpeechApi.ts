/**
 * Edge 在线语音相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  EdgeSpeechChunkContext,
  EdgeSpeechResult
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const edgeSpeechApi = {
  /**
   * 请求主进程生成 Edge 在线语音临时音频。
   * @param text 待朗读译文。
   * @param language 目标语言代码。
   * @param requestId 可选请求标识，由 Renderer 生成并用于取消。
   * @param ipa 可选 IPA 音标；提供时由 Edge 按音素精确合成。
   * @param chunk 可选的播放目标和片段序号，用于诊断。
   * @returns 临时音频或脱敏错误。
   * @author zhenghq
   */
  synthesizeEdgeSpeech: (
    text: string,
    language: string,
    requestId?: string,
    ipa?: string,
    chunk?: EdgeSpeechChunkContext
  ): Promise<EdgeSpeechResult> =>
    ipcRenderer.invoke(
      'speech:edge-synthesize',
      requestId || `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      text,
      language,
      ipa,
      chunk
    ),

  /**
   * 取消主进程中指定的 Edge 在线语音请求。
   * @param requestId Renderer 生成的请求标识。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancelEdgeSpeech: (requestId: string): void => ipcRenderer.send('speech:edge-cancel', requestId),
} satisfies Partial<Api>
