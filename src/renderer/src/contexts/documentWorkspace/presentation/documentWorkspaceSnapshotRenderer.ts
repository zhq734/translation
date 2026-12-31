/**
 * 文档工作台 snapshotRenderer 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type {
  DocumentModel,
  DocumentWarning
} from '../../../../../shared/contexts/document/domain/documentTypes'
import { filterVisibleDocumentWarnings } from '../../../../../shared/contexts/document/domain/documentWarnings'
import type { DocumentWorkspaceSnapshot } from '../../../../../shared/types'
import { runAfterNextPaint } from '../application/documentDeferredTranslationRender'
import {
  sourceContent,
  sourcePageCount,
  translationContent,
  translationHeading,
  translationPageCount
} from '../infrastructure/documentElements'
import { isReadOnlyDocumentTab } from '../infrastructure/documentSourceAccess'
import type {
  DocumentPreviewKind,
  DocumentWorkspaceTab
} from '../domain/documentUiModel'
import {
  renderActualLanguage,
  t
} from '../application/documentWorkspaceLanguage.ts'
import { cleanupPdfPreview } from '../application/documentWorkspaceTabLifecycle.ts'
import { markDocumentTargetStatuses } from '../application/documentWorkspaceTaskStatus.ts'
import {
  releaseHtmlPreviewUrl,
  revokeAssetUrls
} from './documentWorkspaceAssets.ts'
import { renderOcrDisplayModeControls } from './documentWorkspaceControls.ts'
import { applyDocumentZoom } from './documentWorkspaceLayout.ts'
import { renderPendingPdfSourcePreview } from './documentWorkspacePdfRenderer.ts'
import {
  observeTranslationPageScale,
  renderDocumentWarnings,
  scheduleTranslationPageLayout
} from './documentWorkspaceTranslationLayout.ts'
import {
  patchTranslationPreview,
  renderDocumentModel
} from './documentWorkspaceTranslationRenderer.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/** 快照首屏渲染选项；恢复态可先完成原文首帧，再在独立任务中构建译文。 */
export interface DocumentSnapshotRenderOptions {
  /** 是否延迟译文 DOM 构建，直到原文预览完成首次绘制。 */
  deferTranslationUntilSourceReady?: boolean
}

/**
 * 计算文档模型的内容签名，用于区分仅进度变化与正文实际变化。
 * @param model 文档模型。
 * @returns 稳定内容签名；模型不存在时返回空字符串。
 * @author zhenghq
 */
export function documentContentSignature(model: DocumentModel | undefined): string {
  if (!model) return ''
  return JSON.stringify({
    documentId: model.documentId,
    pages: model.pages.map((page) => ({
      pageId: page.pageId,
      width: page.width,
      height: page.height,
      background: page.background,
      contentArea: page.contentArea,
      blocks: page.blocks.map((block) => {
        if (block.kind === 'text') {
          return {
            kind: block.kind,
            blockId: block.blockId,
            bbox: block.bbox,
            style: block.style,
            textAlign: block.textAlign,
            role: block.role,
            toc: block.toc,
            runs: block.runs.map((run) => ({
              runId: run.runId,
              text: run.text,
              style: run.style,
              protected: run.protected,
              manuallyEdited: run.manuallyEdited
            }))
          }
        }
        if (block.kind === 'image') {
          return {
            kind: block.kind,
            blockId: block.blockId,
            bbox: block.bbox,
            assetId: block.assetId,
            renderPending: block.renderPending,
            ocrRegions: block.ocrRegions?.map((region) => ({
              regionId: region.regionId,
              bbox: region.bbox,
              text: region.text,
              translatedText: region.translatedText,
              style: region.style,
              textAlign: region.textAlign,
              status: region.status,
              reason: region.reason,
              manuallyEdited: region.manuallyEdited
            }))
          }
        }
        return block
      })
    }))
  })
}

