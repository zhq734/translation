import OpenCC from 'opencc-js'

/** 繁体到简体的字形转换器，首次使用时才构建词典。 */
let traditionalToSimplified: ReturnType<typeof OpenCC.Converter> | undefined

/** 简体到台湾繁体的字形转换器，首次使用时才构建词典。 */
let simplifiedToTraditional: ReturnType<typeof OpenCC.Converter> | undefined

/**
 * 按识别语言规范中文字形，按需初始化词典，避免普通应用启动时分配字幕词典。
 * @param text ASR 返回的原始文本。
 * @param language 用户选择的识别语言。
 * @returns 规范字形后的文本；非中文简繁设置原样返回。
 * @author zhenghq
 */
export function normalizeChineseScript(text: string, language: string): string {
  if (language === 'zh-CN') return (traditionalToSimplified ??= OpenCC.Converter({ from: 't', to: 'cn' }))(text)
  if (language === 'zh-TW') return (simplifiedToTraditional ??= OpenCC.Converter({ from: 'cn', to: 'tw' }))(text)
  return text
}
