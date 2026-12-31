import type { DocumentWorkspaceSnapshot } from '../../../../../shared/contexts/document/domain/documentWorkspace.ts'
import { countVisibleDocumentWarnings } from '../../../../../shared/contexts/document/domain/documentWarnings.ts'
import type { DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'
import type { DocumentViewerTabState } from '../domain/documentViewerState'

const RESTORED_DOCUMENT_JOB_ID = 'restored-viewer-state'

/**
 * 将已保存的源与译文模型包装成只读恢复快照。
 * @param tab 已通过文件授权和内容指纹校验的完整 Tab 状态。
 * @returns 使用固定任务身份、不会触发旧任务 IPC 的完成态快照。
 * @author zhenghq
 */
export function createRestoredDocumentWorkspaceSnapshot(
  tab: DocumentViewerTabState
): DocumentWorkspaceSnapshot {
  const warningCount = countVisibleDocumentWarnings(tab.source.warnings, tab.translation.warnings)
  const translatedTargetCount = countTranslatableBlocks(tab.translation)
  return {
    jobId: RESTORED_DOCUMENT_JOB_ID,
    generation: 0,
    task: {
      jobId: RESTORED_DOCUMENT_JOB_ID,
      generation: 0,
      phase: 'layout',
      status: 'completed',
      progress: { completed: translatedTargetCount, total: translatedTargetCount },
      cancellationRequested: false,
      failedBlocks: 0,
      warningCount,
      phaseCompleted: true
    },
    percent: 100,
    source: tab.source,
    translation: tab.translation,
    sourcePreference: tab.sourceLang,
    targetPreference: tab.targetLang,
    languagePair: {
      sourceLang: tab.sourceLang,
      targetLang: tab.targetLang
    }
  }
}

/**
 * 统计模型中可翻译的顶层文本目标数量，用于恢复快照的完成进度。
 * @param model 已完成译文模型。
 * @returns 可翻译文本区块数量。
 * @author zhenghq
 */
function countTranslatableBlocks(model: DocumentModel): number {
  return model.pages.reduce((count, page) => count + page.blocks.filter((block) =>
    block.kind === 'text' && block.translatable
  ).length, 0)
}
