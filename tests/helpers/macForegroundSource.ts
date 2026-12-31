import { readFileSync } from 'node:fs'

const MAC_FOREGROUND_SOURCE_PATHS = [
  'src/main/contexts/platform/infrastructure/macForegroundSystem.ts',
  'src/main/contexts/platform/infrastructure/macForegroundLifecycle.ts'
]

/**
 * 聚合 macOS 前台交还实现模块源码，供契约测试统一审计。
 * @returns 使用换行连接的前台交还实现源码。
 * @author zhenghq
 */
export function readMacForegroundSource(): string {
  return MAC_FOREGROUND_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8')).join('\n')
}
