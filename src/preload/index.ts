import { contextBridge, ipcRenderer } from 'electron'
import type { Locale } from '../shared/i18n/locale'
import type { Api } from '../shared/types'
import { windowApi } from './contexts/window/windowApi'
import { popupApi } from './contexts/popup/popupApi'
import { pronunciationApi } from './contexts/pronunciation/pronunciationApi'
import { subtitleApi } from './contexts/subtitle/subtitleApi'
import { documentApi } from './contexts/document/documentApi'
import { webReaderApi } from './contexts/webReader/webReaderApi'
import { settingsApi } from './contexts/settings/settingsApi'
import { selectionApi } from './contexts/selection/selectionApi'
import { ocrSelectionApi } from './contexts/ocr/ocrSelectionApi'
import { screenshotPinApi } from './contexts/screenshot/screenshotPinApi'
import { screenshotToastApi } from './contexts/screenshot/screenshotToastApi'
import { translationHistoryApi } from './contexts/translation/translationHistoryApi'
import { edgeSpeechApi } from './contexts/translation/edgeSpeechApi'
import { updateApi } from './contexts/update/updateApi'

/** 同步读取主进程当前已解析的界面语言，供首屏脚本在 DOM 渲染前使用。 */
function getSelectionTranslatorLocale(): Locale {
  try {
    const locale = ipcRenderer.sendSync('i18n:get-current-locale')
    return locale === 'zh-CN' ? 'zh-CN' : 'en-US'
  } catch {
    // 同步通道不可用时保持英文兜底，避免 preload 异常导致整个 API 未暴露。
    return 'en-US'
  }
}

contextBridge.exposeInMainWorld('getSelectionTranslatorLocale', getSelectionTranslatorLocale)

/**
 * 同步读取主进程是否启用 Windows 7 兼容外观。
 * @returns 当前运行时启用 Win7 兼容模式时返回 true。
 * @author zhenghq
 */
function getSelectionTranslatorWin7Compatibility(): boolean {
  try {
    return ipcRenderer.sendSync('app:get-win7-compatibility') === true
  } catch {
    // 同步通道不可用时保持现代系统外观，避免 preload 异常阻断其余 API。
    return false
  }
}

contextBridge.exposeInMainWorld(
  'getSelectionTranslatorWin7Compatibility',
  getSelectionTranslatorWin7Compatibility
)

const api: Api = {
  ...windowApi,
  ...popupApi,
  ...pronunciationApi,
  ...subtitleApi,
  ...documentApi,
  ...webReaderApi,
  ...settingsApi,
  ...selectionApi,
  ...ocrSelectionApi,
  ...screenshotPinApi,
  ...screenshotToastApi,
  ...translationHistoryApi,
  ...edgeSpeechApi,
  ...updateApi,
}

contextBridge.exposeInMainWorld('api', api)
