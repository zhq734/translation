import { readPreloadSource } from '../../../../helpers/preloadSource.ts'
import { readSharedTypesSource } from '../../../../helpers/sharedTypesSource.ts'
import { readPopupSource } from '../../../../helpers/popupSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readMainSource } from '../../../../helpers/mainSource.ts'
import {
  POPUP_AUTO_SIZE_LIMITS,
  POPUP_COMPACT_HEIGHT_THRESHOLD,
  isCompactPopupHeight,
  isPopupAutoSizeRequest,
  resolveNaturalHeightWithWorkspaceOverflow,
  resolvePopupAutoSize,
  resolvePopupResizeBounds
} from '../../../../../src/shared/contexts/popup/domain/popupAutoSize.ts'

const workArea = { x: 0, y: 0, width: 1920, height: 1080 }

/**
 * 校验内容测量结果会被收敛到允许区间，避免弹窗过大或过小。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗自适应尺寸应取整并收敛到允许区间', () => {
  assert.deepEqual(resolvePopupAutoSize({ width: 9999, height: 9999 }, workArea), {
    width: POPUP_AUTO_SIZE_LIMITS.maxWidth,
    height: POPUP_AUTO_SIZE_LIMITS.maxHeight
  })
  assert.deepEqual(resolvePopupAutoSize({ width: 1, height: 1 }, workArea), {
    width: POPUP_AUTO_SIZE_LIMITS.minWidth,
    height: POPUP_AUTO_SIZE_LIMITS.minHeight
  })
  assert.deepEqual(resolvePopupAutoSize({ width: 560.6, height: 384.2 }, workArea), {
    width: 561,
    height: 384
  })
})

/**
 * 校验小屏幕工作区会压过尺寸上下限，保证窗口始终放得下。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗自适应尺寸不得超出工作区可用区域', () => {
  const small = { x: 100, y: 50, width: 500, height: 400 }
  const size = resolvePopupAutoSize({ width: 900, height: 900 }, small, { edgeGap: 8 })

  assert.equal(size.width, small.width - 16)
  assert.equal(size.height, small.height - 16)
})

/**
 * 校验放大弹窗时保持左上锚点，越界时向内收拢。
 * @returns 无返回值。
 * @author zhenghq
 */
test('放大弹窗应保持锚点并收拢进工作区', () => {
  const kept = resolvePopupResizeBounds(
    { x: 300, y: 200, width: 460, height: 360 },
    { width: 560, height: 520 },
    workArea
  )
  assert.deepEqual(kept, { x: 300, y: 200, width: 560, height: 520 })

  const clamped = resolvePopupResizeBounds(
    { x: 1500, y: 900, width: 460, height: 360 },
    { width: 640, height: 620 },
    workArea
  )
  assert.equal(clamped.x + clamped.width, workArea.width)
  assert.equal(clamped.y + clamped.height, workArea.height)
})

