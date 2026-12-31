/**
 * 调试版 PDF.js 与原生画布运行时加载及取消控制。
 * @author zhenghq
 */

import { createRequire } from 'node:module'
import type { PdfJsRuntime } from './pdfTypes.ts'

/** PDF.js 缓存画布条目的最小结构。 */
export interface PdfCanvasEntry {
  /** 原生画布。 */
  canvas: {
    /** 画布宽度。 */
    width: number
    /** 画布高度。 */
    height: number
    /** 取得二维绘图上下文。 */
    getContext(type: '2d'): unknown
  }
  /** 画布二维上下文。 */
  context: unknown
}

/** 原生 Canvas 模块的最小结构。 */
interface PdfCanvasModule {
  /** 创建指定尺寸的原生画布。 */
  createCanvas(width: number, height: number): PdfCanvasEntry['canvas']
}

/**
 * 创建与 Canvas 3 兼容的 PDF.js 画布工厂。
 * @returns PDF.js 可复用的画布工厂。
 * @author zhenghq
 */
export function createPdfCanvasFactory() {
  const require = createRequire(import.meta.url)
  return {
    /**
     * 创建画布及二维上下文。
     * @param width 画布宽度。
     * @param height 画布高度。
     * @returns PDF.js 画布条目。
     * @author zhenghq
     */
    create(width: number, height: number): PdfCanvasEntry {
      const canvasModule = require('@napi-rs/canvas') as PdfCanvasModule
      const canvas = canvasModule.createCanvas(width, height)
      return { canvas, context: canvas.getContext('2d') }
    },
    /**
     * 复用画布并调整尺寸。
     * @param entry PDF.js 画布条目。
     * @param width 新宽度。
     * @param height 新高度。
     * @returns 无返回值。
     * @author zhenghq
     */
    reset(entry: PdfCanvasEntry, width: number, height: number): void {
      entry.canvas.width = width
      entry.canvas.height = height
    },
    /**
     * 释放画布尺寸与上下文引用。
     * @param entry PDF.js 画布条目。
     * @returns 无返回值。
     * @author zhenghq
     */
    destroy(entry: PdfCanvasEntry): void {
      entry.canvas.width = 0
      entry.canvas.height = 0
      entry.context = null
    }
  }
}

/**
 * 从 PNG 的 IHDR 数据块读取像素宽高，供 OCR 坐标与字号换算使用。
 * @param bytes 图片字节。
 * @returns PNG 像素尺寸；不是有效 PNG 时返回 null。
 * @author zhenghq
 */
export function readPngDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (bytes.byteLength < 24 || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
    return null
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const width = view.getUint32(16, false)
  const height = view.getUint32(20, false)
  return width > 0 && height > 0 ? { width, height } : null
}

/**
 * 创建 PDF 解析取消异常。
 * @returns 名称为 AbortError 的异常。
 * @author zhenghq
 */
export function createPdfAbortError(): Error {
  const error = new Error('PDF parsing was aborted')
  error.name = 'AbortError'
  return error
}

/**
 * 判断异常是否由任务取消触发。
 * @param error 捕获的异常。
 * @returns 是否为取消异常。
 * @author zhenghq
 */
export function isPdfAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError'
}

/**
 * 动态加载 PDF.js，避免文档能力禁用时初始化 PDF 运行时。
 * @returns PDF.js 运行时。
 * @author zhenghq
 */
export async function loadPdfJs(): Promise<PdfJsRuntime> {
  const [module, workerModule] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.js'),
    import('pdfjs-dist/legacy/build/pdf.worker.js')
  ])
  const runtime = (module.default ?? module) as unknown as PdfJsRuntime
  if (!runtime.getDocument || !runtime.OPS) throw new Error('PDF runtime is unavailable')
  // PDF.js 的 ESM 测试产物无法使用 fake worker 内部的动态 require；显式注册
  // worker 处理器后，主线程模式不再依赖打包器保留 CommonJS require 语义。
  ;(globalThis as typeof globalThis & { pdfjsWorker?: unknown }).pdfjsWorker = workerModule.default ?? workerModule
  return runtime
}

/**
 * 将 PDF.js 变换矩阵中的字号转换为页面点单位。
 * @param transform 文本变换矩阵。
 * @param fallbackHeight 文本项高度。
 * @returns 正数字号。
 * @author zhenghq
 */
export function fontSizeFromTransform(transform: number[] | undefined, fallbackHeight = 12): number {
  if (!transform) return Math.max(1, fallbackHeight)
  const scaleX = Math.hypot(transform[0] ?? 0, transform[1] ?? 0)
  const scaleY = Math.hypot(transform[2] ?? 0, transform[3] ?? 0)
  return Math.max(1, scaleY || scaleX || fallbackHeight)
}
