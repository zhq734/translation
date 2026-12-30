/**
 * 设置页术语表状态渲染职责实现，由设置页入口与共享运行时状态驱动。
 * @author zhenghq
 */
import type { DocumentGlossary } from '../../../../../shared/contexts/document/domain/documentTranslation'
import { documentGlossaryStatus } from '../infrastructure/settingsDom'
import { t } from '../infrastructure/settingsRuntime'

/**
 * 更新术语表状态提示，避免把状态写入用户输入。
 * @param glossary 当前术语表。
 * @returns 无返回值。
 * @author zhenghq
 */
function renderDocumentGlossaryStatus(glossary: DocumentGlossary): void {
  documentGlossaryStatus.textContent = t('settings.document.glossaryStatus', {
    count: glossary.entries.length,
    version: glossary.version
  })
}

export { renderDocumentGlossaryStatus }
