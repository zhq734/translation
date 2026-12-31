import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** 设置页入口路径。 */
const SETTINGS_ENTRY_PATH = 'src/renderer/src/settings.ts'
/** 设置页 DDD 上下文源码目录。 */
const SETTINGS_CONTEXT_DIR = 'src/renderer/src/contexts/settings'

/**
 * 递归收集目录下的 TypeScript 源码文件。
 * @param directory 要扫描的目录路径。
 * @returns 源码文件路径列表。
 * @author zhenghq
 */
function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = join(directory, entry.name)
    if (entry.isDirectory()) {
      return collectSourceFiles(fullPath)
    }
    return entry.name.endsWith('.ts') ? [fullPath] : []
  })
}

/**
 * 列出设置页入口及上下文拆分的全部源码路径。
 * @returns 源码路径列表，入口在前，其余按路径排序。
 * @author zhenghq
 */
export function listSettingsSourcePaths(): string[] {
  return [SETTINGS_ENTRY_PATH, ...collectSourceFiles(SETTINGS_CONTEXT_DIR).sort()]
}

/**
 * 聚合读取设置页入口及全部上下文源码，供源码契约断言复用。
 * @returns 拼接后的源码文本。
 * @author zhenghq
 */
export function readSettingsSource(): string {
  return listSettingsSourcePaths()
    .map((path) => readFileSync(path, 'utf8'))
    .join('\n')
}
