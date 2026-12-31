/**
 * 单词音标与发音音频相关共享类型。
 * @author zhenghq
 */



/** 音标变体的口音分类；无法从词典 URL 明确判断时使用 other。 */
export type PronunciationAccent = 'US' | 'UK' | 'other'

/** 可展示且可按需请求音频的音标变体。 */
export interface PronunciationVariant {
  /** 主进程生成并登记的稳定变体标识，不暴露远程音频地址。 */
  id: string
  /** 保守推断出的口音分类。 */
  accent: PronunciationAccent
  /** 词典返回的 IPA 音标文本。 */
  ipa: string
  /** 该变体是否关联可下载音频。 */
  hasAudio: boolean
}

/** 音标卡中展示的一条单词释义。 */
export interface PronunciationDefinition {
  /** 释义正文。 */
  text: string
  /** 通用词典提供的词性，例如 noun、verb。 */
  partOfSpeech?: string
  /** 释义语言；通用词典为英文，本地雅思词表为中文。 */
  language: 'zh' | 'en'
  /** 释义来源；ai 表示本地词典缺失时由用户已配置的 AI 动态生成。 */
  source: 'dictionaryapi' | 'iscorevoc' | 'ai'
}

/** 单个英文单词的音标查询结果。 */
export interface PronunciationResult {
  /** 查询状态；unsupported 表示输入不符合英文单词规则。 */
  status: 'available' | 'unavailable' | 'unsupported'
  /** 用户当前查询或点击的单词。 */
  word: string
  /** 当前能力仅支持英文。 */
  language: 'en'
  /** 去重并排序后的音标变体。 */
  variants: PronunciationVariant[]
  /** 音标与释义数据的合并来源；ai 表示全部由 AI 补全。 */
  source: 'dictionaryapi' | 'iscorevoc' | 'mixed' | 'ai'
  /** 按通用词典优先、雅思词表补充的顺序去重后的释义。 */
  definitions?: PronunciationDefinition[]
  /** 可选的词典许可归属信息。 */
  attribution?: {
    /** 词条来源页面。 */
    sourceUrl?: string
    /** 许可名称。 */
    licenseName?: string
    /** 许可地址。 */
    licenseUrl?: string
  }
}

/** 主进程代理下载后的词典音频结果。 */
export type PronunciationAudioResult =
  | {
      /** 音频下载成功。 */
      ok: true
      /** 音频字节，仅在当前 IPC 调用中临时传输。 */
      audio: Uint8Array
      /** 上游返回或安全兜底的音频 MIME 类型。 */
      mimeType: string
      /** 音频字节数。 */
      size: number
    }
  | {
      /** 音频下载失败或被拒绝。 */
      ok: false
      /** 面向界面的脱敏错误提示。 */
      error: string
    }
