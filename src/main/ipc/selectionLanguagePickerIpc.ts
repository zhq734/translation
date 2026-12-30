import { ipcMain } from 'electron'
import { LANGUAGES } from '../../shared/contexts/core/domain/langs'
import type { Settings } from '../../shared/types'

/** 注册三击空格翻译浮层的语言和模型菜单 IPC。 */
export function registerSelectionLanguagePickerIpc(dependencies: {
  isSender(sender: Electron.WebContents): boolean
  changeTarget(targetLang: string): void
  changeProvider(provider: string): void
  suppressActivationGap(): void
  suspendSettingsWindow(): void
  openMenu(onSelect: (value: string) => void, settings?: Settings): void
  getSettings(): Settings
}): void {
  ipcMain.on('selection:language-picker:change', (event, value: unknown) => {
    if (!dependencies.isSender(event.sender) || typeof value !== 'string') return
    const targetLang = value.toLowerCase() === 'auto' ? 'auto' : value.toUpperCase()
    if (targetLang !== 'auto' && !LANGUAGES.some((language) => language.code === targetLang)) return
    dependencies.changeTarget(targetLang)
  })
  ipcMain.on('selection:language-picker:open', (event, kind: unknown) => {
    if (!dependencies.isSender(event.sender) || (kind !== undefined && kind !== 'model')) return
    dependencies.suppressActivationGap()
    dependencies.suspendSettingsWindow()
    dependencies.openMenu(
      (value) => { if (kind === 'model') dependencies.changeProvider(value); else dependencies.changeTarget(value) },
      kind === 'model' ? dependencies.getSettings() : undefined
    )
  })
}
