import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** preload 入口源码路径。@author zhenghq */
const PRELOAD_ENTRY_PATH = 'src/preload/index.ts'
/** preload 领域 API 目录。@author zhenghq */
const PRELOAD_CONTEXT_DIR = 'src/preload/contexts'

/**
 * 递归收集指定目录下的 TypeScript 源码文件。
 * @param directory 目录路径。
 * @returns 目录下的源码文件路径列表。
 * @author zhenghq
 */
function collectSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) return collectSourceFiles(path)
    return entry.isFile() && entry.name.endsWith('.ts') ? [path] : []
  })
}

/**
 * 列出 preload 聚合读取的源码路径。
 * @returns preload 入口与各领域拆分文件路径列表。
 * @author zhenghq
 */
export function listPreloadSourcePaths(): string[] {
  return [PRELOAD_ENTRY_PATH, ...collectSourceFiles(PRELOAD_CONTEXT_DIR).sort()]
}

/**
 * 聚合读取 preload 入口及拆分后的领域 API 源码文本。
 * @returns 拼接后的 preload 源码。
 * @author zhenghq
 */
export function readPreloadSource(): string {
  return listPreloadSourcePaths().map((path) => readFileSync(path, 'utf8')).join('\n')
}
