/**
 * 设置页文档翻译入口职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentPlatformCapability } from '../../../../../shared/types'
import { documentTranslationUnsupported, openDocumentTranslation } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'

let documentTranslationCapability: DocumentPlatformCapability | null = null

/**
 * 根据平台能力刷新设置页文档翻译入口的禁用状态。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDocumentTranslationCapability(): void {
  const supported = documentTranslationCapability?.supported ?? false
  openDocumentTranslation.disabled = !supported
  documentTranslationUnsupported.hidden = supported
  if (supported) return
  const reason = documentTranslationCapability?.reason === 'windows-7-unsupported'
    ? t('document.error.windows7Unsupported')
    : t('settings.document.unsupported')
  documentTranslationUnsupported.textContent = reason
  openDocumentTranslation.title = reason
}

/**
 * 打开独立文档翻译工作台。
 * @returns 无返回值。
 * @author zhenghq
 */
function openDocumentTranslationWorkspace(): void {
  if (!documentTranslationCapability?.supported) return
  window.api.openDocumentWorkspace()
}

/**
 * 查询文档翻译平台能力并初始化入口状态。
 * @returns 无返回值。
 * @author zhenghq
 */
async function initializeDocumentTranslationEntry(): Promise<void> {
  try {
    documentTranslationCapability = await window.api.getDocumentPlatformCapability()
  } catch {
    documentTranslationCapability = { supported: false, reason: 'unsupported-platform' }
  }
  renderDocumentTranslationCapability()
}

export { documentTranslationCapability, renderDocumentTranslationCapability, openDocumentTranslationWorkspace, initializeDocumentTranslationEntry }
