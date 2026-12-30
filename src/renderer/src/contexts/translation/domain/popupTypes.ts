/**
 * 弹窗翻译领域类型职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { Settings, TranslateDeltaPayload, TranslatePayload, TranslationHistoryEntry } from '../../../../../shared/types'

/** 收藏关联属于单次成功结果；即使后续翻译返回同一个 ID，也不会复用旧关联对象。 */
interface TranslationHistoryLink {
  id: string
  entry: TranslationHistoryEntry | null
  busy: 'loading' | 'writing' | null
}

/** 设置切换快照：来源在事件发生时固定，避免异步保存后串用另一模式。 */
interface PopupRetranslation {
  origin: 'manual' | 'selection' | 'ocr'
  text: string
  selectionGeneration: number
  sourceLang: string
  targetLang: string
  preferredTranslationProvider: Settings['preferredTranslationProvider']
}

type SelectionEvent = { type: 'result'; payload: TranslatePayload } | { type: 'delta'; payload: TranslateDeltaPayload }

export type { TranslationHistoryLink, PopupRetranslation, SelectionEvent }
