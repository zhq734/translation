/**
 * 三击空格目标语言与模型选择器。
 * @author zhenghq
 */
import { LANGUAGES, langLabel } from '../../../../../shared/contexts/core/domain/langs'
import { translateButton, tripleSpaceLanguagePicker, tripleSpaceModel, tripleSpaceModelName, tripleSpaceTargetLanguage, tripleSpaceTranslationStatus } from '../infrastructure/selectionDom'
import { localeRuntime, t } from '../infrastructure/selectionRuntime'

/** 构建外部输入框目标语言下拉框；无参数，无返回值。@author zhenghq */
export function populateTripleSpaceLanguages(): void {
  tripleSpaceTargetLanguage.replaceChildren(new Option(t('popup.autoBilingual'), 'auto'))
  for (const language of LANGUAGES) {
    tripleSpaceTargetLanguage.add(new Option(langLabel(language.code, localeRuntime.locale), language.code))
  }
}

populateTripleSpaceLanguages()

window.api.onSelectionButtonShow(() => {
  tripleSpaceLanguagePicker.hidden = true
  translateButton.hidden = false
})

window.api.onTripleSpaceLanguagePickerShow((targetLang) => {
  tripleSpaceLanguagePicker.hidden = false
  translateButton.hidden = true
  tripleSpaceTargetLanguage.value = targetLang
  tripleSpaceModelName.textContent = t('popup.autoSelect')
  tripleSpaceModel.title = t('popup.autoSelect')
  tripleSpaceTranslationStatus.textContent = ''
  tripleSpaceTranslationStatus.classList.remove('loading')
  tripleSpaceTranslationStatus.title = ''
})

window.api.onTripleSpaceLanguagePickerUpdate((payload) => {
  tripleSpaceTargetLanguage.value = payload.targetLang
  if (payload.providerLabel) {
    tripleSpaceModelName.textContent = payload.providerLabel
    tripleSpaceModel.title = payload.providerLabel
  }
  tripleSpaceTranslationStatus.textContent = payload.loading ? '…' : payload.error ? '!' : ''
  tripleSpaceTranslationStatus.classList.toggle('loading', Boolean(payload.loading))
  tripleSpaceTranslationStatus.title = payload.error || ''
})

// nonactivating panel 内的 HTML select 无法可靠打开；保留同款控件外观，选项交给系统菜单。
tripleSpaceTargetLanguage.addEventListener('pointerdown', (event) => {
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu()
})

tripleSpaceTargetLanguage.addEventListener('keydown', (event) => {
  if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu()
})

tripleSpaceTargetLanguage.addEventListener('change', () => {
  window.api.changeTripleSpaceTargetLanguage(tripleSpaceTargetLanguage.value)
})

// 与语言菜单共用非激活窗口入口，避免原生控件将设置页带到前台。@author zhenghq
tripleSpaceModel.addEventListener('pointerdown', (event) => {
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu('model')
})

tripleSpaceModel.addEventListener('keydown', (event) => {
  if (!['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(event.key)) return
  event.preventDefault()
  window.api.openTripleSpaceLanguageMenu('model')
})
