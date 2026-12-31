import { TRANSLATION_GLYPH_FRAGMENTS } from '../../translation/presentation/translationGlyphFragments'

const CLICK_WINDOW = 650
const HOVER_DELAY = 1500
const EFFECT_DURATION = { press: 145, bounce: 1660, burst: 1700 } as const
type TimedEffect = keyof typeof EFFECT_DURATION
type BurstSource = 'auto' | 'manual'

const initialized = new WeakSet<HTMLButtonElement>()

/** 裁剪原生字形为七块装饰碎片；参数为所属文档及原字，返回不参与焦点的容器。@author zhenghq */
function createSplinters(document: Document, text: string): HTMLSpanElement {
  const container = document.createElement('span')
  container.setAttribute('class', 'settings-brand-egg-splinters')
  container.setAttribute('aria-hidden', 'true')
  for (const [side, strokes] of [
    ['left', TRANSLATION_GLYPH_FRAGMENTS.slice(0, 2)],
    ['right', TRANSLATION_GLYPH_FRAGMENTS.slice(2)]
  ] as const) {
    const group = document.createElement('span')
    group.dataset.side = side
    for (const [clip, x, y, turn, lag] of strokes) {
      const path = document.createElement('span')
      path.textContent = text
      path.style.setProperty('--glyph-clip', clip)
      path.style.setProperty('--brand-egg-stroke-x', `${x}px`)
      path.style.setProperty('--brand-egg-stroke-y', `${y}px`)
      path.style.setProperty('--brand-egg-stroke-turn', `${turn}deg`)
      path.style.setProperty('--brand-egg-stroke-lag', `${lag}ms`)
      group.append(path)
    }
    container.append(group)
  }
  return container
}

