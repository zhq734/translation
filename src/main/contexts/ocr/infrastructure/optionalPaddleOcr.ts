import { translateMain } from '../../core/application/messages'
import type { OcrEngine } from '../../../../shared/contexts/ocr/domain/ocrEngine'
import { PaddleOcrEngine } from './paddleOcr'
import { join } from 'node:path'

/** 将已校验目录转为 Paddle 引擎；参数为模型目录，返回引擎。@author zhenghq */
function createEngine(directory: string): OcrEngine {
  return new PaddleOcrEngine({ models: {
    detectionPath: join(directory, 'ch_PP-OCRv4_det_infer.onnx'),
    recognitionPath: join(directory, 'ch_PP-OCRv4_rec_infer.onnx'),
    dictionaryPath: join(directory, 'ppocr_keys_v1.txt')
  } })
}

/** 仅轮到 Paddle 时准备模型；参数为受控准备函数及引擎工厂，返回延迟引擎。@author zhenghq */
export function createLazyPaddleEngine(
  prepare: (allowDownload: boolean) => Promise<string | null>,
  factory: (directory: string) => OcrEngine | Promise<OcrEngine> = createEngine
): OcrEngine {
  let engine: OcrEngine | undefined
  let pending: Promise<boolean> | undefined
  return {
    id: 'paddle',
    /** 合并模型准备，取消或失败允许下次重试；无参数，返回可用性。@author zhenghq */
    isAvailable(allowDownload = true): Promise<boolean> {
      if (engine) return Promise.resolve(engine.isAvailable())
      if (!pending) pending = (async () => {
        const directory = await prepare(allowDownload)
        if (!directory) return false
        const candidate = await factory(directory)
        if (!await candidate.isAvailable()) return false
        engine = candidate
        return true
      })().finally(() => { pending = undefined })
      return pending
    },
    /** 使用已准备模型识别图片；参数为识别输入，返回结果。@author zhenghq */
    async recognize(input) {
      if (!engine) throw new Error(translateMain('components.text13'))
      return engine.recognize(input)
    },
    /** 返回可恢复的资源缺失提示；无参数，返回说明。@author zhenghq */
    getUnavailableReason: () => translateMain('components.text14')
  }
}
