import { readFileSync } from 'node:fs'

/** 拆分后的共享类型源码路径，入口在前，其余按领域排序。@author zhenghq */
const SHARED_TYPES_SOURCE_PATHS = [
  'src/shared/types.ts',
  'src/shared/contexts/document/domain/documentFileSelectionTypes.ts',
  'src/shared/contexts/ocr/domain/ocrTypes.ts',
  'src/shared/contexts/platform/domain/apiTypes.ts',
  'src/shared/contexts/popup/domain/popupTypes.ts',
  'src/shared/contexts/pronunciation/domain/pronunciationTypes.ts',
  'src/shared/contexts/screenshot/domain/screenshotTypes.ts',
  'src/shared/contexts/settings/domain/settingsTypes.ts',
  'src/shared/contexts/subtitle/domain/subtitleTypes.ts',
  'src/shared/contexts/translation/domain/translationTypes.ts',
  'src/shared/contexts/update/domain/updateTypes.ts',
  'src/shared/contexts/webReader/domain/webReaderTypes.ts'
]

/**
 * 列出共享类型聚合读取的源码路径。
 * @returns 共享类型入口与各领域拆分文件路径列表。
 * @author zhenghq
 */
export function listSharedTypesSourcePaths(): string[] {
  return [...SHARED_TYPES_SOURCE_PATHS]
}

/**
 * 聚合读取共享类型入口及拆分后的领域类型源码文本。
 * @returns 拼接后的共享类型源码。
 * @author zhenghq
 */
export function readSharedTypesSource(): string {
  return SHARED_TYPES_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8')).join('\n')
}