/**
 * 校验非法尺寸负载会被拒绝，避免渲染进程异常值直接作用到窗口。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗尺寸负载应校验数值合法性', () => {
  assert.equal(isPopupAutoSizeRequest({ width: 520, height: 480 }), true)
  assert.equal(isPopupAutoSizeRequest({ width: 0, height: 480 }), false)
  assert.equal(isPopupAutoSizeRequest({ width: 520, height: Number.NaN }), false)
  assert.equal(isPopupAutoSizeRequest({ width: '520', height: 480 }), false)
  assert.equal(isPopupAutoSizeRequest(null), false)
})

/**
 * 校验自适应最小宽度足以容纳单行顶部栏，避免默认弹窗顶部栏换行。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗最小宽度应保证顶部栏单行不换行', () => {
  const styles = readFileSync('src/renderer/src/style.css', 'utf8')
  const popupMain = readFileSync('src/main/contexts/translation/application/popup.ts', 'utf8')

  assert.ok(
    POPUP_AUTO_SIZE_LIMITS.minWidth >= 520,
    '最小宽度需 >= 520，才能容纳标题、三个图标、翻译 API 与关闭按钮'
  )
  assert.match(popupMain, /minWidth:\s*520/u)
  assert.match(styles, /\.header-top\s*\{[^}]*flex-wrap:\s*nowrap/su)
  assert.doesNotMatch(styles, /\.header-top\s*\{[^}]*flex-wrap:\s*wrap/su)
  assert.doesNotMatch(styles, /\.provider-bar\s*\{[^}]*flex:\s*1\s+1\s+100%/su)
})

/**
 * 校验渲染进程在内容变化后测量并上报尺寸，主进程复用共享边界计算。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗自适应尺寸应贯通渲染进程、preload 与主进程', () => {
  const renderer = readPopupSource()
  const preload = readPreloadSource()
  const types = readSharedTypesSource()
  const main = readMainSource()
  const popupMain = readFileSync('src/main/contexts/translation/application/popup.ts', 'utf8')

  assert.match(renderer, /function measureAutoSize/u)
  assert.match(renderer, /const requestAutoResize = createThrottledScheduler/u)
  assert.match(renderer, /createThrottledScheduler\(/u)
  assert.match(renderer, /window\.api\.resizePopup\(/u)
  assert.match(preload, /resizePopup\(size: PopupAutoSizeRequest\)/u)
  assert.match(preload, /ipcRenderer\.send\('popup:resize', size\)/u)
  assert.match(types, /resizePopup\(size: PopupAutoSizeRequest\): void/u)
  assert.match(main, /ipcMain\.on\('popup:resize'/u)
  assert.match(main, /isPopupAutoSizeRequest/u)
  assert.match(popupMain, /export function resizePopup\(/u)
  assert.match(popupMain, /resolvePopupResizeBounds\(/u)
})

/**
 * 校验右下角可见可访问的缩放角标与独立手动尺寸消息，并禁止自动消息覆盖人工尺寸。
 * @returns 无返回值。
 * @author zhenghq
 */
