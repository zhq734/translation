import { randomUUID } from 'node:crypto'
import type { ComponentId } from './optionalComponents'

interface Port {
  on(event: 'message', listener: (value: unknown) => void): void
  off(event: 'message', listener: (value: unknown) => void): void
  postMessage(value: unknown): void
}

/** 仅接受随应用定义的固定组件 ID；参数为未知值，返回是否可信。@author zhenghq */
export function isComponentId(value: unknown): value is ComponentId {
  return value === 'paddle-models' || value === 'pdf-font' || value === 'pdf-runtime' || value === 'tesseract-runtime' || value === 'paddle-runtime'
}

/** 为专属 worker 端口注册受控资源准备；参数为端口及主进程准备函数，返回清理函数。@author zhenghq */
export function registerComponentRpcHost(port: Port, prepare: (id: ComponentId, allowDownload?: boolean) => Promise<string | null>): () => void {
  let disposed = false
  let busy = false
  /** 拒绝未知组件与并发洪泛，只回应固定协议；参数为消息，无返回值。@author zhenghq */
  const listener = (value: unknown): void => {
    const message = value as { type?: unknown; requestId?: unknown; id?: unknown; allowDownload?: unknown } | null
    if (disposed || !message || message.type !== 'component-request' || !isComponentId(message.id) ||
      (message.allowDownload !== undefined && typeof message.allowDownload !== 'boolean') ||
      typeof message.requestId !== 'string' || message.requestId.length > 64) return
    const requestId = message.requestId
    /** 仅向仍存活的 worker 回应已校验目录；参数为目录，无返回值。@author zhenghq */
    const reply = (directory: string | null): void => {
      if (!disposed) port.postMessage({ type: 'component-result', requestId, directory })
    }
    if (busy) { reply(null); return }
    busy = true
    void prepare(message.id, message.allowDownload !== false).then(reply, () => reply(null)).finally(() => { busy = false })
  }
  port.on('message', listener)
  return () => { disposed = true; port.off('message', listener) }
}

/** 向唯一主进程端口请求固定组件；参数为端口，返回准备函数与清理函数。@author zhenghq */
export function createComponentRpcClient(port: Port) {
  const pending = new Map<string, { resolve: (directory: string | null) => void; timer: ReturnType<typeof setTimeout> }>()
  let disposed = false
  /** 匹配准备结果，忽略其他消息；参数为父端口消息，无返回值。@author zhenghq */
  const listener = (value: unknown): void => {
    const message = value as { type?: unknown; requestId?: unknown; directory?: unknown } | null
    if (!message || message.type !== 'component-result' || typeof message.requestId !== 'string' ||
      (message.directory !== null && typeof message.directory !== 'string')) return
    const request = pending.get(message.requestId)
    if (!request) return
    clearTimeout(request.timer)
    pending.delete(message.requestId)
    request.resolve(message.directory as string | null)
  }
  port.on('message', listener)
  return {
    /** 请求一个固定组件；参数为 ID，返回目录或取消/超时的 null。@author zhenghq */
    prepare(id: ComponentId, allowDownload = true): Promise<string | null> {
      if (disposed || !isComponentId(id)) return Promise.resolve(null)
      return new Promise(resolve => {
        const requestId = randomUUID()
        const timer = setTimeout(() => { pending.delete(requestId); resolve(null) }, 10 * 60_000)
        pending.set(requestId, { resolve, timer })
        try { port.postMessage({ type: 'component-request', requestId, id, allowDownload }) }
        catch { clearTimeout(timer); pending.delete(requestId); resolve(null) }
      })
    },
    /** 清理端口并结束等待；无参数、无返回值。@author zhenghq */
    dispose(): void {
      disposed = true
      port.off('message', listener)
      for (const request of pending.values()) { clearTimeout(request.timer); request.resolve(null) }
      pending.clear()
    }
  }
}

/** 解包 utility process 消息，保持监听器引用以便释放；参数为父端口，返回通用端口。@author zhenghq */
export function adaptComponentWorkerPort(port: {
  on(event: 'message', listener: (event: { data: unknown }) => void): void
  off(event: 'message', listener: (event: { data: unknown }) => void): void
  postMessage(value: unknown): void
}): Port {
  const listeners = new Map<(value: unknown) => void, (event: { data: unknown }) => void>()
  return {
    postMessage: value => port.postMessage(value),
    /** 保存解包包装器并订阅；参数为事件与监听器，无返回值。@author zhenghq */
    on(event, listener) {
      const wrapped = (value: { data: unknown }): void => listener(value.data)
      listeners.set(listener, wrapped)
      port.on(event, wrapped)
    },
    /** 移除原包装器；参数为事件与监听器，无返回值。@author zhenghq */
    off(event, listener) {
      const wrapped = listeners.get(listener)
      if (wrapped) { port.off(event, wrapped); listeners.delete(listener) }
    }
  }
}
