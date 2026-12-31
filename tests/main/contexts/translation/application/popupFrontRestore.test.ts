import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { readMacForegroundSource } from '../../../../helpers/macForegroundSource.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'
import { shouldActivatePopupForCaptureFailure } from '../../../../../src/shared/contexts/popup/domain/popupForeground.ts'

const popupSource = readFileSync('src/main/contexts/translation/application/popup.ts', 'utf8')
const mainSource = readMainSource()
const macForegroundSource = readMacForegroundSource()

/**
 * 从源码中截取指定函数的函数体。
 * @param source 源码。
 * @param signature 函数签名起始片段。
 * @returns 从签名到函数结束的源码片段。
 * @author zhenghq
 */
function extractFunction(source: string, signature: string): string {
  const start = source.indexOf(signature)
  assert.ok(start >= 0, `应存在函数 ${signature}`)
  // 顶格闭合花括号才能代表函数结束，避免嵌套块被误判为结束边界。
  const end = source.indexOf('\n}\n', start)
  assert.ok(end > start, `函数 ${signature} 应有结束边界`)
  return source.slice(start, end)
}

/**
 * 去掉源码中的块注释与行注释，避免注释文本干扰行为断言。
 * @param source 源码。
 * @returns 移除注释后的源码。
 * @author zhenghq
 */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//gu, '').replace(/\/\/[^\n]*/gu, '')
}

/**
 * 截取 handleSelectionCaptureResult 中「未取到文字」提示分支的源码。
 * @returns 从失败分支开始到提示弹窗调用结束的源码片段。
 * @author zhenghq
 */
function selectionCaptureFailureSource(): string {
  const start = mainSource.indexOf('if (!result.text) {')
  const end = mainSource.indexOf('if (shouldAutoRepairHiServices)', start)
  assert.ok(start >= 0, 'handleSelectionCaptureResult 应有取词失败分支')
  assert.ok(end > start, '取词失败分支应有结束边界')
  return mainSource.slice(start, end)
}

