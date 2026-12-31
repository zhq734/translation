import { readFileSync, readdirSync } from 'node:fs'

const DOCUMENT_SOURCE_PATHS = [
  'src/renderer/src/document.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentHistoryController.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentNavigationController.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentExportController.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentManualEditController.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentSearchController.ts',
  'src/renderer/src/contexts/documentWorkspace/infrastructure/documentElements.ts',
  'src/renderer/src/contexts/documentWorkspace/domain/documentUiModel.ts',
  'src/renderer/src/contexts/documentWorkspace/infrastructure/documentWorkspaceState.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentWorkspaceLanguage.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentWorkspaceViewerPersistence.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentWorkspaceTabs.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentWorkspaceTabLifecycle.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentWorkspaceTaskStatus.ts',
  'src/renderer/src/contexts/documentWorkspace/application/documentWorkspaceTranslationTask.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceAssets.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceLayout.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceOcrRenderer.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceBlockRenderer.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspacePageRenderer.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspacePdfRenderer.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceTranslationLayout.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceTranslationRenderer.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceSnapshotRenderer.ts',
  'src/renderer/src/contexts/documentWorkspace/presentation/documentWorkspaceControls.ts'
]

/**
 * 聚合文档工作台入口与按职责拆出的控制器源码，供契约测试统一审计。
 * @returns 使用换行连接的文档工作台实现源码。
 * @author zhenghq
 */
export function readDocumentSource(): string {
  // 拆分后共享运行时状态统一通过 documentState 访问；契约断言按原模块作用域变量名编写，聚合时归一化该前缀。
  return DOCUMENT_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8'))
    .join('\n')
    .replaceAll('documentState.', '')
}

const DOCUMENT_PIPELINE_SOURCE_PATHS = [
  'src/main/documentTranslationPipeline.ts',
  ...readdirSync('src/main/contexts/document/application/pipeline')
    .filter((fileName) => fileName.endsWith('.ts'))
    .sort()
    .map((fileName) => `src/main/contexts/document/application/pipeline/${fileName}`)
]

const DOCUMENT_TASK_SERVICE_SOURCE_PATHS = [
  'src/main/documentWorkspaceTaskService.ts',
  ...readdirSync('src/main/contexts/document/application/taskService')
    .filter((fileName) => fileName.endsWith('.ts'))
    .sort()
    .map((fileName) => `src/main/contexts/document/application/taskService/${fileName}`)
]

/**
 * 聚合文档翻译流水线入口与按职责拆出的模块源码，供契约测试统一审计。
 * @returns 使用换行连接的文档翻译流水线源码。
 * @author zhenghq
 */
export function readDocumentPipelineSource(): string {
  return DOCUMENT_PIPELINE_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8')).join('\n')
}

/**
 * 聚合文档工作台任务服务入口与按职责拆出的模块源码，供契约测试统一审计。
 * @returns 使用换行连接的文档工作台任务服务源码。
 * @author zhenghq
 */
export function readDocumentTaskServiceSource(): string {
  return DOCUMENT_TASK_SERVICE_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8')).join('\n')
}
