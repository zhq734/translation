/**
 * 弹窗布局与模式切换职责实现，由翻译弹窗入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { POPUP_AUTO_SIZE_LIMITS, isCompactPopupHeight, resolveNaturalHeightWithWorkspaceOverflow } from '../../../../../shared/contexts/popup/domain/popupAutoSize'
import { createThrottledScheduler } from '../../../../../shared/contexts/core/domain/throttledScheduler'
import { currentSelectionOrigin, lastOcrText, lastOriginal, lastTranslation, manualReveal, manualState, selectionReveal, settleActiveReveal, stopProgressiveReveal } from '../application/popupSession'
import { manualSourceEl, originalEl, popupMenu, popupResizeHandleEl, popupRootEl, popupTooltips, resultEl } from '../infrastructure/popupDom'
import { closeHistory, exitHistoryView, historyOpen } from './popupHistory'
import { renderMode } from './popupManualView'
import { closePronunciation, positionPronunciationCard, setPronunciationInteraction, stopPronunciationPlayback } from './popupPronunciation'
import { stopSpeech } from './popupSpeech'

let mode: 'selection' | 'manual' = 'selection'

let lastRequestedAutoSize = { width: 0, height: 0 }

/** 人工缩放之后禁用任何内容触发的自动尺寸测量。 */
let manuallySized = false

/** 用户拖动角标时的起始指针及窗口尺寸；置空表示不在拖拽。 */
let popupResizeDrag: {
  pointerId: number
  screenX: number
  screenY: number
  width: number
  height: number
} | null = null

/**
 * 切换弹窗当前展示模式。
 * @param value 目标模式。
 * @returns 无返回值。
 * @author zhenghq
 */
function setPopupMode(value: 'selection' | 'manual'): void {
  mode = value
}

/**
 * 拼接元素的计算字体，供离屏画布测量文本行宽。
 * @param style 元素的计算样式。
 * @returns 可直接赋给 Canvas 上下文的 font 字符串。
 * @author zhenghq
 */
function buildCanvasFont(style: CSSStyleDeclaration): string {
  const weight = style.fontWeight || '400'
  const size = style.fontSize || '14px'
  const family = style.fontFamily || 'sans-serif'
  return `${weight} ${size} ${family}`
}

/**
 * 测量一段文本在指定字体下的最大单行宽度。
 * @param text 待测量文本，可包含换行。
 * @param font Canvas 使用的字体描述。
 * @returns 最宽一行的像素宽度。
 * @author zhenghq
 */
function measureTextLineWidth(text: string, font: string): number {
  if (!text) return 0
  const context = document.createElement('canvas').getContext('2d')
  if (!context) return 0
  context.font = font
  let widest = 0
  for (const line of text.split('\n')) {
    widest = Math.max(widest, context.measureText(line).width)
  }
  return widest
}

/**
 * 测量当前内容需要的弹窗自然尺寸。
 * 宽度取可见文本最宽单行加内边距，并限制在舒适阅读宽度内；
 * 高度则在临时套用目标宽度后放开高度约束读取，保证换行结果与最终窗口一致。
 * @returns 测量得到的宽高，单位逻辑像素。
 * @author zhenghq
 */
function measureAutoSize(): { width: number; height: number } {
  const popupEl = document.getElementById('popup') as HTMLElement
  // 流式展示期间最终译文尚未写回 lastTranslation/manualState.translation，
  // 宽度测量必须纳入当前已揭示的译文前缀，否则窗口宽度只会等全部返回后才变化。
  const selectionRevealText = selectionReveal.fullText.slice(0, selectionReveal.visibleLength)
  const manualRevealText = manualReveal.fullText.slice(0, manualReveal.visibleLength)
  const sourceTexts = mode === 'manual'
    ? [manualState.draft, manualState.translation ?? '', manualRevealText]
    : resultEl.hidden
      ? [lastOriginal]
      : [lastOriginal, lastTranslation, currentSelectionOrigin === 'ocr' ? lastOcrText : '', selectionRevealText]
  const sourceFont = buildCanvasFont(getComputedStyle(originalEl))
  const resultFont = buildCanvasFont(getComputedStyle(resultEl))
  const widestText = sourceTexts.reduce((widest, text) => Math.max(
    widest,
    measureTextLineWidth(text, sourceFont),
    measureTextLineWidth(text, resultFont)
  ), 0)
  // 水平方向额外预留左右内边距、透明宿主边距与边框。
  const horizontalChrome = 60
  // 文本过长时不再继续撑宽窗口，避免出现难以阅读的超长行。
  const comfortMaxWidth = Math.min(POPUP_AUTO_SIZE_LIMITS.maxWidth, 640)
  const desiredWidth = Math.max(
    POPUP_AUTO_SIZE_LIMITS.minWidth,
    Math.min(comfortMaxWidth, Math.ceil(widestText + horizontalChrome))
  )

  const previousWidth = popupEl.style.width
  // 窗口比 #popup 多出透明宿主左右内边距，测量宽度需扣除后才能与最终换行一致。
  const bodyStyle = getComputedStyle(document.body)
  const hostHorizontalPadding =
    Number.parseFloat(bodyStyle.paddingLeft || '0') +
    Number.parseFloat(bodyStyle.paddingRight || '0')
  const hostVerticalPadding =
    Number.parseFloat(bodyStyle.paddingTop || '0') +
    Number.parseFloat(bodyStyle.paddingBottom || '0')
  popupEl.style.width = `${Math.max(0, desiredWidth - hostHorizontalPadding)}px`
  // 测量必须按普通布局进行：矮窗紧凑态的高度需求更小，若按它上报尺寸，
  // 窗口实际越过阈值后紧凑样式失效，会再次出现溢出与滚动条。
  popupEl.classList.remove('compact-height')
  popupEl.classList.add('auto-size-measuring')
  // scrollHeight 不含弹窗边框与透明宿主的上下内边距，需一并计入窗口高度。
  const verticalChrome = popupEl.offsetHeight - popupEl.clientHeight + hostVerticalPadding
  const naturalHeight = popupEl.scrollHeight + verticalChrome
  popupEl.classList.remove('auto-size-measuring')
  // 测量态的 auto 行高可能低于最终布局网格行的 min-content 下限（例如底部操作
  // 行换行后的最小高度），按自然高度模拟落地并补上工作区滚动溢出量，
  // 避免长文粘贴后工作区滚动条与文本滚动条同时出现。
  const workspaceOverflow = measureWorkspaceOverflowAt(popupEl, naturalHeight, hostVerticalPadding)
  popupEl.style.width = previousWidth
  const height = Math.max(
    resolveNaturalHeightWithWorkspaceOverflow(naturalHeight, workspaceOverflow),
    POPUP_AUTO_SIZE_LIMITS.minHeight
  )
  syncCompactHeightClass(height)
  return { width: desiredWidth, height }
}

