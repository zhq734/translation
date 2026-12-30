/**
 * 文档工作台运行时共享状态。
 * 各职责模块通过同一状态对象共享文档 Tab、渲染签名、任务身份与控制器实例。
 * @author zhenghq
 */
import * as pdfjsModule from 'pdfjs-dist/legacy/build/pdf.js'
import type {
  DocumentPlatformCapability,
  DocumentWorkspaceSnapshot,
  Settings
} from '../../../../../shared/types'
import type { LocaleRuntime } from '../../core/infrastructure/locale'
import {
  EMPTY_SELECTION,
  type DocumentPreviewKind,
  type DocumentScrollPositions,
  type DocumentSelectionState,
  type DocumentViewMode,
  type DocumentWorkspaceTab
} from '../domain/documentUiModel'
import type { DocumentScrollSide } from '../presentation/documentScrollSync'
import type { DocumentViewerTabState } from '../presentation/documentViewer'
import {
  createDocumentPdfDocumentCache,
  type DocumentPdfDocumentCache
} from './documentPdfDocumentCache'
import type { DocumentTranslationDomCache } from './documentTranslationDomCache'
import type { DocumentHistoryController } from '../application/documentHistoryController'
import type { DocumentNavigationController } from '../application/documentNavigationController'
import type { DocumentExportController } from '../application/documentExportController'
import type { DocumentManualEditController } from '../application/documentManualEditController'
import type { DocumentSearchController } from '../application/documentSearchController'
import type { DocumentBlockActionController } from '../application/documentBlockActionController'
import type { DocumentDeferredTranslationRenderController } from '../application/documentDeferredTranslationRender'

/** PDF.js 解析得到的文档代理类型。 */
type PdfDocumentProxy = Awaited<ReturnType<typeof pdfjsModule.getDocument>['promise']>

