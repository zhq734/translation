import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readMainSource } from './helpers/mainSource.ts'
import {
  findOpeningTagById,
  readAttributeI18nKey,
  readTextI18nKey,
  tForTest
} from './helpers/i18n.ts'

const html = readFileSync('src/renderer/index.html', 'utf8')
const renderer = readFileSync('src/renderer/src/popup.ts', 'utf8')
const styles = readFileSync('src/renderer/src/style.css', 'utf8')
const preload = readFileSync('src/preload/index.ts', 'utf8')
const main = readMainSource()
const popup = readFileSync('src/main/popup.ts', 'utf8')
const types = readFileSync('src/shared/types.ts', 'utf8')

/** 验证手动翻译保留输入相关控件，并共享唯一的译文复制控件；无参数、无返回值。@author zhenghq */
test('悬浮窗应包含手动翻译入口、输入区、计数、提交和共享复制控件', () => {
  assert.match(html, /id="manual-mode"[^>]*aria-pressed=/u)
  assert.match(html, /textarea[^>]*id="manual-source"[^>]*maxlength="5000"/u)
  assert.match(html, /id="manual-clear"[^>]*data-tooltip[^>]*aria-label:popup\.clearManualSource/u)
  assert.match(html, /id="manual-count"[^>]*aria-live=/u)
  assert.match(html, /id="manual-submit"/u)
  assert.match(html, /id="manual-result"[^>]*aria-live=/u)
  assert.match(html, /id="manual-result-actions"/u)
  assert.equal(Array.from(html.matchAll(/id="copy"/gu)).length, 1)
})

