/**
 * 文档 worker Session 入口，对外保持原有导出兼容。
 * @author zhenghq
 */
export { DocumentWorkerSession } from './contexts/document/application/worker/documentWorkerSession.ts'
export type {
  DocumentWorkerSaveDialogResult,
  DocumentWorkerSessionDependencies
} from './contexts/document/application/worker/documentWorkerSessionTypes.ts'
