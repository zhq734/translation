/**
 * 为弹窗操作和被截断的状态文本绑定窗口内提示。
 * @param root 弹窗根节点，使用 data-tooltip 标记入口，提示读取实时名称或状态全文。
 * @param tooltip 复用的提示浮层。
 * @returns 隐藏浮层及释放事件监听的方法。
 * @author zhenghq
 */
export function bindPopupTooltips(root: HTMLElement, tooltip: HTMLElement) {
  const document = root.ownerDocument
  const window = document.defaultView
  const triggers = Array.from(root.querySelectorAll<HTMLElement>('[data-tooltip]'))
  let active: HTMLElement | null = null
  let statusObserver: MutationObserver | null = null
  let previousDescription: string | null = null
  const listeners: Array<() => void> = []

  /** 隐藏浮层并恢复入口已有描述；无参数、无返回值。@author zhenghq */
  function hide(): void {
    tooltip.hidden = true
    statusObserver?.disconnect()
    statusObserver = null
    if (active) {
      if (previousDescription === null) active.removeAttribute('aria-describedby')
      else active.setAttribute('aria-describedby', previousDescription)
    }
    active = null
    previousDescription = null
  }

  /** 根据实时名称或被截断的文本展示提示；参数为入口，无返回值。@author zhenghq */
  function show(trigger: HTMLElement): void {
    hide()
    if (!window || trigger.hidden || (trigger as HTMLButtonElement).disabled) return
    const overflowText = trigger.getAttribute('data-tooltip') === 'overflow-text'
    const label = overflowText
      ? trigger.scrollWidth > trigger.clientWidth ? trigger.textContent?.trim() : ''
      : trigger.getAttribute('aria-label')
    if (!label) return
    active = trigger
    previousDescription = trigger.getAttribute('aria-describedby')
    trigger.setAttribute('aria-describedby', [previousDescription, tooltip.id].filter(Boolean).join(' '))
    tooltip.textContent = label
    tooltip.hidden = false
    const box = trigger.getBoundingClientRect()
    const tip = tooltip.getBoundingClientRect()
    const left = Math.max(8, Math.min(box.left + (box.width - tip.width) / 2, window.innerWidth - tip.width - 8))
    const below = box.bottom + 6
    const top = below + tip.height <= window.innerHeight - 8 ? below : Math.max(8, box.top - tip.height - 6)
    tooltip.style.left = `${left}px`
    tooltip.style.top = `${top}px`
    if (overflowText && window.MutationObserver) {
      /** 状态变更后重新读取全文；无参数、无返回值。@author zhenghq */
      statusObserver = new window.MutationObserver(() => show(trigger))
      statusObserver.observe(trigger, { childList: true, characterData: true, subtree: true })
    }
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

  for (const trigger of triggers) {
    listen(trigger, 'pointerenter', () => show(trigger))
    listen(trigger, 'pointerleave', hide)
    listen(trigger, 'focus', () => show(trigger))
    listen(trigger, 'blur', hide)
    listen(trigger, 'click', hide)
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
