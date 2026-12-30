import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readCaptureSourceText } from '../../../../helpers/captureSource.ts'
import { SelectionCaptureCoordinator } from '../../../../../src/shared/contexts/selection/domain/selectionCaptureCoordinator.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'

/** 校验实际划选位置与按钮显示锚点分离，避免跨行拖拽生成的右上角落入其他控件。@returns 无返回值。@author zhenghq */
test('划词应将真实鼠标起点记录到取词上下文而不是读取当前鼠标位置', () => {
  const source = readMainSource()
  assert.match(source, /scheduleSelectionAction\(gesture\.anchor, gesture\.start\)/u)
  const start = source.indexOf('function scheduleSelectionAction(')
  const end = source.indexOf('\nfunction handleSelectionGesture', start)
  assert.match(source.slice(start, end), /selectionPoint: \{ x: selectionPoint\.x, y: selectionPoint\.y \}/u)
})

/** 校验 CLI 与 addon 两条原生读取链路均传递固定划选点。@returns 无返回值。@author zhenghq */
test('所有 macOS 原生读取均应携带划选点且 CLI 支持解析', () => {
  const capture = readCaptureSourceText()
  assert.match(capture, /context\?\.titleFingerprint,\s*context\?\.selectionPoint/u)
  assert.match(capture, /context\.titleFingerprint,\s*context\.selectionPoint/u)
  assert.match(capture, /JSON\.stringify\(selectionPoint\)/u)
  assert.match(capture, /titleFingerprint,\s*selectionPoint/u)
  const addon = readFileSync('helpers/macos-ax-reader/addon.mm', 'utf8')
  assert.match(addon, /"selectionPoint"/u)
  assert.match(addon, /options->hasSelectionPoint = YES/u)
  const helper = readFileSync('helpers/macos-ax-reader/main.m', 'utf8')
  assert.match(helper, /argv\[5\]/u)
})

/** 校验同一 IDE 窗口存在旧终端选区时，只读取本次划选控件，不搜索整窗或采用旧焦点。@returns 无返回值。@author zhenghq */
test('有划选点时必须优先读取命中的控件且禁止退回窗口其他控件的选区', () => {
  const source = readFileSync('helpers/macos-ax-reader/main.m', 'utf8')
  const start = source.indexOf('static NSString *CopySelectedTextFromWindow(')
  const end = source.indexOf('\n}\n', start)
  const body = source.slice(start, end)
  const pointAt = body.indexOf('if (context.hasSelectionPoint)')
  const focusAt = body.indexOf('kAXFocusedUIElementAttribute')
  assert.ok(pointAt >= 0 && pointAt < focusAt, '划选控件读取必须先于旧焦点读取')
  const branch = body.slice(pointAt, focusAt)
  assert.match(branch, /CopySelectedTextAtSelectionPoint/u)
  assert.match(branch, /CFRelease\(window\);\s*return result;/u, '即使点位未命中也不能读取旧终端选区')
  const pointStart = source.indexOf('static NSString *CopySelectedTextAtSelectionPoint(')
  const pointEnd = source.indexOf('\n}\n', pointStart)
  const pointBody = source.slice(pointStart, pointEnd)
  assert.match(pointBody, /AXUIElementCopyElementAtPosition/u)
  assert.match(pointBody, /CFEqual\(.*window/u, '命中元素必须属于已确认的源窗口')
  assert.match(pointBody, /CopySelectedTextFromAncestry\(current, 1\)/u)
  assert.doesNotMatch(pointBody, /CopySelectedTextFromDescendants/u)
})

/** 校验点位读取失败后不得通过系统焦点或当前鼠标位置绕过选区归属检查。@returns 无返回值。@author zhenghq */
test('固定划选点未命中时禁止系统焦点和实时鼠标兜底返回旧选区', () => {
  const source = readFileSync('helpers/macos-ax-reader/main.m', 'utf8')
  const start = source.indexOf('static MacosAxReadResult ReadMacosAxSelection(')
  const body = source.slice(start, source.indexOf('\n}\n', start))
  assert.equal((body.match(/if \(!completed && !options.hasSelectionPoint\) \{/gu) ?? []).length, 2)
})

/** 校验预取、按钮兜底均沿用同一个手势点，不因按钮点击位置改变。@returns 测试完成后的 Promise。@author zhenghq */
test('预取和按钮兜底应保留同一个真实划选点', async () => {
  const point = { x: 300, y: 150 }
  const anchor = { x: 900, y: 150 }
  const seen: unknown[] = []
  const coordinator = new SelectionCaptureCoordinator(
    async () => '不应调用完整管线',
    async (_signal, context) => { seen.push(context?.selectionPoint); return '' },
    async (_signal, context) => { seen.push(context?.selectionPoint); return '编辑区文字' }
  )
  coordinator.setWindowContext({ pid: 123, windowNumber: 7, selectionPoint: point })
  await coordinator.prepare(anchor)
  assert.equal((await coordinator.consumePreparedBounded()).result, null)
  assert.equal((await coordinator.captureFromButton(anchor))?.text, '编辑区文字')
  assert.deepEqual(seen, [point, point])
  assert.notDeepEqual(point, anchor)
})
