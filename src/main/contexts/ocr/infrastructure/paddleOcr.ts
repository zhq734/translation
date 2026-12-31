import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  OcrEngineError,
  withOcrTimeout,
  type OcrEngine,
  type OcrRecognizeInput,
  type OcrRecognizeResult
} from '../../../../shared/contexts/ocr/domain/ocrEngine'
import type { OcrTextLine } from '../../../../shared/types'
import type { TranslationParams } from '../../../../shared/i18n/index'
import { translateMain } from '../../core/application/messages'
import type { PaddleOcrModelPaths } from './ocrModelAssets'
import { decodePng } from '../../core/infrastructure/pngCodec'
import { restorePaddleOcrUnderlines } from './paddleOcrUnderline'

/** @gutenye/ocr-node 返回的原始检测条目结构。 */
export interface PaddleDetectItem {
  /** 识别文本。 */
  text: string
  /** 四点包围盒（[[x0,y0],[x1,y1],[x2,y2],[x3,y3]]）。 */
  box?: [[number, number], [number, number], [number, number], [number, number]] | number[][]
  /** 置信度（0-1）。 */
  confidence?: number
  /** 置信度备选字段。 */
  score?: number
  mean?: number
  probability?: number
}

/**
 * 从 PaddleOCR 检测条目中提取包围盒（左/上/宽/高）。
 * 支持四点坐标数组与 frame/bounds/boundingBox 两种格式。
 * @param item 原始检测条目。
 * @returns 包围盒，含 x/y/width/height。
 * @author zhenghq
 */
function getPaddleItemBox(item: PaddleDetectItem): { x: number; y: number; width: number; height: number } {
  const points = Array.isArray(item?.box) ? item.box as number[][] : null
  if (points?.length) {
    const xs = points.map((p) => Number(p?.[0] ?? 0))
    const ys = points.map((p) => Number(p?.[1] ?? 0))
    const left = Math.min(...xs)
    const top = Math.min(...ys)
    const right = Math.max(...xs)
    const bottom = Math.max(...ys)
    return { x: left, y: top, width: right - left, height: bottom - top }
  }
  const rawItem = item as unknown as Record<string, unknown>
  const frame = rawItem.frame ?? rawItem.bounds ?? rawItem.boundingBox ?? {}
  const f = frame as Record<string, unknown>
  const x = Number(f.left ?? f.x ?? 0)
  const y = Number(f.top ?? f.y ?? 0)
  const width = Number(f.width ?? 0)
  const height = Number(f.height ?? 0)
  return { x, y, width, height }
}

/**
 * 判断两个相邻 OCR 片段是否应无空格拼接。
 * CJK-CJK、标点前、左括号后等场景无空格。
 * @param previous 前一片段。
 * @param next 后一片段。
 * @returns 是否无空格拼接。
 * @author zhenghq
 */
