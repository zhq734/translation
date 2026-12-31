import type { ComponentId } from '../../../../../shared/optionalComponents'
import catalog from '../../../../../shared/optional-components.json'
import { OptionalComponents } from '../../../core/application/optionalComponents'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

/** 内置 CJK 字体相对应用资源的路径。 */
export const DOCUMENT_PDF_CJK_FONT_RELATIVE_PATH = 'assets/fonts/NotoSansSC-Regular.ttf'

/** 字体加载器依赖。 */
export interface DocumentPdfFontDependencies {
  /** 便携模式同样使用主进程指定的 userData 缓存。@author zhenghq */
  userDataPath?: string
  /** 仅在字体缺失时请求固定字体组件。@author zhenghq */
  prepareComponent?: (id: ComponentId) => Promise<string | null>
  /** 应用是否运行在打包产物中。 */
  isPackaged: boolean
  /** 开发环境应用根目录。 */
  appPath: string
  /** 打包产物 Resources 目录。 */
  resourcesPath: string
  /** 可注入的文件读取函数。 */
  readFile?: (path: string) => Promise<Uint8Array>
}

let cachedFontBytes: Uint8Array | null = null

/**
 * 计算内置 CJK 字体的运行时可读路径。
 * @param dependencies 打包状态与资源目录。
 * @returns 字体绝对路径。
 * @author zhenghq
 */
export function resolveDocumentPdfFontPath(dependencies: Pick<
  DocumentPdfFontDependencies,
  'isPackaged' | 'appPath' | 'resourcesPath'
>): string {
  return dependencies.isPackaged
    ? join(dependencies.resourcesPath, DOCUMENT_PDF_CJK_FONT_RELATIVE_PATH)
    : join(dependencies.appPath, DOCUMENT_PDF_CJK_FONT_RELATIVE_PATH)
}

/**
 * 读取并缓存可嵌入 PDF 的 CJK 字体；读取失败时返回 null，由导出层给出稳定错误。
 * @param dependencies 打包状态、资源目录与可选文件读取函数。
 * @returns 字体字节或 null。
 * @author zhenghq
 */
export async function loadDocumentPdfFontBytes(
  dependencies: DocumentPdfFontDependencies
): Promise<Uint8Array | null> {
  if (cachedFontBytes) return cachedFontBytes
  const reader = dependencies.readFile ?? readFile
  let directory: string | null = null
  if (dependencies.userDataPath) {
    const cache = new OptionalComponents({ userDataPath: dependencies.userDataPath, catalog,
      fetch: async () => { throw new Error('Font loader cannot access network') } })
    directory = await cache.installed('pdf-font')
  }
  try {
    const bytes = await reader(directory ? join(directory, 'NotoSansSC-Regular.ttf') : resolveDocumentPdfFontPath(dependencies))
    if (bytes?.byteLength) return cachedFontBytes = new Uint8Array(bytes)
  } catch { /* 缺失时允许受控准备，不影响基础翻译。 */ }
  try {
    directory = await dependencies.prepareComponent?.('pdf-font') ?? null
    if (!directory) return null
    const bytes = await reader(join(directory, 'NotoSansSC-Regular.ttf'))
    return bytes?.byteLength ? cachedFontBytes = new Uint8Array(bytes) : null
  } catch { return null }
}

/**
 * 清除字体缓存，供测试或运行时资源更新后重新读取。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetDocumentPdfFontCache(): void {
  cachedFontBytes = null
}
