import { BrowserWindow, BrowserView, session, type Session } from 'electron'
import { randomUUID } from 'node:crypto'
import { buildProxyConfig } from '../../../../shared/contexts/settings/domain/proxySettings'
import type { Settings, WebReaderState, WebTranslationApplyPayload, WebTranslationMode,
  WebTranslationProgressPayload, WebTranslationUnitResult } from '../../../../shared/types'
import { createWebTextUnitKey, extractWebTextBlocks, type ExtractedWebTextBlock, type ExtractedWebTextUnit,
  type WebImageCandidate } from '../../../../shared/contexts/webReader/domain/webPageTranslation'
import { filterWebImageCandidates, resolveWebImageRenderDecision, type WebImageOverlayPlacement } from '../../../../shared/contexts/ocr/domain/webImageOcr'
import { buildWebBilingualOperations } from '../../../../shared/contexts/webReader/domain/webBilingualRender'
import type { WebImageSource } from './webImageSource'
import type { WebImageRecognition } from './webImagePipeline'
import { PageTranslationCoordinator, type PageTranslationStream } from './pageTranslationCoordinator'
import { WebPageTranslationCache } from '../infrastructure/webPageTranslationCache'
import { toWebReaderHtmlViewUrl, isAllowedWebReaderUrl } from '../infrastructure/webReaderSecurity'
import { isDisposedWebFrameError } from '../../../../shared/contexts/webReader/domain/webTranslationErrors'
import { sendToAliveWebContents } from '../../core/infrastructure/webContentsMessaging'
import { handBackFrontmostThen } from '../../../macForeground'
import { translateMain } from '../../core/application/messages'
import { buildWebPageChangeObserverScript, buildWebPageChangeStatusScript,
  buildWebIncrementalCollectorDrainScript, buildWebIncrementalCollectorStopScript,
  buildWebBilingualClearScript, buildWebBilingualInjectScript, buildWebBilingualStyleSheet,
  buildWebImageOverlayClearScript, buildWebImageOverlayInjectScript, buildWebImageOverlayStyleSheet,
  buildWebTextApplyScript, type WebIncrementalTextBatch, type WebImageOverlayOperation,
  type WebTextWriteOperation } from '../infrastructure/webTextExtractionScript'
import { buildWebTypewriterCancelScript } from '../infrastructure/webTypewriterScript'
import { createWindowWebPreferences } from '../../core/application/windowWebPreferences'

export const WEB_READER_PARTITION = 'persist:web-page-translation'
export const WEB_INCREMENTAL_DEBOUNCE_MS = 300
export const WEB_INCREMENTAL_STOP_QUIET_MS = 1500
export const WEB_INCREMENTAL_WINDOW_MAX_MS = 30_000

/** 网页阅读器依赖。 */
export interface WebReaderManagerOptions {
  /** App preload 文件路径，仅注入本地阅读器壳窗口。 */
  preloadPath: string
  /** 加载本地 Renderer 页面的函数。 */
  loadRenderer(window: BrowserWindow, html: string): void
  /** 获取当前完整设置。 */
  getSettings(): Settings
  /** 调用现有 TranslationRuntime 翻译单段文本。 */
  translate(text: string, sourceLang: string, targetLang: string): Promise<{ translation: string; provider?: string; channel?: string }>
  /** 为远程页面创建取图器；未注入时跳过图片 OCR。 */
  createImageSource?(view: BrowserView, signal?: AbortSignal): WebImageSource
  /** 对图片字节执行 OCR 识别；未注入时跳过图片 OCR。 */
  recognizeImage?(bytes: Buffer, candidate: WebImageCandidate): Promise<WebImageRecognition>
  /** 阅读器窗口打开或关闭时通知主进程。 */
  onWindowStateChanged?: (open: boolean) => void
  /** 阅读器窗口失去焦点、隐藏或关闭时通知主进程解除弹窗保护。 */
  onInternalWindowFocusLost?: () => void
  /** 判断当前是否存在可见设置页；存在时关闭阅读器不得触发应用级隐藏。 */
  hasVisibleSettingsWindow?: () => boolean
  /** 通过统一窗口级入口把阅读器置前；不得由管理器直接激活整个应用。 */
  bringToFrontToOwnWindow?: (window: BrowserWindow) => void
  /** 显示网页 PDF 保存对话框。 */
  showSaveDialog(suggestedName: string): Promise<{ canceled: boolean; filePath?: string }>
  /** 将生成的网页 PDF 写入用户选择的位置。 */
  writeFile(path: string, bytes: Uint8Array): Promise<void>
}

