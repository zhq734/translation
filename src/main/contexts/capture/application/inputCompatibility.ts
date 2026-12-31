import { translateMain } from '../../core/application/messages'
import { clipboard } from 'electron'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { randomUUID } from 'node:crypto'
import { captureFocusedInput, replaceFocusedInput } from '../../../capture'
import { resolveMacosAxReaderPath } from '../infrastructure/nativeReaderHost'
import { activateMacosWindowSnapshot, activateMacosApplication, activateMacosApplicationAndConfirmWindow,
  enumerateMacosWindows } from '../../platform/infrastructure/macosWindowActivation'
import { copyShortcutGuard } from './copyShortcutState'
import { uIOhook, UiohookKey } from '../infrastructure/uiohookRuntime'
import { isPointInsideSelectionLanguagePicker, isSelectionLanguageMenuOpen } from '../../selection/application/selectionButton'
import { createInputCompatibilitySession, type InputCompatibilityContext, type InputPickerAnchor } from './inputCompatibilitySession'
import { configureInputCompatibilityActivity, injectInputCompatibilityKey, inputCompatibilityActivity } from './inputCompatibilityActivity'
import type { WindowBounds } from '../../../../shared/contexts/platform/domain/macosWindowSnapshot'

const execFileP = promisify(execFile)
let mode: 'none' | 'strict' | 'compat' = 'none'

/** 等待目标应用处理快捷键；参数为毫秒，返回等待完成信号。@author zhenghq */
async function wait(ms: number): Promise<void> { await new Promise(resolve => setTimeout(resolve, ms)) }

/** 校验原生矩形边界；参数为未知数据，返回是否为有限正尺寸矩形。@author zhenghq */
function validBounds(value: any): value is WindowBounds {
  return !!value && ['x', 'y', 'width', 'height'].every(key => typeof value[key] === 'number' && Number.isFinite(value[key])) &&
    value.width > 0 && value.height > 0 && value.width <= 20000 && value.height <= 20000
}

/** 有界调用已打包 helper；参数为命令与超时，返回解析后的 JSON，失败返回 null。@author zhenghq */
async function native(args: string[], timeout = 1600): Promise<any> {
  if (process.platform !== 'darwin') return null
  const helper = resolveMacosAxReaderPath({ resourcesPath: process.resourcesPath })
  if (!helper) return null
  try { return JSON.parse((await execFileP(helper, args, { timeout, maxBuffer: 65536 })).stdout) } catch { return null }
}

/** 读取受限微信上下文；参数指定是否仅复核身份，返回上下文或 null，初次捕获才要求焦点缺失。@author zhenghq */
async function readContext(verifyOnly = false): Promise<InputCompatibilityContext | null> {
  const pointer = inputCompatibilityActivity().pointer
  const value = (await native(verifyOnly ? ['--verify-input-context'] : ['--input-context', JSON.stringify(pointer)]))?.context
  if (!value || !Number.isInteger(value.pid) || value.pid <= 0 || value.pid === process.pid ||
      typeof value.bundleId !== 'string' || value.bundleId.toLowerCase() !== 'com.tencent.xinwechat' ||
      !Number.isInteger(value.windowNumber) || value.windowNumber <= 0 || value.frontmost !== true ||
      typeof value.titleFingerprint !== 'string' || !/^(?:[a-f0-9]{12})?$/u.test(value.titleFingerprint) || !validBounds(value.bounds)) return null
  if (value.inputBounds !== undefined && (!validBounds(value.inputBounds) || value.inputBounds.x < value.bounds.x ||
      value.inputBounds.y < value.bounds.y || value.inputBounds.x + value.inputBounds.width > value.bounds.x + value.bounds.width ||
      value.inputBounds.y + value.inputBounds.height > value.bounds.y + value.bounds.height)) return null
  return value
}

/** 对比精确窗口与几何身份；参数为两个上下文，返回匹配结果。@author zhenghq */
function sameContext(a: InputCompatibilityContext, b: InputCompatibilityContext | null): boolean {
  return !!b && a.pid === b.pid && a.bundleId === b.bundleId && a.windowNumber === b.windowNumber &&
    a.titleFingerprint === b.titleFingerprint && ['x', 'y', 'width', 'height'].every(key =>
      a.bounds[key as keyof WindowBounds] === b.bounds[key as keyof WindowBounds])
}

/** 每次注入前验证交互及窗口；参数为源上下文与版本，失败抛错。@author zhenghq */
async function check(context: InputCompatibilityContext, revision: number): Promise<void> {
  if (!sameContext(context, await readContext(true)) || !inputCompatibilityActivity().running ||
      inputCompatibilityActivity().revision !== revision) throw new Error(translateMain('capture.inputCompatibility.changed'))
}

/** 注入必须被全局监听确认；参数为键码和是否携带 Command，返回完成信号。@author zhenghq */
async function key(keycode: number, command = false): Promise<void> {
  const modifiers = command ? [UiohookKey.Meta] : []
  await injectInputCompatibilityKey(keycode, () => uIOhook.keyTap(keycode, modifiers), modifiers)
}