/**
 * 按窗口高度同步紧凑布局类。
 * 紧凑样式由渲染进程类名驱动（原为视口媒体查询）：自适应测量期间必须先移除
 * 该类按普通布局测量，得到最终窗口高度后再挂回，保证测量与落地布局一致。
 * @param height 当前或目标窗口高度，单位逻辑像素。
 * @returns 无返回值。
 * @author zhenghq
 */
function syncCompactHeightClass(height: number): void {
  popupRootEl.classList.toggle('compact-height', isCompactPopupHeight(height))
}

/**
 * 在指定窗口高度下测量当前可见工作区的滚动溢出量。
 * 手动翻译与翻译历史视图是带独立滚动条的工作区，其网格 / 弹性行存在
 * min-content 下限；测量态按内容测得的行高可能低于该下限，需要在落地
 * 高度下读取溢出量并补回窗口高度。
 * @param popupEl 弹窗根节点。
 * @param windowHeight 模拟落地的窗口高度。
 * @param hostVerticalPadding 透明宿主上下内边距之和。
 * @returns 工作区内容超出可视高度的像素数，未溢出时为 0。
 * @author zhenghq
 */
function measureWorkspaceOverflowAt(
  popupEl: HTMLElement,
  windowHeight: number,
  hostVerticalPadding: number
): number {
  if (!Number.isFinite(windowHeight)) return 0
  const previousHeight = popupEl.style.height
  popupEl.style.height = `${Math.max(0, windowHeight - hostVerticalPadding)}px`
  const overflow = readVisibleWorkspaceOverflow()
  popupEl.style.height = previousHeight
  return overflow
}

/**
 * 读取当前可见工作区的滚动溢出量。
 * 供测量落地补偿与窗口 resize 后的自愈检查共用同一选择器口径。
 * @returns 工作区内容超出可视高度的像素数，未溢出时为 0。
 * @author zhenghq
 */
function readVisibleWorkspaceOverflow(): number {
  const workspace = document.querySelector<HTMLElement>(
    '.manual-view:not([hidden]), .history-view:not([hidden])'
  )
  if (!workspace) return 0
  return Math.max(0, workspace.scrollHeight - workspace.clientHeight)
}

/**
 * 内容变化时测量并上报自适应尺寸。
 *
 * 使用节流（而非去抖）调度：流式打字机每 16ms 就触发一次尺寸请求，去抖会
 * 被持续重置导致回调被无限推迟，只有流式结束才真正测量一次。节流保证在
 * 流式过程中按固定间隔周期性测量，窗口随内容增长平滑变大。
 * @returns 无返回值。
 * @author zhenghq
 */
const requestAutoResize = createThrottledScheduler((): void => {
  if (manuallySized) {
    positionPronunciationCard()
    return
  }
  // 历史始终在当前窗口内滚动，不因搜索或展开长文改变窗口尺寸。
  if (historyOpen) return
  const size = measureAutoSize()
  if (size.width !== lastRequestedAutoSize.width || size.height !== lastRequestedAutoSize.height) {
    lastRequestedAutoSize = size
    window.api.resizePopup(size)
  }
  // 窗口尺寸或内容换行变化后，浮层音标卡需要重新贴靠触发词。
  positionPronunciationCard()
}, 60)

