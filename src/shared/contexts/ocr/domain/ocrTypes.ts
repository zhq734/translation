/**
 * OCR 偏好、错误与框选相关共享类型及规范化函数。
 * @author zhenghq
 */

import type { ScreenshotWindowCandidate, ScreenshotWindowPoint } from '../../screenshot/domain/screenshotWindowSelection.ts'

/** 用户可选择的 OCR 引擎偏好，auto 表示按平台自动调度。 */
export type OcrEnginePreference = 'auto' | 'system' | 'paddle' | 'tesseract'

/** 实际产出 OCR 结果的引擎。 */
export type OcrEngineId = 'system' | 'paddle' | 'tesseract'

/** OCR 请求的细分错误分类，用于弹窗差异化提示。 */
export type OcrErrorCode =
  | 'permission'
  | 'no-clipboard-image'
  | 'engine-unavailable'
  | 'empty'
  | 'noise'
  | 'timeout'

/** OCR 文本行包围盒（图片像素坐标）。 */
export interface OcrBoundingBox {
  /** 左坐标。 */
  x: number
  /** 上坐标。 */
  y: number
  /** 宽度。 */
  width: number
  /** 高度。 */
  height: number
}

/** OCR 识别出的单行文本。 */
export interface OcrTextLine {
  /** 识别出的行文本。 */
  text: string
  /** 文本包围盒，部分引擎不提供。 */
  box?: OcrBoundingBox
  /** 识别置信度（0-1），部分引擎不提供。 */
  confidence?: number
}

/** 独立 OCR 结果窗口的数据与全局屏幕位置。@author zhenghq */
export interface OcrPanelPinRequest {
  text: string
  translation: string
  status: string
  bounds: { x: number; y: number; width: number; height: number }
  sessionId?: number
}

/** OCR 框选截图区域（全局屏幕坐标）。@author zhenghq */
export interface OcrSelectionBounds {
  /** 左上角 x 坐标。 */
  x: number
  /** 左上角 y 坐标。 */
  y: number
  /** 选区宽度。 */
  width: number
  /** 选区高度。 */
  height: number
}

/** OCR 框选开始负载：覆盖窗口先显示、快照尚未就绪时下发，不含图像。 */
export interface OcrSelectionBeginPayload {
  /** 本次框选会话自增序号，用于 Renderer 丢弃跨会话残留事件。 */
  sessionId: number
  /** 覆盖窗口对应的全局屏幕坐标区域。 */
  bounds: OcrSelectionBounds
  /** 是否在用户完成首次有效框选并松开鼠标后自动识别并翻译。 */
  autoTranslate: boolean
  /** 当前鼠标的本屏局部 DIP 坐标；省略时等待鼠标移动，不影响旧调用。@author zhenghq */
  cursorPoint?: ScreenshotWindowPoint
}

/** OCR 框选 Renderer 完成会话重置后的就绪确认负载。 */
export interface OcrSelectionReadyPayload {
  /** 已完成重置的框选会话序号。 */
  sessionId: number
}

/** Windows GDI 原始像素负载：全分辨率直传，避免预览重编码造成画质损失。 */
export interface OcrSelectionSnapshotPixels {
  /** BGRA 像素缓冲，alpha 已补为不透明。 */
  data: Uint8Array
  /** 物理像素宽度。 */
  width: number
  /** 物理像素高度。 */
  height: number
}

/** OCR 框选快照负载：屏幕采集完成后下发，用于填充覆盖层背景图。 */
export interface OcrSelectionSnapshotPayload {
  /** 本次框选会话自增序号，必须与 begin 一致，不一致时 Renderer 丢弃。 */
  sessionId: number
  /** 快照对应的全局屏幕坐标区域，必须与 begin 一致。 */
  bounds: OcrSelectionBounds
  /** 无损 PNG 字节；原始像素直传或快捷 OCR 就绪事件不携带该字段。 */
  png?: Uint8Array
  /** Windows GDI 原始 BGRA 像素；存在时渲染层直接上屏，不做解码与缩放。 */
  pixels?: OcrSelectionSnapshotPixels
  /** 与本快照同会话的本屏局部 DIP 窗口候选；省略或为空时降级手动框选。@author zhenghq */
  windowCandidates?: ScreenshotWindowCandidate[]
}

/** OCR 框选采集失败负载：覆盖窗口需立即退出框选模式。 */
export interface OcrSelectionFailedPayload {
  /** 失败所属的框选会话序号，避免旧会话通知关闭新窗口。 */
  sessionId: number
  /** 面向用户的失败原因。 */
  message: string
  /** OCR 细分错误码。 */
  ocrCode: OcrErrorCode
}

/** OCR 引擎与模型资产状态，用于设置页展示版本、许可和就绪状态。 */
export interface OcrStatus {
  /** 当前是否为 Windows 7 兼容运行时；Win7 固定使用 Tesseract.js。 */
  win7Compatibility?: boolean
  /** 系统 OCR 是否可在当前平台使用。 */
  systemAvailable: boolean
  /** PaddleOCR 主链路是否已安装可用。 */
  paddleAvailable: boolean
  /** Tesseract 兜底层是否可加载。 */
  tesseractAvailable: boolean
  /** Paddle 模型名称。 */
  modelName: string
  /** Paddle 模型版本。 */
  modelVersion: string
  /** 模型许可。 */
  license: string
  /** 当前分发方式。 */
  distribution: 'bundled' | 'on-demand' | 'unavailable'
  /** 面向用户展示的状态说明。 */
  message: string
}

/** 默认 OCR 图像放大倍率。 */
export const DEFAULT_OCR_SCALE = 1

/**
 * 判断未知值是否为支持的 OCR 引擎偏好。
 * @param value 待校验的值。
 * @returns 是否为合法 OCR 引擎偏好。
 * @author zhenghq
 */
export function isOcrEnginePreference(value: unknown): value is OcrEnginePreference {
  return value === 'auto' || value === 'system' || value === 'paddle' || value === 'tesseract'
}

/**
 * 规范化 OCR 放大倍率：非法值回退默认倍率，合法值限制在 1~3 之间。
 * @param value 待规范化的倍率。
 * @returns 规范化后的倍率。
 * @author zhenghq
 */
export function normalizeOcrScale(value: unknown): number {
  const numeric = Number(value)
  if (!Number.isFinite(numeric)) return DEFAULT_OCR_SCALE
  return Math.min(3, Math.max(1, numeric))
}