/** 文档工作台运行时共享状态结构。 */
export interface DocumentWorkspaceState {
  localeRuntime: LocaleRuntime
  selectionState: DocumentSelectionState
  platformCapability: DocumentPlatformCapability | null
  dragDepth: number
  /** 各任务首次观察到运行进度的本地时间，用于在不改变 IPC 快照协议的前提下估算剩余时间。 */
  documentTaskStartedAt: Map<string, number>
  /** 当前 Renderer 任务代际；每次开始翻译递增。 */
  generation: number
  /** 当前主进程任务标识；未启动时为 null。 */
  activeJobId: string | null
  /** 当前代际下已确认的主进程任务标识；首条进度事件到达前为 null。 */
  expectedJobId: string | null
  /** 最近一次收到且属于当前任务的进度快照。 */
  latestSnapshot: DocumentWorkspaceSnapshot | null
  /** 原文栏图片文字的展示方式；默认显示译文覆盖层，切换后显示 OCR 原文透明文字层。 */
  ocrDisplayMode: 'ocr-text' | 'translation'
  /** 当前活动 Tab 是否仍有启动请求未返回；仅作为活动 Tab 的界面投影。 */
  documentStartInFlight: boolean
  /** 当前活动 Tab 是否等待启动请求结束后按最新语言重译。 */
  pendingLanguageRetranslation: boolean
  /** 当前活动 Tab 等待切换到的 OCR 展示模式；null 表示无待切换请求。 */
  pendingOcrModeTarget: 'ocr-text' | 'translation' | null
  /** 当前活动 Tab 是否已发出模式切换请求且尚未收到主进程响应。 */
  ocrModeSwitchInFlight: boolean
  /** 已发出但尚未确认的模式切换新代际；用于缓存早到的任务事件。 */
  pendingModeSwitchGeneration: number | null
  /** 当前文档预览方式；默认保留现有的原文与译文双面布局。 */
  documentViewMode: DocumentViewMode
  /** 双栏滚动同步是否由用户开启。 */
  documentScrollSyncEnabled: boolean
  /** 本轮联动中允许主动驱动另一侧的栏；直接操作另一侧时自动清空。 */
  documentScrollSyncedSide: DocumentScrollSide | null
  /** 当前文档缩放比例，范围由查看器纯函数限制在 50% 到 200%。 */
  documentZoom: number
  /** 当前页面序号，从 1 开始；尚未渲染文档时为 1。 */
  currentDocumentPageNumber: number
  /** 当前高亮的区块标识；用于避免重复 DOM 查询。 */
  activeDocumentBlockId: string | null
  /** 查看器状态保存节流计时器；短时间内的滚动和重排只写入一次。 */
  documentViewerStatePersistTimer: number | null
  /** 恢复期间尚未完成重新授权的持久化 Tab；保存时必须合并，避免覆盖尚未恢复的文件。 */
  pendingRestoredDocumentViewerTabs: DocumentViewerTabState[]
  /** 当前恢复会话代际；关闭全部 Tab 后递增，使旧后台恢复任务失效。 */
  documentViewerRestoreEpoch: number
  /** 已恢复 Tab 的原始状态位置；后台逐个补入时用于保持用户原来的 Tab 顺序。 */
  restoredDocumentTabIndexes: Map<string, number>
  /** 部分导出确认对话框的待决结果；关闭对话框时统一解析为取消。 */
  resolvePartialExportConfirmation: ((confirmed: boolean) => void) | null
  /** 等待下一帧合并执行的渲染回调。 */
  pendingRenderFrame: number | null
  /** 当前文档图片 Blob URL，重绘或关闭时统一释放。 */
  assetUrls: Map<string, string>
  /** 图片资源请求缓存；同一资源的并发渲染必须共享同一次读取，避免重复 IPC 与竞争。 */
  assetRequests: Map<string, Promise<string | null>>
  /** 图片资源代际；切换文件或释放缓存后，迟到请求不得重新写回旧文档资源。 */
  assetUrlEpoch: number
  /** 已解析 PDF 文档缓存；Tab 切换重渲染原文时按文件指纹复用，避免重复读取与解析。 */
  documentPdfDocumentCache: DocumentPdfDocumentCache<PdfDocumentProxy>
  /** 译文 DOM 缓存；Tab 切换时按签名复用已构建 DOM，避免整棵同步重建。 */
  translationDomCache: DocumentTranslationDomCache
  /** 当前 HTML 源文预览 Blob URL；同一时间只允许存在一个。 */
  htmlPreviewUrl: string | null
  /** 当前 HTML 源文预览请求身份，用于阻止旧异步响应覆盖新文档。 */
  htmlPreviewRequestIdentity: string
  /** 最近一次真实用户滚动意图所属的栏；程序性滚动不会更新该值。 */
  userScrollSide: DocumentScrollSide | null
  /** 用户滚动意图的有效期；滚轮和键盘停止后仍允许一次比例联动。 */
  userScrollIntentTimer: number | null
  /** 译文页面正在执行流式重排；期间禁止译文侧反向驱动原文。 */
  translationLayoutUpdating: boolean
  /** 本轮流式更新开始前捕获的双栏位置；同一轮多次增量复用首帧快照。 */
  pendingTranslationLayoutScrollPositions: DocumentScrollPositions | null
  /** 程序性写入目标栏时记录预期 scrollTop，供后续 scroll 事件消费。 */
  pendingProgrammaticScrollTops: WeakMap<HTMLElement, number>
  /** 文件预检读取的头部字节数。 */
  DOCUMENT_HEAD_BYTES: 8192
  /** 已渲染的源预览身份；PDF 只按文件指纹复用，避免流式事件重载 Canvas。 */
  renderedSourcePreviewIdentity: string
  /** 已渲染源预览所属的 Tab；切换文件后禁止复用上一 Tab 的原文身份。 */
  renderedSourcePreviewTabId: string | null
  /** 已渲染源预览对应的文件 SHA-256；同一 Tab 内容变化时也必须重绘。 */
  renderedSourcePreviewSha256: string
  /** 已渲染的源告警签名；告警变化时只更新告警层。 */
  renderedSourceWarningSignature: string
  /** 已渲染的译文内容签名。 */
  renderedTranslationSignature: string
  /** 已渲染译文所属的 Tab；切换文件后禁止复用上一 Tab 的译文 DOM。 */
  renderedTranslationTabId: string | null
  /** 已渲染译文对应的文件 SHA-256；同一 Tab 内容变化时也必须重绘。 */
  renderedTranslationSha256: string
  /** 当前译文预览的渲染方式；结构变化时才允许回退整页重绘。 */
  renderedTranslationPreviewKind: DocumentPreviewKind | null
  /** 是否已完成过译文栏首次渲染；空模型与空签名不能省略初始等待态。 */
  hasRenderedTranslation: boolean
  /** 已渲染的译文告警签名；告警变化时只更新告警层。 */
  renderedTranslationWarningSignature: string
  /** 每个 PDF 预览容器当前有效的异步渲染令牌，避免旧渲染覆盖新文件。 */
  pdfRenderTokens: WeakMap<HTMLElement, symbol>
  /** 每个 PDF 预览容器的资源清理函数；切换文件或重绘时取消观察与未完成绘制。 */
  pdfPreviewCleanups: WeakMap<HTMLElement, () => void>
  /** 当前译文 PDF 页面的缩放观察器；重绘前统一断开，避免旧页面泄漏。 */
  pageScaleObserver: ResizeObserver | null
  /** 当前待执行的译文页面重排帧；同一帧内合并缩放、字体与图片尺寸变化。 */
  pageLayoutFrame: number | null
  /** 当前译文页面重排调度器；参数表示是否重新计算页面宽度缩放。 */
  activePageLayoutScheduler: ((recalculateScale?: boolean) => void) | null
  /** 当前译文水印的尺寸观察器；容器宽度变化时重新计算图案横向起点。 */
  watermarkResizeObserver: ResizeObserver | null
  /** 最近一次读取到的完整设置，供界面语言变化时重建语言下拉。 */
  currentSettings: Settings | null
  /** 最近一次已提交的语言组合，用于忽略程序化回填触发的 change 事件。 */
  appliedLanguagePair: string
  /** 所有已打开文件 Tab，按顶栏展示顺序保存。 */
  documentTabs: DocumentWorkspaceTab[]
  /** 当前激活 Tab 标识；没有打开文件时为 null。 */
  activeDocumentTabId: string | null
  /** 上一次已自动滚动到可视区的激活 Tab；用于区分切换与普通状态刷新。 */
  lastRevealedActiveDocumentTabId: string | null
  /** 下一个 Tab 序号，用于生成稳定且不重复的标识。 */
  nextDocumentTabSequence: number
  documentHistory: DocumentHistoryController
  documentNavigation: DocumentNavigationController
  documentExport: DocumentExportController
  documentManualEdit: DocumentManualEditController
  documentSearch: DocumentSearchController
  documentBlockActions: DocumentBlockActionController
  deferredTranslationRender: DocumentDeferredTranslationRenderController
  /** 模式切换 not-ready 时已延迟重试过的 Tab；每个 Tab 最多自动重试一次。 */
  documentModeSwitchRetriedTabs: Set<string>
}