/**
 * 从角标开始人工缩放，以屏幕坐标计算位移，避免窗口放大后局部坐标跳变。
 * @param event 角标上的指针按下事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function startPopupResize(event: PointerEvent): void {
  if (event.button !== 0) return
  event.preventDefault()
  event.stopPropagation()
  popupResizeDrag = {
    pointerId: event.pointerId,
    screenX: event.screenX,
    screenY: event.screenY,
    width: window.innerWidth,
    height: window.innerHeight
  }
  popupResizeHandleEl.setPointerCapture(event.pointerId)
}

/**
 * 按角标拖拽的屏幕位移发送人工尺寸；无有效位移时不锁住内容自适应。
 * @param event 当前指针事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function movePopupResize(event: PointerEvent): void {
  const drag = popupResizeDrag
  if (!drag || drag.pointerId !== event.pointerId) return
  event.preventDefault()
  const width = Math.round(drag.width + event.screenX - drag.screenX)
  const height = Math.round(drag.height + event.screenY - drag.screenY)
  if (width === drag.width && height === drag.height) return
  window.api.resizePopupManually({ width, height })
}

/**
 * 结束角标拖拽并释放指针捕获。
 * @param event 指针抬起或取消事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function stopPopupResize(event: PointerEvent): void {
  if (popupResizeDrag?.pointerId !== event.pointerId) return
  popupResizeDrag = null
  if (popupResizeHandleEl.hasPointerCapture(event.pointerId)) {
    popupResizeHandleEl.releasePointerCapture(event.pointerId)
  }
}

/**
 * 支持键盘方向键微调可聚焦的缩放角标，只有实际改变尺寸时发送人工请求。
 * @param event 角标上的按键事件。
 * @returns 无返回值。
 * @author zhenghq
 */
function resizePopupWithKeyboard(event: KeyboardEvent): void {
  const changes: Record<string, [number, number]> = {
    ArrowRight: [20, 0], ArrowLeft: [-20, 0], ArrowDown: [0, 20], ArrowUp: [0, -20]
  }
  const change = changes[event.key]
  if (!change) return
  event.preventDefault()
  window.api.resizePopupManually({ width: window.innerWidth + change[0], height: window.innerHeight + change[1] })
}

/**
 * 标记弹窗已被人工锁定尺寸，禁用后续内容触发的自动尺寸测量。
 * @returns 无返回值。
 * @author zhenghq
 */
function handlePopupSizeLocked(): void {
  manuallySized = true
}

/**
 * 进入手动模式并请求主进程固定弹窗。
 * @returns 无返回值。
 * @author zhenghq
 */
function enterManualMode(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  if (historyOpen) closeHistory()
  mode = 'manual'
  renderMode()
  window.api.openManualTranslate()
}

/**
 * 切回划词翻译模式，不改变当前固定状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function leaveManualMode(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  if (historyOpen) closeHistory()
  mode = 'selection'
  renderMode()
}

/**
 * 响应主进程手动打开通知并把焦点放到原文输入框。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleManualOpen(): void {
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  exitHistoryView()
  setPronunciationInteraction(false)
  mode = 'manual'
  renderMode()
  manualSourceEl.focus()
  manualSourceEl.setSelectionRange(manualSourceEl.value.length, manualSourceEl.value.length)
}

/**
 * 响应主进程划词 / OCR 打开通知，把界面切回划词视图。
 *
 * 手动模式不会因划词流程自动退出：用户可能先在手动翻译里输入了内容，
 * 再按划词快捷键。此时必须显式切回划词视图，否则翻译负载虽已到达，
 * 界面仍停留在手动输入区，表现为「划词快捷键打开的依旧是手动翻译」。
 * @returns 无返回值。
 * @author zhenghq
 */
function handleSelectionOpen(): void {
  if (mode === 'selection' && !historyOpen) return
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
  settleActiveReveal()
  stopProgressiveReveal()
  exitHistoryView()
  setPronunciationInteraction(false)
  mode = 'selection'
  renderMode()
}

/**
 * 响应主进程完成弹窗隐藏的通知，清理所有可能脱离界面的播放资源。
 *
 * 弹窗也可能因失焦、外部点击或自动隐藏关闭，这些路径不会执行关闭按钮，
 * 因此必须在这里统一停止系统语音、Edge 音频和词典音频。
 * @returns 无返回值。
 * @author zhenghq
 */
function handlePopupHidden(): void {
  popupMenu.close()
  closeHistory()
  popupTooltips.hide()
  stopPronunciationPlayback()
  closePronunciation()
  stopSpeech()
}

export { mode, lastRequestedAutoSize, manuallySized, popupResizeDrag, setPopupMode, buildCanvasFont, measureTextLineWidth, measureAutoSize, syncCompactHeightClass, measureWorkspaceOverflowAt, readVisibleWorkspaceOverflow, requestAutoResize, startPopupResize, movePopupResize, stopPopupResize, resizePopupWithKeyboard, handlePopupSizeLocked, enterManualMode, leaveManualMode, handleManualOpen, handleSelectionOpen, handlePopupHidden }
