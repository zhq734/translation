/**
 * 自动更新相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  MacOSQuarantineResult,
  UpdateStatus
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const updateApi = {
  /**
   * 获取当前自动更新状态。
   * @returns 当前自动更新状态。
   * @author zhenghq
   */
  getUpdateStatus: (): Promise<UpdateStatus> => ipcRenderer.invoke('updater:get-status'),
  /**
   * 主动检查 GitHub Release 最新版本。
   * @returns 检查请求发出后的自动更新状态。
   * @author zhenghq
   */
  checkForUpdates: (): Promise<UpdateStatus> => ipcRenderer.invoke('updater:check'),
  /**
   * 下载新版本；手动 macOS 模式下保存并打开 DMG。
   * @returns 操作完成后的自动更新状态。
   * @author zhenghq
   */
  downloadUpdate: (): Promise<UpdateStatus> => ipcRenderer.invoke('updater:download'),
  /**
   * 取消正在进行的更新下载，回到可重新下载状态。
   * @returns 取消操作完成后的自动更新状态。
   * @author zhenghq
   */
  cancelUpdateDownload: (): Promise<UpdateStatus> =>
    ipcRenderer.invoke('updater:cancel-download'),
  /**
   * 安装已下载更新并重新启动应用。
   * @returns 无返回值。
   * @author zhenghq
   */
  installUpdate: () => ipcRenderer.send('updater:install'),
  /**
   * 打开 GitHub Release 页面。
   * @returns 页面打开完成后的 Promise。
   * @author zhenghq
   */
  openUpdatePage: (): Promise<void> => ipcRenderer.invoke('updater:open-release'),
  /**
   * 请求主进程在用户确认后解除固定 macOS 应用的隔离属性。
   * @returns 解除操作的结构化结果。
   * @author zhenghq
   */
  removeMacOSQuarantine: (): Promise<MacOSQuarantineResult> =>
    ipcRenderer.invoke('updater:remove-quarantine'),
  /**
   * 订阅自动更新状态变化。
   * @param callback 自动更新状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onUpdateStatusChanged(callback: (status: UpdateStatus) => void) {
    const listener = (_event: unknown, status: UpdateStatus): void => callback(status)
    ipcRenderer.on('updater:status', listener)
    return () => ipcRenderer.removeListener('updater:status', listener)
  }
} satisfies Partial<Api>