/** 文档工作台运行时共享状态单例。 */
export const documentState: DocumentWorkspaceState = {
  localeRuntime: null as unknown as LocaleRuntime,
  selectionState: { ...EMPTY_SELECTION },
  platformCapability: null,
  dragDepth: 0,
  documentTaskStartedAt: new Map<string, number>(),
  generation: 0,
  activeJobId: null,
  expectedJobId: null,
  latestSnapshot: null,
  ocrDisplayMode: 'translation',
  documentStartInFlight: false,
  pendingLanguageRetranslation: false,
  pendingOcrModeTarget: null,
  ocrModeSwitchInFlight: false,
  pendingModeSwitchGeneration: null,
  documentViewMode: 'spread',
  documentScrollSyncEnabled: true,
  documentScrollSyncedSide: null,
  documentZoom: 1,
  currentDocumentPageNumber: 1,
  activeDocumentBlockId: null,
  documentViewerStatePersistTimer: null,
  pendingRestoredDocumentViewerTabs: [],
  documentViewerRestoreEpoch: 0,
  restoredDocumentTabIndexes: new Map<string, number>(),
  resolvePartialExportConfirmation: null,
  pendingRenderFrame: null,
  assetUrls: new Map<string, string>(),
  assetRequests: new Map<string, Promise<string | null>>(),
  assetUrlEpoch: 0,
  documentPdfDocumentCache: createDocumentPdfDocumentCache<PdfDocumentProxy>(),
  translationDomCache: null as unknown as DocumentTranslationDomCache,
  htmlPreviewUrl: null,
  htmlPreviewRequestIdentity: '',
  userScrollSide: null,
  userScrollIntentTimer: null,
  translationLayoutUpdating: false,
  pendingTranslationLayoutScrollPositions: null,
  pendingProgrammaticScrollTops: new WeakMap<HTMLElement, number>(),
  DOCUMENT_HEAD_BYTES: 8192,
  renderedSourcePreviewIdentity: '',
  renderedSourcePreviewTabId: null,
  renderedSourcePreviewSha256: '',
  renderedSourceWarningSignature: '',
  renderedTranslationSignature: '',
  renderedTranslationTabId: null,
  renderedTranslationSha256: '',
  renderedTranslationPreviewKind: null,
  hasRenderedTranslation: false,
  renderedTranslationWarningSignature: '',
  pdfRenderTokens: new WeakMap<HTMLElement, symbol>(),
  pdfPreviewCleanups: new WeakMap<HTMLElement, () => void>(),
  pageScaleObserver: null,
  pageLayoutFrame: null,
  activePageLayoutScheduler: null,
  watermarkResizeObserver: null,
  currentSettings: null,
  appliedLanguagePair: '',
  documentTabs: [],
  activeDocumentTabId: null,
  lastRevealedActiveDocumentTabId: null,
  nextDocumentTabSequence: 1,
  documentHistory: null as unknown as DocumentHistoryController,
  documentNavigation: null as unknown as DocumentNavigationController,
  documentExport: null as unknown as DocumentExportController,
  documentManualEdit: null as unknown as DocumentManualEditController,
  documentSearch: null as unknown as DocumentSearchController,
  documentBlockActions: null as unknown as DocumentBlockActionController,
  deferredTranslationRender: null as unknown as DocumentDeferredTranslationRenderController,
  documentModeSwitchRetriedTabs: new Set<string>()
}