function shouldJoinWithoutSpace(previous: string, next: string): boolean {
  if (!previous || !next) return true
  if (/[\s([{《"']$/u.test(previous)) return true
  if (/^[\s,.;:!?，。！？、；：）\]】》"']/u.test(next)) return true
  if (/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]$/u.test(previous) &&
    /^[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/u.test(next)) return true
  return false
}

/**
 * 将同一行内的 OCR 片段智能拼接为一行文本。
 * CJK 无空格，英文有空格，标点前无空格。
 * @param fragments 同行文本片段数组。
 * @returns 拼接后的行文本。
 * @author zhenghq
 */
export function joinOcrFragments(fragments: string[]): string {
  return fragments.reduce((line, fragment) => {
    if (!line) return fragment
    return line + (shouldJoinWithoutSpace(line, fragment) ? '' : ' ') + fragment
  }, '')
}

/**
 * 合并同一行内多个检测条目的包围盒，得到覆盖整行的范围。
 * 下划线恢复需要完整行盒才能定位词间空白，因此不能只取首个片段。
 * @param items 同行检测条目。
 * @returns 覆盖整行的包围盒；条目均无有效包围盒时返回首个条目包围盒。
 * @author zhenghq
 */
function mergePaddleItemBoxes(
  items: Array<{ box: { x: number; y: number; width: number; height: number } }>
): { x: number; y: number; width: number; height: number } {
  const valid = items.filter(
    (item) =>
      Number.isFinite(item.box.x) &&
      Number.isFinite(item.box.y) &&
      Number.isFinite(item.box.width) &&
      Number.isFinite(item.box.height) &&
      item.box.width > 0 &&
      item.box.height > 0
  )
  if (valid.length === 0) return items[0]!.box

  const left = Math.min(...valid.map((item) => item.box.x))
  const top = Math.min(...valid.map((item) => item.box.y))
  const right = Math.max(...valid.map((item) => item.box.x + item.box.width))
  const bottom = Math.max(...valid.map((item) => item.box.y + item.box.height))
  return { x: left, y: top, width: right - left, height: bottom - top }
}

/**
 * 将同一纵向行中的检测条目按横向间距拆分为独立视觉行。
 * 间距阈值至少为 24 像素且不小于相邻文字高度的两倍，避免把同一排相距较远的独立标签合并成整行。
 * @param items 已按 X 坐标排序的同行检测条目。
 * @returns 按从左到右顺序排列的视觉行分组。
 * @author zhenghq
 */
function splitPaddleVisualRows<
  T extends { box: { x: number; y: number; width: number; height: number } }
>(items: T[]): T[][] {
  if (items.length === 0) return []
  const rows: T[][] = [[items[0]!]]
  let previous = items[0]!
  for (const item of items.slice(1)) {
    const previousRight = previous.box.x + Math.max(0, previous.box.width)
    const gap = item.box.x - previousRight
    const adjacentHeight = Math.max(
      previous.box.height || 0,
      item.box.height || 0,
      1
    )
    const splitThreshold = Math.max(24, adjacentHeight * 2)
    if (gap > splitThreshold) rows.push([item])
    else rows[rows.length - 1]!.push(item)
    previous = item
  }
  return rows
}

/**
 * 将 @gutenye/ocr-node 返回的原始检测行列表规范化为 OcrTextLine 数组。
 * 过滤低置信度与空白文本，按包围盒 Y 轴分组后，再按横向间距拆分独立视觉行并拼接文本。
 * @param lines @gutenye/ocr-node 检测结果。
 * @returns 规范化后的文本行数组。
 * @author zhenghq
 */
export function normalizePaddleLines(lines: PaddleDetectItem[] | null | undefined): OcrTextLine[] {
  if (!Array.isArray(lines) || lines.length === 0) return []

  const MIN_CONFIDENCE = 0.35

  const items = lines
    .map((line) => {
      const text = String(line?.text ?? '').trim()
      const confidence = Number(
        line?.confidence ?? line?.score ?? line?.mean ?? line?.probability ?? 1
      )
      const box = getPaddleItemBox(line)
      return { text, confidence, box }
    })
    .filter(
      (item) =>
        item.text.length > 0 &&
        (!Number.isFinite(item.confidence) || item.confidence >= MIN_CONFIDENCE)
    )
    .sort((a, b) => {
      if (Math.abs(a.box.y - b.box.y) > 12) return a.box.y - b.box.y
      return a.box.x - b.box.x
    })

  // 按 Y 轴分组（同行）
  const groups: Array<{ mid: number; height: number; items: typeof items }> = []
  for (const item of items) {
    const mid = item.box.y + (item.box.height || 0) / 2
    const height = item.box.height || 18
    let group = groups.find(
      (g) => Math.abs(g.mid - mid) <= Math.max(10, Math.max(g.height, height) * 0.72)
    )
    if (!group) {
      group = { mid, height, items: [] }
      groups.push(group)
    }
    group.items.push(item)
    group.height = Math.max(group.height, height)
    group.mid =
      group.items.reduce((sum, v) => sum + v.box.y + (v.box.height || 0) / 2, 0) /
      group.items.length
  }

  const mergedLines = groups
    .sort((a, b) => a.mid - b.mid)
    .flatMap((group): OcrTextLine[] => {
      const sorted = group.items.slice().sort((a, b) => a.box.x - b.box.x)
      return splitPaddleVisualRows(sorted).flatMap((row): OcrTextLine[] => {
        const text = joinOcrFragments(row.map((item) => item.text))
        if (!text) return []
        return [{
          text,
          box: mergePaddleItemBoxes(row),
          confidence: row.reduce((sum, item) => sum + (item.confidence ?? 1), 0) / row.length
        } satisfies OcrTextLine]
      })
    })
  return mergedLines
}

/** @gutenye/ocr-node 实例接口（最小化依赖类型，方便测试注入）。 */
export interface OcrNodeInstance {
  /**
   * 检测图片中的文字。
   * @param imagePath 图片本地路径。
   * @returns 检测结果数组。
   */
  detect(imagePath: string): Promise<PaddleDetectItem[]>
}

/** PaddleOCR 引擎可注入依赖。 */
export interface PaddleOcrDeps {
  /**
   * 写文件到磁盘。
   * @param path 目标路径。
   * @param data 内容。
   */
  writeFile(path: string, data: Buffer): Promise<void>
  /**
   * 删除文件（失败静默忽略）。
   * @param path 目标路径。
   */
  unlink(path: string): Promise<void>
  /**
   * 读取图片文件字节，用于按词间横线恢复下划线。
   * @param path 图片路径。
   * @returns 图片字节。
   */
  readFile(path: string): Promise<Buffer>
  /** 返回系统临时目录路径。 */
  tmpDir(): string
  /**
   * 动态加载 @gutenye/ocr-node 模块并创建实例。
   * @param options onnxruntime 选项与模型路径。
   * @returns ocr-node 实例。
   */
  createOcrNode(options?: {
    /** ONNX Runtime 会话选项。 */
    onnxOptions?: {
      /** 推理执行提供方顺序。 */
      executionProviders?: string[]
      /** 是否启用 CPU 内存 Arena；大文档多尺寸推理时关闭以避免原生内存持续扩张。 */
      enableCpuMemArena?: boolean
      /** 是否启用内存复用模式；关闭后使用更保守的分配策略。 */
      enableMemPattern?: boolean
    }
    models?: PaddleOcrModelPaths
  }): Promise<OcrNodeInstance>
}

/** PaddleOCR 引擎创建参数。 */
export interface PaddleOcrEngineOptions extends Partial<PaddleOcrDeps> {
  /** ocr-node 加载的 ONNX 模型路径。 */
  models?: PaddleOcrModelPaths
}

/**
 * 默认 PaddleOCR 依赖：动态 import @gutenye/ocr-node。
 * 若模块未安装，isAvailable() 返回 false，不会抛错。
 * @author zhenghq
 */
async function defaultCreateOcrNode(options?: {
  onnxOptions?: {
    executionProviders?: string[]
    enableCpuMemArena?: boolean
    enableMemPattern?: boolean
  }
  models?: PaddleOcrModelPaths
}): Promise<OcrNodeInstance> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const mod = await import('@gutenye/ocr-node' as string) as any
  const Ocr = mod.default ?? mod
  return Ocr.create({
    onnxOptions: {
      executionProviders: ['cpu'],
      enableCpuMemArena: false,
      enableMemPattern: false,
      ...(options?.onnxOptions ?? {})
    },
    ...(options?.models ? { models: options.models } : {})
  }) as Promise<OcrNodeInstance>
}

/**
 * PaddleOCR 引擎（@gutenye/ocr-node + onnxruntime-node 链路）。
 * 惰性加载 ocr-node，首次识别时初始化，后续复用实例。
 * @author zhenghq
 */
export class PaddleOcrEngine implements OcrEngine {
  /** 引擎标识。 */
  readonly id = 'paddle' as const

  /** 已初始化的 ocr-node 实例。 */
  private instance: OcrNodeInstance | null = null

  /** 正在初始化的 Promise，防止并发重复初始化。 */
  private loading: Promise<OcrNodeInstance> | null = null

  /** 可注入依赖。 */
  private readonly deps: PaddleOcrDeps

  /** ocr-node 加载的 ONNX 模型路径。 */
  private readonly models?: PaddleOcrModelPaths

  /** 最近一次 runtime 初始化失败的语义化词条 key。 */
  private unavailableReasonKey: string | undefined

  /** 最近一次 runtime 初始化失败原因的插值参数。 */
  private unavailableReasonParams: TranslationParams | undefined

  /**
   * 创建 PaddleOCR 引擎。
   * @param options 可注入依赖与模型路径；省略时使用默认值（生产环境）。
   * @author zhenghq
   */
  constructor(options?: PaddleOcrEngineOptions) {
    const { models, ...deps } = options ?? {}
    this.deps = {
      writeFile: async (path, data) => {
        const { writeFile } = await import('node:fs/promises')
        await writeFile(path, data)
      },
      unlink: async (path) => {
        try {
          const { unlink } = await import('node:fs/promises')
          await unlink(path)
        } catch {
          // 静默忽略删除失败
        }
      },
      readFile: async (path) => {
        const { readFile } = await import('node:fs/promises')
        return readFile(path)
      },
      tmpDir: tmpdir,
      createOcrNode: defaultCreateOcrNode,
      ...deps
    }
    this.models = models
  }

  /**
   * 检查 @gutenye/ocr-node 是否可加载。
   * 首次调用会尝试初始化，失败则返回 false。
   * @returns 是否可用。
   * @author zhenghq
   */
  async isAvailable(): Promise<boolean> {
    try {
      await this.getOrCreate()
      this.unavailableReasonKey = undefined
      this.unavailableReasonParams = undefined
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      this.unavailableReasonKey = 'ocr.error.paddleRuntimeInitFailed'
      this.unavailableReasonParams = { message }
      console.error('[ocr] PaddleOCR runtime 初始化失败:', message)
      return false
    }
  }

  /**
   * 返回 PaddleOCR runtime 最近一次不可用原因。
   * @returns 不可用原因；尚未检测或可用时返回 undefined。
   * @author zhenghq
   */
  getUnavailableReason(): string | undefined {
    return this.unavailableReasonKey
      ? translateMain(this.unavailableReasonKey, this.unavailableReasonParams)
      : undefined
  }

  /**
   * 惰性获取或创建 ocr-node 实例，防止并发重复初始化。
   * @returns ocr-node 实例。
   * @author zhenghq
   */
  private async getOrCreate(): Promise<OcrNodeInstance> {
    if (this.instance) return this.instance
    if (this.loading) return this.loading
    this.loading = this.deps
      .createOcrNode({
        onnxOptions: {
          executionProviders: ['cpu'],
          enableCpuMemArena: false,
          enableMemPattern: false
        },
        ...(this.models ? { models: this.models } : {})
      })
      .then((inst) => {
        this.instance = inst
        return inst
      })
      .finally(() => {
        this.loading = null
      })
    return this.loading
  }

  /**
   * 使用 @gutenye/ocr-node 识别图片文字。
   * imageBytes 优先于 imagePath；结果经 normalizePaddleLines 规范化后返回。
   * @param input 识别输入。
   * @returns 识别结果。
   * @author zhenghq
   */
  async recognize(input: OcrRecognizeInput): Promise<OcrRecognizeResult> {
    const ocr = await this.getOrCreate()
    const timeoutMs = input.timeoutMs ?? 30000

    let imagePath: string | undefined
    let tempPath: string | undefined

    if (input.imageBytes && input.imageBytes.length > 0) {
      tempPath = join(
        this.deps.tmpDir(),
        `ocr-paddle-${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2)}.png`
      )
      await this.deps.writeFile(tempPath, Buffer.from(input.imageBytes))
      imagePath = tempPath
    } else if (input.imagePath) {
      imagePath = input.imagePath
    } else {
      throw new OcrEngineError('empty', translateMain('ocr.error.paddleMissingInput'), 'paddle')
    }

    try {
      const raw = await withOcrTimeout(
        ocr.detect(imagePath),
        { timeoutMs, signal: input.signal, message: translateMain },
        'paddle'
      )
      const lines = normalizePaddleLines(raw)
      const restored = await this.restoreUnderlines(lines, input, imagePath)
      const text = restored.map((l) => l.text).join('\n')
      return { lines: restored, text, engine: 'paddle' }
    } catch (error) {
      if (error instanceof OcrEngineError) throw error
      const message = error instanceof Error ? error.message : String(error)
      if (/timeout/i.test(message)) {
        throw new OcrEngineError('timeout', translateMain('ocr.error.paddleTimeout'), 'paddle')
      }
      throw new OcrEngineError(
        'engine-unavailable',
        translateMain('ocr.error.paddleFailed', { message }),
        'paddle'
      )
    } finally {
      if (tempPath) {
        await this.deps.unlink(tempPath)
      }
    }
  }

  /**
   * 按词间横线像素把 PaddleOCR 丢失为空格的下划线恢复出来。
   * 读取或解码图片失败时沿用原始 OCR 文本，不让增强逻辑影响主链路。
   * @param lines 规范化后的文本行。
   * @param input 识别输入。
   * @param imagePath 当前识别使用的图片路径。
   * @returns 恢复下划线后的文本行。
   * @author zhenghq
   */
  private async restoreUnderlines(
    lines: OcrTextLine[],
    input: OcrRecognizeInput,
    imagePath: string
  ): Promise<OcrTextLine[]> {
    if (!lines.some((line) => /\s/u.test(line.text))) return lines
    try {
      const imageBytes = input.imageBytes && input.imageBytes.length > 0
        ? input.imageBytes
        : await this.deps.readFile(imagePath)
      if (!imageBytes) return lines
      const image = decodePng(imageBytes)
      let restoredCount = 0
      const restored = lines.map((line) => {
        const text = restorePaddleOcrUnderlines(line.text, line.box, image)
        if (text === line.text) return line
        restoredCount += (text.match(/_/gu)?.length ?? 0) -
          (line.text.match(/_/gu)?.length ?? 0)
        return { ...line, text }
      })
      if (restoredCount > 0) {
        console.log('[ocr] PaddleOCR 已按词间横线恢复下划线', { restoredCount })
      }
      return restored
    } catch {
      return lines
    }
  }
}