/** 网页阅读器窗口、Session、增量任务与页面写回的基类实现，供管理器子类复用。 @author zhenghq */
export class WebReaderManagerCore {
  protected readonly readerId = randomUUID()
  protected readonly options: WebReaderManagerOptions
  protected readonly coordinator: PageTranslationCoordinator
  protected readonly pageCache = new WebPageTranslationCache()
  protected readerSession: Session | null = null
  protected window: BrowserWindow | null = null
  protected view: BrowserView | null = null
  protected pageRevision = 0
  protected extractedUnits: ExtractedWebTextUnit[] = []
  protected extractedBlocks: ExtractedWebTextBlock[] = []
  protected blockUnitIds = new Map<string, string[]>()
  protected extractedImageCandidates: WebImageCandidate[] = []
  protected imageFilterSkipped = 0
  protected translatedUnits: WebTranslationUnitResult[] = []
  protected translatedImageCandidates: WebImageCandidate[] = []
  protected bilingualInjected = false
  protected bilingualCssKey: string | null = null
  protected bilingualTargetLang = ''
  protected imageOverlayInjected = false
  protected imageOverlayCssKey: string | null = null
  protected streamBlockIds = new Map<string, string>()
  protected activeJobId = ''
  protected activeSourceLang = ''
  protected activeTargetLang = ''
  protected activeAbort: AbortController | null = null
  protected mode: WebTranslationMode = 'target'
  protected pageChangeTimer: ReturnType<typeof setInterval> | null = null
  protected incrementalPollTimer: ReturnType<typeof setInterval> | null = null
  protected incrementalQuietTimer: ReturnType<typeof setTimeout> | null = null
  protected incrementalDeadlineTimer: ReturnType<typeof setTimeout> | null = null
  protected activeStream: PageTranslationStream | null = null
  protected incrementalUnitSequence = 0
  protected incrementalDrainQueue = Promise.resolve()
  protected incrementalUnitHandler: ((units: ExtractedWebTextUnit[]) => void | Promise<void>) | null = null
  protected incrementalImageHandler: ((candidates: WebImageCandidate[]) => void | Promise<void>) | null = null
  protected incrementalWindowRevision: number | null = null
  protected incrementalGeneration = 0
  protected incrementalFinishPromise: Promise<void> | null = null
  protected incrementalStopPromise: Promise<unknown> = Promise.resolve()
  protected incrementalSeenUnitKeys = new Set<string>()
  protected hasExtractedSnapshot = false
  /** 是否正在「先交还前台、再关闭窗口」的过程中，用于阻止重复关闭。 */
  protected closingWindow = false
  /** 本次关闭是否已经获准放行 close 事件，避免统一关闭入口被再次拦截。 */
  protected allowWindowClose = false
  protected state: WebReaderState

  /** 创建网页阅读器管理器。
   * @param options 阅读器依赖。
   * @author zhenghq
   */
  constructor(options: WebReaderManagerOptions) {
    this.options = options
    this.coordinator = new PageTranslationCoordinator({
      // 每次调度都读取最新设置，用户调整并发数后无需重启阅读器即可生效。
      concurrency: () => this.options.getSettings().webTranslationConcurrency,
      translate: options.translate
    })
    this.state = this.createState()
  }

  /** 关闭阅读器并取消任务。
   * @returns 无返回值。
   * @author zhenghq
   */
  close(): void {
    const window = this.window
    if (!window || window.isDestroyed()) return
    this.cancel()
    if (this.closingWindow) return
    this.closingWindow = true
    // 设置页仍可见时关闭阅读器属于应用内部窗口切换：只需销毁阅读器自身，
    // 不能再走 handBackFrontmostThen 的安全让出兜底（app.hide()/app.show()），
    // 否则设置页会被整应用隐藏一起带走。应用级交还仅在阅读器是最后一个
    // 需要前台的常规窗口时使用。
    if (this.options.hasVisibleSettingsWindow?.()) {
      this.closingWindow = false
      this.allowWindowClose = true
      window.close()
      return
    }
    // 阅读器通常是应用内最后一个 key window：直接关闭会让 macOS 把设置页提升为
    // key window 并顶到其它应用之上，因此先交还前台、确认失活后再销毁窗口。
    handBackFrontmostThen(window, () => {
      this.closingWindow = false
      if (window.isDestroyed()) return
      this.allowWindowClose = true
      window.close()
    })
  }

  /** 取消当前任务并拒绝迟到结果。
   * @returns 无返回值。
   * @author zhenghq
   */
  cancel(): void {
    void this.clearBilingualInjection()
    void this.clearImageOverlays()
    this.invalidateActiveJob(true)
  }

  /** 将代理配置应用到独立阅读器 Session。
   * @param settings 当前设置。
   * @returns 应用完成的 Promise。
   * @author zhenghq
   */
  async applyProxy(settings: Settings): Promise<void> {
    const currentSession = this.getSession()
    await currentSession.setProxy(buildProxyConfig(settings))
    await currentSession.closeAllConnections()
  }

