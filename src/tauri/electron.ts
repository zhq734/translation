import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { normalizeSettings } from '../shared/contexts/settings/domain/settingsDefaults'
import { resolveLocale } from '../shared/i18n/locale'
import type { Settings } from '../shared/types'
import { EVENT_CHANNELS, INVOKE_CHANNELS, SEND_CHANNELS } from './channels'

export type BridgeListener = (event: unknown, payload?: any) => void
type BridgeUnlisten = () => void | Promise<void>

export interface BridgeDependencies {
  /** 调用固定宿主命令；参数为命令及旧 IPC 负载，返回真实结果。@author zhenghq */
  invoke(command: string, payload: { channel: string; args: unknown[] }): Promise<unknown>
  /** 注册事件；参数为频道及回调，返回异步取消函数。@author zhenghq */
  listen(channel: string, callback: (event: { payload: unknown }) => void): Promise<BridgeUnlisten>
  /** 暴露原 preload API；参数为名称及值，无返回值。@author zhenghq */
  expose(name: string, value: unknown): void
  /** 显示异步错误；参数为错误，无返回值。@author zhenghq */
  reportError(error: unknown): void
}

interface Subscription {
  channel: string
  callback: BridgeListener
  active: boolean
  ready: Promise<void>
  unlisten?: BridgeUnlisten
}

/** 显示宿主或启动失败；参数为错误，无返回值。@author zhenghq */
export function reportBridgeError(error: unknown): void {
  console.error('[Tauri bridge]', error)
  if (typeof document === 'undefined') return
  document.documentElement.removeAttribute('data-i18n-pending')
  let banner = document.getElementById('tauri-bridge-error')
  if (!banner) {
    banner = document.createElement('pre')
    banner.id = 'tauri-bridge-error'
    banner.setAttribute('role', 'alert')
    banner.setAttribute('aria-live', 'assertive')
    ;(document.body ?? document.documentElement).prepend(banner)
  }
  banner.textContent = `Tauri 兼容桥错误：${error instanceof Error ? error.message : String(error)}`
}

