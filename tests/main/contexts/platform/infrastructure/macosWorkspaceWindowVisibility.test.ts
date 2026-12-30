import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { readWebReaderSource } from '../../../../helpers/webReaderSource.ts'
import { ALL_WORKSPACES_VISIBILITY_OPTIONS } from '../../../../../src/main/contexts/platform/infrastructure/windowWorkspaceVisibility.ts'

/**
 * 列出主进程源码文件，用于扫描所有跨工作区窗口的创建点。
 * @returns 主进程源码文件的相对路径列表。
 * @author zhenghq
 */
function listMainSourceFiles(): string[] {
  const files: string[] = []
  for (const entry of readdirSync('src/main', { withFileTypes: true })) {
    if (entry.isDirectory() && entry.name !== 'node_modules') {
      for (const file of listMainSourceFilesIn(join('src/main', entry.name))) files.push(file)
    } else if (entry.name.endsWith('.ts')) {
      files.push(join('src/main', entry.name))
    }
  }
  return files
}

/**
 * 递归列出主进程子目录中的源码文件。
 * @param directory 待扫描目录。
 * @returns 子目录源码文件的相对路径列表。
 * @author zhenghq
 */
function listMainSourceFilesIn(directory: string): string[] {
  const files: string[] = []
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) files.push(...listMainSourceFilesIn(path))
    else if (entry.name.endsWith('.ts')) files.push(path)
  }
  return files
}

/**
 * 统计源码中指定片段的出现次数。
 * @param source 源码内容。
 * @param fragment 待统计的片段。
 * @returns 片段出现次数。
 * @author zhenghq
 */
function countOccurrences(source: string, fragment: string): number {
  return source.split(fragment).length - 1
}

/**
 * 校验跨工作区窗口选项必须跳过进程类型转换。
 * Electron 默认的 UIElementApplication/ForegroundApplication 转换会隐藏窗口与 Dock 图标，
 * 导致设置窗口打开期间创建「译」按钮、弹窗、OCR 覆盖窗口或截图提示窗口时，
 * 设置窗口与 Dock 图标一起消失。
 * @returns 无返回值。
 * @author zhenghq
 */
test('macOS 跨工作区窗口必须跳过会隐藏窗口与 Dock 图标的进程类型转换', () => {
  assert.deepEqual(ALL_WORKSPACES_VISIBILITY_OPTIONS, {
    visibleOnFullScreen: true,
    skipTransformProcessType: true
  })

  const optionSource = readFileSync('src/main/contexts/platform/infrastructure/windowWorkspaceVisibility.ts', 'utf8')
  assert.doesNotMatch(optionSource, /from 'electron'/u)
  assert.match(optionSource, /skipTransformProcessType:\s*true/u)
})

/**
 * 校验所有调用点复用统一选项，不再出现内联的默认选项写法。
 * @returns 无返回值。
 * @author zhenghq
 */
test('所有 setVisibleOnAllWorkspaces 调用都应复用统一选项', () => {
  // 设置页和阅读器为普通窗口，七个跨桌面浮层调用点包含独立 OCR 结果窗。@author zhenghq
  const expectedCallSites = 7
  let callSites = 0

  for (const file of listMainSourceFiles()) {
    const source = readFileSync(file, 'utf8')
    const calls = countOccurrences(source, 'setVisibleOnAllWorkspaces(')
    if (calls === 0) continue

    callSites += calls
    const knownOptionCalls =
      countOccurrences(source, 'setVisibleOnAllWorkspaces(true, ALL_WORKSPACES_VISIBILITY_OPTIONS)') +
      countOccurrences(source, 'setVisibleOnAllWorkspaces(false, ALL_WORKSPACES_VISIBILITY_OPTIONS)')
    assert.equal(
      knownOptionCalls,
      calls,
      `${file} 的每个 setVisibleOnAllWorkspaces 调用都应传入统一的可见性选项常量`
    )
    assert.match(
      source,
      /from '(?:\.\/|(?:\.\.\/)+)(?:platform\/infrastructure\/)?windowWorkspaceVisibility'/u,
      `${file} 应显式导入统一选项`
    )
    assert.doesNotMatch(
      source,
      /setVisibleOnAllWorkspaces\(true,\s*\{\s*visibleOnFullScreen/u,
      `${file} 不得再内联默认选项，否则会隐藏窗口与 Dock 图标`
    )
  }

  assert.equal(callSites, expectedCallSites, '跨工作区窗口调用点数量发生变化，请同步校验新窗口')
})

/**
 * 校验设置窗口打开期间可能被创建的窗口都使用统一选项。
 * @returns 无返回值。
 * @author zhenghq
 */
test('跨桌面浮窗和独立 OCR 结果窗都应跳过进程类型转换', () => {
  const expectations: Array<{ file: string; anchor: string }> = [
    { file: 'src/main/contexts/selection/application/selectionButton.ts', anchor: "'pop-up-menu'" },
    { file: 'src/main/contexts/translation/application/popup.ts', anchor: "'floating'" },
    { file: 'src/main/contexts/ocr/application/ocrSelectionWindow.ts', anchor: 'ocrSelectionWin.setAlwaysOnTop' },
    { file: 'src/main/contexts/ocr/application/ocrSelectionWindow.ts', anchor: 'screenshotToastWin.setAlwaysOnTop' },
    { file: 'src/main/contexts/capture/application/screenshotPinWindow.ts', anchor: "win.setAlwaysOnTop(true, 'floating')" },
    { file: 'src/main/contexts/ocr/application/ocrResultWindow.ts', anchor: "win.setAlwaysOnTop(alwaysOnTop, 'screen-saver', topOffset)" },
    { file: 'src/main/contexts/subtitle/application/subtitleWindow.ts', anchor: "created.setAlwaysOnTop(true, 'floating')" }
  ]

  for (const { file, anchor } of expectations) {
    const source = readFileSync(file, 'utf8')
    const anchorIndex = source.indexOf(anchor)
    assert.ok(anchorIndex >= 0, `${file} 应包含 ${anchor}`)
    const callIndex = source.indexOf('setVisibleOnAllWorkspaces(true, ALL_WORKSPACES_VISIBILITY_OPTIONS)', anchorIndex)
    assert.ok(callIndex > anchorIndex, `${file} 的 ${anchor} 之后应紧跟使用统一选项的跨工作区设置`)
  }
})

/**
 * 校验网页阅读器保持普通窗口，不再依赖无效的跨工作区归一化。
 * @returns 无返回值。
 * @author zhenghq
 */
test('网页阅读器必须保持普通窗口并留在当前桌面', () => {
  const source = readWebReaderSource()
  assert.doesNotMatch(
    source,
    /process\.platform\s*===\s*'darwin'\s*\?\s*\{\s*type:\s*'panel'\s*\}/u,
    '阅读器不得使用会强制 CanJoinAllSpaces 的 panel 类型'
  )
  assert.doesNotMatch(source, /setAlwaysOnTop\(false\)|setVisibleOnAllWorkspaces\(/u,
    '普通阅读器窗口不得再依赖无效的 panel 副作用归一化')
})
