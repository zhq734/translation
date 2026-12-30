import { readPopupSource } from '../../../../helpers/popupSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { readWebReaderSource } from '../../../../helpers/webReaderSource.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'

const main = readMainSource()
const ts = createRequire(`${process.cwd()}/package.json`)('typescript')

/**
 * 从指定源码文件提取顶层函数声明源码。
 * @param path 源码文件路径。
 * @param name 函数名。
 * @returns 去掉导出修饰符的函数声明文本。
 * @author zhenghq
 */
function extractFunctionSource(path: string, name: string): string {
  const source = readFileSync(path, 'utf8')
  const ast = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const declaration = ast.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(declaration, `未找到函数 ${name}：${path}`)
  return declaration.getText(ast).replace(/^export\s+/u, '')
}
const popup = readFileSync('src/main/contexts/translation/application/popup.ts', 'utf8')
const popupRenderer = readPopupSource()
const webReader = readWebReaderSource()

test('手动翻译快捷键应复用固定弹窗入口并通知渲染进程聚焦原文输入框', () => {
  assert.match(main, /manualTranslationHotkey[\s\S]{0,80}openManualTranslation\(\)/u)
  assert.match(main, /function openManualTranslation[\s\S]*?setPopupPinned\(true\)[\s\S]*?showManualTranslationPopup\(\)/u)
  assert.match(popup, /function showManualTranslationPopup[\s\S]*?manual-translate:open/u)
  assert.match(popupRenderer, /onManualTranslateOpen\(handleManualOpen\)/u)
  assert.match(popupRenderer, /function handleManualOpen[\s\S]*?manualSourceEl\.focus\(\)/u)
})

test('手动翻译快捷键不应重置已有草稿或译文状态', () => {
  const openStart = main.indexOf('function openManualTranslation')
  const openEnd = main.indexOf('\n}', openStart)
  const openSource = main.slice(openStart, openEnd)
  assert.ok(openStart >= 0)
  assert.ok(openEnd > openStart)
  assert.doesNotMatch(openSource, /clearManualTranslation|manualState\s*=|manualSourceEl\.value\s*=/u)
})

test('网页阅读器快捷键应复用空白打开与已存在窗口聚焦，不读取当前浏览器地址', () => {
  assert.match(main, /webReaderHotkey[\s\S]{0,80}openWebReaderFromShortcut\(\)/u)
  assert.match(main, /function openWebReaderFromShortcut[\s\S]*?focusOrOpenExistingWindow\(\)[\s\S]*?reader\.open\(\)/u)
  const source = extractFunctionSource('src/main/contexts/settings/application/settingsWindow.ts', 'openWebReaderFromShortcut')
  assert.doesNotMatch(source, /lastSelected|selection|clipboard|activeWindow|url\s*=/u)
  assert.match(webReader, /focusExistingWindow\(\): boolean/u)
  assert.match(webReader, /if \(this\.window\.isMinimized\(\)\) this\.window\.restore\(\)/u)
})

test('文档翻译快捷键应聚焦已有工作台，否则打开文档翻译窗口', () => {
  assert.match(main, /documentTranslationHotkey[\s\S]{0,100}openDocumentWorkspaceFromShortcut\(\)/u)
  assert.match(
    main,
    /function openDocumentWorkspaceFromShortcut[\s\S]*?focusOrOpenExistingWindow\(\)[\s\S]*?workspace\.open\(\{ bringToFront: true \}\)/u
  )
})

test('已可见但被遮挡的网页阅读器窗口也应重新获得焦点', () => {
  const webReader = readWebReaderSource()
  const start = webReader.indexOf('focusOrOpenExistingWindow(): boolean {')
  const end = webReader.indexOf('/**\n   * 返回阅读器窗口当前可见的屏幕区域', start)
  const source = webReader.slice(start, end)

  assert.ok(start >= 0)
  assert.ok(end > start)
  // 显式用户入口不复用内部 activate 的“已可见即返回”，会真正重新 show()+focus()。
  assert.doesNotMatch(source, /isVisible\(\).*return true/u)
  assert.match(source, /this\.window\.show\(\)/u)
  assert.match(source, /this\.window\.focus\(\)/u)
})
