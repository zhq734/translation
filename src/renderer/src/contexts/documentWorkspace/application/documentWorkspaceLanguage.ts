/**
 * 文档工作台 language 职责实现，由页面入口与共享运行时状态驱动。
 * @author zhenghq
 */
import { DOCUMENT_MAX_FILE_BYTES } from '../../../../../shared/contexts/document/domain/documentFormat'
import type { DocumentWarning } from '../../../../../shared/contexts/document/domain/documentTypes'
import {
  LANGUAGES,
  langLabel
} from '../../../../../shared/contexts/core/domain/langs'
import type {
  DocumentWorkspaceSnapshot,
  Settings
} from '../../../../../shared/types'
import {
  actualLanguage,
  partialStatus,
  sourceLanguageSelect,
  targetLanguageSelect,
  workbench
} from '../infrastructure/documentElements'
import { formatFileSize } from '../domain/documentFormatting'
import { isReadOnlyDocumentTab } from '../infrastructure/documentSourceAccess'
import type { DocumentWorkspaceTab } from '../domain/documentUiModel'
import { releaseDocumentJob } from './documentWorkspaceTabLifecycle.ts'
import {
  getActiveDocumentTab,
  refreshActiveTabMirror
} from './documentWorkspaceTabs.ts'
import { cancelDocumentJob } from './documentWorkspaceTaskStatus.ts'
import {
  nextGeneration,
  resetDocumentModeSwitchState,
  startDocumentTabTranslation
} from './documentWorkspaceTranslationTask.ts'
import { scheduleDocumentViewerStatePersist } from './documentWorkspaceViewerPersistence.ts'
import { documentState } from '../infrastructure/documentWorkspaceState.ts'

/**
 * 使用当前界面语言翻译词条。
 * @param key 语义化词条 key。
 * @param params 可选插值参数。
 * @returns 当前语言下的词条文本。
 * @author zhenghq
 */
export function t(key: string, params?: Record<string, string | number>): string {
  return documentState.localeRuntime.translator.t(key, params)
}

/**
 * 将解析告警按稳定 code 转为当前界面语言；未知 code 使用解析器兜底说明。
 * @param warning 文档告警。
 * @returns 当前语言下的告警说明。
 * @author zhenghq
 */
export function localizeDocumentWarning(warning: DocumentWarning): string {
  const key = `document.warning.${warning.code}`
  return documentState.localeRuntime.translator.has(key)
    ? t(key)
    : warning.message || t('document.warning.unknown')
}

/**
 * 填充文档翻译顶部栏的源语言和目标语言选项。
 * @param settings 当前应用设置。
 * @param sourceValue 可选源语言回填值；省略时读取设置默认值。
 * @param targetValue 可选目标语言回填值；省略时读取设置默认值。
 * @returns 无返回值。
 * @author zhenghq
 */
export function populateDocumentLanguages(
  settings: Settings,
  sourceValue?: string,
  targetValue?: string
): void {
  const selectedSource = sourceValue?.trim() || sourceLanguageSelect.value || settings.sourceLang || 'auto'
  const selectedTarget = targetValue?.trim() || targetLanguageSelect.value || settings.targetLang || 'auto'
  sourceLanguageSelect.replaceChildren()
  targetLanguageSelect.replaceChildren()
  sourceLanguageSelect.add(new Option(t('popup.autoDetect'), 'auto'))
  targetLanguageSelect.add(new Option(t('popup.autoBilingual'), 'auto'))
  for (const language of LANGUAGES) {
    const label = langLabel(language.code, documentState.localeRuntime.locale)
    sourceLanguageSelect.add(new Option(label, language.code))
    targetLanguageSelect.add(new Option(label, language.code))
  }
  sourceLanguageSelect.value = selectedSource || 'auto'
  if (!sourceLanguageSelect.value) sourceLanguageSelect.value = 'auto'
  targetLanguageSelect.value = selectedTarget || 'auto'
  if (!targetLanguageSelect.value) targetLanguageSelect.value = 'auto'
  documentState.appliedLanguagePair = `${sourceLanguageSelect.value}\u0000${targetLanguageSelect.value}`
}

/**
 * 使用任务快照中的实际语言对更新语言提示；未解析时隐藏提示。
 * @param languagePair 文档级解析后的实际语言对。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderActualLanguage(languagePair?: DocumentWorkspaceSnapshot['languagePair']): void {
  if (!languagePair) {
    actualLanguage.textContent = ''
    actualLanguage.hidden = true
    return
  }
  const direction = `${langLabel(languagePair.sourceLang, documentState.localeRuntime.locale)} → ${langLabel(languagePair.targetLang, documentState.localeRuntime.locale)}`
  actualLanguage.textContent = t('document.actualLanguage', { direction })
  actualLanguage.hidden = false
}

/**
 * 读取设置并初始化文档翻译语言下拉。
 * @returns 初始化完成后的 Promise。
 * @author zhenghq
 */
