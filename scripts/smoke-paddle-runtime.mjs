import assert from 'node:assert/strict'
import { resolve, join } from 'node:path'
import { pathToFileURL } from 'node:url'

/** 冒烟测试已审核的本地 Paddle 候选闭包；参数为运行时和模型目录，无返回值。@author zhenghq */
async function smoke(runtime, models) {
  assert.ok(runtime && models, '用法：node scripts/smoke-paddle-runtime.mjs <runtime目录> <models目录>')
  // 仅供开发验收：不替代生产下载校验、macOS 同 Team 签名与公证检查。@author zhenghq
  const module = await import(pathToFileURL(join(resolve(runtime), 'node_modules/@gutenye/ocr-node/build/index.js')).href)
  const directory = resolve(models)
  const ocr = await module.default.create({ models: {
    detectionPath: join(directory, 'ch_PP-OCRv4_det_infer.onnx'),
    recognitionPath: join(directory, 'ch_PP-OCRv4_rec_infer.onnx'),
    dictionaryPath: join(directory, 'ppocr_keys_v1.txt')
  }, onnxOptions: { executionProviders: ['cpu'], enableCpuMemArena: false, enableMemPattern: false } })
  const lines = await ocr.detect(resolve('tests/fixtures/ocr-terminal-status.png'))
  assert.ok(lines.length > 0 && lines.some(line => line.text.trim()), '外置 OCR 未返回文本')
  console.log(JSON.stringify({ lines: lines.length, sample: lines.slice(0, 3).map(line => line.text) }))
}

const timeout = setTimeout(() => { console.error('外置 Paddle 冒烟超时'); process.exit(2) }, 90_000)
try { await smoke(process.argv[2], process.argv[3]); clearTimeout(timeout) }
catch (error) { clearTimeout(timeout); console.error(error); process.exitCode = 1 }
