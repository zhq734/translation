/**
 * 翻译运行时入口，对外保持原有导出兼容。
 * @author zhenghq
 */
export {
  legacyTranslationSettings,
  parseDeepLxUrls
} from './contexts/translation/application/translationSupport.ts'
export type {
  TranslateOutput,
  TranslationRuntimeOptions,
  TranslateStreamOptions
} from './contexts/translation/application/translationSupport.ts'
export { TranslationRuntime } from './contexts/translation/application/translationRuntime.ts'
export {
  configureTranslationFetch,
  translate,
  translateStream,
  resetDeepLxTranslationRuntime,
  checkDingTalk,
  resetDingTalkTranslationRuntime,
  checkMicrosoft,
  resetMicrosoftTranslationRuntime,
  checkBilibiliIndex,
  resetBilibiliIndexTranslationRuntime,
  resetAiTranslationRuntime
} from './contexts/translation/application/translationRuntimeDefault.ts'
