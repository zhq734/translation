import { defineCatalog } from './catalog.ts'
import { enUSBase } from './catalog.en-US.base.ts'
import { appEnUS } from './catalog.en-US.app.ts'
import { aiEnUS } from './catalog.en-US.ai.ts'
import { captureEnUS } from './catalog.en-US.capture.ts'
import { deepLxEnUS } from './catalog.en-US.deepLx.ts'
import { dingtalkEnUS } from './catalog.en-US.dingtalk.ts'
import { microsoftEnUS } from './catalog.en-US.microsoft.ts'
import { ocrEnUS } from './catalog.en-US.ocr.ts'
import { speechEnUS } from './catalog.en-US.speech.ts'
import { rendererSpeechEnUS } from './catalog.en-US.rendererSpeech.ts'
import { webReaderEnUS } from './catalog.en-US.webReader.ts'
import { documentEnUS } from './catalog.en-US.document.ts'
import { biliIndexEnUS } from './catalog.en-US.biliIndex.ts'
import { subtitleEnUS } from './catalog.en-US.subtitle.ts'
import { multiAiEnUS } from './catalog.en-US.multiAi.ts'

/**
 * 英文界面词条目录。
 * 基础词条保持原有键位，领域词条按模块拆分；多模型词条最后合并以更新旧的固定优先级文案。
 * @author zhenghq
 */
export const enUSCatalog = defineCatalog({
  ...enUSBase,
  ...appEnUS,
  ...aiEnUS,
  ...captureEnUS,
  ...deepLxEnUS,
  ...dingtalkEnUS,
  ...microsoftEnUS,
  ...ocrEnUS,
  ...speechEnUS,
  ...rendererSpeechEnUS,
  ...webReaderEnUS,
  ...documentEnUS,
  ...biliIndexEnUS,
  ...subtitleEnUS,
  ...multiAiEnUS
})
