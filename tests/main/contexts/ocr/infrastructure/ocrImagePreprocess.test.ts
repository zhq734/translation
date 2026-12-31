import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createAdaptiveOcrFallbackImageBytes,
  createDocumentAdaptiveOcrFallbackImageBytes,
  MAX_DOCUMENT_OCR_PIXELS,
  OCR_FALLBACK_MIN_EFFECTIVE_SCALE,
  OCR_FALLBACK_TARGET_PIXELS,
  preprocessDocumentOcrBaselineImageBytes,
  preprocessOcrBaselineImageBytes,
  preprocessOcrImageBytes,
  selectAdaptiveOcrFallback
} from '../../../../../src/main/contexts/ocr/infrastructure/ocrImagePreprocess.ts'
import { decodePng, encodePng } from '../../../../../src/main/contexts/core/infrastructure/pngCodec.ts'
import { MAX_OCR_PIXELS, type RgbaImage } from '../../../../../src/shared/contexts/ocr/domain/imagePreprocess.ts'

/** 文档扫描页测试使用的非通用预算尺寸。 */
const DOCUMENT_SCAN_WIDTH = 1600
/** 文档扫描页测试使用的高度。 */
const DOCUMENT_SCAN_HEIGHT = 1400
/** 超过文档 OCR 像素预算的测试图片宽度。 */
const DOCUMENT_OVERSIZED_WIDTH = 2200
/** 超过文档 OCR 像素预算的测试图片高度。 */
const DOCUMENT_OVERSIZED_HEIGHT = 2000

/**
 * 构造测试用纯色 RGBA 图像。
 * @param width 图像宽度。
 * @param height 图像高度。
 * @returns RGBA 图像。
 * @author zhenghq
 */
function makeImage(width: number, height: number): RgbaImage {
  const data = new Uint8Array(width * height * 4)
  for (let i = 0; i < data.length; i += 4) {
    data[i] = 240
    data[i + 1] = 240
    data[i + 2] = 240
    data[i + 3] = 255
  }
  return { width, height, data }
}

/**
 * 校验 OCR 入口会把超大 PNG 限制到像素预算内。
 * @returns 无返回值。
 * @author zhenghq
 */
test('preprocessOcrImageBytes 应限制超大剪贴板图片像素数', () => {
  const original = makeImage(1600, 1400)
  const processed = preprocessOcrImageBytes(encodePng(original), 1)
  const decoded = decodePng(processed)

  assert.ok(decoded.width * decoded.height <= MAX_OCR_PIXELS)
  assert.ok(decoded.width < original.width)
  assert.ok(decoded.height < original.height)
})

/**
 * 校验统一 OCR 预处理不会降采样全高清原图。
 * @returns 无返回值。
 * @author zhenghq
 */
test('preprocessOcrImageBytes 应在 1 倍率下保留 1920×1080 尺寸', () => {
  const original = makeImage(1920, 1080)
  const processed = preprocessOcrImageBytes(encodePng(original), 1)
  const decoded = decodePng(processed)

  assert.equal(decoded.width, 1920)
  assert.equal(decoded.height, 1080)
})

/**
 * 校验已在预算内的图片不会被放大到超过预算。
 * @returns 无返回值。
 * @author zhenghq
 */
test('preprocessOcrImageBytes 应保持 OCR 图片不超过预算', () => {
  const original = makeImage(500, 500)
  const processed = preprocessOcrImageBytes(encodePng(original), 3)
  const decoded = decodePng(processed)

  assert.ok(decoded.width * decoded.height <= MAX_OCR_PIXELS)
  assert.ok(decoded.width >= original.width)
  assert.ok(decoded.height >= original.height)
})

/**
 * 校验小图备用候选会按目标像素和用户上限选择单一适度倍率。
 * @returns 无返回值。
 * @author zhenghq
 */
test('自适应备用候选应在用户上限内适度放大小图', () => {
  const selected = selectAdaptiveOcrFallback(400, 300, 3)

  assert.equal(selected.strategy, 'moderate-scale')
  assert.ok(selected.actualScale > 1)
  assert.ok(selected.actualScale <= 3)
  assert.ok(400 * 300 * selected.actualScale ** 2 <= OCR_FALLBACK_TARGET_PIXELS + 1)
})

/**
 * 校验倍率配置和统一像素预算均能约束备用候选实际倍率。
 * @returns 无返回值。
 * @author zhenghq
 */
test('自适应备用候选应同时遵守用户倍率上限和像素预算', () => {
  const userLimited = selectAdaptiveOcrFallback(500, 400, 1.5)
  const budgetLimited = selectAdaptiveOcrFallback(1400, 1000, 3)

  assert.equal(userLimited.strategy, 'moderate-scale')
  assert.ok(userLimited.actualScale <= 1.5)
  assert.ok(1400 * 1000 * budgetLimited.actualScale ** 2 <= MAX_OCR_PIXELS + 1)
})

/**
 * 校验无有意义放大空间时固定选择 1× 对比度增强。
 * @returns 无返回值。
 * @author zhenghq
 */
