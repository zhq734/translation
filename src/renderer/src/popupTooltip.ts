/**
 * 为弹窗顶部操作绑定窗口内提示，避免系统 title 遮挡内容。
 * @param root 弹窗根节点，使用 data-tooltip 标记入口并读取实时 aria-label。
 * @param tooltip 复用的提示浮层。
 * @returns 隐藏浮层及释放事件监听的方法。
 * @author zhenghq
 */
export function bindPopupTooltips(root: HTMLElement, tooltip: HTMLElement) {
  const document = root.ownerDocument
  const window = document.defaultView
  const buttons = Array.from(root.querySelectorAll<HTMLButtonElement>('button[data-tooltip]'))
  let active: HTMLButtonElement | null = null
  let previousDescription: string | null = null
  const listeners: Array<() => void> = []

  /** 隐藏浮层并恢复入口已有描述；无参数、无返回值。@author zhenghq */
  function hide(): void {
    tooltip.hidden = true
    if (active) {
      if (previousDescription === null) active.removeAttribute('aria-describedby')
      else active.setAttribute('aria-describedby', previousDescription)
    }
    active = null
    previousDescription = null
  }

  /** 根据实时名称展示提示并限制在窗口内；参数为入口，无返回值。@author zhenghq */
  function show(button: HTMLButtonElement): void {
    hide()
    const label = button.getAttribute('aria-label')
    if (!window || !label || button.disabled || button.hidden) return
    active = button
    previousDescription = button.getAttribute('aria-describedby')
    button.setAttribute('aria-describedby', [previousDescription, tooltip.id].filter(Boolean).join(' '))
    tooltip.textContent = label
    tooltip.hidden = false
    const box = button.getBoundingClientRect()
    const tip = tooltip.getBoundingClientRect()
    const left = Math.max(8, Math.min(box.left + (box.width - tip.width) / 2, window.innerWidth - tip.width - 8))
    const below = box.bottom + 6
    const top = below + tip.height <= window.innerHeight - 8 ? below : Math.max(8, box.top - tip.height - 6)
    tooltip.style.left = `${left}px`
    tooltip.style.top = `${top}px`
  }

  /** 注册并记录事件解绑方法；参数为目标、事件、监听器和捕获标志，无返回值。@author zhenghq */
  function listen(target: EventTarget, type: string, listener: EventListener, capture = false): void {
    target.addEventListener(type, listener, capture)
    listeners.push(() => target.removeEventListener(type, listener, capture))
  }

  /** Escape 只隐藏提示，不阻断菜单和窗口原有行为；参数为键盘事件，无返回值。@author zhenghq */
  function onKey(event: Event): void {
    if ((event as KeyboardEvent).key === 'Escape') hide()
  }

  for (const button of buttons) {
    listen(button, 'pointerenter', () => show(button))
    listen(button, 'pointerleave', hide)
    listen(button, 'focus', () => show(button))
    listen(button, 'blur', hide)
    listen(button, 'click', hide)
  }
  listen(document, 'keydown', onKey, true)
  listen(document, 'scroll', hide, true)
  if (window) {
    listen(window, 'blur', hide)
    listen(window, 'resize', hide)
  }
  hide()

  /** 清理提示与全部监听；无参数、无返回值。@author zhenghq */
  function destroy(): void {
    hide()
    listeners.splice(0).forEach((remove) => remove())
  }
  return { hide, destroy }
}
