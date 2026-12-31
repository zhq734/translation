import { TRANSLATION_GLYPH_FRAGMENTS } from '../../translation/presentation/translationGlyphFragments'

const HOVER_DELAY_MS = 1500
const SVG_NS = 'http://www.w3.org/2000/svg'

/** 与共享裁剪片顺序一致：各片落地时的横向、纵向位移（像素）和转角（度）。@author zhenghq */
const FRAGMENT_LANDINGS = [
  [-7.5, 13, -23],
  [-7, 5, -32],
  [-6.5, 14, 17],
  [4.5, 11, 29],
  [10.5, 12, -18],
  [-0.5, 8.5, 14],
  [5, 8, -22]
] as const

/** 创建一体式装饰底牌；参数为所属文档及原字，返回承载碎片、扩散环和星屑的表面。@author zhenghq */
function createSurface(document: Document, text: string): HTMLSpanElement {
  const surface = document.createElement('span')
  surface.className = 'selection-surface'
  surface.setAttribute('aria-hidden', 'true')
  const glyph = document.createElement('span')
  glyph.className = 'selection-glyph'
  glyph.textContent = text

  const svg = document.createElementNS(SVG_NS, 'svg')
  svg.setAttribute('viewBox', '0 0 32 32')
  svg.setAttribute('focusable', 'false')

  const ring = document.createElementNS(SVG_NS, 'circle')
  ring.setAttribute('class', 'selection-ring')
  ring.setAttribute('cx', '16')
  ring.setAttribute('cy', '16')
  ring.setAttribute('r', '11.5')

  const sparks = document.createElementNS(SVG_NS, 'path')
  sparks.setAttribute('class', 'selection-sparks')
  sparks.setAttribute('d', [
    'M7 4.5l.6 1.9 1.9.6-1.9.6L7 9.5l-.6-1.9L4.5 7l1.9-.6z',
    'M24 4.5l1.8 1.8L24 8.1l-1.8-1.8z',
    'M5.6 23l1.7 1.7-1.7 1.7-1.7-1.7z',
    'M26 22.6l.6 1.8 1.8.6-1.8.6-.6 1.8-.6-1.8-1.8-.6 1.8-.6z'
  ].join(' '))

  const strokes = document.createElement('span')
  strokes.className = 'selection-strokes'
  for (const [index, [clip, x, y, turn]] of TRANSLATION_GLYPH_FRAGMENTS.entries()) {
    const [landX, landY, landTurn] = FRAGMENT_LANDINGS[index]
    const fragment = document.createElement('span')
    fragment.textContent = text
    fragment.setAttribute('style', [
      `--glyph-clip:${clip}`,
      `--selection-stroke-x:${x * 0.28}px;--selection-stroke-y:${y * 0.28}px;--selection-stroke-turn:${turn}deg`,
      `--selection-land-x:${landX}px;--selection-land-y:${landY}px;--selection-land-turn:${landTurn}deg`
    ].join(';'))
    strokes.append(fragment)
  }

  svg.append(ring, sparks)
  surface.append(glyph, svg, strokes)
  return surface
}

/**
 * 为划词按钮挂载三跳、炸裂与回拢循环，保留按钮自身和原有点击处理。
 * @param button 挂载到划词页面的原按钮。
 * @returns 进入 OCR 等模式时调用的复位函数。
 * @author zhenghq
 */
export function bindSelectionGlyphEgg(button: HTMLButtonElement): () => void {
  const document = button.ownerDocument
  const view = document.defaultView ?? window
  const reducedMotion = view.matchMedia('(prefers-reduced-motion: reduce)')
  const surface = createSurface(document, button.textContent ?? '')
  button.replaceChildren(surface)

  let hovering = false
  let timer: number | null = null

  /** 取消当前等待或循环并恢复底牌；无参数，无返回值。@author zhenghq */
  function reset(): void {
    hovering = false
    if (timer !== null) view.clearTimeout(timer)
    timer = null
    delete surface.dataset.phase
  }

  /** 等待到期后开始三跳或静态描边；无参数，无返回值。@author zhenghq */
  function startFeedback(): void {
    timer = null
    if (button.hidden || document.hidden) {
      reset()
      return
    }
    surface.dataset.phase = reducedMotion.matches ? 'static' : 'bounce'
  }

  /** 根据底牌自身的动画结束事件推进阶段；参数为动画事件，无返回值。@author zhenghq */
  function handleAnimationEnd(event: AnimationEvent): void {
    if (event.target !== surface || !hovering) return
    if (button.hidden || document.hidden) {
      reset()
      return
    }
    if (reducedMotion.matches) {
      handleMotionChange()
      return
    }
    if (surface.dataset.phase === 'bounce' && event.animationName === 'selection-plate-bounce') {
      surface.dataset.phase = 'burst'
    } else if (surface.dataset.phase === 'burst' && event.animationName === 'selection-plate-burst') {
      surface.dataset.phase = 'bounce'
    }
  }

  /** 开启减少动态时即时转为静态，等待下次悬停再根据偏好决定是否播放；无参数，无返回值。@author zhenghq */
  function handleMotionChange(): void {
    if (reducedMotion.matches && surface.dataset.phase) surface.dataset.phase = 'static'
  }

  /** 在有效移入后开启计时，不接管焦点或鼠标点击；无参数，无返回值。@author zhenghq */
  function handleEnter(): void {
    if (hovering || button.hidden || document.hidden) return
    hovering = true
    timer = view.setTimeout(startFeedback, HOVER_DELAY_MS)
  }

  /** 窗口隐藏时清理，恢复可见时不自动触发；无参数，无返回值。@author zhenghq */
  function handleVisibility(): void {
    if (document.hidden) reset()
  }

  button.addEventListener('mouseenter', handleEnter)
  button.addEventListener('mouseleave', reset)
  surface.addEventListener('animationend', handleAnimationEnd)
  reducedMotion.addEventListener('change', handleMotionChange)
  document.addEventListener('visibilitychange', handleVisibility)
  view.addEventListener('pagehide', reset)
  return reset
}