/** 一次恢复可无损表示的剪贴板格式；参数为操作，未知格式拒绝借用，用户新复制优先。@author zhenghq */
async function withClipboard<T>(operation: () => Promise<T>): Promise<T> {
  const formats = clipboard.availableFormats()
  // Electron 逐次 writeBuffer 会覆盖先前格式；文件、私有格式无法一次恢复时宁可拒绝借用。
  const supported = new Set(['text/plain', 'text/html', 'text/rtf', 'image/png', 'image/jpeg', 'image/tiff',
    'public.utf8-plain-text', 'public.utf16-external-plain-text', 'public.html', 'public.rtf',
    'public.png', 'public.jpeg', 'public.tiff'])
  if (formats.some(format => !supported.has(format))) throw new Error(translateMain('capture.inputCompatibility.clipboardUnsupported'))
  const data = { text: clipboard.readText(), html: clipboard.readHTML(), rtf: clipboard.readRTF(), image: clipboard.readImage() }
  const version = copyShortcutGuard.getExternalCopyVersion()
  try { return await operation() } finally {
    if (!copyShortcutGuard.hasExternalCopySince(version)) {
      clipboard.write(data)
    }
  }
}

/** 复制全文作非破坏性复核；参数为窗口及是否保留选区，返回原文。@author zhenghq */
async function copy(context: InputCompatibilityContext, keepSelected: boolean): Promise<string> {
  // 微信不提供 AX 焦点时只能依赖当前光标；覆盖前会再次复制核对，避免误写。
  const revision = inputCompatibilityActivity().revision
  let selected = false
  try {
    return await withClipboard(async () => {
      await check(context, revision)
      const sentinel = `__input_compat_${randomUUID()}__`
      clipboard.writeText(sentinel)
      selected = true
      await key(UiohookKey.A, true)
      await wait(60); await check(context, revision)
      const expectation = copyShortcutGuard.expectSyntheticCopyShortcut()
      try { await key(UiohookKey.C, true) } finally { await expectation.finish() }
      const deadline = Date.now() + 900
      while (Date.now() < deadline) {
        await check(context, revision)
        const text = clipboard.readText()
        if (text !== sentinel) return text
        await wait(40)
      }
      throw new Error(translateMain('capture.inputCompatibility.copyFailed'))
    })
  } finally {
    // 不把选区带入网络等待；窗口或交互失效时也不向新目标发送取消选区键。
    if (selected && !keepSelected) {
      await check(context, revision)
      await key(UiohookKey.ArrowRight)
    }
  }
}

const session = createInputCompatibilitySession({
  readContext,
  activity: inputCompatibilityActivity,
  copy,
  activate: async context => {
    const snapshot = { ...context, capturedAt: Date.now() }
    const result = await activateMacosWindowSnapshot(snapshot)
    if (!result.confirmed || result.outcome !== 'exact') return false
    if (sameContext(context, await readContext(true))) return true
    // 窗口在最前不代表应用仍活动；原生菜单关闭后需显式交还应用，再核对同一窗口。
    const activated = await activateMacosApplicationAndConfirmWindow(snapshot, {
      activateApplication: activateMacosApplication, enumerateWindows: enumerateMacosWindows, now: Date.now, sleep: wait
    })
    if (!activated.confirmed || activated.outcome !== 'exact') return false
    const deadline = Date.now() + 600
    do {
      if (sameContext(context, await readContext(true))) return true
      if (Date.now() >= deadline) return false
      await wait(40)
    } while (Date.now() <= deadline)
    return false
  },
  paste: async (text, checkCurrent) => {
    await withClipboard(async () => {
      await checkCurrent()
      clipboard.writeText(text)
      // 最后的窗口读取会让出事件循环，所以它之后仍须复核会话，才允许粘贴。
      await checkCurrent()
      await key(UiohookKey.V, true)
      await wait(180)
    })
  },
  collapseSelection: () => key(UiohookKey.ArrowRight)
})

/** 连接兼容会话的真实交互取消；参数为上层关闭回调，无返回值。@author zhenghq */
export function configureInputCompatibility(cancel: () => void): void {
  configureInputCompatibilityActivity(isPointInsideSelectionLanguagePicker, isSelectionLanguageMenuOpen, () => {
    if (mode !== 'compat') return
    mode = 'none'; session.invalidate(); cancel()
  })
}

/** 优先严格 AX 模式，仅在微信受限上下文下使用剪贴板兼容读取；无参数，返回原文或空结果。@author zhenghq */
export async function captureInputWithCompatibility(): Promise<{ text: string; bounds: InputPickerAnchor | null }> {
  mode = 'none'; session.invalidate()
  try {
    const result = await captureFocusedInput()
    mode = 'strict'; return result
  } catch (error) {
    // 只有最初无法识别编辑控件才能降级，复制失败或读取期间切换窗口不能重试。
    if (!(error instanceof Error) || error.message !== 'Cannot identify editable source input; original content preserved') throw error
    if (!await readContext()) throw error
    const result = await session.capture()
    if (!result) return { text: '', bounds: null }
    mode = 'compat'; return result
  }
}

/** 按本轮实际捕获方式回填，不跨模式重试；参数为译文与请求状态，返回完成信号。@author zhenghq */
export async function replaceInputWithCompatibility(text: string, isCurrent?: () => boolean): Promise<void> {
  if (mode === 'strict') return replaceFocusedInput(text, isCurrent)
  if (mode === 'compat') return session.replace(text, isCurrent)
  throw new Error(translateMain('capture.inputCompatibility.invalidated'))
}
