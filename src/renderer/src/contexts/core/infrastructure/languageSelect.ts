import type { Locale, Translator } from '../../../../../shared/i18n/index'
import { localizedLanguages } from '../../../../../shared/contexts/core/domain/langs'

/** 语言下拉填充选项。 */
export interface LanguageSelectOptions {
  /** 当前界面语言或翻译器，用于生成本地化语言名称。 */
  locale: Locale | Translator
  /** 自动检测/自动双语选项文案；省略时不添加 auto 选项。 */
  autoLabel?: string
}

/**
 * 清空语言下拉框并填充可选的自动选项与全部本地化语言选项。
 * @param select 目标语言下拉框。
 * @param options 当前界面语言与可选自动选项文案。
 * @returns 无返回值。
 * @author zhenghq
 */
export function populateLanguageSelect(
  select: HTMLSelectElement,
  options: LanguageSelectOptions
): void {
  select.replaceChildren()
  if (options.autoLabel !== undefined) select.add(new Option(options.autoLabel, 'auto'))
  for (const language of localizedLanguages(options.locale)) {
    select.add(new Option(language.label, language.code))
  }
}
