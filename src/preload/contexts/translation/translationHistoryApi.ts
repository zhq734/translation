/**
 * 翻译历史相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  TranslationHistoryEntry
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const translationHistoryApi = {
  /**
   * 读取统一翻译历史，收藏项优先。
   * @returns 统一翻译历史列表。
   * @author zhenghq
   */
  listTranslationHistory: (): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:list'),
  /**
   * 设置指定历史记录的收藏状态。
   * @param id 历史记录标识。
   * @param favorite 是否收藏。
   * @returns 更新后的统一翻译历史列表。
   * @author zhenghq
   */
  setTranslationHistoryFavorite: (id: string, favorite: boolean): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:set-favorite', id, favorite),
  /**
   * 删除指定历史记录。
   * @param id 历史记录标识。
   * @returns 删除后的统一翻译历史列表。
   * @author zhenghq
   */
  deleteTranslationHistory: (id: string): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:delete', id),
  /**
   * 清空所有非收藏历史记录。
   * @returns 仅保留收藏项的翻译历史列表。
   * @author zhenghq
   */
  clearUnfavoritedTranslationHistory: (): Promise<TranslationHistoryEntry[]> =>
    ipcRenderer.invoke('translation-history:clear-unfavorited'),
  /**
   * 使用历史记录中的原文和语言重新翻译。
   * @param id 历史记录标识。
   * @returns 重新翻译完成后的 Promise。
   * @author zhenghq
   */
  retranslateHistoryEntry: (id: string): Promise<void> =>
    ipcRenderer.invoke('translation-history:retranslate', id),
} satisfies Partial<Api>
