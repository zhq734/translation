import { configureCapabilityRuntime } from './optionalCapabilityRuntime'
import { translateMain } from './messages'
import { app, BrowserWindow, dialog, ipcMain } from 'electron'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import catalog from '../../../../shared/optional-components.json'
import runtimeCatalog from '../../../../shared/paddle-runtimes.json'
import type { ComponentId, ComponentProgress, ComponentStatus } from '../../../../shared/optionalComponents'
import { OptionalComponents } from './optionalComponents'
import { isComponentId } from './optionalComponentRpc'
import { resolveBundledOcrModelAssets } from '../../ocr/infrastructure/ocrModelAssets'
import { updateDownloadFetch } from '../infrastructure/network'

let components: OptionalComponents | undefined
const progress = new Map<ComponentId, ComponentProgress>()

/** 获取 userData 下的版本化组件管理器，不在启动时下载；无参数，返回管理器。@author zhenghq */
export function getOptionalComponents(): OptionalComponents {
  return components ??= new OptionalComponents({
    userDataPath: app.getPath('userData'), catalog, runtimeCatalog, fetch: updateDownloadFetch,
    /** 广播受控组件进度，不包含本地路径；参数为状态，无返回值。@author zhenghq */
    onProgress(value) {
      progress.set(value.id, value)
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('components:progress', value)
      }
    }
  })
}

/** 兼容旧包和开发环境的现有资源，不触发网络；参数为固定 ID，返回目录或 null。@author zhenghq */
function bundledDirectory(id: ComponentId): string | null {
  if (id === 'paddle-runtime' || id === 'pdf-runtime' || id === 'tesseract-runtime') return null
  if (id === 'paddle-models') {
    const assets = resolveBundledOcrModelAssets(app.getAppPath())
    return assets.ready ? assets.modelDir : null
  }
  const directory = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'assets', 'fonts')
  return existsSync(join(directory, 'NotoSansSC-Regular.ttf')) ? directory : null
}

/** 功能首次使用时征询确认，未发布运行时不弹窗且不联网；参数为固定组件 ID 与下载授权，返回完整目录或 null。@author zhenghq */
export async function prepareOptionalComponent(id: ComponentId, allowDownload = true): Promise<string | null> {
  const manager = getOptionalComponents()
  const unavailable = manager.unavailableReason(id)
  if (unavailable) {
    if (allowDownload) throw new Error(unavailable)
    return null
  }
  const installed = await manager.installed(id)
  if (installed) return installed
  const bundled = bundledDirectory(id)
  if (bundled) return bundled
  if (!allowDownload) return null
  return manager.ensure(id, async component => {
    const bytes = component.files.reduce((sum, file) => sum + file.size, 0)
    const result = await dialog.showMessageBox({
      type: 'question', title: translateMain('components.text15'),
      message: id === 'pdf-runtime' ? translateMain('components.pdfRuntimeDownload') : id === 'tesseract-runtime' ? translateMain('components.tesseractRuntimeDownload') : id === 'paddle-runtime' ? translateMain('components.runtimeDownload') : id === 'paddle-models' ? translateMain('components.text16') : translateMain('components.text17'),
      detail: translateMain('components.detail', { mib: (bytes / 1024 / 1024).toFixed(2), bytes: bytes.toLocaleString(), license: component.license }) +
        (id === 'paddle-runtime' && !runtimeCatalog.runtimes.find(entry => entry.platform === process.platform && entry.arch === process.arch)?.releaseReady
          ? `\n\n${translateMain('components.runtimeCandidate')}` : ''),
      buttons: [translateMain('components.text18'), translateMain('components.text19')], defaultId: 0, cancelId: 1, noLink: true
    })
    return result.response === 0
  })
}

/** 仅向设置窗口开放固定 ID 的状态/安装/取消操作；参数为发送者鉴权函数，无返回值。@author zhenghq */
export function registerOptionalComponentIpc(isSettingsSender: (sender: Electron.WebContents) => boolean): void {
  ipcMain.handle('components:list', async event => {
    if (!isSettingsSender(event.sender)) throw new Error(translateMain('components.text20'))
    const manager = getOptionalComponents()
    return Promise.all([...catalog.components, ...runtimeCatalog.runtimes.filter(entry => entry.platform === process.platform && entry.arch === process.arch)].map(async definition => {
      const entry = manager.definition(definition.id as ComponentId)
      const id = entry.id as ComponentId
      const active = progress.get(id)
      const unavailable = manager.unavailableReason(id)
      const candidate = definition.id === 'paddle-runtime' && 'releaseReady' in definition && !definition.releaseReady
      const ready = active?.state !== 'downloading' && (await manager.installed(id) || bundledDirectory(id))
      const total = entry.files.reduce((sum, file) => sum + file.size, 0)
      return { id, version: entry.version, license: entry.license, total,
        transferred: ready ? total : active?.transferred ?? 0,
        state: unavailable ? 'unavailable' : ready ? 'ready' : active?.state === 'ready' ? 'missing' : active?.state ?? 'missing',
        message: unavailable ?? (ready ? undefined : active?.message) ?? (candidate ? translateMain('components.runtimeCandidate') : undefined) } satisfies ComponentStatus
    }))
  })
  ipcMain.handle('components:install', async (event, id: unknown) => {
    if (!isSettingsSender(event.sender) || !isComponentId(id)) throw new Error(translateMain('components.text21'))
    return Boolean(await prepareOptionalComponent(id))
  })
  ipcMain.handle('components:cancel', (event, id: unknown) => {
    if (!isSettingsSender(event.sender) || !isComponentId(id)) throw new Error(translateMain('components.text22'))
    getOptionalComponents().cancel(id)
  })
}

// 先仅迁移已验证的 macOS arm64，其他平台保留随包运行时。
configureCapabilityRuntime(prepareOptionalComponent, app.isPackaged && process.platform === 'darwin' && process.arch === 'arm64')
