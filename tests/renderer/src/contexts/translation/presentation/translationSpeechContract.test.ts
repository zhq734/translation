import { readPopupSource } from '../../../../../helpers/popupSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const html = readFileSync('src/renderer/index.html', 'utf8')
const renderer = readPopupSource()
const popupWindow = readFileSync('src/main/contexts/translation/application/popup.ts', 'utf8')
const styles = readFileSync('src/renderer/src/style.css', 'utf8')

/** 校验顶部钉住、模式入口及底栏朗读顺序；无参数、无返回值。@author zhenghq */
test('顶部钉住、模式入口与底栏朗读应使用统一图标并保持可达', () => {
  const manualIndex = html.indexOf('id="manual-mode"')
  const speakIndex = html.indexOf('id="speak"')
  const pinIndex = html.indexOf('id="pin"')

  assert.ok(manualIndex >= 0)
  assert.ok(speakIndex > manualIndex)
  assert.ok(pinIndex >= 0 && pinIndex < manualIndex)
  assert.match(html, /id="manual-mode"[^>]*class="header-action-button mode-action"[^>]*>[\s\S]*?<svg[^>]+class="header-action-icon manual-icon"/u)
  assert.ok(html.indexOf('class="popup-footer"') < speakIndex)
  assert.match(html, /id="speak"[^>]*class="header-action-button"[^>]*>[\s\S]*?<svg[^>]+class="header-action-icon speak-icon"/u)
  assert.doesNotMatch(html, /id="manual-mode"[\s\S]*?>\s*手动\s*<\/button>/u)
})

/**
 * 校验手动翻译与文档翻译使用不同语义的线性图标，避免两个入口视觉混淆。
 * @returns 无返回值。
 * @author zhenghq
 */
test('手动翻译与文档翻译图标应使用不同语义且保持统一图标规范', () => {
  const manual = html.match(/<svg class="header-action-icon manual-icon"[\s\S]*?<\/svg>/u)?.[0]
  const document = html.match(/<svg class="header-action-icon document-translation-icon"[\s\S]*?<\/svg>/u)?.[0]

  assert.ok(manual, '缺少手动翻译图标')
  assert.ok(document, '缺少文档翻译图标')
  assert.notEqual(manual, document)
  assert.match(manual, /<rect[^>]+rx=/u, '手动翻译图标应使用键盘轮廓表达手动输入')
  assert.doesNotMatch(manual, /M14 3H6/u, '手动翻译不应继续复用文档轮廓')
  assert.match(document, /<path[^>]+M6 2\.5h7\.5L18\.5 7\.5v14h-12\.5Z/u, '文档翻译应保留文档轮廓')
  assert.match(document, /<path[^>]+M8\.5 11\.5h7/u, '文档翻译应使用双向箭头表达翻译')
  assert.match(document, /<path[^>]+M15\.5 17H8\.5/u, '文档翻译应使用双向箭头表达翻译')
})

/** 校验朗读按钮沿用共享尺寸及主题状态；无参数、无返回值。@author zhenghq */
test('语音按钮应复用统一图标尺寸和主题样式', () => {
  assert.match(styles, /\.header-action-button\s*\{[^}]*width:\s*var\(--control-height\);[^}]*height:\s*var\(--control-height\);[^}]*border-radius:\s*9px;/su)
  assert.match(styles, /\.header-action-icon\s*\{[^}]*width:\s*18px;[^}]*height:\s*18px;[^}]*stroke:\s*currentColor;/su)
  assert.match(styles, /#speak\[disabled\]/u)
  assert.match(styles, /#speak\[aria-pressed=['"]true['"]\]/u)
})

test('Renderer 应统一处理两种模式的有效译文和朗读状态', () => {
  assert.match(renderer, /systemSpeechController/u)
  assert.match(renderer, /edgeSpeechController/u)
  assert.match(renderer, /manualState\.translation/u)
  assert.match(renderer, /manualState\.stale/u)
  assert.match(renderer, /function syncSpeechButton/u)
  assert.match(renderer, /function stopSpeech/u)
  assert.match(renderer, /speakBtn\.disabled/u)
  assert.match(renderer, /voiceschanged/u)
  assert.match(renderer, /window\.api\.hide\(\)/u)
})

test('Renderer 应按设置选择 Edge 或系统语音，并在 Edge 失败时回退', () => {
  assert.match(renderer, /speechProvider/u)
  assert.match(renderer, /synthesizeEdgeSpeech/u)
  assert.match(renderer, /t\('popup\.edgeSpeechUnavailableWithError'/u)
  assert.match(renderer, /speechSynthesis/u)
})

test('Renderer CSP 应允许 Edge 返回的 blob 音频播放', () => {
  assert.match(html, /media-src ['"]self['"] blob:/u)
})

test('翻译弹窗应允许网络合成完成后自动播放 Edge 音频', () => {
  assert.match(popupWindow, /autoplayPolicy:\s*['"]no-user-gesture-required['"]/u)
  assert.match(popupWindow, /setAudioMuted\(false\)/u)
  assert.match(renderer, /document\.createElement\(['"]audio['"]\)/u)
  assert.match(renderer, /audio\.preload\s*=\s*['"]auto['"]/u)
  assert.match(renderer, /document\.body\.append\(audio\)/u)
})

test('Edge 朗读应向用户展示请求、音频返回和播放阶段', () => {
  assert.match(renderer, /t\('popup\.edgeSpeechRequesting'\)/u)
  assert.match(renderer, /t\('popup\.edgeAudioReceived'/u)
  assert.match(renderer, /t\('popup\.edgeSpeechPlaying'\)/u)
  assert.match(renderer, /result\.error/u)
  assert.match(renderer, /function flashStatus\(message: string, durationMs = 1400\): void/u)
  assert.match(renderer, /t\('popup\.edgeSpeechRequesting'\), 20_000/u)
  assert.match(renderer, /t\('popup\.edgeAudioReceived', \{ bytes: byteLength \}\), 5000\)/u)
  assert.match(renderer, /t\('popup\.edgeSpeechPlaying'\), 5000/u)
})