  /** 返回当前阅读器状态。
   * @returns 状态副本。
   * @author zhenghq
   */
  getState(): WebReaderState {
    return { ...this.state }
  }

  /**
   * 生成主进程侧的文本单元去重键，防止局部快照重复加入翻译队列。
   * @param unit 待去重的网页文本单元。
   * @returns 由锚点、原文指纹和原文组成的稳定键。
   * @author zhenghq
   */
  protected unitKey(unit: ExtractedWebTextUnit): string {
    return createWebTextUnitKey(unit)
  }

  /**
   * 排空页面侧增量快照并把新增文本追加到当前翻译任务。
   * @param revision 当前页面代次。
   * @returns 排空完成后的 Promise。
   * @author zhenghq
   */
  protected drainIncrementalUnits(revision: number): Promise<void> {
    const run = this.incrementalDrainQueue.then(async () => {
      if (this.incrementalWindowRevision !== revision || this.pageRevision !== revision) return
      const contents = this.view?.webContents
      if (!contents || contents.isDestroyed()) return
      let batch: WebIncrementalTextBatch
      try {
        batch = await contents.executeJavaScript(buildWebIncrementalCollectorDrainScript(), true) as WebIncrementalTextBatch
      } catch (error) {
        if (!isDisposedWebFrameError(error)) this.markPageUpdated()
        return
      }
      if (this.incrementalWindowRevision !== revision || this.pageRevision !== revision) return
      if (!batch.active) {
        void this.finishIncrementalWindow(revision, true)
        return
      }
      const newUnits: ExtractedWebTextUnit[] = []
      const snapshots = batch.snapshots ?? []
      // 增量窗口内新加载的图片同样进入 OCR 管道，重复候选由页面侧 imageId 去重。
      const newImages = batch.imageCandidates ?? []
      for (const snapshot of snapshots) {
        const extracted = extractWebTextBlocks(snapshot, batch.pageMeta)
        for (const unit of extracted.units) {
          const key = this.unitKey(unit)
          if (this.incrementalSeenUnitKeys.has(key)) continue
          this.incrementalSeenUnitKeys.add(key)
          const sequence = this.incrementalUnitSequence++
          // 同一原始 blockId 映射到页面代次内稳定的 streamBlockId，保持增量段落的对照分组。
          const streamBlockId = this.streamBlockIds.get(unit.blockId) ?? `${unit.blockId}:stream`
          this.streamBlockIds.set(unit.blockId, streamBlockId)
          newUnits.push({
            ...unit,
            id: `stream-${revision}-${sequence}`,
            blockId: streamBlockId
          })
        }
        // 把该批新单元所属块登记进 extractedBlocks，仅登记一次。
        for (const block of extracted.blocks) {
          const streamBlockId = this.streamBlockIds.get(block.id) ?? `${block.id}:stream`
          this.streamBlockIds.set(block.id, streamBlockId)
          if (this.extractedBlocks.some((existing) => existing.id === streamBlockId)) continue
          this.extractedBlocks.push({ ...block, id: streamBlockId })
        }
      }
      if (snapshots.length > 0 || newImages.length > 0) this.scheduleIncrementalQuietStop(revision)
      if (newImages.length > 0) {
        const settings = this.options.getSettings()
        if (settings.webTranslationImageOcrEnabled) {
          const filter = filterWebImageCandidates(newImages, {
            minSize: settings.webTranslationImageOcrMinSize,
            maxImages: settings.webTranslationImageOcrMaxImages
          })
          this.imageFilterSkipped += filter.skipped
          const known = new Set(this.extractedImageCandidates.map((candidate) => candidate.imageId))
          const added = filter.accepted.filter((candidate) => {
            if (known.has(candidate.imageId)) return false
            known.add(candidate.imageId)
            return true
          })
          if (added.length > 0) {
            this.extractedImageCandidates.push(...added)
            await this.incrementalImageHandler?.(added.map((candidate) => ({ ...candidate })))
          }
        } else {
          this.imageFilterSkipped += newImages.length
        }
      }
      if (newUnits.length === 0) return
      this.extractedUnits.push(...newUnits)
      this.blockUnitIds = this.createBlockUnitIds(this.extractedUnits)
      this.state = {
        ...this.state,
        translationDiscovered: this.activeStream?.getProgress().discovered ?? this.state.translationDiscovered
      }
      this.emitState()
      await this.incrementalUnitHandler?.(newUnits)
    })
    this.incrementalDrainQueue = run.catch(() => undefined)
    return run
  }

