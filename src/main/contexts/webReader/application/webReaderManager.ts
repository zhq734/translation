import {
  BrowserWindow,
  BrowserView,
  session,
  type Rectangle,
  type Session
} from 'electron'
import { randomUUID } from 'node:crypto'
import { buildProxyConfig } from '../../../../shared/contexts/settings/domain/proxySettings'
import type {
  Settings,
  WebPagePdfExportResult,
  WebReaderState,
  WebTranslationApplyPayload,
  WebTranslationExtractionPayload,
  WebTranslationMode,
  WebTranslationProgressPayload,
  WebTranslationRunPayload,
  WebTranslationRunRequest,
  WebTranslationUnitResult,
  WebViewBounds
} from '../../../../shared/types'
import {
  createWebTextUnitKey,
  extractWebTextBlocks,
  type ExtractedWebTextBlock,
  type ExtractedWebTextUnit,
  type WebImageCandidate
} from '../../../../shared/contexts/webReader/domain/webPageTranslation'
import {
  filterWebImageCandidates,
  resolveWebImageRenderDecision,
  summarizeWebImageProgress,
  type WebImageOverlayPlacement,
  type WebImageProgressSummary
} from '../../../../shared/contexts/ocr/domain/webImageOcr'
import { WEB_TRANSLATION_MAX_CHARS_PER_SEGMENT } from '../../../../shared/contexts/webReader/domain/webBlockSplitter'
import { legacyTranslationSettings } from '../../../translate'
import { buildWebBilingualOperations } from '../../../../shared/contexts/webReader/domain/webBilingualRender'
import {
  mergeWebImageResults,
  processWebImageCandidates,
  type WebImageRecognition
} from './webImagePipeline'
import type { WebImageSource } from './webImageSource'
import {
  aggregatePageTranslationUnits,
  PageTranslationCoordinator,
  type PageTranslationResult,
  type PageTranslationStream
} from './pageTranslationCoordinator'
import {
  createWebPageContentFingerprint,
  WebPageTranslationCache,
  type WebPageTranslationCacheContext
} from '../infrastructure/webPageTranslationCache'
import {
  normalizeWebReaderUrl,
  toWebReaderHtmlViewUrl,
  isAllowedWebReaderUrl,
  sanitizeWebViewBounds
} from '../infrastructure/webReaderSecurity'
import { isDisposedWebFrameError } from '../../../../shared/contexts/webReader/domain/webTranslationErrors'
import { sendToAliveWebContents } from '../../core/infrastructure/webContentsMessaging'
import { handBackFrontmostThen, rememberFrontmostAppIfInactiveAsync } from '../../../macForeground'
import { translateMain } from '../../core/application/messages'
import {
  buildWebPageChangeObserverScript,
  buildWebPageChangeStatusScript,
  buildWebDocumentReadyScript,
  buildWebIncrementalCollectorDrainScript,
  buildWebIncrementalCollectorStartScript,
  buildWebIncrementalCollectorStopScript,
  buildWebBilingualClearScript,
  buildWebBilingualInjectScript,
  buildWebBilingualStyleSheet,
  buildWebImageOverlayClearScript,
  buildWebImageOverlayInjectScript,
  buildWebImageOverlayStyleSheet,
  buildWebTextApplyScript,
  executeWebTextExtraction,
  waitForWebDocumentReady,
  type WebDocumentReadiness,
  type WebIncrementalTextBatch,
  type WebImageOverlayOperation,
  type WebTextWriteOperation
} from '../infrastructure/webTextExtractionScript'
import { buildWebTypewriterCancelScript } from '../infrastructure/webTypewriterScript'
import { printWebPageToPdf } from '../infrastructure/webPagePdfExport'
import {
  WebReaderManagerCore,
  WEB_INCREMENTAL_DEBOUNCE_MS,
  WEB_INCREMENTAL_STOP_QUIET_MS
  , WEB_INCREMENTAL_WINDOW_MAX_MS
} from './webReaderManagerCore'

/** 管理网页阅读器窗口、远程 BrowserView、原位写回与任务代次。 */
export class WebReaderManager extends WebReaderManagerCore {