/** 验证手动提交和共用的译文复制保护；无参数、无返回值。@author zhenghq */
test('Renderer 应支持手动模式快捷提交、显式提交和安全复制', () => {
  // 裸 Enter 直接提交，⌘/Ctrl + Enter 组合键同时保留。
  assert.match(renderer, /function handleManualSourceKeydown\(event: KeyboardEvent\): void/u)
  assert.match(
    renderer,
    /manualSourceEl\.addEventListener\('keydown', handleManualSourceKeydown\)/u
  )
  assert.match(renderer, /event\.key !== 'Enter'[\s\S]{0,200}event\.metaKey \|\| event\.ctrlKey/su)
  assert.match(renderer, /window\.api\.translateManual\(/u)
  assert.match(renderer, /manualState\.translation/u)
  assert.match(renderer, /manualState\.loading/u)
  assert.match(
    renderer,
    /function getCurrentTranslation\(\): string \{\s*if \(historyOpen\) return ''\s*if \(mode === 'manual'\) \{\s*if \(\s*!manualState\.translation\s*\|\| manualState\.loading\s*\|\| Boolean\(manualState\.error\)\s*\|\| manualState\.stale\s*\) return ''/u
  )
  assert.match(renderer, /async function copyTranslation\(\): Promise<void> \{\s*const translation = getCurrentTranslation\(\)\s*if \(!translation\) return\s*try \{\s*await window\.api\.copy\(translation\)/u)
})

test('手动输入框右键应读取剪贴板、替换选区并自动发起翻译', () => {
  assert.match(
    renderer,
    /manualSourceEl\.addEventListener\('contextmenu', handleManualSourceContextMenu\)/u
  )
  assert.match(
    renderer,
    /function handleManualSourceContextMenu\(event: MouseEvent\): Promise<void>/u
  )
  assert.match(renderer, /event\.preventDefault\(\)/u)
  assert.match(
    renderer,
    /function handleManualSourceContextMenu[\s\S]*?const selectionStart = manualSourceEl\.selectionStart[\s\S]*?await window\.api\.readClipboardText\(\)/u
  )
  assert.match(renderer, /window\.api\.readClipboardText\(\)/u)
  assert.match(renderer, /insertManualClipboardText\(/u)
  assert.match(renderer, /manualState = updateManualDraft\(manualState, insertion\.value\)/u)
  assert.match(renderer, /manualSourceEl\.setSelectionRange\(insertion\.cursor, insertion\.cursor\)/u)
  assert.match(renderer, /void submitManualTranslation\(\)/u)

  assert.match(main, /ipcMain\.handle\('clipboard:read-text', \(\) => clipboard\.readText\(\)\)/u)
  assert.match(preload, /readClipboardText\(\)[\s\S]*?ipcRenderer\.invoke\('clipboard:read-text'\)/u)
  assert.match(types, /readClipboardText\(\): Promise<string>/u)
})

test('划词结果在手动模式下只更新划词会话且不得覆盖手动状态提示', () => {
  assert.match(renderer, /const visible = mode === 'selection'/u)
  assert.match(renderer, /if \(visible\) statusEl\.textContent = selectionStatus/u)
  assert.match(renderer, /copyBtn\.hidden = !visible \|\| !lastTranslation/u)
})

test('手动结果在划词模式下只更新手动会话且不得覆盖划词状态提示', () => {
  assert.match(renderer, /const manualVisible = mode === 'manual'/u)
  assert.match(renderer, /if \(manualVisible\) statusEl\.textContent = t\('popup\.translationFailed'\)/u)
  assert.match(renderer, /if \(manualVisible\) renderTranslationProviderResult\(payload\.provider\)/u)
})

test('手动请求期间修改原文或设置后，成功结果仍应保持过期标记', () => {
  assert.match(
    renderer,
    /stale:\s*manualState\.stale\s*\|\|\s*manualState\.draft !== manualState\.submittedText/u
  )
})

test('preload 和主进程应使用独立手动翻译 IPC 与来源标识', () => {
  assert.match(preload, /manual-translate:open/u)
  assert.match(preload, /manual-translate:submit/u)
  assert.match(main, /ipcMain\.handle\('manual-translate:submit'/u)
  assert.match(main, /origin:\s*'manual'/u)
  assert.match(main, /origin:\s*TranslationOrigin\s*=\s*'selection'/u)
  assert.match(main, /if \(origin === 'selection'\) \{\s*lastSelectedText = text/su)
  assert.match(main, /validateManualTranslationText\(text,\s*mainI18n\?\.translator\)/u)
})

test('托盘入口和悬浮窗打开流程应自动固定并通知 Renderer', () => {
  assert.match(main, /label:\s*t\.t\('menu\.manualTranslation'\)/u)
  assert.match(main, /function openManualTranslation/u)
  const start = main.indexOf('function openManualTranslation')
  const source = main.slice(start, main.indexOf('\n}', start) + 2)
  assert.match(source, /setPopupPinned\(true\)/u)
  assert.match(source, /showManualTranslationPopup\(/u)
  assert.match(popup, /manual-translate:open/u)
  assert.match(popup, /win\.focus\(\)/u)
})

test('手动界面样式应使用自适应布局和主题变量', () => {
  assert.match(styles, /\.manual-view\s*\{[^}]*flex:\s*1;[^}]*min-height:\s*0;/su)
  assert.match(styles, /#manual-source\s*\{[^}]*background:\s*var\(--/su)
  assert.doesNotMatch(styles, /\.manual-[^{]*\{[^}]*(?:#[0-9a-fA-F]{3,8}|rgb\()/su)
})

test('OCR 翻译结果应在弹窗展示 OCR 内容、引擎来源并复用复制和朗读能力', () => {
  assert.match(html, /id="ocr-source"[^>]*hidden/u)
  assert.doesNotMatch(html, /id="ocr-source-tabs"/u)
  assert.doesNotMatch(html, /id="ocr-source-tab-/u)
  const ocrSourceLabelTag = findOpeningTagById(html, 'ocr-source-label')
  assert.ok(ocrSourceLabelTag)
  assert.equal(readTextI18nKey(ocrSourceLabelTag), 'popup.ocrContent')
  assert.match(html, new RegExp(`id="ocr-source-label"[^>]*>${tForTest('en-US', 'popup.ocrContent')}<`, 'u'))
  assert.match(html, /id="ocr-source-text"[^>]*aria-live=/u)
  const ocrEngineBadgeTag = findOpeningTagById(html, 'ocr-engine-badge')
  assert.ok(ocrEngineBadgeTag)
  assert.equal(readAttributeI18nKey(ocrEngineBadgeTag, 'aria-label'), 'popup.ocrEngine')
  assert.match(html, new RegExp(`id="ocr-engine-badge"[^>]*aria-label="${tForTest('en-US', 'popup.ocrEngine')}"`, 'u'))
  const ocrCopyTag = findOpeningTagById(html, 'ocr-copy')
  assert.ok(ocrCopyTag)
  assert.equal(readTextI18nKey(ocrCopyTag), 'popup.copyOcrContent')
  assert.equal(readAttributeI18nKey(ocrCopyTag, 'aria-label'), 'popup.copyOcrContent')
  assert.match(html, new RegExp(`id="ocr-copy"[^>]*>${tForTest('en-US', 'popup.copyOcrContent')}<`, 'u'))
  assert.match(renderer, /function renderOcrSource\(payload: TranslatePayload\): void/u)
  assert.match(renderer, /payload\.ocrRawText \?\? payload\.ocrText/u)
  assert.match(renderer, /const ocrText = getOcrRawText\(payload\)/u)
  assert.match(renderer, /ocrSourceTextEl\.textContent = ocrText/u)
  assert.doesNotMatch(renderer, /renderOcrSourceTabs/u)
  assert.match(renderer, /ocrEngineBadgeEl\.textContent = ocrEngineLabel\(payload\.ocrEngine\)/u)
  assert.match(renderer, /const text = ocrSourceTextEl\.textContent \?\? ''\s*if \(!text\) return\s*try \{\s*await window\.api\.copy\(text\)/u)
  assert.match(renderer, /syncSpeechButton\(\)/u)
  assert.match(html, /translation-section-source[\s\S]*id="ocr-source"[\s\S]*translation-section-target/u)
  assert.doesNotMatch(styles, /\.ocr-source\s*\{[^}]*border-top:/su)
  assert.match(styles, /\.ocr-source\s*\{[^}]*min-height:\s*0;/su)
  assert.match(styles, /\.ocr-source\[hidden\]\s*\{[^}]*display:\s*none/u)
  assert.match(styles, /\.ocr-source-text\s*\{[^}]*max-height:[^;]+;[^}]*overflow-y:\s*auto;/su)
  assert.doesNotMatch(styles, /\.ocr-source-tabs/u)
})

test('关闭、取消固定和模式切换应沿用明确的固定状态语义', () => {
  assert.match(popup, /export function hidePopup\([\s\S]*?pinned = false/u)
  assert.match(renderer, /function leaveManualMode\(\)[\s\S]*?mode = 'selection'/u)
  const leaveStart = renderer.indexOf('function leaveManualMode')
  const leaveSource = renderer.slice(leaveStart, renderer.indexOf('\n}', leaveStart) + 2)
  assert.doesNotMatch(leaveSource, /setPinned/u)
  assert.match(renderer, /window\.api\.setPinned\(pinned\)/u)
})