/** 给原标题栏品牌按钮绑定独立彩蛋；参数为品牌按钮，无返回值。@author zhenghq */
export function setupSettingsBrandEgg(mark: HTMLButtonElement): void {
  const document = mark.ownerDocument
  const ownerWindow = document.defaultView
  if (!ownerWindow || initialized.has(mark)) return
  const view = ownerWindow
  initialized.add(mark)

  const glyph = document.createElement('span')
  glyph.setAttribute('class', 'settings-brand-egg-glyph')
  glyph.append(...mark.childNodes)
  const surface = document.createElement('span')
  surface.setAttribute('class', 'settings-brand-egg-surface')
  surface.append(glyph)
  mark.replaceChildren(surface, createSplinters(document, glyph.textContent ?? ''))

  const listeners = new AbortController()
  const options = { signal: listeners.signal }
  const motion = view.matchMedia('(prefers-reduced-motion: reduce)')
  let firstClick = 0
  let clicks = 0
  let hovering = false
  let hoverReady = false
  let hoverTimer: number | undefined
  let effectTimer: number | undefined

  /** 清除鼠标停留状态及其等待计时器；无参数，无返回值。@author zhenghq */
  function cancelHover(): void {
    hovering = false
    hoverReady = false
    view.clearTimeout(hoverTimer)
    hoverTimer = undefined
  }

  /** 清除动效及对应的收尾计时器；无参数，无返回值。@author zhenghq */
  function clearEffect(): void {
    view.clearTimeout(effectTimer)
    effectTimer = undefined
    delete mark.dataset.brandEggEffect
    delete mark.dataset.brandEggSource
    mark.style.removeProperty('--settings-brand-egg-duration')
  }

  /** 判断悬停是否允许播放；无参数，返回窗口是否可见且聚焦。@author zhenghq */
  function canHover(): boolean {
    return !document.hidden && document.hasFocus()
  }

  /** 判断是否正在播放三击炸裂；无参数，返回是否需要保护该效果。@author zhenghq */
  function isManualBurst(): boolean {
    return mark.dataset.brandEggSource === 'manual'
  }

  /** 在悬停到期且没有动效抢占时开启下一轮，或保持静态反馈；无参数，无返回值。@author zhenghq */
  function resumeHover(): void {
    if (!hoverReady || !canHover() || mark.dataset.brandEggEffect) return
    if (motion.matches) mark.dataset.brandEggEffect = 'hover-static'
    else playEffect('bounce')
  }

  /** 三跳播完接自动炸裂，其余阶段结束后按悬停状态决定是否继续；无参数，无返回值。@author zhenghq */
  function finishEffect(): void {
    const ended = mark.dataset.brandEggEffect
    clearEffect()
    if (ended === 'bounce' && hoverReady && canHover() && !motion.matches) playEffect('burst', 'auto')
    else resumeHover()
  }

  /** 替换有时限的视觉阶段；参数为阶段名及可选的炸裂来源，无返回值。@author zhenghq */
  function playEffect(effect: TimedEffect, source?: BurstSource): void {
    const restarting = mark.dataset.brandEggEffect === effect
    clearEffect()
    // 紧邻的两次点击仍分别轻压；只在同一动效需立即重播时刷新样式。@author zhenghq
    if (restarting) void surface.offsetWidth
    const duration = EFFECT_DURATION[effect]
    mark.style.setProperty('--settings-brand-egg-duration', `${duration}ms`)
    mark.dataset.brandEggEffect = effect
    if (source) mark.dataset.brandEggSource = source
    effectTimer = view.setTimeout(finishEffect, duration)
  }

  /** 清理当前窗口中的等待及视觉状态；无参数，无返回值。@author zhenghq */
  function reset(): void {
    clicks = 0
    cancelHover()
    clearEffect()
  }

  // 轻压优先于自动阶段，三击触发同一套炸裂且不叠加；无参数，无返回值。@author zhenghq
  mark.addEventListener('click', function onClick() {
    if (document.hidden || isManualBurst()) return
    const now = view.performance.now()
    if (clicks === 0 || now - firstClick > CLICK_WINDOW) {
      firstClick = now
      clicks = 0
    }
    clicks += 1
    if (clicks === 3) {
      clicks = 0
      playEffect('burst', 'manual')
    } else {
      playEffect('press')
    }
  }, options)

  // 在捕获阶段识别品牌以外的激活；参数为点击事件，无返回值，不干预原操作。@author zhenghq
  document.addEventListener('click', function onOutsideClick(event) {
    if (clicks > 0 && !event.composedPath().includes(mark)) clicks = 0
  }, { ...options, capture: true })

  // 避免鼠标激活夺取编辑焦点；参数为按键事件，无返回值。@author zhenghq
  mark.addEventListener('mousedown', function onMouseDown(event) {
    if (event.button === 0) event.preventDefault()
  }, options)

  // 拦截品牌双击以免最大化；参数为双击事件，无返回值。@author zhenghq
  mark.addEventListener('dblclick', function onDoubleClick(event) {
    event.stopPropagation()
  }, options)

  // 每次鼠标移入只安排一次延时；参数为移入事件，无返回值。@author zhenghq
  mark.addEventListener('pointerenter', function onEnter(event) {
    if (event.pointerType !== 'mouse' || !canHover() || hovering) return
    hovering = true
    hoverTimer = view.setTimeout(onHoverReady, HOVER_DELAY)
  }, options)

  /** 记录悬停已到期，点击反馈结束前不抢占；无参数，无返回值。@author zhenghq */
  function onHoverReady(): void {
    hoverTimer = undefined
    if (!hovering || !canHover()) return
    hoverReady = true
    resumeHover()
  }

  // 移开时复位，触屏抬手除外；参数为移出事件，无返回值。@author zhenghq
  mark.addEventListener('pointerleave', function onLeave(event) {
    if (event.pointerType === 'touch') return
    clicks = 0
    cancelHover()
    if (!isManualBurst()) clearEffect()
  }, options)

  // 偏好切换时替换自动阶段；点击反馈仍按其时限收尾。无参数，无返回值。@author zhenghq
  motion.addEventListener('change', function onMotionChange() {
    if (mark.dataset.brandEggEffect === 'press' || isManualBurst()) return
    clearEffect()
    resumeHover()
  }, options)

  // 键盘焦点离开时重置点击序列；无参数，无返回值。@author zhenghq
  mark.addEventListener('blur', function onButtonBlur() { clicks = 0 }, options)
  view.addEventListener('blur', reset, options)
  // 窗口变为隐藏时复位；无参数，无返回值。@author zhenghq
  document.addEventListener('visibilitychange', function onVisibilityChange() {
    if (document.hidden) reset()
  }, options)
  // 离页时清理并在卸载时撤销监听；参数为页面离开事件，无返回值。@author zhenghq
  view.addEventListener('pagehide', function onPageHide(event) {
    reset()
    if (!event.persisted) listeners.abort()
  }, options)
}
