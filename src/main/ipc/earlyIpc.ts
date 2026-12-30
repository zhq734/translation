import { ipcMain } from 'electron'
import { isWindows7CompatibilityRuntime } from '../contexts/platform/infrastructure/platformCompatibility'
import type { PortableRuntimeInfo } from '../../shared/portable'
import type { MainI18nRuntime } from '../contexts/core/application/i18n'

/** 注册首屏及启动早期 IPC。 */
export function registerEarlyIpc(dependencies: {
  portableRuntimeInfo: PortableRuntimeInfo
}): void {
  ipcMain.handle('app:get-portable-info', () => dependencies.portableRuntimeInfo)
}

/** 注册窗口创建前的同步首屏 IPC。 */
export function registerStartupIpc(dependencies: { getLocale(): MainI18nRuntime['locale'] | undefined }): void {
  ipcMain.on('i18n:get-current-locale', (event) => {
    event.returnValue = dependencies.getLocale() ?? 'en-US'
  })
  ipcMain.on('app:get-win7-compatibility', (event) => {
    event.returnValue = isWindows7CompatibilityRuntime()
  })
}
