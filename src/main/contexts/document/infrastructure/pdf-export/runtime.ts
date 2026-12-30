import { loadCapabilityModule } from '../../../core/application/optionalCapabilityRuntime'

let PDFDocument: typeof import('pdf-lib').PDFDocument
/** 动态加载的 PDF 标准字体枚举。 */
export let StandardFonts: typeof import('pdf-lib').StandardFonts
/** 动态加载的 PDF RGB 颜色构造函数。 */
export let rgb: typeof import('pdf-lib').rgb
/** 动态加载的 fontkit 字体注册器。 */
export let fontkit: typeof import('@pdf-lib/fontkit')

/**
 * 初始化 PDF 导出运行库，避免在模块顶层静态加载可选依赖。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function initializePdfExportRuntime(): Promise<void> {
  const [pdf, fontsRuntime] = await Promise.all([loadCapabilityModule('pdf-lib'), loadCapabilityModule('@pdf-lib/fontkit')])
  ;({ PDFDocument, StandardFonts, rgb } = pdf)
  fontkit = fontsRuntime
}

export { PDFDocument }