test('自适应备用候选应在倍率为 1、已达目标或有效倍率不足时使用增强', () => {
  const configuredOne = selectAdaptiveOcrFallback(400, 300, 1)
  const alreadyLarge = selectAdaptiveOcrFallback(1920, 1080, 3)
  const tooLittleRoom = selectAdaptiveOcrFallback(1450, 1400, 3)

  assert.deepEqual(configuredOne, {
    strategy: 'contrast-enhance',
    requestedScale: 1,
    actualScale: 1
  })
  assert.equal(alreadyLarge.strategy, 'contrast-enhance')
  assert.equal(tooLittleRoom.strategy, 'contrast-enhance')
  assert.ok(OCR_FALLBACK_MIN_EFFECTIVE_SCALE > 1)
})

/**
 * 校验基线固定 1×，备用图片直接从原始像素生成且只有一种处理策略。
 * @returns 无返回值。
 * @author zhenghq
 */
test('基线与备用候选应分别从原始图片生成并遵守像素预算', () => {
  const original = makeImage(400, 300)
  original.data[0] = 10
  const encoded = encodePng(original)
  const baseline = decodePng(preprocessOcrBaselineImageBytes(encoded))
  const fallback = createAdaptiveOcrFallbackImageBytes(encoded, 2)
  const decodedFallback = decodePng(fallback.imageBytes)

  assert.equal(baseline.width, original.width)
  assert.equal(baseline.height, original.height)
  assert.equal(fallback.strategy, 'moderate-scale')
  assert.ok(decodedFallback.width > original.width)
  assert.ok(decodedFallback.width * decodedFallback.height <= MAX_OCR_PIXELS)
})

/**
 * 校验文档扫描页不会被截图 OCR 的通用像素预算降采样。
 * @returns 无返回值。
 * @author zhenghq
 */
test('文档 OCR 基线应保留超过通用预算的扫描页尺寸', () => {
  const original = makeImage(DOCUMENT_SCAN_WIDTH, DOCUMENT_SCAN_HEIGHT)
  const encoded = encodePng(original)
  const genericBaseline = decodePng(preprocessOcrBaselineImageBytes(encoded))
  const documentBaseline = decodePng(preprocessDocumentOcrBaselineImageBytes(encoded))

  assert.ok(genericBaseline.width < original.width)
  assert.equal(documentBaseline.width, original.width)
  assert.equal(documentBaseline.height, original.height)
})

/**
 * 校验超过文档安全预算的图片会降采样，避免同一图片触发两轮全尺寸原生推理。
 * @returns 无返回值。
 * @author zhenghq
 */
test('文档 OCR 基线与备用候选都应限制在文档像素预算内', () => {
  const original = makeImage(DOCUMENT_OVERSIZED_WIDTH, DOCUMENT_OVERSIZED_HEIGHT)
  const encoded = encodePng(original)
  const baseline = decodePng(preprocessDocumentOcrBaselineImageBytes(encoded))
  const fallback = createDocumentAdaptiveOcrFallbackImageBytes(encoded, 3)
  const decodedFallback = decodePng(fallback.imageBytes)

  assert.ok(original.width * original.height > MAX_DOCUMENT_OCR_PIXELS)
  assert.ok(baseline.width * baseline.height <= MAX_DOCUMENT_OCR_PIXELS)
  assert.ok(decodedFallback.width * decodedFallback.height <= MAX_DOCUMENT_OCR_PIXELS)
  assert.equal(fallback.strategy, 'contrast-enhance')
})

/**
 * 校验文档扫描页的备用增强候选仍使用原始栅格尺寸。
 * @returns 无返回值。
 * @author zhenghq
 */
test('文档 OCR 备用增强候选不应缩小超过通用预算的扫描页', () => {
  const original = makeImage(DOCUMENT_SCAN_WIDTH, DOCUMENT_SCAN_HEIGHT)
  const fallback = createDocumentAdaptiveOcrFallbackImageBytes(encodePng(original), 3)
  const decodedFallback = decodePng(fallback.imageBytes)

  assert.equal(fallback.strategy, 'contrast-enhance')
  assert.equal(decodedFallback.width, original.width)
  assert.equal(decodedFallback.height, original.height)
})

/**
 * 校验文档扫描页需要适度放大时仍使用原始栅格尺寸选择倍率。
 * @returns 无返回值。
 * @author zhenghq
 */
test('文档 OCR 备用放大候选不应按已缩小图片重新计算倍率', () => {
  const original = makeImage(400, 300)
  const encoded = encodePng(original)
  const genericFallback = createAdaptiveOcrFallbackImageBytes(encoded, 2)
  const documentFallback = createDocumentAdaptiveOcrFallbackImageBytes(encoded, 2)

  assert.equal(genericFallback.strategy, 'moderate-scale')
  assert.equal(documentFallback.strategy, 'moderate-scale')
  assert.ok(documentFallback.actualScale <= 2)
  assert.equal(decodePng(documentFallback.imageBytes).width, 800)
})
