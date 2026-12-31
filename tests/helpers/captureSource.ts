import { readFileSync } from 'node:fs'

const CAPTURE_SOURCE_PATHS = [
  'src/main/contexts/capture/infrastructure/nativeSelectionReader.ts',
  'src/main/contexts/capture/application/clipboardCopy.ts',
  'src/main/contexts/capture/application/captureByCopy.ts',
  'src/main/contexts/capture/application/captureSelection.ts'
]

/**
 * 聚合取词领域拆分模块源码，保持原 capture.ts 的代码顺序，供源码契约测试统一审计。
 * @returns 使用换行连接的取词实现源码。
 * @author zhenghq
 */
export function readCaptureSourceText(): string {
  return CAPTURE_SOURCE_PATHS.map((path) => readFileSync(path, 'utf8')).join('\n')
}