test('翻译弹窗右下角拖拽后仅人工可改变尺寸', () => {
  const html = readFileSync('src/renderer/index.html', 'utf8')
  const css = readFileSync('src/renderer/src/style.css', 'utf8')
  const renderer = readPopupSource()
  const preload = readPreloadSource()
  const ipc = readFileSync('src/main/ipc/popupIpc.ts', 'utf8')
  const main = readFileSync('src/main/contexts/translation/application/popup.ts', 'utf8')

  assert.match(html, /id="popup-resize-handle"[^>]*aria-label/u)
  assert.match(css, /#popup-resize-handle\s*\{[^}]*position:\s*absolute;[^}]*right:\s*\d+px;[^}]*bottom:\s*\d+px;/su)
  assert.match(css, /cursor:\s*nwse-resize/u)
  assert.match(renderer, /setPointerCapture\(event\.pointerId\)/u)
  assert.match(renderer, /event\.screenX/u)
  assert.match(renderer, /window\.api\.resizePopupManually\(/u)
  assert.match(preload, /ipcRenderer\.send\('popup:resize-manual', size\)/u)
  assert.match(ipc, /ipcMain\.on\('popup:resize-manual'/u)
  assert.match(ipc, /dependencies\.isPopupWebContents\(event\.sender\)/u)
  assert.match(main, /if \(source === 'auto' && manuallySized\) return/u)
  assert.match(main, /webContents\.send\('popup:size-locked'\)/u)
  assert.match(renderer, /window\.api\.onPopupSizeLocked\(/u)
  assert.match(renderer, /if \(manuallySized\) \{\s*positionPronunciationCard\(\)\s*return/u)
})

/**
 * 校验流式返回过程中弹窗会周期性重新测量尺寸，而不是等全部返回结束才变化。
 * @returns 无返回值。
 * @author zhenghq
 */
test('流式返回期间弹窗应周期性随内容增长自适应放大', () => {
  const renderer = readPopupSource()
  const scheduler = readFileSync('src/shared/contexts/core/domain/throttledScheduler.ts', 'utf8')

  // 测量宽度必须纳入流式展示中的可见译文前缀，否则宽度只会在最终结果落库后变化。
  assert.match(renderer, /selectionRevealText/u)
  assert.match(renderer, /manualRevealText/u)
  assert.match(renderer, /selectionReveal\.visibleLength/u)
  assert.match(renderer, /manualReveal\.visibleLength/u)

  // 调度必须是节流而非去抖：连续请求不能重置计时器。
  assert.match(scheduler, /export function createThrottledScheduler/u)
  assert.doesNotMatch(renderer, /function requestAutoResize\(\): void \{\s*if \(autoResizeTimer\) clearTimeout/u)
})

/**
 * 校验自然高度会叠加工作区溢出补偿，避免窗口小于最小布局需求出现双层滚动条。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗自然高度应叠加工作区滚动溢出补偿', () => {
  assert.equal(resolveNaturalHeightWithWorkspaceOverflow(441, 25), 466)
  assert.equal(resolveNaturalHeightWithWorkspaceOverflow(441, 0), 441)
  assert.equal(resolveNaturalHeightWithWorkspaceOverflow(441, -3), 441)
  assert.equal(resolveNaturalHeightWithWorkspaceOverflow(Number.NaN, 0), 0)
  assert.equal(resolveNaturalHeightWithWorkspaceOverflow(Number.POSITIVE_INFINITY, 0), 0)
})

/**
 * 校验渲染进程在落地高度下补偿可见工作区溢出，长文粘贴后不叠出第二条滚动条。
 * @returns 无返回值。
 * @author zhenghq
 */
test('手动翻译粘贴长文：测量需按落地高度补偿工作区溢出', () => {
  const renderer = readPopupSource()

  assert.match(renderer, /measureWorkspaceOverflowAt\(/u)
  assert.match(renderer, /resolveNaturalHeightWithWorkspaceOverflow\(/u)
  // 仅手动翻译与翻译历史是可滚动工作区，划词视图 overflow hidden 无需补偿。
  assert.match(renderer, /\.manual-view:not\(\[hidden\]\), \.history-view:not\(\[hidden\]\)/u)
})

/**
 * 校验紧凑高度阈值判断与原 max-height: 400px 媒体查询语义一致。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗紧凑高度阈值应与原媒体查询语义一致', () => {
  assert.equal(POPUP_COMPACT_HEIGHT_THRESHOLD, 400)
  assert.equal(isCompactPopupHeight(400), true)
  assert.equal(isCompactPopupHeight(320), true)
  assert.equal(isCompactPopupHeight(400.5), false)
  assert.equal(isCompactPopupHeight(Number.NaN), false)
})

/**
 * 校验紧凑布局由渲染进程类名驱动，测量始终按普通布局进行并按最终高度同步类名。
 * 否则矮窗下按紧凑布局测得的高度越过阈值后，紧凑样式失效会导致首次打开再次溢出。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗紧凑布局应改由类名驱动且测量不感知紧凑态', () => {
  const css = readFileSync('src/renderer/src/style.css', 'utf8')
  const renderer = readPopupSource()

  assert.doesNotMatch(css, /@media \(max-height: 400px\)/u)
  assert.match(css, /#popup\.compact-height #manual-hint\s*\{/u)
  assert.match(css, /#popup\.compact-height \.header\s*\{/u)
  assert.match(css, /#popup\.compact-height \.history-view\s*\{/u)

  // 测量期间必须先移除紧凑类，按普通布局测量，结束后按最终窗口高度同步类名。
  assert.match(renderer, /classList\.remove\('compact-height'\)/u)
  assert.match(renderer, /function syncCompactHeightClass\(/u)
  assert.match(renderer, /syncCompactHeightClass\(window\.innerHeight\)/u)
})
