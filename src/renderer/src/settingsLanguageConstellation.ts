/** 关于页星图控制器的本地依赖，不使用网络、音频或设置持久化。@author zhenghq */
export interface SettingsLanguageConstellationOptions {
  target: HTMLElement
  host: HTMLElement
  document: Document
  window: Window
  isAvailable: () => boolean
  getMessage: (key: string) => string
  reducedMotion?: () => boolean
  now?: () => number
  setTimer?: (callback: () => void, delay: number) => number
  clearTimer?: (id: number) => void
}

/** 星图入口仅提供取消与销毁，不干预关于页的其他功能。@author zhenghq */
export interface SettingsLanguageConstellation {
  /** 取消星图并清空序列；无参数及返回值。@author zhenghq */
  cancel(): void
  /** 移除监听并释放所有计时器；无参数及返回值。@author zhenghq */
  dispose(): void
}

/** 演出节拍（毫秒）；绘线结束即点亮下一星，寄语弹入后另计完整静阅时间。@author zhenghq */
const timing = {
  intro: 400,
  beat: 410,
  line: 260,
  build: 220,
  climax: 420,
  finale: 360,
  read: 4000,
  fade: 620
} as const

/** 创建关于页版本星图；参数为本地 DOM 与可注入时钟；返回生命周期控制器。@author zhenghq */
export function createSettingsLanguageConstellation(
  options: SettingsLanguageConstellationOptions
): SettingsLanguageConstellation {
  const { target, host, document, window } = options
  const now = options.now ?? (() => window.performance.now())
  const setTimer = options.setTimer ?? ((callback, delay) => window.setTimeout(callback, delay))
  const clearTimer = options.clearTimer ?? ((id) => window.clearTimeout(id))
  const motionPreference = options.reducedMotion ? undefined : window.matchMedia('(prefers-reduced-motion: reduce)')
  const reducedMotion = options.reducedMotion ?? (() => motionPreference?.matches === true)
  const nodes = [...host.querySelectorAll<HTMLElement>('[data-constellation-node]')]
  const links = [...host.querySelectorAll<SVGPathElement>('[data-constellation-link]')]
  const paths = [...host.querySelectorAll<SVGPathElement>('path')]

  /** 以屏幕像素测量整条曲线，避免非缩放描边与归一化长度混用导致断线；无参数及返回值。@author zhenghq */
  function measurePaths(): void {
    if (host.hidden) return
    for (const path of paths) {
      const svg = path.ownerSVGElement
      if (!svg) continue
      const scaleX = svg.clientWidth / svg.viewBox.baseVal.width
      const scaleY = svg.clientHeight / svg.viewBox.baseVal.height
      const length = path.getTotalLength()
      let total = 0
      let previous = path.getPointAtLength(0)
      for (let step = 1; step <= 64; step++) {
        const point = path.getPointAtLength(length * step / 64)
        total += Math.hypot((point.x - previous.x) * scaleX, (point.y - previous.y) * scaleY)
        previous = point
      }
      path.style.setProperty('--constellation-path-length', `${Math.ceil(total) + 2}px`)
    }
  }
  const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measurePaths)
  resizeObserver?.observe(host)
  for (const phase of ['intro', 'line', 'climax', 'finale', 'fade'] as const) {
    host.style.setProperty(`--constellation-${phase}-ms`, `${timing[phase]}ms`)
  }
  const listeners: Array<() => void> = []
  let count = 0
  let startedAt = 0
  let playing = false
  let disposed = false
  let timer: number | null = null

  /** 清除待触发序列；无参数及返回值，不打断正在静阅的星图。@author zhenghq */
  function resetSequence(): void {
    count = 0
    startedAt = 0
  }

  /** 清除在途节拍与动画状态；无参数及返回值，不移除已排版的文案。@author zhenghq */
  function clearPlayback(): void {
    if (timer !== null) clearTimer(timer)
    timer = null
    host.classList.remove('is-playing', 'is-climax', 'is-reading', 'is-fading', 'is-static')
    for (const node of nodes) node.classList.remove('is-lit')
    for (const link of links) link.classList.remove('is-drawing')
  }

  /** 取消显示并释放计时器；无参数及返回值。@author zhenghq */
  function cancel(): void {
    resetSequence()
    playing = false
    host.hidden = true
    clearPlayback()
  }

  /** 排定下一节拍；参数为延时和回调；无返回值，任一时刻仅保留一个计时器。@author zhenghq */
  function schedule(delay: number, next: () => void): void {
    timer = setTimer(() => {
      timer = null
      if (options.isAvailable()) next()
      else cancel()
    }, delay)
  }

  /** 改为完整静态星图并留出阅读时间；无参数及返回值。@author zhenghq */
  function showStatic(): void {
    clearPlayback()
    host.classList.add('is-static')
    schedule(timing.read, cancel)
  }

  /** 补齐回路并脉冲，寄语弹入后静阅再慢收；无参数及返回值。@author zhenghq */
  function closeNetwork(): void {
    host.classList.add('is-climax')
    schedule(timing.climax, () => {
      host.classList.add('is-reading')
      schedule(timing.finale + timing.read, () => {
        host.classList.add('is-fading')
        schedule(timing.fade, cancel)
      })
    })
  }

  /** 点亮当前节点，然后描出通往下一星的线；参数为当前节点的零基序号；无返回值。@author zhenghq */
  function lightNode(index: number): void {
    nodes[index]?.classList.add('is-lit')
    if (index + 1 >= nodes.length) {
      schedule(timing.build, closeNetwork)
      return
    }
    schedule(timing.beat - timing.line, () => {
      links[index]?.classList.add('is-drawing')
      schedule(timing.line, () => lightNode(index + 1))
    })
  }

  /** 展示并就近滚动露出星图；无参数及返回值，文案在触发时使用当前语言。@author zhenghq */
  function show(): void {
    resetSequence()
    playing = true
    for (const message of host.querySelectorAll<HTMLElement>('[data-constellation-message]')) {
      const key = message.dataset.constellationMessage
      if (key) message.textContent = options.getMessage(key)
    }
    if (reducedMotion()) showStatic()
    else {
      host.classList.add('is-playing')
      schedule(timing.intro, () => lightNode(0))
    }
    host.hidden = false
    measurePaths()
    host.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'instant' })
  }

  /** 系统减少动态开启时立即停止动画；无参数及返回值，关闭选项也不补播。@author zhenghq */
  function handleMotionChange(): void {
    if (playing && reducedMotion() && !host.classList.contains('is-static')) showStatic()
  }

  /** 在整段 2400 毫秒窗口累计激活；无参数及返回值，播放期间不重入。@author zhenghq */
  function activate(): void {
    if (disposed || !options.isAvailable()) {
      cancel()
      return
    }
    if (playing) return
    const timestamp = now()
    if (count === 0 || timestamp - startedAt > 2400 || timestamp < startedAt) {
      count = 0
      startedAt = timestamp
    }
    count += 1
    if (count === 7) show()
  }

  /** 处理版本主键点击；参数为点击事件；无返回值，不拦截选择与复制。@author zhenghq */
  function handleClick(event: Event): void {
    if ((event as MouseEvent).button === 0) activate()
  }

  /** 处理版本键盘激活；参数为按键事件；无返回值，忽略长按与修饰键。@author zhenghq */
  function handleKeydown(event: Event): void {
    const key = event as KeyboardEvent
    if (key.key !== 'Enter' && key.key !== ' ') return
    if (key.ctrlKey || key.metaKey || key.altKey || key.shiftKey) return
    key.preventDefault()
    if (!key.repeat) activate()
  }

  /** 处理目标外操作和 Escape；参数为文档事件；无返回值，不干预原操作。@author zhenghq */
  function handleOutsideInteraction(event: Event): void {
    if (event.type === 'keydown' && (event as KeyboardEvent).key === 'Escape') {
      cancel()
      return
    }
    if (!target.contains(event.target as Node | null)) cancel()
  }

  /** 窗口不可见时取消效果；无参数及返回值。@author zhenghq */
  function handleVisibility(): void {
    if (document.hidden) cancel()
  }

  /** 注册可释放的监听；参数为目标、事件名、处理器与捕获开关；无返回值。@author zhenghq */
  function listen(element: EventTarget, type: string, handler: EventListener, capture = false): void {
    element.addEventListener(type, handler, capture)
    listeners.push(() => element.removeEventListener(type, handler, capture))
  }

  /** 销毁星图与所有事件监听；无参数及返回值。@author zhenghq */
  function dispose(): void {
    disposed = true
    cancel()
    for (const remove of listeners) remove()
    listeners.length = 0
    resizeObserver?.disconnect()
  }

  cancel()
  listen(target, 'click', handleClick)
  listen(target, 'keydown', handleKeydown)
  listen(target, 'pointerleave', resetSequence)
  listen(target, 'blur', resetSequence)
  for (const type of ['pointerdown', 'click', 'keydown', 'focusin']) {
    listen(document, type, handleOutsideInteraction, true)
  }
  listen(document, 'visibilitychange', handleVisibility)
  if (motionPreference) listen(motionPreference, 'change', handleMotionChange)
  listen(window, 'blur', cancel)
  listen(window, 'resize', measurePaths)
  listen(window, 'pagehide', cancel)
  listen(window, 'beforeunload', dispose)
  return { cancel, dispose }
}