  /** 打开或聚焦阅读器。
   * @param url 可选初始 URL。
   * @param options 打开选项；`bringToFront` 为 true 时走统一窗口级置前入口。
   * @returns 无返回值。
   * @author zhenghq
   */
  async open(url?: string, options: { bringToFront?: boolean } = {}): Promise<void> {
    if (!this.options.getSettings().webTranslationEnabled) {
      throw new Error(translateMain('webReader.error.disabled'))
    }
    // 正在交还前台并关闭时不再复用即将销毁的窗口，避免关闭回调把新请求一起关掉。
    if (this.closingWindow) return
    // 必须在窗口 show()/focus() 之前等待源应用快照，否则读到的会是本应用自己，
    // 关闭阅读器时就没有可交还的目标，macOS 会把设置页提升为 key window 顶到最前。
    await rememberFrontmostAppIfInactiveAsync()
    await this.ensureWindow()
    const window = this.window
    if (window && !window.isDestroyed()) {
      if (options.bringToFront && this.options.bringToFrontToOwnWindow) {
        // 弹窗内点击阅读器属于显式用户入口：hidePopup() 会续期划词 activate 抑制，
        // 但该抑制只针对划词内部自动动作；用户这次点击必须真正把阅读器置前。
        this.options.bringToFrontToOwnWindow(window)
      } else {
        window.show()
        window.focus()
      }
    }
    if (url) await this.navigate(url)
  }

  /**
   * 判断指定窗口是否为当前有效的网页阅读器壳窗口。
   * @param window 待校验窗口。
   * @returns 属于当前有效阅读器壳窗口时返回 true。
   * @author zhenghq
   */
  ownsWindow(window: BrowserWindow): boolean {
    return this.window === window && !window.isDestroyed()
  }

  /**
   * 读取当前有效的网页阅读器窗口。
   * @returns 当前窗口；尚未创建或已销毁时返回 null。
   * @author zhenghq
   */
  getWindow(): BrowserWindow | null {
    return this.window && !this.window.isDestroyed() ? this.window : null
  }

