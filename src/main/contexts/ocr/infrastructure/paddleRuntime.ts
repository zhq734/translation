import { translateMain } from '../../core/application/messages'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { join } from 'node:path'
import { readdir } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'
import { PaddleOcrEngine } from './paddleOcr'
import type { OcrEngine } from '../../../../shared/contexts/ocr/domain/ocrEngine'
import type { ComponentId } from '../../../../shared/optionalComponents'
import { createLazyPaddleEngine } from './optionalPaddleOcr'

const execute = promisify(execFile)

/** 正式签名宿主要求扩展同 Team；ad-hoc 宿主仅接受通过 codesign 完整性校验的扩展。@author zhenghq */
export async function verifyMacSignatures(directory: string): Promise<void> {
  const host = await execute('/usr/bin/codesign', ['-dv', '--verbose=4', process.execPath], { timeout: 10_000 })
  const team = /^TeamIdentifier=([A-Z0-9]{10})$/mu.exec(host.stderr)?.[1]
  const adHocHost = !team && /^Signature=adhoc$/mu.test(host.stderr)
  if (!team && !adHocHost) throw new Error(translateMain('components.runtimeTeamMissing'))
  /** 逐个校验原生模块及动态库；正式签名拒绝异团队，ad-hoc 仅验证签名完整性。@author zhenghq */
  async function walk(path: string): Promise<void> {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const file = join(path, entry.name)
      if (entry.isSymbolicLink()) throw new Error(translateMain('components.runtimeSymlink'))
      if (entry.isDirectory()) await walk(file)
      else if (/\.(?:node|dylib)$/u.test(file)) await execute('/usr/bin/codesign', team ? [
        '--verify', '--strict', '-R', `anchor apple generic and certificate leaf[subject.OU] = "${team}"`, file
      ] : ['--verify', '--strict', file], { timeout: 10_000 })
    }
  }
  await walk(directory)
}

/** 使用已完整校验的扩展目录创建引擎，不回退宿主 node_modules；参数为模型、运行时及签名要求，返回引擎。@author zhenghq */
export async function createRuntimePaddleEngine(models: string, runtime: string, requireSigned: boolean): Promise<OcrEngine> {
  if (requireSigned && process.platform === 'darwin') await verifyMacSignatures(runtime)
  return new PaddleOcrEngine({
    models: {
      detectionPath: join(models, 'ch_PP-OCRv4_det_infer.onnx'),
      recognitionPath: join(models, 'ch_PP-OCRv4_rec_infer.onnx'),
      dictionaryPath: join(models, 'ppocr_keys_v1.txt')
    },
    /** 只加载受控目录固定入口，保持 CPU 推理选项；参数为模型配置，返回 OCR 实例。@author zhenghq */
    async createOcrNode(options) {
      const entry = pathToFileURL(join(runtime, 'node_modules/@gutenye/ocr-node/build/index.js')).href
      const module = await import(/* @vite-ignore */ entry)
      return module.default.create({ ...options, onnxOptions: {
        executionProviders: ['cpu'], enableCpuMemArena: false, enableMemPattern: false, ...options?.onnxOptions
      } })
    }
  })
}

/** 整套 Paddle 只在明确授权时准备，自动模式只检查缓存；参数为组件准备器和签名要求，返回延迟引擎。@author zhenghq */
export function createOptionalPaddleEngine(
  prepare: (id: ComponentId, allowDownload: boolean) => Promise<string | null>,
  requireSigned: boolean
): OcrEngine {
  let runtime: string | null = null
  return createLazyPaddleEngine(async allowDownload => {
    runtime = await prepare('paddle-runtime', allowDownload)
    return runtime ? prepare('paddle-models', allowDownload) : null
  }, models => createRuntimePaddleEngine(models, runtime!, requireSigned))
}
