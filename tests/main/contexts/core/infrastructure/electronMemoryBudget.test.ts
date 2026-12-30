import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { createElectronMemoryBudget } from '../../../../../src/main/contexts/core/infrastructure/electronMemoryBudget.ts'
import { readSelectionSource } from '../../../../helpers/selectionSource.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'

/**
 * 校验开发模式限制构建工具的旧生代堆，不改应用进程的启动参数。
 * @returns 无返回值。
 * @author zhenghq
 */
test('开发启动单独约束 electron-vite 的 Node 旧生代堆', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.match(scripts.dev, /node --max-old-space-size=256 \.\/node_modules\/electron-vite\/bin\/electron-vite\.js dev$/u)
  assert.doesNotMatch(scripts.build, /max-old-space-size/u)
})

test('短暂截图峰值不触发回收，连续超预算才回收并检查是否回落', () => {
  const budget = createElectronMemoryBudget(600)
  const high = [{ memory: { workingSetSize: 420 * 1024 } }, { memory: { workingSetSize: 200 * 1024 } }]
  const low = [{ memory: { workingSetSize: 400 * 1024 } }]
  assert.deepEqual(budget.sample(high), { mib: 620, reclaim: false, warn: false })
  assert.equal(budget.sample(low).reclaim, false)
  assert.equal(budget.sample(high).reclaim, false)
  assert.equal(budget.sample(high).reclaim, true)
  for (let index = 0; index < 3; index += 1) assert.equal(budget.sample(high).warn, false)
  assert.equal(budget.sample(high).warn, true)
  assert.equal(budget.sample(high).warn, false)
  budget.sample(low)
  budget.sample(high)
  assert.equal(budget.sample(high).reclaim, true)
})

/**
 * 读取单个顶层函数源码，检查实际资源释放入口。
 * @param source 文件源码。
 * @param name 待检查函数名。
 * @returns 函数源码。
 * @author zhenghq
 */
function body(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`)
  assert.ok(start >= 0, name)
  return source.slice(start, source.indexOf('\n}', start))
}

test('截图结束释放画布，未标注不分配图层，采样不复制整个选区', () => {
  const renderer = readSelectionSource()
  assert.match(body(renderer, 'resetAnnotationSession'), /releaseAnnotationCanvas\(ocrAnnotationCanvas\)/u)
  assert.match(body(renderer, 'resetAnnotationSession'), /releaseAnnotationCanvas\(ocrAnnotationPreview\)/u)
  assert.match(body(renderer, 'redrawAnnotations'), /visibleAnnotations\.length/u)
  assert.match(body(renderer, 'syncAnnotationCanvas'), /if \(canvas\.width !== width\)/u)
  assert.match(body(renderer, 'createSnapshotSampler'), /SNAPSHOT_SAMPLER_MAX_SIDE/u)
  assert.doesNotMatch(body(renderer, 'renderSelectionRect'), /createSnapshotSampler\(/u)
  assert.match(body(renderer, 'buildAnnotatedExportPayload'), /\.toBlob\(/u)
  assert.doesNotMatch(body(renderer, 'buildAnnotatedExportPayload'), /toDataURL|atob/u)
})

test('两种启动模式共用实际内存监测，压力回收不销毁活跃截图', () => {
  const main = readMainSource()
  assert.match(body(main, 'onReady'), /monitorElectronMemory\(\(\) => app\.getAppMetrics\(\), releaseIdleOcrSelectionWindow\)/u)
  assert.match(body(main, 'canReleaseOcrSelectionWindow'), /latestOcrSnapshot === null/u)
  assert.match(body(main, 'canReleaseOcrSelectionWindow'), /ocrInteractionToken === null/u)
  assert.match(body(main, 'openOcrSelection'), /if \(ocrPreviewCaptureInFlight\) return/u)
  assert.match(body(main, 'openOcrSelection'), /autoTranslate \? \{\} : previewPayload/u)
  assert.doesNotMatch(body(main, 'captureOcrPreviewSnapshot'), /base64/u)
})