/** 创建复用原 preload 的桥；参数为宿主依赖，返回 Electron 兼容接口及生命周期。@author zhenghq */
export function createElectronBridge(dependencies: BridgeDependencies) {
  const subscriptions = new Set<Subscription>()
  let disposed = false
  let settings: Settings | undefined

  /** 校验固定通道和生命周期；参数为通道及名单，无返回值。@author zhenghq */
  function assertChannel(channel: string, allowed: readonly string[]): void {
    if (disposed) throw new Error('Tauri 兼容桥已销毁')
    if (!allowed.includes(channel)) throw new Error(`Tauri 不允许通道：${channel}`)
  }

  /** 验证并归一化真实设置；参数为宿主结果，返回完整设置。@author zhenghq */
  function acceptSettings(value: unknown): Settings {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Tauri 设置返回值必须为对象')
    settings = normalizeSettings(value)
    return settings
  }

  /** 释放单次监听；参数为订阅记录，无返回值。@author zhenghq */
  function remove(subscription: Subscription): void {
    subscription.active = false
    subscriptions.delete(subscription)
    const unlisten = subscription.unlisten
    subscription.unlisten = undefined
    if (unlisten) {
      try { void Promise.resolve(unlisten()).catch(dependencies.reportError) } catch (error) { dependencies.reportError(error) }
    }
  }

  /** 等待当前有效事件注册；无参数，失败时拒绝，不返回伪就绪。@author zhenghq */
  async function whenReady(): Promise<void> {
    if (disposed) throw new Error('Tauri 兼容桥已销毁')
    await Promise.all([...subscriptions].map(subscription => subscription.ready))
    if (disposed) throw new Error('Tauri 兼容桥已销毁')
  }

  const ipcRenderer = {
    /** 注册原 IPC 监听；参数为频道及回调，返回兼容链式接口。@author zhenghq */
    on(channel: string, callback: BridgeListener) {
      assertChannel(channel, EVENT_CHANNELS)
      const subscription: Subscription = { channel, callback, active: true, ready: Promise.resolve() }
      subscriptions.add(subscription)
      subscription.ready = (async () => {
        try {
          const unlisten = await dependencies.listen(channel, event => {
            if (!subscription.active || disposed) return
            const payload = channel === 'settings:changed' ? acceptSettings(event.payload) : event.payload
            callback({}, payload)
          })
          subscription.unlisten = unlisten
          if (!subscription.active || disposed) remove(subscription)
        } catch (error) {
          dependencies.reportError(error)
          throw error
        }
      })()
      // on 为同步旧接口；错误已报告且 whenReady 仍保留拒绝，避免无人等待时产生未处理拒绝。
      void subscription.ready.catch(() => {})
      return ipcRenderer
    },
    /** 取消最近一次匹配的监听；参数为频道及原回调，返回兼容链式接口。@author zhenghq */
    removeListener(channel: string, callback: BridgeListener) {
      const subscription = [...subscriptions].reverse().find(value => value.channel === channel && value.callback === callback)
      if (subscription) remove(subscription)
      return ipcRenderer
    },
    /** 转发白名单请求；参数为频道及原参数，返回宿主真实结果。@author zhenghq */
    async invoke(channel: string, ...args: unknown[]): Promise<any> {
      assertChannel(channel, INVOKE_CHANNELS)
      await whenReady()
      const result = await dependencies.invoke('legacy_invoke', { channel, args })
      return channel === 'settings:get' || channel === 'settings:set' ? acceptSettings(result) : result
    },
    /** 转发单向请求并显示异步失败；参数为频道及原参数，无返回值。@author zhenghq */
    send(channel: string, ...args: unknown[]): void {
      assertChannel(channel, SEND_CHANNELS)
      void whenReady().then(() => dependencies.invoke('legacy_send', { channel, args })).catch(dependencies.reportError)
    },
    /** 提供首屏已初始化的同步信息；参数为固定频道，返回语言或兼容标记。@author zhenghq */
    sendSync(channel: string): unknown {
      assertChannel(channel, ['i18n:get-current-locale', 'app:get-win7-compatibility'])
      if (channel === 'app:get-win7-compatibility') return false
      if (!settings) throw new Error('Tauri 设置尚未初始化')
      return resolveLocale(settings.uiLocale, typeof navigator === 'undefined' ? [] : navigator.languages)
    }
  }

  return {
    ipcRenderer,
    contextBridge: {
      /** 绑定原 preload 的窗口 API；参数为键及值，无返回值。@author zhenghq */
      exposeInMainWorld(name: string, value: unknown): void {
        if (!['api', 'getSelectionTranslatorLocale', 'getSelectionTranslatorWin7Compatibility'].includes(name)) {
          throw new Error(`Tauri 不允许暴露全局：${name}`)
        }
        dependencies.expose(name, value)
      }
    },
    webUtils: {
      /** 明确拒绝 WebView 无法提供的绝对路径；参数为文件，不返回伪造路径。@author zhenghq */
      getPathForFile(_file: File): never {
        const error = new Error('Tauri WebView 无法从 File 获取可信绝对路径，请使用系统文件选择器')
        dependencies.reportError(error)
        throw error
      }
    },
    /** 初始化设置和内部事件；无参数，返回真实初始化完成状态。@author zhenghq */
    async initialize(): Promise<void> {
      ipcRenderer.on('settings:changed', () => {})
      await ipcRenderer.invoke('settings:get')
    },
    whenReady,
    /** 销毁所有已完成及尚在注册的监听；无参数，无返回值。@author zhenghq */
    dispose(): void {
      disposed = true
      for (const subscription of subscriptions) remove(subscription)
    }
  }
}

const bridge = createElectronBridge({
  invoke,
  listen,
  /** 暴露真实桥 API；参数为键及值，无返回值。@author zhenghq */
  expose(name, value) { Object.defineProperty(window, name, { value, configurable: false, writable: false }) },
  reportError: reportBridgeError
})

export const { ipcRenderer, contextBridge, webUtils } = bridge
export const initializeElectronBridge = bridge.initialize
export const whenBridgeReady = bridge.whenReady
export const disposeElectronBridge = bridge.dispose