  /**
   * 激活仍然存在的网页阅读器窗口，供内部 activate 回调复用。
   * @returns 已成功激活时返回 true；窗口不存在或已销毁时返回 false。
   * @author zhenghq
   */
  focusExistingWindow(): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    // 最小化的窗口 isVisible() 仍为 true，必须先恢复再显示。
    if (this.window.isMinimized()) this.window.restore()
    // 内部 activate 可能被系统误放行：已可见且未最小化时不得无条件置顶，
    // 否则后台阅读器会抢走用户当前应用的前台焦点。
    if (this.window.isVisible() && !this.window.isMinimized()) return true
    this.window.show()
    this.window.focus()
    return true
  }

  /**
   * 通过显式用户入口打开或聚焦网页阅读器窗口。
   * 即使窗口已可见也重新 show()+focus()，以处理被其它应用遮挡的场景。
   * @returns 窗口存在并已尝试置前时返回 true；窗口不存在或已销毁时返回 false。
   * @author zhenghq
   */
  focusOrOpenExistingWindow(): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    if (this.window.isMinimized()) this.window.restore()
    this.window.show()
    this.window.focus()
    return true
  }

  /**
   * 返回阅读器窗口当前可见的屏幕区域，供划词监听排除应用内鼠标操作。
   * @returns 窗口可见时返回其屏幕区域，不可见或已销毁时返回 null。
   * @author zhenghq
   */
  getVisibleBounds(): Rectangle | null {
    if (!this.window || this.window.isDestroyed() || !this.window.isVisible()) return null
    return this.window.getBounds()
  }

  /**
   * 返回阅读器窗口当前是否持有焦点，供划词监听区分前台与后台窗口。
   * @returns 窗口存在且持有焦点时返回 true。
   * @author zhenghq
   */
  isWindowFocused(): boolean {
    if (!this.window || this.window.isDestroyed()) return false
    return this.window.isFocused()
  }

  /**
   * 应用退出时立即销毁阅读器，不再交还前台。
   * 退出流程中应用整体结束，交还会额外激活源应用，反而干扰系统退出动画。
   * @returns 无返回值。
   * @author zhenghq
   */
  dispose(): void {
    this.cancel()
    const window = this.window
    if (!window || window.isDestroyed()) return
    this.allowWindowClose = true
    this.closingWindow = false
    window.destroy()
  }

  /** 导航到 HTTP(S) URL。
   * @param url 地址栏内容。
   * @returns 最新导航状态。
   * @author zhenghq
   */
  async navigate(url: string): Promise<WebReaderState> {
    await this.ensureWindow()
    // Google Docs 编辑器正文绘制在 canvas 上，DOM 无可写文本节点；
    // 统一转换为服务端 HTML 视图后再加载，使正文以真实文本节点呈现。
    const normalized = toWebReaderHtmlViewUrl(normalizeWebReaderUrl(url))
    this.clearError()
    await this.view?.webContents.loadURL(normalized)
    return this.getState()
  }

  /** 在历史记录中后退。
   * @returns 无返回值。
   * @author zhenghq
   */
  back(): void {
    if (this.view?.webContents.canGoBack()) this.view.webContents.goBack()
  }

  /** 在历史记录中前进。
   * @returns 无返回值。
   * @author zhenghq
   */
  forward(): void {
    if (this.view?.webContents.canGoForward()) this.view.webContents.goForward()
  }

  /** 刷新当前网页。
   * @returns 无返回值。
   * @author zhenghq
   */
  reload(): void {
    this.view?.webContents.reload()
  }

  /** 同步原生 View 矩形。
   * @param bounds Renderer 占位区矩形。
   * @returns 无返回值。
   * @author zhenghq
   */
  setBounds(bounds: WebViewBounds): void {
    if (!this.window || !this.view || this.window.isDestroyed()) return
    const [width, height] = this.window.getContentSize()
    this.view.setBounds(this.calculateViewBounds(bounds, { width, height }))
  }

  /**
   * 计算远程网页视图的安全可用区域，确保标题栏和本地工具栏不被覆盖。
   * @param bounds Renderer 占位区矩形。
   * @param contentSize 当前窗口内容区尺寸。
   * @returns 裁剪后的 BrowserView 矩形。
   * @author zhenghq
   */
  private calculateViewBounds(
    bounds: WebViewBounds,
    contentSize: Pick<Rectangle, 'width' | 'height'>
  ): Rectangle {
    return sanitizeWebViewBounds(bounds, contentSize)
  }

  /** 显式提取当前已渲染网页文本并启动初始加载增量收集器。
   * @returns 最新提取结果。
   * @author zhenghq
   */
  async extract(): Promise<WebTranslationExtractionPayload> {
    const view = this.requireLoadedView()
    this.invalidateActiveJob(true)
    await this.clearBilingualInjection()
    await this.clearImageOverlays()
    await this.incrementalStopPromise
    const navigationRevision = this.pageRevision
    // 只等待主文档根节点出现，不等待 DOMContentLoaded、图片、埋点或长连接。
    await waitForWebDocumentReady(() =>
      view.webContents.executeJavaScript(buildWebDocumentReadyScript(), true) as Promise<WebDocumentReadiness>
    )
    await this.restoreSource()
    const raw = await executeWebTextExtraction(() =>
      view.webContents.executeJavaScript(buildWebIncrementalCollectorStartScript(WEB_INCREMENTAL_DEBOUNCE_MS), true)
    )
    if (navigationRevision !== this.pageRevision) {
      throw new Error(translateMain('webReader.error.pageChanged'))
    }
    const result = extractWebTextBlocks(raw.snapshot, raw.pageMeta)
    const settings = this.options.getSettings()
    const imageFilter = settings.webTranslationImageOcrEnabled
      ? filterWebImageCandidates(raw.imageCandidates, {
        minSize: settings.webTranslationImageOcrMinSize,
        maxImages: settings.webTranslationImageOcrMaxImages
      })
      : { accepted: [], skipped: raw.imageCandidates.length }
    this.pageRevision += 1
    this.extractedUnits = result.units
    this.extractedBlocks = result.blocks
    this.blockUnitIds = this.createBlockUnitIds(result.units)
    this.extractedImageCandidates = imageFilter.accepted
    this.imageFilterSkipped = imageFilter.skipped
    this.translatedUnits = []
    this.translatedImageCandidates = []
    this.streamBlockIds.clear()
    this.incrementalUnitSequence = result.units.length
    this.incrementalSeenUnitKeys = new Set(result.units.map((unit) => this.unitKey(unit)))
    this.hasExtractedSnapshot = true
    this.state = {
      ...this.state,
      pageRevision: this.pageRevision,
      pageUpdated: false,
      translationWindowActive: true,
      translationDiscovered: 0,
      translationDone: 0,
      translationCacheHits: 0,
      ...summarizeWebImageProgress(this.extractedImageCandidates),
      imageSkipped: summarizeWebImageProgress(this.extractedImageCandidates).imageSkipped + this.imageFilterSkipped
    }
    this.emitState()
    this.stopPageChangePolling()
    return {
      ...result,
      readerId: this.readerId,
      pageRevision: this.pageRevision,
      imageCandidates: this.extractedImageCandidates.map((candidate) => ({ ...candidate }))
    }
  }

  /** 按语言方向翻译当前快照并原位写回。
   * @param request 翻译范围和语言方向。
   * @returns 翻译、聚合与写回结果。
   * @author zhenghq
   */
  async run(request: WebTranslationRunRequest = {}): Promise<WebTranslationRunPayload> {
    if (!this.hasExtractedSnapshot) throw new Error(translateMain('webReader.error.extractFirst'))
    // run 只失效旧翻译任务，不停止本次 extract 已启动的增量收集器。
    this.invalidateActiveJob(false)
    // 语言或任务切换时先清理旧语言对照节点，避免迟到结果与新语言叠加。
    await this.clearBilingualInjection()
    // 图片覆盖层同样按任务重建，避免旧语言或旧快照的译文残留。
    await this.clearImageOverlays()
    await this.restoreSource()
    const settings = this.options.getSettings()
    const sourceLang = request.sourceLang?.trim() || settings.sourceLang || 'auto'
    const configuredTarget = request.targetLang?.trim() || settings.targetLang?.trim()
    const targetLang = configuredTarget && configuredTarget.toLowerCase() !== 'auto' ? configuredTarget : 'ZH'
    const jobId = randomUUID()
    const controller = new AbortController()
    const revision = this.pageRevision
    const scope = request.scope ?? settings.webTranslationScope
    this.activeJobId = jobId
    this.activeSourceLang = sourceLang
    this.activeTargetLang = targetLang
    this.bilingualTargetLang = targetLang
    this.activeAbort = controller
    let apply: WebTranslationApplyPayload = { applied: 0, mismatched: 0, skipped: 0 }
    let applyQueue = Promise.resolve()
    const latestResults = new Map<string, PageTranslationResult>()
    const cachedTranslations = new Map<string, WebTranslationUnitResult>()
    const cacheContext = this.createCacheContext(scope, sourceLang, targetLang)
    const imagePlacement: WebImageOverlayPlacement = settings.webTranslationImageOcrOverlay
    const imageCandidates = settings.webTranslationImageOcrEnabled
      ? this.extractedImageCandidates.map((candidate) => ({ ...candidate }))
      : []
    // 图片缓存按页面指纹、图片标识与语言方向隔离，命中后跳过取图与 OCR。
    const cachedImageHits = new Map<string, WebImageCandidate & { ocrText: string; translation: string }>()
    for (const hit of this.pageCache.matchImages(cacheContext, imageCandidates)) {
      cachedImageHits.set(hit.imageId, hit)
    }
    const cachedImageCandidates = imageCandidates.map((candidate) => cachedImageHits.get(candidate.imageId) ?? candidate)
    const pendingImageCandidates = imageCandidates.filter((candidate) => !cachedImageHits.has(candidate.imageId))
    let imageCandidatesResult: WebImageCandidate[] = cachedImageCandidates
    let imageCancelled = false
    const processedImageIds = new Set(cachedImageHits.keys())
    let imageProcessChain = Promise.resolve()
    /** 判断增量结果是否仍属于当前阅读器任务。 */
    const isCurrentJob = (): boolean => this.activeJobId === jobId && this.pageRevision === revision &&
      this.activeSourceLang === sourceLang && this.activeTargetLang === targetLang
    /** 汇总当前图片维度的进度，包含提取阶段被过滤的候选。 */
    const currentImageSummary = (): WebImageProgressSummary => {
      const summary = summarizeWebImageProgress(imageCandidatesResult)
      return { ...summary, imageSkipped: summary.imageSkipped + this.imageFilterSkipped }
    }
    /**
     * 取图、OCR 与翻译一批图片候选，并把结果合并进当前任务。
     * @param batch 本批次待处理的图片候选。
     * @returns 处理完成后的 Promise。
     * @author zhenghq
     */
    const processImageBatch = async (batch: WebImageCandidate[]): Promise<void> => {
      if (batch.length === 0 || !isCurrentJob()) return
      const createSource = this.options.createImageSource
      const recognizeImage = this.options.recognizeImage
      const view = this.view
      const canFetch = Boolean(createSource && recognizeImage && view && !view.webContents.isDestroyed())
      let processedCandidates: WebImageCandidate[]
      if (canFetch) {
        const source = (createSource as NonNullable<typeof createSource>).call(this.options, view as BrowserView, controller.signal)
        const processed = await processWebImageCandidates(batch, {
          source,
          recognize: (bytes, candidate) => (recognizeImage as NonNullable<typeof recognizeImage>).call(this.options, bytes, candidate),
          translate: async (text) => {
            const output = await this.options.translate(text, sourceLang, targetLang)
            return { translation: output.translation }
          },
          sourceLang,
          targetLang,
          signal: controller.signal
        })
        imageCancelled = imageCancelled || processed.cancelled
        processedCandidates = processed.candidates
      } else {
        // 缺少取图或 OCR 依赖时按跳过处理，保证图片失败不影响文本翻译。
        processedCandidates = batch.map((candidate) => ({ ...candidate, skippedReason: 'unavailable' }))
      }
      imageCandidatesResult = mergeWebImageResults(imageCandidatesResult, processedCandidates)
      for (const candidate of processedCandidates) processedImageIds.add(candidate.imageId)
      if (!isCurrentJob()) return
      this.translatedImageCandidates = imageCandidatesResult
      this.state = { ...this.state, ...currentImageSummary() }
      this.emitState()
      this.emitProgress({
        readerId: this.readerId,
        pageRevision: revision,
        jobId,
        done: this.state.translationDone ?? 0,
        discovered: this.state.translationDiscovered ?? 0,
        queued: 0,
        total: this.state.translationDiscovered ?? 0,
        failed: 0,
        cancelled: imageCancelled,
        partial: false,
        inputClosed: this.state.translationWindowActive !== true,
        sourceLang,
        targetLang,
        cacheHits: cachedTranslations.size,
        images: currentImageSummary()
      })
      await this.applyImageOverlays(imagePlacement)
    }

    /**
     * 串行排队一批图片候选，避免增量图片与首批图片并发写回互相覆盖。
     * @param batch 待处理的图片候选批次。
     * @returns 该批次处理完成后的 Promise。
     * @author zhenghq
     */
    const enqueueImageBatch = (batch: WebImageCandidate[]): Promise<void> => {
      if (batch.length === 0) return Promise.resolve()
      const run = imageProcessChain.then(() => processImageBatch(batch))
      imageProcessChain = run.catch(() => undefined)
      return run
    }
    const imagePromise = enqueueImageBatch(pendingImageCandidates)
    /** 累加一次文本单元写回统计，供最终结果汇总。 */
    const addApplyResult = (result: WebTranslationApplyPayload): void => {
      apply = {
        applied: apply.applied + result.applied,
        mismatched: apply.mismatched + result.mismatched,
        skipped: apply.skipped + result.skipped,
        bilingualSkipped: (apply.bilingualSkipped ?? 0) + (result.bilingualSkipped ?? 0),
        unrendered: (apply.unrendered ?? 0) + (result.unrendered ?? 0)
      }
    }
    /**
     * 将缓存命中单元合并到当前结果并按当前锚点写回。
     * @param units 当前页面缓存命中的文本单元。
     * @returns 写回完成后的 Promise。
     * @author zhenghq
     */
    const applyCacheHits = async (units: WebTranslationUnitResult[]): Promise<void> => {
      if (!isCurrentJob() || units.length === 0) return
      for (const unit of units) cachedTranslations.set(unit.id, unit)
      this.translatedUnits = this.mergeTranslatedUnits(latestResults, cachedTranslations)
      this.state = { ...this.state, translationCacheHits: cachedTranslations.size }
      this.emitState()
      // 缓存命中同样进入统一写回队列，避免与翻译完成回调并发修改页面 DOM。
      applyQueue = applyQueue.then(async () => {
        if (!isCurrentJob()) return
        if (this.mode === 'bilingual') {
          addApplyResult(await this.applyBilingual(undefined, { typewriter: true, cached: true }))
        } else if (this.mode === 'target') {
          addApplyResult(await this.applyUnits(
            'target',
            new Set(units.map((unit) => unit.id)),
            { typewriter: true, cached: true }
          ))
        }
      })
      await applyQueue
    }
    const initialHits = this.selectCompleteCacheHits(
      this.pageCache.match(cacheContext, this.extractedUnits),
      this.extractedUnits
    )
    await applyCacheHits(initialHits)
    const initialHitIds = new Set(initialHits.map((unit) => unit.id))
    const stream = this.coordinator.createStream({
      readerId: this.readerId,
      pageRevision: revision,
      jobId,
      scope,
      maxCharsPerSegment: WEB_TRANSLATION_MAX_CHARS_PER_SEGMENT,
      // 相邻短段落合并为一次请求，显著降低请求数；模型未保留分隔标记时协调器会自动逐段回退。
      mergeAcrossBlocks: true,
      maxBlocks: settings.webTranslationMaxBlocks,
      maxChars: settings.webTranslationMaxChars,
      locale: sourceLang === 'auto' ? undefined : sourceLang,
      sourceLang,
      targetLang
    }, (progress) => {
      this.state = {
        ...this.state,
        translationDiscovered: progress.discovered,
        translationDone: progress.done,
        translationWindowActive: !progress.inputClosed,
        ...currentImageSummary()
      }
      this.emitState()
      this.emitProgress({
        ...progress,
        readerId: this.readerId,
        sourceLang,
        targetLang,
        cacheHits: cachedTranslations.size,
        images: currentImageSummary()
      })
    }, controller.signal, async (segmentResult: PageTranslationResult, unitComplete: boolean) => {
      if (!isCurrentJob()) return
      latestResults.set(segmentResult.segmentId, segmentResult)
      if (!unitComplete) return
      // 不让多个翻译 worker 并发执行 executeJavaScript，避免页面写回互相覆盖。
      applyQueue = applyQueue.then(async () => {
        if (!isCurrentJob()) return
        const units = this.mergeTranslatedUnits(latestResults, cachedTranslations)
        const primaryUnitId = segmentResult.unitIds[0] ?? segmentResult.unitId
        const completedUnit = units.find((unit) => unit.id === primaryUnitId)
        if (!completedUnit || !isCurrentJob()) return
        this.translatedUnits = units
        // 对照模式按块聚合：仅在所属块全部单元完成后才 upsert 该块译文节点。
        if (isCurrentJob() && this.mode === 'bilingual') {
          // 块内仍有单元未完成时不渲染、也不计入未对照，等整块完成后一次性 upsert。
          if (this.isBlockComplete(completedUnit.blockId, units)) {
            addApplyResult(await this.applyBilingual(new Set([completedUnit.blockId]), { typewriter: true }))
          }
        } else if (isCurrentJob() && this.mode === 'target' && typeof completedUnit.translation === 'string') {
          // 段落级译文挂在首个单元，需整块写回并清空其余单元，避免残留多份原文。
          const blockUnitIds = this.blockUnitIds.get(completedUnit.blockId)
          if (blockUnitIds && this.isBlockComplete(completedUnit.blockId, units)) {
            addApplyResult(await this.applyUnits('target', new Set(blockUnitIds), { typewriter: true }))
          }
        }
      })
      await applyQueue
    })
    this.activeStream = stream
    stream.enqueue(this.extractedUnits.filter((unit) => !initialHitIds.has(unit.id)))
    this.startIncrementalWindow(stream, revision, async (newUnits) => {
      if (!isCurrentJob()) return
      const currentContext = this.createCacheContext(scope, sourceLang, targetLang)
      const hits = this.selectCompleteCacheHits(this.pageCache.match(currentContext, newUnits), newUnits)
      await applyCacheHits(hits)
      const hitIds = new Set(hits.map((unit) => unit.id))
      stream.enqueue(newUnits.filter((unit) => !hitIds.has(unit.id)))
    }, async (newImages) => {
      if (!isCurrentJob()) return
      const currentContext = this.createCacheContext(scope, sourceLang, targetLang)
      const hits = this.pageCache.matchImages(currentContext, newImages)
      const hitById = new Map(hits.map((candidate) => [candidate.imageId, candidate]))
      const pending: WebImageCandidate[] = []
      for (const candidate of newImages) {
        const hit = hitById.get(candidate.imageId)
        if (hit) {
          processedImageIds.add(hit.imageId)
          imageCandidatesResult.push(hit)
        } else {
          pending.push(candidate)
        }
      }
      await enqueueImageBatch(pending)
    })
    const result = await stream.result
    await applyQueue
    await imagePromise
    await imageProcessChain
    const current = isCurrentJob()
    let units: WebTranslationUnitResult[] = []
    if (current) {
      units = this.mergeTranslatedUnits(latestResults, cachedTranslations)
      this.translatedUnits = units
      if (!result.progress.cancelled) {
        const finalContext = this.createCacheContext(scope, sourceLang, targetLang)
        this.pageCache.put(finalContext, units.map((unit) => ({
          sourceText: unit.sourceText,
          sourceFingerprint: unit.anchor.sourceFingerprint,
          translation: unit.translation,
          error: unit.error
        })))
        if (!imageCancelled) this.pageCache.putImages(finalContext, imageCandidatesResult)
        this.activeJobId = ''
        this.activeAbort = null
        this.activeStream = null
      }
    }
    return {
      ...result,
      results: result.results,
      units,
      apply,
      sourceLang,
      targetLang,
      cacheHits: cachedTranslations.size,
      images: currentImageSummary(),
      progress: {
        ...result.progress,
        readerId: this.readerId,
        sourceLang,
        targetLang,
        cacheHits: cachedTranslations.size,
        images: currentImageSummary()
      }
    }
  }

  /**
   * 将当前网页译文导出为带水印 PDF。
   * 导出期间临时切换到译文模式，屏幕界面不创建水印，结束后恢复用户原显示模式。
   * @returns 保存、取消或拒绝结果。
   * @author zhenghq
   */
  async exportPdf(): Promise<WebPagePdfExportResult> {
    if (!this.hasExtractedSnapshot || this.translatedUnits.length === 0) {
      return { status: 'rejected', code: 'not-ready' }
    }
    const view = this.requireLoadedView()
    const previousMode = this.mode
    try {
      const save = await this.options.showSaveDialog(this.buildPdfSuggestedName())
      if (save.canceled || !save.filePath) return { status: 'cancelled' }
      if (previousMode !== 'target') await this.setMode('target')
      const bytes = await printWebPageToPdf(view.webContents)
      await this.options.writeFile(save.filePath, bytes)
      return { status: 'saved' }
    } catch {
      return { status: 'rejected', code: 'export-failed' }
    } finally {
      if (previousMode !== 'target' && !view.webContents.isDestroyed()) {
        try {
          await this.setMode(previousMode)
        } catch {
          // 页面导航或窗口关闭会销毁远程 Frame；恢复失败不能覆盖已经确定的导出结果。
        }
      }
    }
  }

  /**
   * 生成网页 PDF 的默认文件名，过滤文件系统不支持的字符。
   * @returns 安全的 PDF 文件名。
   * @author zhenghq
   */
  private buildPdfSuggestedName(): string {
    const title = this.state.title.trim() || 'web-page'
    const safeTitle = title.replace(/[<>:"/\\|?*\u0000-\u001f]/gu, '-').replace(/\.pdf$/iu, '').trim()
    return `${safeTitle || 'web-page'}-translated.pdf`
  }

  /** 在原文和当前译文之间切换，不重新加载页面。
   * @param mode 展示模式。
   * @returns 写回统计。
   * @author zhenghq
   */
  async setMode(mode: WebTranslationMode): Promise<WebTranslationApplyPayload> {
    // 切换展示模式会重写同一批文本节点，先停止仍在进行的打字机动画，避免迟到帧覆盖新模式。
    await this.cancelTypewriter()
    // D2 不变量：离开对照先清理注入；进入对照前先把文本节点还原为原文再注入。
    if (this.bilingualInjected && mode !== 'bilingual') await this.clearBilingualInjection()
    this.mode = mode
    const placement = this.options.getSettings().webTranslationImageOcrOverlay
    if (mode === 'source') {
      await this.clearImageOverlays()
      return this.applyUnits('source')
    }
    if (mode === 'target') {
      const result = await this.applyUnits('target')
      await this.applyImageOverlays(placement)
      return result
    }
    await this.applyUnits('source')
    await this.applyImageOverlays(placement)
    return this.applyBilingual()
  }

  /**
   * 根据最新分段结果和页面缓存结果聚合当前快照。
   * @param latestResults 当前任务已经完成的分段结果。
   * @param cachedTranslations 当前页面缓存命中的文本单元译文。
   * @returns 按当前页面快照顺序排列的文本单元结果。
   * @author zhenghq
   */
  private mergeTranslatedUnits(
    latestResults: ReadonlyMap<string, PageTranslationResult>,
    cachedTranslations: ReadonlyMap<string, WebTranslationUnitResult>
  ): WebTranslationUnitResult[] {
    const translated = aggregatePageTranslationUnits(
      this.extractedUnits,
      Array.from(latestResults.values())
    )
    return translated.map((unit) => cachedTranslations.get(unit.id) ?? unit)
  }

  /**
   * 创建当前页面翻译缓存上下文，避免不同配置之间串用译文。
   * @param scope 当前翻译范围。
   * @param sourceLang 当前源语言。
   * @param targetLang 当前目标语言。
   * @returns 页面缓存上下文。
   * @author zhenghq
   */
  private createCacheContext(
    scope: WebTranslationRunRequest['scope'],
    sourceLang: string,
    targetLang: string
  ): WebPageTranslationCacheContext {
    const settings = this.options.getSettings()
    const compatibleSettings = legacyTranslationSettings(settings)
    const translationContext = JSON.stringify({
      preferredTranslationProvider: compatibleSettings.preferredTranslationProvider,
      aiEnabled: settings.aiEnabled,
      aiProtocol: settings.aiProtocol,
      aiBaseUrl: settings.aiBaseUrl,
      aiModel: settings.aiModel,
      aiTranslationModels: compatibleSettings.aiTranslationModels,
      translationChannelOrder: compatibleSettings.translationChannelOrder,
      microsoftEnabled: settings.microsoftEnabled,
      deepLxUrl: settings.deepLxUrl,
      dingTalkEnabled: settings.dingTalkEnabled
    })
    return {
      url: this.state.url,
      pageFingerprint: createWebPageContentFingerprint(this.extractedUnits),
      scope: scope ?? settings.webTranslationScope,
      sourceLang,
      targetLang,
      translationContext
    }
  }

  /**
   * 启动有限的网页初始加载增量翻译窗口。
   * @param stream 当前页面翻译流。
   * @param revision 当前页面代次。
   * @param onUnits 新增文本单元回调。
   * @returns 无返回值。
   * @author zhenghq
   */
  private startIncrementalWindow(
    stream: PageTranslationStream,
    revision: number,
    onUnits: (units: ExtractedWebTextUnit[]) => void | Promise<void>,
    onImages?: (candidates: WebImageCandidate[]) => void | Promise<void>
  ): void {
    const collectorActive = this.state.translationWindowActive === true
    this.stopIncrementalTimers()
    this.incrementalGeneration += 1
    this.incrementalFinishPromise = null
    this.incrementalWindowRevision = revision
    this.incrementalUnitHandler = onUnits
    this.incrementalImageHandler = onImages ?? null
    this.activeStream = stream
    if (!collectorActive) {
      this.incrementalWindowRevision = null
      this.incrementalUnitHandler = null
      this.incrementalImageHandler = null
      this.activeStream = null
      stream.closeInput()
      void this.installPageChangeMonitoring(revision)
      return
    }

    const poll = (): void => { void this.drainIncrementalUnits(revision) }
    this.incrementalPollTimer = setInterval(poll, WEB_INCREMENTAL_DEBOUNCE_MS)
    poll()
    this.incrementalDeadlineTimer = setTimeout(() => {
      void this.finishIncrementalWindow(revision, true)
    }, WEB_INCREMENTAL_WINDOW_MAX_MS)
    if (!this.state.loading) this.scheduleIncrementalQuietStop(revision)
  }

  /**
   * 判断指定块内的全部文本单元是否都已取得成功译文。
   * @param blockId 目标块标识。
   * @param units 当前页面的全部文本单元结果。
   * @returns 块内全部单元均已完成时返回 true。
   * @author zhenghq
   */
  private isBlockComplete(blockId: string, units: readonly WebTranslationUnitResult[]): boolean {
    const unitIds = this.blockUnitIds.get(blockId)
    if (!unitIds || unitIds.length === 0) return false
    const byId = new Map(units.map((unit) => [unit.id, unit]))
    return unitIds.every((unitId) => typeof byId.get(unitId)?.translation === 'string')
  }

  /**
   * 仅保留整段文本单元全部命中的缓存结果，避免段落级翻译拼接部分缓存译文。
   * @param hits 当前批次命中的缓存单元。
   * @param units 当前批次参与匹配的文本单元。
   * @returns 可以安全复用的完整段落缓存单元。
   * @author zhenghq
   */
  private selectCompleteCacheHits(
    hits: Array<ExtractedWebTextUnit & { translation: string }>,
    units: readonly ExtractedWebTextUnit[]
  ): Array<ExtractedWebTextUnit & { translation: string }> {
    if (hits.length === 0) return hits
    const hitIds = new Set(hits.map((unit) => unit.id))
    const unitsByBlock = new Map<string, ExtractedWebTextUnit[]>()
    for (const unit of units) {
      const list = unitsByBlock.get(unit.blockId)
      if (list) list.push(unit)
      else unitsByBlock.set(unit.blockId, [unit])
    }
    const completeBlocks = new Set<string>()
    for (const [blockId, blockUnits] of unitsByBlock) {
      if (blockUnits.every((unit) => hitIds.has(unit.id))) completeBlocks.add(blockId)
    }
    return hits.filter((hit) => completeBlocks.has(hit.blockId))
  }

  /**
   * 要求远程网页已经加载。
   * @returns 可执行提取与写回的远程网页视图。
   * @author zhenghq
   */
  private requireLoadedView(): BrowserView {
    if (!this.view || this.view.webContents.isDestroyed()) {
      throw new Error(translateMain('webReader.error.notOpen'))
    }
    if (!isAllowedWebReaderUrl(this.state.url)) {
      throw new Error(translateMain('webReader.error.urlRequired'))
    }
    return this.view
  }

  /**
   * 清除上一次加载错误。
   * @returns 无返回值。
   * @author zhenghq
   */
  private clearError(): void {
    this.state.error = undefined
    this.emitState()
  }
}