  /**
   * 页面停止加载后安排静默期结束增量窗口。
   * @param revision 当前页面代次。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected scheduleIncrementalQuietStop(revision: number): void {
    if (this.incrementalQuietTimer) clearTimeout(this.incrementalQuietTimer)
    this.incrementalQuietTimer = setTimeout(() => {
      this.incrementalQuietTimer = null
      void this.drainIncrementalUnits(revision)
        .catch(() => undefined)
        .then(() => {
          if (this.incrementalWindowRevision !== revision || this.pageRevision !== revision) return
          // 排空期间若又发现页面变化，drain 会重新安排静默期，此时不能提前关闭输入窗口。
          if (this.incrementalQuietTimer) return
          void this.finishIncrementalWindow(revision)
        })
    }, WEB_INCREMENTAL_STOP_QUIET_MS)
  }

  /**
   * 结束增量收集器并关闭翻译流输入，之后只保留页面变化提示。
   * @param revision 当前页面代次。
   * @param force 是否忽略静默期续期并立即结束，最长窗口到期时使用。
   * @returns 停止操作完成后的 Promise。
   * @author zhenghq
   */
  protected async finishIncrementalWindow(revision: number, force = false): Promise<void> {
    if (this.incrementalWindowRevision !== revision) return
    if (this.incrementalFinishPromise) return this.incrementalFinishPromise
    const generation = this.incrementalGeneration
    const finish = (async () => {
      await this.drainIncrementalUnits(revision)
      if (generation !== this.incrementalGeneration || this.incrementalWindowRevision !== revision) return
      // 最终排空期间发现了新内容时，保留轮询与最长窗口计时，等待新的静默期结束。
      if (!force && this.incrementalQuietTimer) return
      this.stopIncrementalTimers()
      const stream = this.activeStream
      this.incrementalWindowRevision = null
      this.incrementalUnitHandler = null
      this.activeStream = null
      stream?.closeInput()
      this.state = { ...this.state, translationWindowActive: false }
      this.emitState()
      const contents = this.view?.webContents
      if (contents && !contents.isDestroyed()) {
        try {
          await contents.executeJavaScript(buildWebIncrementalCollectorStopScript(), true)
        } catch (error) {
          if (!isDisposedWebFrameError(error)) this.markPageUpdated()
        }
      }
      if (generation === this.incrementalGeneration) await this.installPageChangeMonitoring(revision)
    })()
    this.incrementalFinishPromise = finish.finally(() => {
      if (generation === this.incrementalGeneration) this.incrementalFinishPromise = null
    })
    return this.incrementalFinishPromise
  }

  /**
   * 立即终止增量窗口，不再排空旧页面缓冲区。
   * @returns 无返回值。
   * @author zhenghq
   */
  private abortIncrementalWindow(): void {
    this.incrementalGeneration += 1
    this.incrementalFinishPromise = null
    this.stopIncrementalTimers()
    this.incrementalWindowRevision = null
    this.incrementalUnitHandler = null
    this.activeStream?.closeInput()
    this.activeStream = null
    this.state = { ...this.state, translationWindowActive: false }
    this.emitState()
    const contents = this.view?.webContents
    if (contents && !contents.isDestroyed()) {
      this.incrementalStopPromise = contents.executeJavaScript(buildWebIncrementalCollectorStopScript(), true).catch(() => undefined)
    } else {
      this.incrementalStopPromise = Promise.resolve()
    }
  }

  /**
   * 安装窗口结束后的页面变化观察器并启动状态轮询。
   * @param revision 当前页面代次。
   * @returns 安装完成后的 Promise。
   * @author zhenghq
   */
  protected async installPageChangeMonitoring(revision: number): Promise<void> {
    if (this.pageRevision !== revision) return
    const contents = this.view?.webContents
    if (!contents || contents.isDestroyed()) return
    try {
      await contents.executeJavaScript(buildWebPageChangeObserverScript(), true)
      if (this.pageRevision === revision) this.startPageChangePolling()
    } catch (error) {
      if (!isDisposedWebFrameError(error)) this.markPageUpdated()
    }
  }

  /**
   * 清理增量窗口的轮询和定时器。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected stopIncrementalTimers(): void {
    if (this.incrementalPollTimer) clearInterval(this.incrementalPollTimer)
    if (this.incrementalQuietTimer) clearTimeout(this.incrementalQuietTimer)
    if (this.incrementalDeadlineTimer) clearTimeout(this.incrementalDeadlineTimer)
    this.incrementalPollTimer = null
    this.incrementalQuietTimer = null
    this.incrementalDeadlineTimer = null
  }

  /**
   * 建立块到单元标识的映射，供对照模式按块聚合使用。
   * @param units 当前页面的全部文本单元。
   * @returns 块标识到单元标识列表的映射。
   * @author zhenghq
   */
  protected createBlockUnitIds(units: readonly ExtractedWebTextUnit[]): Map<string, string[]> {
    const mapping = new Map<string, string[]>()
    for (const unit of units) {
      const list = mapping.get(unit.blockId)
      if (list) list.push(unit.id)
      else mapping.set(unit.blockId, [unit.id])
    }
    return mapping
  }

