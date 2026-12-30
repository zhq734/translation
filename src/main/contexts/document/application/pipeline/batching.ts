import {
  buildWebTranslationBatches,
  splitText,
  type WebTranslationBatch,
  type WebTranslationSegment
} from '../../../../../shared/contexts/webReader/domain/webBlockSplitter.ts'
import {
  DOCUMENT_TRANSLATION_MAX_TARGETS_PER_BATCH,
  DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS,
  type DocumentBatchSegment,
  type DocumentTranslationBatch,
  type TranslationTarget
} from './types.ts'

/**
 * 将翻译目标拆成可合并批次的分段；超长目标先按句边界拆分。
 * @param targets 按阅读顺序排列的翻译目标。
 * @returns 带目标元数据的分段列表。
 * @author zhenghq
 */
export function createDocumentBatchSegments(targets: TranslationTarget[]): DocumentBatchSegment[] {
  const segments: DocumentBatchSegment[] = []
  for (const target of targets) {
    const parts = splitText(target.text.trim(), DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS)
    parts.forEach((part, index) => {
      segments.push({
        unitId: target.targetId,
        blockId: target.targetId,
        unitIds: [target.targetId],
        segmentId: `${target.targetId}:${index}`,
        index,
        segmentTotal: parts.length,
        text: part,
        target,
        pieceIndex: index,
        pieceTotal: parts.length
      })
    })
  }
  return segments
}

/**
 * 把文档分段转换为网页批处理器可识别的稳定分段标识。
 * @param segment 文档分段。
 * @returns 网页翻译分段。
 * @author zhenghq
 */
function toWebSegment(segment: DocumentBatchSegment): WebTranslationSegment {
  return {
    unitId: segment.unitId,
    blockId: segment.blockId,
    unitIds: segment.unitIds,
    segmentId: segment.segmentId,
    index: segment.index,
    segmentTotal: segment.segmentTotal,
    text: segment.text
  }
}

/**
 * 将文档分段构造成合并批次，并把批次结果映射回原分段。
 * @param segments 文档翻译分段。
 * @returns 有序的文档翻译批次。
 * @author zhenghq
 */
export function buildDocumentTranslationBatches(segments: DocumentBatchSegment[]): DocumentTranslationBatch[] {
  const webSegments = segments.map(toWebSegment)
  const segmentsById = new Map(segments.map((segment) => [segment.segmentId, segment]))
  // OCR 区域通常极短且视觉顺序紧凑，模型容易把相邻区域合并翻译并吞掉前序分隔标记。
  // 一旦标记数量碰巧与批次段数相同，按位置回填会把后续译文整体错放到上一区域。
  // PDF 表格行同样按行承载单元格边界；单单元格行一旦错位会吞并后续整行。
  // 两类目标因此只允许同一目标内部的超长分段合并，绝不跨不同区域或表格行合并。
  const isolatedSegmentIds = new Set(segments
    .filter((segment) => segment.target.kind === 'ocr-region' || segment.target.isolateBatch)
    .map((segment) => segment.segmentId))
  const batches = buildWebTranslationBatches(webSegments, {
    maxChars: DOCUMENT_TRANSLATION_MERGED_BATCH_MAX_CHARS,
    maxBlocksPerBatch: DOCUMENT_TRANSLATION_MAX_TARGETS_PER_BATCH
  })
  return batches.flatMap((batch) => {
    const sourceSegments = batch.segments.map((webSegment) => segmentsById.get(webSegment.segmentId))
      .filter((segment): segment is DocumentBatchSegment => segment !== undefined)
    if (!sourceSegments.some((segment) => isolatedSegmentIds.has(segment.segmentId))) {
      return [{
        batch,
        segments: sourceSegments,
        merged: batch.mergeable
      }]
    }
    // 共享分块器可能把隔离目标与普通文本放在同一批次；只要混入隔离目标，
    // 就按来源段全部拆成单段请求，确保 OCR 与 PDF 表格行标记都不会错位。
    return sourceSegments.map((segment) => ({
      batch: {
        ...createDocumentSingleSegmentBatch(segment),
        segments: [toWebSegment(segment)]
      },
      segments: [segment],
      merged: false
    }))
  })
}

/**
 * 为单个文档分段构造不包含合并标记的翻译批次。
 * @param segment 需要独立翻译的文档分段。
 * @returns 可直接交给翻译提供方的单段批次。
 * @author zhenghq
 */
function createDocumentSingleSegmentBatch(segment: DocumentBatchSegment): WebTranslationBatch {
  return {
    batchId: segment.segmentId,
    segments: [toWebSegment(segment)],
    text: segment.text,
    mergeable: false
  }
}
