import { disposeElectronBridge, initializeElectronBridge, reportBridgeError, whenBridgeReady } from './electron'

/** 先完成设置、API 和事件注册，再允许原页面执行；无参数，返回就绪 Promise。@author zhenghq */
async function bootstrap(): Promise<void> {
  try {
    window.addEventListener('pagehide', disposeElectronBridge, { once: true })
    await initializeElectronBridge()
    await import('../preload/index')
    await whenBridgeReady()
  } catch (error) {
    disposeElectronBridge()
    throw error
  }
}

export const bootstrapReady = bootstrap()
void bootstrapReady.catch(reportBridgeError)
export { reportBridgeError }