  /**
   * 按块聚合构建并执行对照译文注入，返回注入与未对照统计。
   * @returns 对照注入统计。
   * @author zhenghq
   */
  protected async applyBilingual(
    onlyBlockIds?: ReadonlySet<string>,
    options: { typewriter?: boolean; cached?: boolean } = {}
  ): Promise<WebTranslationApplyPayload> {
    const view = this.view
    if (!view || view.webContents.isDestroyed()) {
      return { applied: 0, mismatched: 0, skipped: 0, bilingualSkipped: 0, unrendered: 0 }
    }
    const translations = new Map<string, string>()
    for (const unit of this.translatedUnits) {
      if (typeof unit.translation === 'string') translations.set(unit.id, unit.translation)
    }
    const blocks = onlyBlockIds
      ? this.extractedBlocks.filter((block) => onlyBlockIds.has(block.id))
      : this.extractedBlocks
    const built = buildWebBilingualOperations({
      blocks,
      units: onlyBlockIds ? this.extractedUnits.filter((unit) => onlyBlockIds.has(unit.blockId)) : this.extractedUnits,
      translations
    })
    const configured = this.bilingualTargetLang || this.options.getSettings().targetLang?.trim() || ''
    const targetLang = configured && configured.toLowerCase() !== 'auto' ? configured : 'ZH'
    try {
      await this.ensureBilingualStyles(view)
      const result = await view.webContents.executeJavaScript(
        buildWebBilingualInjectScript(built.operations, targetLang, options),
        true
      ) as { applied: number; mismatched: number; skipped: number }
      this.bilingualInjected = true
      if (result.mismatched > 0) this.markPageUpdated()
      return {
        applied: result.applied,
        mismatched: result.mismatched,
        skipped: result.skipped,
        bilingualSkipped: built.skipped,
        unrendered: built.unrendered
      }
    } catch (error) {
      if (isDisposedWebFrameError(error)) {
        return { applied: 0, mismatched: 0, skipped: built.operations.length, bilingualSkipped: built.skipped, unrendered: built.unrendered }
      }
      throw error
    }
  }

  /**
   * 注入对照样式表并记录 key，重复调用不重复注入。
   * @param view 远程网页视图。
   * @returns 注入完成后的 Promise。
   * @author zhenghq
   */
  private async ensureBilingualStyles(view: BrowserView): Promise<void> {
    if (this.bilingualCssKey) return
    this.bilingualCssKey = await view.webContents.insertCSS(buildWebBilingualStyleSheet())
  }

  /**
   * 清除对照注入节点与样式，远程 Frame 已销毁时安全跳过。
   * @returns 清理完成后的 Promise。
   * @author zhenghq
   */
  protected async clearBilingualInjection(): Promise<void> {
    const view = this.view
    const cssKey = this.bilingualCssKey
    this.bilingualInjected = false
    this.bilingualCssKey = null
    if (!view || view.webContents.isDestroyed()) return
    if (cssKey) {
      try {
        await view.webContents.removeInsertedCSS(cssKey)
      } catch (error) {
        if (!isDisposedWebFrameError(error)) throw error
      }
    }
    try {
      await view.webContents.executeJavaScript(buildWebBilingualClearScript(), true)
    } catch (error) {
      if (!isDisposedWebFrameError(error)) throw error
    }
  }

  /**
   * 注入或更新图片译文覆盖层，按当前展示模式与位置设置决定渲染方式。
   * @param placement 用户配置的图片译文展示位置。
   * @returns 注入完成后的 Promise。
   * @author zhenghq
   */
  protected async applyImageOverlays(placement: WebImageOverlayPlacement): Promise<void> {
    const view = this.view
    if (!view || view.webContents.isDestroyed()) return
    const operations: WebImageOverlayOperation[] = []
    for (const candidate of this.translatedImageCandidates) {
      const decision = resolveWebImageRenderDecision(candidate, this.mode, placement)
      if (decision === 'none' || !candidate.ocrText || !candidate.translation) continue
      operations.push({
        imageId: candidate.imageId,
        selector: candidate.selector,
        ...(candidate.shadowPath !== undefined ? { shadowPath: [...candidate.shadowPath] } : {}),
        ocrText: candidate.ocrText,
        translation: candidate.translation,
        placement: decision === 'overlay' ? 'overlay' : 'below',
        bilingual: decision === 'bilingual',
        lang: this.bilingualTargetLang || undefined
      })
    }
    if (operations.length === 0) {
      await this.clearImageOverlays()
      return
    }
    try {
      await this.ensureImageOverlayStyles(view)
      const result = await view.webContents.executeJavaScript(
        buildWebImageOverlayInjectScript(operations),
        true
      ) as { applied: number; mismatched: number; skipped: number }
      this.imageOverlayInjected = result.applied > 0
      if (result.mismatched > 0) this.markPageUpdated()
    } catch (error) {
      if (!isDisposedWebFrameError(error)) throw error
    }
  }

