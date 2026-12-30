import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { ComponentId } from '../../../../shared/optionalComponents'

type CapabilityId = 'pdf-runtime' | 'tesseract-runtime'
let prepare: ((id: ComponentId, allowDownload?: boolean) => Promise<string | null>) | undefined
let external = false
let pdfDirectory: string | null = null
const entries = {
  '@napi-rs/canvas': ['pdf-runtime', 'node_modules/@napi-rs/canvas/index.js'],
  'pdfjs-dist/legacy/build/pdf.js': ['pdf-runtime', 'node_modules/pdfjs-dist/legacy/build/pdf.js'],
  'pdfjs-dist/legacy/build/pdf.worker.js': ['pdf-runtime', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.js'],
  'pdf-lib': ['pdf-runtime', 'node_modules/pdf-lib/dist/pdf-lib.min.js'],
  '@pdf-lib/fontkit': ['pdf-runtime', 'node_modules/@pdf-lib/fontkit/dist/fontkit.umd.min.js'],
  'tesseract.js': ['tesseract-runtime', 'node_modules/tesseract.js/src/index.js']
} as const

/** 注册主进程或 utility worker 的受控组件准备器；参数为准备回调和是否使用外置包，无返回值。@author zhenghq */
export function configureCapabilityRuntime(callback: typeof prepare, useExternal: boolean): void {
  prepare = callback
  external = useExternal
  pdfDirectory = null
}

/** 为受控 PDF 解析线程设置主进程已验证的目录；参数为目录，无返回值。@author zhenghq */
export function setPdfCapabilityDirectory(directory: string): void {
  pdfDirectory = directory
  external = true
}

/** 获取受控 PDF 目录供独立线程使用；无参数，返回目录或 null，拒绝下载时抛错。@author zhenghq */
export async function preparePdfCapability(): Promise<string | null> {
  if (!external) return null
  if (prepare) pdfDirectory = await prepare('pdf-runtime', true)
  if (!pdfDirectory) throw new Error('PDF capability is not installed')
  return pdfDirectory
}

/** 仅从校验目录加载固定入口，外置包损坏时不回退宿主依赖；参数为模块名与下载授权，返回模块。@author zhenghq */
export async function loadCapabilityModule(name: keyof typeof entries, allowDownload = true): Promise<any> {
  const [id, entry] = entries[name]
  if (external) {
    const directory = prepare ? await prepare(id as CapabilityId, allowDownload) : id === 'pdf-runtime' ? pdfDirectory : null
    if (!directory) throw new Error(`${id} capability is not installed`)
    if (id === 'pdf-runtime') pdfDirectory = directory
    return createRequire(join(directory, 'component.cjs'))(join(directory, entry))
  }
  // 开发与未迁移平台继续使用随包依赖；测试产物在临时目录，需从仓库解析。
  const require = createRequire(process.versions.electron
    ? (typeof __filename === 'string' ? __filename : import.meta.url)
    : join(process.cwd(), 'package.json'))
  return require(name)
}
