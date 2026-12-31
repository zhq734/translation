import { readFileSync } from 'node:fs'

const WEB_READER_SOURCE_PATHS = [
  'src/main/contexts/webReader/application/webReaderManager.ts',
  'src/main/contexts/webReader/application/webReaderManagerCore.ts'
]

/**
 * 聚合网页阅读器管理器子类与基类源码，供源码契约测试统一审计。
 * @returns 使用换行连接的网页阅读器实现源码。
 * @author zhenghq
 */
export function readWebReaderSource(): string {
  return WEB_READER_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8')).join('\n')
}