  /**
   * 注入图片译文样式表并记录 key，重复调用不重复注入。
   * @param view 远程网页视图。
   * @returns 注入完成后的 Promise。
   * @author zhenghq
   */
  private async ensureImageOverlayStyles(view: BrowserView): Promise<void> {
    if (this.imageOverlayCssKey) return
    this.imageOverlayCssKey = await view.webContents.insertCSS(buildWebImageOverlayStyleSheet())
  }

  /**
   * 清除图片译文覆盖层与样式，远程 Frame 已销毁时安全跳过。
   * @returns 清理完成后的 Promise。
   * @author zhenghq
   */
  protected async clearImageOverlays(): Promise<void> {
    const view = this.view
    const cssKey = this.imageOverlayCssKey
    this.imageOverlayInjected = false
    this.imageOverlayCssKey = null
    if (!view || view.webContents.isDestroyed()) return
    if (cssKey) {
      try {
        await view.webContents.removeInsertedCSS(cssKey)
      } catch (error) {
        if (!isDisposedWebFrameError(error)) throw error
      }
    }
    try {
      await view.webContents.executeJavaScript(buildWebImageOverlayClearScript(), true)
    } catch (error) {
      if (!isDisposedWebFrameError(error)) throw error
    }
  }

  /**
   * 将保存的文本单元按指定模式写回远程页面。
   * @param mode 原文或译文模式。
   * @param onlyUnitIds 可选的增量写回单元集合；未提供时写回全部快照单元。
   * @returns 写回统计。
   * @author zhenghq
   */
  protected async applyUnits(
    mode: WebTranslationMode,
    onlyUnitIds?: ReadonlySet<string>,
    options: { typewriter?: boolean; cached?: boolean } = {}
  ): Promise<WebTranslationApplyPayload> {
    const view = this.view
    if (!view || view.webContents.isDestroyed()) return { applied: 0, mismatched: 0, skipped: 0 }
    const translations = new Map(this.translatedUnits.map((unit) => [unit.id, unit]))
    const operations: WebTextWriteOperation[] = this.extractedUnits
      .filter((unit) => !onlyUnitIds || onlyUnitIds.has(unit.id))
      .map((unit) => ({
        unitId: unit.id,
        sourceText: unit.sourceText,
        anchor: unit.anchor,
        translation: translations.get(unit.id)?.translation
      }))
    if (operations.length === 0) return { applied: 0, mismatched: 0, skipped: 0 }
    try {
      const result = await view.webContents.executeJavaScript(
        buildWebTextApplyScript(operations, mode, options),
        true
      ) as WebTranslationApplyPayload
      if (result.mismatched > 0) this.markPageUpdated()
      return result
    } catch (error) {
      // 导航或关闭窗口会销毁远程 Frame，旧任务的增量写回应安全跳过而不是冒泡异常。
      if (isDisposedWebFrameError(error)) return { applied: 0, mismatched: 0, skipped: operations.length }
      throw error
    }
  }

  /**
   * 恢复当前快照原文。
   * @returns 写回统计。
   * @author zhenghq
   */
  protected async restoreSource(): Promise<WebTranslationApplyPayload> {
    await this.clearImageOverlays()
    return this.applyUnits('source')
  }

  /**
   * 取消页面侧尚未完成的单元级打字机动画。
   * @returns 取消完成后的 Promise。
   * @author zhenghq
   */
  protected async cancelTypewriter(): Promise<void> {
    const view = this.view
    if (!view || view.webContents.isDestroyed()) return
    try {
      await view.webContents.executeJavaScript(buildWebTypewriterCancelScript(), true)
    } catch (error) {
      if (!isDisposedWebFrameError(error)) throw error
    }
  }