test('翻译弹窗隐藏必须交还 macOS 前台，且不得整应用隐藏', () => {
  const hideSource = stripComments(extractFunction(
    popupSource, 'export function hidePopup('
  ))

  // 真机日志：结果弹窗激活后若只 win.hide()，本应用仍是 macOS 最前应用，
  // 下一次取词注入的 Command+C 不会落到源应用，剪贴板哨兵不变而超时。
  assert.match(hideSource, /handBackFrontmostThen\(/u, '隐藏前必须复用共享前台交还链路')
  assert.match(hideSource, /win\?\.hide\(\)/u, '隐藏弹窗最终仍必须调用 win.hide()')
  assert.doesNotMatch(hideSource, /yieldFrontmostAppThen/u, '不得再走整应用安全让出')
  assert.doesNotMatch(hideSource, /hidingAfterFrontReturn/u, '不得再维护交还期间的逻辑关闭标记')
  assert.doesNotMatch(hideSource, /beginInternalWindowTeardown|endInternalWindowTeardown/u,
    '不得再维护前台交还收尾抑制期')
})

test('翻译弹窗不得再维护补偿性前台交还状态', () => {
  const code = stripComments(popupSource)

  for (const removed of [
    'hidingAfterFrontReturn',
    'restoringForegroundUntil',
    'resultActivationSettleUntil',
    'resultActivationBlurAbsorbed',
    'captureForegroundRestoreActive',
    'beginInternalWindowTeardown',
    'endInternalWindowTeardown',
    'yieldFrontmostAppThen',
    'rememberFrontmostAppBeforeActivation'
  ]) {
    assert.ok(!code.includes(removed), `popup.ts 不应再包含 ${removed}`)
  }
})

test('弹窗可见性与命中判定必须直接基于窗口状态', () => {
  const visibleSource = stripComments(extractFunction(popupSource, 'export function isPopupVisible(): boolean {'))
  const pointSource = stripComments(extractFunction(popupSource, 'export function isPointInsidePopup('))

  // 旧实现用 hidingAfterFrontReturn 把「交还期间」当作已关闭；panel 直接隐藏后
  // 不需要任何逻辑关闭态，可见性只由 win.isVisible() 决定。
  assert.match(visibleSource, /win\?\.isVisible\(\)/u, '可见状态必须直接读取窗口可见性')
  assert.doesNotMatch(visibleSource, /hidingAfterFrontReturn/u, '不得再引用交还期间标记')
  assert.match(pointSource, /isPopupVisible\(\)/u, '命中判定必须复用统一可见性判断')
})

test('划词弹窗显示前不得再记录应用级交还目标', () => {
  const readingSource = stripComments(
    extractFunction(mainSource, 'function showSelectionReadingPopup(')
  )

  // 公共取词入口只需显示读取弹窗；panel 不激活应用，不存在需要交还的源应用。
  assert.doesNotMatch(readingSource, /rememberFrontmostAppIfInactive/u, '不得再记录源应用交还目标')
  assert.doesNotMatch(readingSource, /restoreFrontmostAppForCapture/u, '不得再走取词前精确交还')
  assert.match(readingSource, /showPopup\(/u, '公共取词入口仍需显示读取弹窗')
})

test('快捷键取词必须在显示读取弹窗前记录源应用交还目标', () => {
  const hotkeySource = stripComments(extractFunction(mainSource, 'function onHotkey(): void {'))

  // 快捷键取词与按钮取词一样会以 show() 显示结果弹窗并激活本应用；若不在显示
  // 弹窗前按鼠标位置记录源窗口，隐藏弹窗时没有可交还目标，只能退化为安全让出，
  // 下一次注入的 Command+C 仍可能打回自家窗口而超时。记录必须早于显示读取弹窗。
  assert.match(
    hotkeySource,
    /rememberFrontmostWindowAtPoint\(screen\.getCursorScreenPoint\(\)\)/u,
    '快捷键取词必须按鼠标位置记录源窗口交还目标'
  )
  const rememberIndex = hotkeySource.indexOf('rememberFrontmostWindowAtPoint(screen.getCursorScreenPoint())')
  const showIndex = hotkeySource.indexOf('showSelectionReadingPopup(')
  assert.ok(showIndex >= 0, '快捷键取词必须显示读取弹窗')
  assert.ok(
    rememberIndex >= 0 && rememberIndex < showIndex,
    '记录源应用必须早于显示读取弹窗，否则本应用已抢到前台只能读到自身'
  )
})

test('macOS 上取词失败提示必须以非激活方式显示，避免设置页被顶到最前', () => {
  // macOS：失败提示若激活本应用，提示自动隐藏时系统会把设置页提升为 key window 顶到最前。
  assert.equal(shouldActivatePopupForCaptureFailure('darwin'), false)
  // Windows / Linux 保持原有激活行为，避免影响取词焦点时序。
  assert.equal(shouldActivatePopupForCaptureFailure('win32'), true)
  assert.equal(shouldActivatePopupForCaptureFailure('linux'), true)

  const failureSource = selectionCaptureFailureSource()
  assert.match(
    failureSource,
    /result\.anchor,\s*shouldActivatePopupForCaptureFailure\(process\.platform\)/u,
    '取词失败提示的激活方式必须由平台策略决定，不能沿用默认激活'
  )
})

test('原生修复对话框关闭后仍必须交还其记录的源应用', () => {
  const handBackAppSource = extractFunction(
    macForegroundSource,
    'export async function handBackFrontmostApp(): Promise<boolean> {'
  )
  // dialog.showMessageBox 是原生对话框而不是 BrowserWindow：对话框存在时
  // BrowserWindow.getFocusedWindow() 返回 null，但本应用仍然处于最前。
  // 若据此判断「无需交还」，对话框关闭后系统会把网页翻译窗口提升到最前。
  // 判定必须使用应用激活事件状态：isMacAppActive() 会因窗口焦点残留误报。
  assert.match(handBackAppSource, /!isMacAppActiveByEvents\(\)/u,
    '必须依据应用激活事件状态判断是否仍需交还前台')
  assert.match(
    handBackAppSource,
    /if \(!isMacAppActiveByEvents\(\)\) \{\s*\n\s*forgetFrontmostApp\(\)/u,
    '本应用确实不在最前时才能放弃交还'
  )
  // 交还过程中同样必须等待应用失活，不能只看 BrowserWindow 焦点。
  assert.match(
    handBackAppSource,
    /if \(!isMacAppActiveByEvents\(\)\) \{\s*\n\s*finish\(true\)/u,
    '必须轮询应用失活后才算交还完成'
  )
  // Electron 33 不提供 app.isActive()，必须通过获得/失去激活事件自行跟踪应用状态。
  assert.match(macForegroundSource, /app\.on\('did-become-active'/u, '必须跟踪应用获得激活')
  assert.match(macForegroundSource, /app\.on\('did-resign-active'/u, '必须跟踪应用失去激活')
  assert.doesNotMatch(handBackAppSource, /app\.isActive\(\)/u, 'Electron 33 不提供 app.isActive()')
})

test('OCR 覆盖层与原生对话框仍保留前台交还链路', () => {
  const handBackThenSource = stripComments(
    extractFunction(macForegroundSource, 'export function handBackFrontmostThen(')
  )
  const handBackAppSource = stripComments(
    extractFunction(macForegroundSource, 'export async function handBackFrontmostApp(): Promise<boolean> {')
  )

  // 这两条链路会显示原生对话框 / OCR 覆盖层并真实激活应用，仍必须把前台
  // 交还给用户原本在用的应用；它们不属于本次 panel 删除范围。
  assert.match(handBackThenSource, /activateFrontmostSnapshot/u, '覆盖层收尾必须通过统一入口尝试精确交还源窗口')
  assert.match(handBackThenSource, /handBackFrontmostThen|forgetFrontmostApp/u, '必须维护待交还记录生命周期')
  assert.match(handBackAppSource, /activateFrontmostSnapshot/u, '原生对话框收尾必须通过统一入口尝试精确交还源窗口')
})

test('原生修复对话框显示期间不得丢弃待交还记录', () => {
  const handBackThenSource = stripComments(
    extractFunction(macForegroundSource, 'export function handBackFrontmostThen(')
  )

  // 修复对话框持有 key window 时 BrowserWindow.getFocusedWindow() 返回 null，
  // 但本应用仍处于最前。失败提示在这期间自动隐藏，若此时丢弃待交还记录，
  // 对话框关闭后就没有目标可以交还，网页翻译窗口会被系统顶到最前。
  assert.match(
    handBackThenSource,
    /focused === null[\s\S]*?isMacAppActiveByEvents\(\)[\s\S]*?run\(\)/u,
    '应用仍在前台（对话框持有 key window）时必须保留待交还记录'
  )
  assert.match(
    handBackThenSource,
    /isMacAppActiveByEvents\(\)[\s\S]*?forgetFrontmostApp\(\)/u,
    '只有应用确实失活时才能丢弃待交还记录'
  )
})

/**
 * 校验内部页面焦点优先保留，同时保持非激活弹窗的外部源应用交还门禁。
 * @returns 无返回值。
 * @author zhenghq
 */
test('结果弹窗隐藏应保留可见内部页面焦点，其余非激活弹窗仍按应用状态交还', () => {
  const handBackThenSource = stripComments(
    extractFunction(macForegroundSource, 'export function handBackFrontmostThen(')
  )

  // 用户已切回可见内部页面时不能强行交还外部应用；这与外部划词期间的
  // 无 key window 或后台残留焦点不同。行为矩阵由 popupWindowIsolation 执行。
  // @author zhenghq
  assert.match(handBackThenSource, /hasFocusedInternalPage\(\)[\s\S]*?internal-page-holds-key-window/u,
    '可见内部页面接管焦点必须优先保留，不能按旧外部划词记录抢回焦点')
  assert.match(
    handBackThenSource,
    /const popupNeedsHandBack\s*=\s*keyWindowIsPopup\s*&&\s*isMacAppActiveByEvents\(\)/u,
    '弹窗场景必须先按应用激活状态计算是否需要交还'
  )
  assert.match(
    handBackThenSource,
    /!popupNeedsHandBack\s*&&/u,
    '跳过分支必须受 popupNeedsHandBack 保护，不得拦住仍需交还的弹窗'
  )
  assert.doesNotMatch(
    handBackThenSource,
    /popupClosingWithoutKeyWindow/u,
    '不得再用「弹窗未持有 key window」作为跳过交还的条件'
  )
})

/**
 * 校验弹窗隐藏交还成功必须同时满足「自有窗口已失焦」与「应用已失活」。
 *
 * 真机日志中设置页与弹窗均不持有 key window 时 `getFocusedWindow()` 返回 null，
 * 但本应用仍是 macOS 最前应用。旧逻辑仅凭该 null 就执行 win.hide()，系统随即
 * 把设置页提升为 key window，表现为启动后首次划词把设置页拉到最前。
 * @returns 无返回值。
 * @author zhenghq
 */
test('弹窗交还不得仅凭焦点窗口为空就提前完成', () => {
  const handBackThenSource = stripComments(
    extractFunction(macForegroundSource, 'export function handBackFrontmostThen(')
  )
  assert.doesNotMatch(
    handBackThenSource,
    /BrowserWindow\.getFocusedWindow\(\)\s*===\s*null\s*\)\s*\{\s*finish\(true\)/u,
    '焦点窗口为空不得单独作为交还成功条件'
  )
  assert.match(
    handBackThenSource,
    /if \(!isMacAppActiveByEvents\(\)\)\s*\{\s*finish\(true\)/u,
    '交还成功必须由应用激活事件失活确认'
  )
})

test('macOS 取词超时自动修复必须完全静默，不得弹框或置前窗口', () => {
  const repairSource = extractFunction(mainSource, 'async function autoRepairMacHiServices(): Promise<void> {')

  assert.match(
    repairSource,
    /resetCopyTimeoutTracker\(\)[\s\S]*?restartMacHiServices\(\)/u,
    '检测到超时后必须直接重启 hiservices，不再等待用户确认'
  )
  assert.doesNotMatch(
    repairSource,
    /dialog\.showMessageBox|showPopup\(|rememberFrontmostAppIfInactiveAsync|handBackFrontmostApp/u,
    '自动修复不得弹原生对话框、显示结果弹窗或触发应用级前台交还'
  )
})

test('前台交还链路必须输出可诊断日志', () => {
  const handBackSource = stripComments(
    extractFunction(macForegroundSource, 'export function handBackFrontmostThen(')
  )
  const handBackAppSource = stripComments(
    extractFunction(macForegroundSource, 'export async function handBackFrontmostApp(): Promise<boolean> {')
  )

  assert.match(handBackSource, /logFrontDiagnostic\(|console\.(log|warn)/u, '覆盖层交还路径必须输出日志')
  assert.match(handBackAppSource, /logFrontDiagnostic\(|console\.(log|warn)/u, '原生对话框交还路径必须输出日志')
  assert.match(macForegroundSource, /\[macForeground\]/u, '日志必须带统一前缀，便于从主进程日志中筛选')
})

/**
 * 校验应用失活分支仅在确实丢弃源记录时输出带目标标识的诊断。
 * @returns 无返回值。
 * @author zhenghq
 */
test('应用已不在最前时只在真的丢弃了记录才输出日志', () => {
  const handBackSource = stripComments(
    extractFunction(macForegroundSource, 'export function handBackFrontmostThen(')
  )

  // 内部显式页面接管也会丢弃旧记录；此处必须定位应用失活分支，而非首个调用。
  const branchStart = handBackSource.indexOf('const discarded = pendingReturnApp')
  assert.ok(branchStart >= 0, '应存在丢弃过期记录的分支')
  const branchSource = handBackSource.slice(
    Math.max(0, branchStart - 300),
    branchStart + 300
  )
  assert.match(
    branchSource,
    /if \(discarded\)|if \(stale\)|if \(pendingReturnApp\)/u,
    '丢弃日志必须受「确实存在待丢弃记录」的条件保护'
  )
  assert.match(
    branchSource,
    /bundleId=\$\{(?:discarded|stale)\.bundleId\}/u,
    '丢弃日志必须带上被丢弃的目标应用'
  )
})

/**
 * 校验 macOS 取词前在自有 panel 仍持有 key window 时必须交还 key window。
 * @returns 无返回值。
 * @author zhenghq
 */
test('macOS 取词前必须让自有 panel 退出 key window', () => {
  const src = stripComments(
    extractFunction(popupSource, 'export function deactivatePopupForCapture(): boolean {')
  )
  assert.match(src, /process\.platform === 'darwin'/u, '必须显式处理 macOS 分支')
  assert.match(src, /win\.blur\(\)|showInactive/u, 'macOS 分支必须让 panel 退出 key 状态')
  assert.match(src, /win\.isFocused\(\)/u, 'macOS 必须读取真实 key window 状态，不能只信 shownInactive 记账标志')
  const macBranch = src.slice(src.indexOf("process.platform === 'darwin'"), src.indexOf('const restored'))
  const focusCheckIndex = macBranch.indexOf('win.isFocused()')
  const markInactiveIndex = macBranch.indexOf('shownInactive = true')
  assert.ok(focusCheckIndex >= 0, 'macOS 分支必须先读取真实 key window 状态')
  assert.ok(
    markInactiveIndex < 0 || focusCheckIndex < markInactiveIndex,
    '必须先用 win.isFocused() 判定是否持有 key window，再登记非激活状态；不得反过来用 shownInactive 判定'
  )
  assert.match(src, /return true/u, '实际交还时返回 true')
})

/**
 * 校验 deactivatePopupForCapture 已不再对 macOS 直接短路返回 false。
 * @returns 无返回值。
 * @author zhenghq
 */
test('deactivatePopupForCapture 不得再对 macOS 直接短路', () => {
  const src = stripComments(
    extractFunction(popupSource, 'export function deactivatePopupForCapture(): boolean {')
  )
  assert.doesNotMatch(
    src,
    /if \(process\.platform !== 'win32'\) return false/u,
    '不得再以仅 Windows 生效的硬编码短路 macOS'
  )
})

/**
 * 校验取词入口统一调用交还逻辑，保证按钮 / 快捷键 / 自动模式都在注入复制键前交还 key window。
 * @returns 无返回值。
 * @author zhenghq
 */
test('取词入口必须在注入复制键前统一交还 key window', () => {
  const readingSource = stripComments(
    extractFunction(mainSource, 'function showSelectionReadingPopup(')
  )
  assert.match(readingSource, /deactivatePopupForCapture\(\)/u, '读取弹窗入口必须调用交还逻辑')
  assert.match(readingSource, /showPopup\(/u, '交还后仍需显示读取弹窗')
  const showIndex = readingSource.indexOf('showPopup(')
  const postShowDeactivateIndex = readingSource.indexOf('deactivatePopupForCapture()', showIndex)
  assert.ok(showIndex >= 0, '必须显示读取弹窗')
  assert.ok(
    postShowDeactivateIndex > showIndex,
    '读取弹窗显示后、注入复制键前必须再次交还 key window，覆盖 showPopup 造成 panel 成为 key window 的时序空窗'
  )
})

/**
 * 校验自动模式取词入口也必须先交还 key window。
 *
 * 自动模式不经过 showSelectionReadingPopup()，而是直接走
 * queueSelectionTranslation() → selectionCapture.capture()。若只在读取弹窗入口
 * 做交还，上一个常驻弹窗仍持有 key window 时，自动模式的复制兜底仍会把 Cmd+C
 * 打在弹窗上导致取词超时。因此共用取词入口必须在启动 capture 前按真实焦点
 * 状态交还 key window。
 * @returns 无返回值。
 * @author zhenghq
 */
test('自动模式取词入口必须在启动 capture 前交还 key window', () => {
  const queueSource = stripComments(
    extractFunction(mainSource, 'function queueSelectionTranslation(')
  )
  assert.match(
    queueSource,
    /deactivatePopupForCapture\(\)/u,
    '自动模式共用取词入口必须调用交还逻辑'
  )
  const deactivateIndex = queueSource.indexOf('deactivatePopupForCapture()')
  const captureIndex = queueSource.indexOf('selectionCapture.capture')
  assert.ok(captureIndex >= 0, '取词入口必须启动 capture')
  assert.ok(
    deactivateIndex >= 0 && deactivateIndex < captureIndex,
    '必须在启动 capture（注入复制键）之前交还 key window'
  )
})