/**
 * 计算源预览身份；PDF、图片与 HTML 使用文件指纹，OCR 或译文流式更新时不会触发原生预览重载。
 * @param model 当前源文档模型。
 * @returns 稳定的预览身份。
 * @author zhenghq
 */
export function documentPreviewIdentity(model: DocumentModel | undefined): string {
  if (!model) return ''
  if (model.source.format === 'pdf' || model.source.format === 'image') {
    return `${model.source.format}:${model.source.sha256}`
  }
  if (model.source.format === 'html') {
    return `html:${model.source.sha256}`
  }
  return documentContentSignature(model)
}

/**
 * 计算告警签名；仅告警内容变化时更新独立告警层。
 * @param warnings 当前告警列表。
 * @returns 稳定告警签名。
 * @author zhenghq
 */
export function documentWarningSignature(warnings: readonly DocumentWarning[] = []): string {
  return JSON.stringify(filterVisibleDocumentWarnings(warnings).map((warning) => ({
    code: warning.code,
    severity: warning.severity,
    message: warning.message,
    pageId: warning.pageId,
    blockId: warning.blockId
  })))
}

/**
 * 在恢复态译文尚未构建时显示轻量等待态，避免右栏沿用其他文件内容。
 * @param snapshot 当前恢复快照。
 * @param tab 快照所属的文档 Tab。
 * @param displayMode 当前 OCR 展示模式。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderDeferredRestoredTranslationWaitingState(
  snapshot: DocumentWorkspaceSnapshot,
  tab: DocumentWorkspaceTab,
  displayMode: DocumentWorkspaceTab['ocrDisplayMode']
): void {
  documentState.renderedTranslationSignature = ''
  documentState.renderedTranslationTabId = null
  documentState.renderedTranslationSha256 = ''
  documentState.renderedTranslationPreviewKind = null
  documentState.hasRenderedTranslation = false
  documentState.renderedTranslationWarningSignature = ''
  renderDocumentModel(
    translationContent,
    undefined,
    displayMode === 'ocr-text' ? 'document.waitingSource' : 'document.waitingTranslation',
    'translation',
    snapshot.jobId,
    undefined,
    tab
  )
}

/**
 * 仅在正文模型实际变化时释放并重建当前文档页面 DOM。
 * @param snapshot 当前任务快照。
 * @param tab 快照所属的文档 Tab。
 * @param options 首屏渲染选项；工作台自动恢复时可先完成原文首帧。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderSnapshot(
  snapshot: DocumentWorkspaceSnapshot,
  tab: DocumentWorkspaceTab,
  options: DocumentSnapshotRenderOptions = {}
): void {
  // 快照渲染与 Tab 切换共享同一套界面节点，过期回调不得覆盖当前文件。
  if (tab.id !== documentState.activeDocumentTabId) return
  if (!options.deferTranslationUntilSourceReady) documentState.deferredTranslationRender.cancel()
  renderActualLanguage(snapshot.languagePair)
  // 新模式准备中的快照可能暂时缺少源模型；只有同一 Tab 与同一文件指纹才可复用已渲染原文。
  const canReuseRenderedSourcePreview = documentState.renderedSourcePreviewTabId === tab.id &&
    documentState.renderedSourcePreviewSha256 === tab.selection.sha256
  const sourcePreviewIdentity = snapshot.source
    ? documentPreviewIdentity(snapshot.source)
    : canReuseRenderedSourcePreview
      ? documentState.renderedSourcePreviewIdentity
      : tab.selection.format === 'pdf' && !isReadOnlyDocumentTab(tab)
        ? `pdf-pending:${tab.selection.sha256}`
        : ''
  const displayMode = tab.ocrDisplayMode
  const translationPaneModel = displayMode === 'ocr-text' ? snapshot.source : snapshot.translation
  const translationSignature = documentContentSignature(translationPaneModel)
  const sourceWarningSignature = documentWarningSignature(snapshot.source?.warnings)
  const translationWarningSignature = documentWarningSignature(translationPaneModel?.warnings)
  const sourceChanged = documentState.renderedSourcePreviewIdentity !== sourcePreviewIdentity
  const sourceWarningsChanged = documentState.renderedSourceWarningSignature !== sourceWarningSignature
  const canReuseRenderedTranslation = documentState.renderedTranslationTabId === tab.id &&
    documentState.renderedTranslationSha256 === tab.selection.sha256
  const shouldDeferTranslation = options.deferTranslationUntilSourceReady === true &&
    !(documentState.hasRenderedTranslation && canReuseRenderedTranslation)
  const translationChanged = !documentState.hasRenderedTranslation ||
    !canReuseRenderedTranslation ||
    documentState.renderedTranslationSignature !== translationSignature
  const translationWarningsChanged = documentState.renderedTranslationWarningSignature !== translationWarningSignature
  const onSourcePreviewReady = shouldDeferTranslation
    ? (): void => documentState.deferredTranslationRender.schedule(snapshot, tab)
    : undefined
  let sourcePreviewNotificationExpected = false
  // 只有源文件身份变化才释放图片资源；译文流式增量不能破坏仍在使用的源预览。
  if (sourceChanged) revokeAssetUrls()
  if (sourceChanged) releaseHtmlPreviewUrl()
  if (sourceChanged) {
    if (!snapshot.source && tab.selection.format === 'pdf' && !isReadOnlyDocumentTab(tab)) {
      renderPendingPdfSourcePreview(sourceContent, snapshot.jobId, tab)
      renderDocumentWarnings(sourceContent)
    } else {
      renderDocumentModel(
        sourceContent,
        snapshot.source,
        'document.waitingSource',
        'source',
        snapshot.jobId,
        snapshot.source?.warnings,
        tab,
        { onSourcePreviewReady }
      )
      sourcePreviewNotificationExpected = Boolean(snapshot.source && onSourcePreviewReady)
    }
    documentState.renderedSourcePreviewIdentity = sourcePreviewIdentity
    documentState.renderedSourcePreviewTabId = tab.id
    documentState.renderedSourcePreviewSha256 = tab.selection.sha256
    documentState.renderedSourceWarningSignature = sourceWarningSignature
  } else if (sourceWarningsChanged) {
    renderDocumentWarnings(sourceContent, snapshot.source?.warnings)
    documentState.renderedSourceWarningSignature = sourceWarningSignature
  }
  if (shouldDeferTranslation) {
    // 恢复首屏只保留原文渲染；完整译文 DOM 是同步重活，必须等左侧首帧实际绘制后再构建。
    renderDeferredRestoredTranslationWaitingState(snapshot, tab, displayMode)
  } else if (translationChanged) {
    // OCR 原文模式展示源模型和透明文字层，不能走针对流式译文的原位补丁路径。
    let patched = displayMode === 'translation' && documentState.hasRenderedTranslation &&
      patchTranslationPreview(translationContent, snapshot.translation, tab)
    let effectiveTranslationSignature = translationSignature
    let effectiveTranslationWarningSignature = translationWarningSignature
    if (!patched && documentState.documentManualEdit.isEditing()) {
      // 结构变化会整页替换译文 DOM；先提交正在编辑的文本，避免用户输入随节点一起丢失。
      documentState.documentManualEdit.commitActiveEdit()
      const committedTranslation = tab.snapshot?.translation
      if (committedTranslation) {
        renderDocumentModel(
          translationContent,
          committedTranslation,
          'document.waitingTranslation',
          'translation',
          snapshot.jobId,
          committedTranslation.warnings,
          tab
        )
        effectiveTranslationSignature = documentContentSignature(committedTranslation)
        effectiveTranslationWarningSignature = documentWarningSignature(committedTranslation.warnings)
        patched = true
      }
    }
    const cachedTranslationDom = !patched && displayMode === 'translation'
      ? documentState.translationDomCache.take({
          tabId: tab.id,
          sha256: tab.selection.sha256,
          jobId: snapshot.jobId,
          signature: translationSignature,
          warningSignature: translationWarningSignature
        })
      : null
    if (cachedTranslationDom) {
      // Tab 切换复用缓存 DOM：跳过整棵译文重建，只恢复容器标记并重建页面缩放观察器。
      cleanupPdfPreview(translationContent)
      translationContent.replaceChildren(...cachedTranslationDom.content)
      translationContent.dataset.previewKind = cachedTranslationDom.previewKind
      documentState.renderedTranslationPreviewKind = cachedTranslationDom.previewKind as DocumentPreviewKind
      const cachedPreviewHost = translationContent
        .querySelector<HTMLElement>(':scope > .document-preview-host')
      if (cachedPreviewHost) observeTranslationPageScale(translationContent, cachedPreviewHost)
      scheduleTranslationPageLayout()
    } else if (!patched) {
      renderDocumentModel(
        translationContent,
        translationPaneModel,
        'document.waitingTranslation',
        'translation',
        snapshot.jobId,
        translationPaneModel?.warnings,
        tab
      )
      if (displayMode === 'translation') {
        // 新构建的译文 DOM 必须写入缓存；后续 Tab 切换按签名复用，避免重复同步重建。
        documentState.translationDomCache.remember({
          tabId: tab.id,
          sha256: tab.selection.sha256,
          jobId: snapshot.jobId,
          signature: effectiveTranslationSignature,
          warningSignature: effectiveTranslationWarningSignature,
          previewKind: documentState.renderedTranslationPreviewKind ?? translationContent.dataset.previewKind ?? '',
          content: Array.from(translationContent.children).filter(
            (node): node is HTMLElement => node instanceof HTMLElement
          )
        })
      }
    }
    documentState.renderedTranslationSignature = effectiveTranslationSignature
    documentState.renderedTranslationTabId = tab.id
    documentState.renderedTranslationSha256 = tab.selection.sha256
    documentState.hasRenderedTranslation = true
    documentState.renderedTranslationWarningSignature = effectiveTranslationWarningSignature
  } else if (translationWarningsChanged) {
    renderDocumentWarnings(translationContent, translationPaneModel?.warnings)
    documentState.renderedTranslationWarningSignature = translationWarningSignature
  }
  // 正文未变化时也必须在每次快照后刷新状态，否则缓存命中和失败目标会在流式事件中丢失。
  markDocumentTargetStatuses(snapshot)
  sourcePageCount.textContent = snapshot.source
    ? t('document.pageCount', { count: snapshot.source.pages.length })
    : tab.selection.format === 'pdf'
      ? sourcePageCount.textContent
      : ''
  translationPageCount.textContent = translationPaneModel
    ? t('document.pageCount', { count: translationPaneModel.pages.length })
    : ''
  translationContent.dataset.ocrDisplayMode = displayMode
  translationHeading.textContent = t(
    displayMode === 'ocr-text' ? 'document.ocr.source' : 'document.translation'
  )
  renderOcrDisplayModeControls(snapshot, tab)
  // 模型重绘会替换页面 DOM，旧高亮节点已失效；统一清理后再恢复当前缩放和导航状态。
  documentState.documentNavigation.clearBlockDomHighlight()
  applyDocumentZoom(documentState.documentZoom)
  documentState.documentNavigation.renderToc()
  markDocumentTargetStatuses(snapshot)
  // DOM 重绘不能抹掉 Tab 的持久化区块锚点，必须在挂载新节点后按锚点恢复高亮。
  if (tab.activeBlockId) documentState.documentNavigation.highlightBlock(tab.activeBlockId)
  documentState.documentNavigation.schedulePageUpdate()
  // 重绘会替换译文节点，必须重新绑定手改样式与正文检索高亮。
  documentState.documentManualEdit.refresh()
  documentState.documentSearch.refresh()
  // 原文已经复用或尚未具备模型时不会收到渲染器回调；仍需在首帧后补一次译文构建。
  if (onSourcePreviewReady && !sourcePreviewNotificationExpected) {
    runAfterNextPaint(onSourcePreviewReady)
  }
}