  /**
   * 创建阅读器壳窗口与远程 View。
   * @returns 窗口初始化完成后的 Promise。
   * @author zhenghq
   */
  protected async ensureWindow(): Promise<void> {
    if (this.window && !this.window.isDestroyed()) return
    await this.applyProxy(this.options.getSettings())
    const window = new BrowserWindow({
      width: 1180,
      height: 780,
      minWidth: 760,
      minHeight: 520,
      title: translateMain('webReader.mainWindowTitle'),
      frame: false,
      resizable: true,
      maximizable: true,
      fullscreenable: false,
      backgroundColor: '#f5f7fa',
      webPreferences: createWindowWebPreferences(this.options.preloadPath, { sandbox: true })
    })
    const view = new BrowserView({
      webPreferences: createWindowWebPreferences(undefined, {
        sandbox: true,
        extra: { session: this.getSession() }
      })
    })
    window.setBrowserView(view)
    this.window = window
    this.view = view
    this.options.onWindowStateChanged?.(true)
    this.bindRemoteEvents(view)
    this.allowWindowClose = false
    this.closingWindow = false
    window.on('close', (event) => {
      if (this.allowWindowClose) return
      // 标题栏、快捷键或系统关闭都必须先交还前台，避免设置页被提升到最前。
      event.preventDefault()
      this.close()
    })
    // 阅读器失焦时通知主进程判断焦点是否离开所有自有窗口；只有真正切到外部应用
    // 才解除弹窗保护。不能监听 hide：既有前台交还契约要求最小化/隐藏阅读器
    // 不得触发任何前台动作。
    window.on('blur', () => this.options.onInternalWindowFocusLost?.())
    window.on('closed', () => {
      this.options.onInternalWindowFocusLost?.()
      this.disposeWindow(window, view)
    })
    window.webContents.once('did-finish-load', () => this.emitState())
    this.mode = this.options.getSettings().webTranslationDefaultMode
    this.options.loadRenderer(window, 'web-reader.html')
  }

