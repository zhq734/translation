import { translateMain } from '../../core/application/messages'
import type { WindowBounds } from '../../../../shared/contexts/platform/domain/macosWindowSnapshot'

/** 胶囊锚点；placement 指定未知输入边界时在整窗外下方降级，不参与覆盖定位。@author zhenghq */
export type InputPickerAnchor = WindowBounds & { placement?: 'below' }

/** 微信无 AX 编辑控件时可验证的窗口上下文；不包含聊天内容。@author zhenghq */
export interface InputCompatibilityContext {
  pid: number
  bundleId: string
  windowNumber: number
  bounds: WindowBounds
  inputBounds?: WindowBounds
  titleFingerprint: string
  frontmost: boolean
}

/** 兼容会话依赖；原生读写和交互监听由桌面适配层提供。@author zhenghq */
export interface InputCompatibilityDependencies {
  readContext: (verifyOnly?: boolean) => Promise<InputCompatibilityContext | null>
  activity: () => { revision: number; running: boolean; pointer: { x: number; y: number } | null; pointerVersion: number }
  copy: (context: InputCompatibilityContext, keepSelected: boolean) => Promise<string>
  paste: (text: string, check: () => Promise<void>) => Promise<void>
  activate: (context: InputCompatibilityContext) => Promise<boolean>
  collapseSelection: () => Promise<void>
}

/** 比较窗口身份与几何；参数为两次上下文，返回是否同一已确认窗口。@author zhenghq */
function sameWindow(a: InputCompatibilityContext, b: InputCompatibilityContext | null): boolean {
  return !!b?.frontmost && a.pid === b.pid && a.windowNumber === b.windowNumber &&
    a.bundleId === b.bundleId && a.titleFingerprint === b.titleFingerprint &&
    ['x', 'y', 'width', 'height'].every((key) => a.bounds[key as keyof WindowBounds] === b.bounds[key as keyof WindowBounds])
}

/** 统一复制得到的换行与空格；参数为文本，返回不裁剪用户空白的文本。@author zhenghq */
function normalize(text: string): string {
  return text.replace(/\u00a0/gu, ' ').replace(/\r\n?/gu, '\n')
}

/** 创建微信兼容会话；参数为桌面依赖，返回读取、覆盖及清理方法。@author zhenghq */
export function createInputCompatibilitySession(deps: InputCompatibilityDependencies) {
  let snapshot: { context: InputCompatibilityContext; text: string; revision: number } | null = null

  /** 验证用户交互、窗口和请求均未失效；参数为基线与请求状态，失败抛错。@author zhenghq */
  async function check(value: NonNullable<typeof snapshot>, isCurrent: () => boolean): Promise<void> {
    /** 返回固定失效类别，不泄露文本或窗口标题；无参数，返回类别或空串。@author zhenghq */
    function invalidReason(): string {
      const activity = deps.activity()
      return snapshot !== value ? 'session-replaced' : !isCurrent() ? 'request-cancelled' :
        !activity.running ? 'listener-stopped' : activity.revision !== value.revision ? 'activity-changed' : ''
    }
    let reason = invalidReason()
    if (!reason) {
      const context = await deps.readContext(true)
      reason = invalidReason() || (!context ? 'context-unavailable' : !sameWindow(value.context, context) ? 'window-changed' : '')
    }
    if (reason) throw new Error(`${translateMain('capture.inputCompatibility.expired')} [${reason}]`)
  }

  return {
    /** 清理原文基线；无参数，无返回值。@author zhenghq */
    clear(): void { snapshot = null },
    /** 使当前原文基线失效；无参数，无返回值。@author zhenghq */
    invalidate(): void { snapshot = null },
    /** 读取微信输入，不要求框选；无参数，返回原文与控件锚点，无法读取返回 null。@author zhenghq */
    async capture(): Promise<{ text: string; bounds: InputPickerAnchor } | null> {
      snapshot = null
      const context = await deps.readContext()
      const activity = deps.activity()
      if (!context?.frontmost || context.bundleId.toLowerCase() !== 'com.tencent.xinwechat' || !activity.running) return null
      const value = { context, text: '', revision: activity.revision }
      snapshot = value
      await check(value, () => true)
      value.text = normalize(await deps.copy(context, false))
      await check(value, () => true)
      if (!value.text.trim()) throw new Error(translateMain('capture.inputCompatibility.empty'))
      // shortcut: 无 AX 边界时只能在整窗外降级展示；精确输入区对齐仍依赖应用暴露控件边界。
      const bounds: InputPickerAnchor = context.inputBounds ?? { ...context.bounds, placement: 'below' }
      return { text: value.text.replace(/ {3}$/u, ''), bounds }
    },
    /** 回读原文并保持选区，核对无变化后才覆盖；参数为译文与请求状态，返回完成信号。@author zhenghq */
    async replace(text: string, isCurrent: () => boolean = () => true): Promise<void> {
      const value = snapshot
      if (!value || !isCurrent()) throw new Error(translateMain('capture.inputCompatibility.closed'))
      const activity = deps.activity()
      if (!activity.running || activity.revision !== value.revision) throw new Error(translateMain('capture.inputCompatibility.inputChanged'))
      // 菜单可能暂时成为 key window；仅激活已记录的精确窗口，绝不点击猜测的输入位置。
      if (!await deps.activate(value.context)) throw new Error(translateMain('capture.inputCompatibility.activateFailed'))
      await check(value, isCurrent)
      let selected = false
      try {
        selected = true
        const current = normalize(await deps.copy(value.context, true))
        await check(value, isCurrent)
        if (current !== value.text) throw new Error(translateMain('capture.inputCompatibility.textChanged'))
        await deps.paste(text, () => check(value, isCurrent))
        selected = false
        // 粘贴返回前会话可能已被清除，不能复活旧基线。
        if (snapshot === value) value.text = normalize(text)
      } finally {
        if (selected && deps.activity().revision === value.revision &&
            sameWindow(value.context, await deps.readContext(true))) await deps.collapseSelection()
      }
    }
  }
}
