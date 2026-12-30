import type { DocumentModel } from '../../../../../shared/contexts/document/domain/documentTypes.ts'

/** 文档查看器状态在本地存储中的键名。 */
export const DOCUMENT_VIEWER_STATE_STORAGE_KEY = 'selection-translator.document-viewer-state'
/** 文档查看器状态结构版本；不兼容变更时递增。 */
export const DOCUMENT_VIEWER_STATE_VERSION = 3
/** 文档查看器可恢复的文件元数据；不包含原始文件内容。 */
export interface DocumentViewerFileState {
  path: string
  name: string
  size: number
  format: string
  sha256: string
}
/** 文档工作台可恢复的显示模式。 */
export type DocumentViewerMode = 'source' | 'translation' | 'spread'
/** 文档查看器可恢复的双栏滚动位置。 */
export interface DocumentViewerScrollState {
  source: number
  translation: number
}
/** 单个文件 Tab 的完整可恢复状态。 */
export interface DocumentViewerTabState {
  id: string
  selection: DocumentViewerFileState
  sourceLang: string
  targetLang: string
  viewMode: DocumentViewerMode
  zoom: number
  scroll: DocumentViewerScrollState
  scrollSyncEnabled: boolean
  pageNumber: number
  ocrDisplayMode: 'ocr-text' | 'translation'
  activePageId: string | null
  activeBlockId: string | null
  source: DocumentModel
  translation: DocumentModel
}
/** 文档查看器完整可恢复状态；版本 3 起保存完整 Tab 集合。 */
export interface DocumentViewerState {
  version: typeof DOCUMENT_VIEWER_STATE_VERSION
  activeTabId: string | null
  tabs: DocumentViewerTabState[]
}