  /**
   * 返回或创建隔离的阅读器 Session。
   * @returns 阅读器专用 Session。
   * @author zhenghq
   */
  private getSession(): Session {
    if (!this.readerSession) {
      this.readerSession = session.fromPartition(WEB_READER_PARTITION)
      this.readerSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false))
      this.readerSession.setPermissionCheckHandler(() => false)
    }
    return this.readerSession
  }

  /**
   * 绑定远程页面导航、安全与加载事件。
   * @param view 远程网页原生视图。
   * @returns 无返回值。
   * @author zhenghq
   */
  private bindRemoteEvents(view: BrowserView): void {
    const contents = view.webContents
    contents.setWindowOpenHandler(() => ({ action: 'deny' }))
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedWebReaderUrl(url)) {
        event.preventDefault()
        return
      }
      // 页面内点击进入 Google Docs 编辑器时同样切换到服务端 HTML 视图，
      // 否则正文重新变成 canvas 绘制，已提取的文本节点会全部失效。
      const htmlViewUrl = toWebReaderHtmlViewUrl(url)
      if (htmlViewUrl !== url) {
        event.preventDefault()
        void this.view?.webContents.loadURL(htmlViewUrl)
      }
    })
    contents.on('did-start-navigation', (_event, url, _inPlace, isMainFrame) => {
      if (!isMainFrame) return
      this.advancePage(url)
      this.state.loading = true
      this.emitState()
    })
    contents.on('page-title-updated', (_event, title) => {
      this.state.title = title
      this.emitState()
    })
    contents.on('did-stop-loading', () => {
      this.state.loading = false
      this.syncNavigationState()
      this.emitState()
      if (this.incrementalWindowRevision !== null) {
        this.scheduleIncrementalQuietStop(this.incrementalWindowRevision)
      }
    })
    contents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
      if (!isMainFrame || code === -3) return
      this.state = {
        ...this.state,
        url,
        loading: false,
        error: translateMain('webReader.error.loadFailed', { description: description || code })
      }
      this.syncNavigationState()
      this.emitState()
    })
  }

  /**
   * 页面主文档变化时递增代次并清空快照。
   * @param url 新页面地址。
   * @returns 无返回值。
   * @author zhenghq
   */
  private advancePage(url: string): void {
    // 导航会替换文档，先清掉旧页面的注入节点与样式，避免样式 key 悬挂。
    void this.clearBilingualInjection()
    void this.clearImageOverlays()
    this.invalidateActiveJob(true)
    this.stopPageChangePolling()
    this.pageRevision += 1
    this.extractedUnits = []
    this.extractedBlocks = []
    this.blockUnitIds.clear()
    this.extractedImageCandidates = []
    this.imageFilterSkipped = 0
    this.translatedUnits = []
    this.translatedImageCandidates = []
    this.streamBlockIds.clear()
    this.bilingualInjected = false
    this.bilingualCssKey = null
    this.imageOverlayInjected = false
    this.imageOverlayCssKey = null
    this.incrementalSeenUnitKeys.clear()
    this.hasExtractedSnapshot = false
    this.state = {
      ...this.state,
      pageRevision: this.pageRevision,
      url,
      title: '',
      error: undefined,
      pageUpdated: false,
      translationWindowActive: false,
      translationDiscovered: 0,
      translationDone: 0,
      translationCacheHits: 0,
      imageCandidates: 0,
      imageProcessed: 0,
      imageSkipped: 0,
      imageFailed: 0
    }
  }

  /**
   * 使当前任务失效并触发取消信号。
   * @param stopCollector 是否同时结束当前页面的增量收集窗口。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected invalidateActiveJob(stopCollector = true): void {
    if (stopCollector) this.abortIncrementalWindow()
    void this.cancelTypewriter()
    if (this.activeJobId) {
      this.coordinator.invalidate(
        this.readerId,
        this.pageRevision,
        this.activeJobId,
        this.activeSourceLang,
        this.activeTargetLang
      )
    }
    this.activeAbort?.abort()
    this.activeAbort = null
    this.activeJobId = ''
    this.activeSourceLang = ''
    this.activeTargetLang = ''
  }

  /**
   * 启动页面变化状态轮询。
   * @returns 无返回值。
   * @author zhenghq
   */
  private startPageChangePolling(): void {
    this.stopPageChangePolling()
    this.pageChangeTimer = setInterval(() => {
      const contents = this.view?.webContents
      if (!contents || contents.isDestroyed() || this.state.loading || this.state.pageUpdated) return
      void contents.executeJavaScript(buildWebPageChangeStatusScript(), true)
        .then((updated) => { if (updated) this.markPageUpdated() })
        .catch(() => undefined)
    }, 1000)
  }

  /**
   * 停止页面变化状态轮询。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected stopPageChangePolling(): void {
    if (this.pageChangeTimer) clearInterval(this.pageChangeTimer)
    this.pageChangeTimer = null
  }

  /**
   * 标记页面内容已更新并广播。
   * @returns 无返回值。
   * @author zhenghq
   */
  private markPageUpdated(): void {
    if (this.state.pageUpdated) return
    this.state = { ...this.state, pageUpdated: true }
    this.emitState()
    this.sendToRenderer('web-translate:page-updated', true)
  }

  /**
   * 同步前进后退能力。
   * @returns 无返回值。
   * @author zhenghq
   */
  private syncNavigationState(): void {
    this.state.canGoBack = this.view?.webContents.canGoBack() ?? false
    this.state.canGoForward = this.view?.webContents.canGoForward() ?? false
  }

  /**
   * 广播阅读器状态。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected emitState(): void {
    this.sendToRenderer('web-reader:state', this.getState())
  }

  /**
   * 广播网页翻译进度。
   * @param progress 最新网页翻译进度。
   * @returns 无返回值。
   * @author zhenghq
   */
  protected emitProgress(progress: WebTranslationProgressPayload): void {
    this.sendToRenderer('web-translate:progress', progress)
  }

  /**
   * 向网页阅读器壳窗口发送消息，并安全处理窗口关闭期间的生命周期竞争。
   * @param channel IPC 通道名称。
   * @param payload 要发送的消息载荷。
   * @returns 无返回值。
   * @author zhenghq
   */
  private sendToRenderer(channel: string, payload: unknown): void {
    const window = this.window
    if (!window) return
    try {
      if (window.isDestroyed()) return
      sendToAliveWebContents(window.webContents, channel, payload)
    } catch (error) {
      if (!isDisposedWebFrameError(error)) throw error
    }
  }

  /**
   * 清理已关闭窗口的引用与任务。
   * @param window 已关闭的壳窗口。
   * @param view 已关闭的远程网页视图。
   * @returns 无返回值。
   * @author zhenghq
   */
  private disposeWindow(window: BrowserWindow, view: BrowserView): void {
    if (this.window !== window) return
    // BrowserWindow 的 closed 事件触发时其 WebContents 已进入销毁流程，先断开引用，
    // 避免取消增量任务时 emitState 继续向已销毁的壳窗口发送消息。
    this.window = null
    this.closingWindow = false
    this.allowWindowClose = false
    this.options.onWindowStateChanged?.(false)
    void this.clearBilingualInjection()
    void this.clearImageOverlays()
    this.invalidateActiveJob(true)
    this.stopPageChangePolling()
    if (!view.webContents.isDestroyed()) view.webContents.close()
    this.view = null
    this.extractedUnits = []
    this.extractedBlocks = []
    this.blockUnitIds.clear()
    this.extractedImageCandidates = []
    this.imageFilterSkipped = 0
    this.translatedUnits = []
    this.translatedImageCandidates = []
    this.streamBlockIds.clear()
    this.bilingualInjected = false
    this.bilingualCssKey = null
    this.imageOverlayInjected = false
    this.imageOverlayCssKey = null
    this.hasExtractedSnapshot = false
  }

  /**
   * 创建初始状态。
   * @returns 阅读器初始状态。
   * @author zhenghq
   */
  protected createState(): WebReaderState {
    return {
      readerId: this.readerId,
      pageRevision: 0,
      url: '',
      title: '',
      loading: false,
      canGoBack: false,
      canGoForward: false,
      pageUpdated: false
    }
  }
}