export async function initializeDocumentLanguages(): Promise<void> {
  try {
    documentState.currentSettings = await window.api.getSettings()
    populateDocumentLanguages(documentState.currentSettings)
  } catch {
    // 设置读取失败时仍提供自动检测与自动中英互译，保证文档翻译可启动。
    documentState.currentSettings = null
    populateDocumentLanguages({ sourceLang: 'auto', targetLang: 'auto' } as Settings)
  }
}

/**
 * 在语言切换后取消旧任务，并使用新语言重新翻译当前文档。
 * 上传态只记录选择；工作台已有任务时立即重译。
 * @returns 无返回值。
 * @author zhenghq
 */
export async function retranslateDocumentAfterLanguageChange(): Promise<void> {
  const tab = getActiveDocumentTab()
  if (!tab?.selection.path || workbench.hidden) return
  scheduleDocumentViewerStatePersist()
  const nextPair = `${sourceLanguageSelect.value}\u0000${targetLanguageSelect.value}`
  if (nextPair === `${tab.sourceLang}\u0000${tab.targetLang}`) return
  const readOnly = isReadOnlyDocumentTab(tab)
  if (readOnly && !prepareDocumentTabForLanguageRetranslation(tab)) {
    // 未重新授权的历史/恢复文档只能继续回放旧译文，必须明确提示而不是静默忽略。
    partialStatus.textContent = t('document.error.unreadable')
    partialStatus.hidden = false
    refreshActiveTabMirror(tab)
    return
  }
  if (tab.startInFlight) {
    tab.pendingLanguageRetranslation = true
    tab.sourceLang = sourceLanguageSelect.value || tab.sourceLang
    tab.targetLang = targetLanguageSelect.value || tab.targetLang
    refreshActiveTabMirror(tab)
    return
  }
  tab.sourceLang = sourceLanguageSelect.value || tab.sourceLang
  tab.targetLang = targetLanguageSelect.value || tab.targetLang
  documentState.appliedLanguagePair = nextPair
  scheduleDocumentViewerStatePersist()
  const revision = ++tab.languageRevision
  const jobId = tab.activeJobId ?? tab.expectedJobId
  const jobGeneration = tab.generation
  await cancelDocumentJob(jobId, jobGeneration)
  if (!documentState.documentTabs.includes(tab) || revision !== tab.languageRevision) return
  if (jobId) await releaseDocumentJob(jobId)
  await startDocumentTabTranslation(tab)
}

/**
 * 将已重新授权的只读历史或恢复文档提升为可执行任务。
 * 旧快照仅用于阅读回放，不能复用其中的任务标识；提升时清除快照与任务身份，
 * 后续由 startDocumentTabTranslation 使用当前文件指纹和语言选择创建新任务。
 * @param tab 用户主动切换语言的历史或恢复文档 Tab。
 * @returns 源文件已授权且 Tab 成功提升时返回 true；否则返回 false。
 * @author zhenghq
 */
export function prepareDocumentTabForLanguageRetranslation(tab: DocumentWorkspaceTab): boolean {
  if (!isReadOnlyDocumentTab(tab) || !tab.sourceAuthorized || !tab.selection.path ||
    !tab.selection.sha256) {
    return false
  }
  tab.sourceKind = 'task'
  tab.snapshot = null
  tab.activeJobId = null
  tab.expectedJobId = null
  tab.generation = nextGeneration()
  tab.status = 'idle'
  tab.pendingLanguageRetranslation = false
  resetDocumentModeSwitchState(tab)
  tab.languageRevision += 1
  return true
}

/**
 * 判断当前文档是否具备从源文件重新执行翻译的条件。
 * 普通任务始终可重跑；恢复态与历史态只有在源文件已重新授权且文件指纹完整时才可提升。
 * @param tab 待检查的文档 Tab。
 * @returns 可执行重新翻译时返回 true。
 * @author zhenghq
 */
export function canRetranslateDocumentTab(
  tab: DocumentWorkspaceTab | null | undefined
): tab is DocumentWorkspaceTab {
  if (!tab || !tab.selection.path) return false
  if (!isReadOnlyDocumentTab(tab)) return true
  return tab.sourceAuthorized && Boolean(tab.selection.sha256)
}

/**
 * 将校验拒绝码转换为可本地化的用户提示。
 * @param code 稳定拒绝分类。
 * @returns 当前语言下的提示文本。
 * @author zhenghq
 */
export function validationMessage(code: string): string {
  const keys: Record<string, string> = {
    'unsupported-format': 'document.error.invalidFile',
    'invalid-header': 'document.error.invalidFile',
    'empty-file': 'document.error.invalidFile',
    'too-large': 'document.error.tooLarge',
    unreadable: 'document.error.unreadable'
  }
  return t(keys[code] ?? 'document.error.invalidFile', {
    maxSize: formatFileSize(DOCUMENT_MAX_FILE_BYTES)
  })
}
