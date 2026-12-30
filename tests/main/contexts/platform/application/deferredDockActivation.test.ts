import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { canTreatActivateAsDockLaunch, SelectionInteractionController } from '../../../../../src/shared/contexts/selection/domain/selectionInteraction.ts'

const source = readFileSync('src/main/index.ts', 'utf8')
const stateSource = readFileSync('src/main/contexts/core/application/mainRuntimeState.ts', 'utf8')
const lifecycleSource = readFileSync('src/main/contexts/settings/application/settingsWindowLifecycle.ts', 'utf8')
const traySource = readFileSync('src/main/contexts/platform/application/trayService.ts', 'utf8')
const ts = createRequire(`${process.cwd()}/package.json`)('typescript')

/** 截取主进程的连续源码；参数为待截取源码、起止锚点，返回包含起点的片段。@author zhenghq */
function section(content: string, start: string, end?: string): string {
  const from = content.indexOf(start)
  assert.ok(from >= 0, `未找到 ${start}`)
  if (!end) return content.slice(from)
  const to = content.indexOf(end, from)
  assert.ok(to > from, `未找到 ${end}`)
  return content.slice(from, to)
}

const code = ts.transpileModule([
  section(stateSource, 'let selectionActivationSuppressUntil =', 'let latestOcrSnapshot'),
  section(lifecycleSource, 'function isSettingsWindowVisibleForProbe()', 'function handlePopupInternalWindowTransition()'),
  section(lifecycleSource, 'function isSelectionWindowRaiseGuardActive()', '/**\n * 判断一次设置页显式置前'),
  section(lifecycleSource, 'function activateExistingPageOrOpenSettings()'),
  section(source, 'const gotLock = app.requestSingleInstanceLock()', '/**\n * 统一处理应用启动初始化异常'),
  section(traySource, 'function cleanupBeforeQuit()'),
  section(source, "app.on('before-quit', cleanupBeforeQuit)", '// 托盘服务不依赖隐藏窗口保活')
].join('\n').replace(/^export /gm, ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText

/** 装载真实 Dock 事件、划词保护和窗口恢复入口；返回可控时钟和事件操作。@author zhenghq */
function harness() {
  let now = 1000
  let appActive = false
  let focused = false
  let resumed = 0
  let timerId = 0
  const timers = new Map<number, { task: () => void; at: number }>()
  const selectionInteraction = new SelectionInteractionController()
  const app = Object.assign(new EventEmitter(), {
    requestSingleInstanceLock: () => true,
    whenReady: () => Promise.resolve()
  })
  const context = {
    app, isMac: true, process: { platform: 'darwin' }, onReady: () => true,
    Date: { now: () => now }, SELECTION_ACTIVATION_SUPPRESS_MS: 500,
    settingsWin: null, webReader: null, documentWorkspace: null,
    stopElectronMemoryMonitor: null, ocrSelectionIdleTimer: null,
    cancelAccessibilityAuthorizationRecovery: () => undefined,
    realtimeSubtitleController: null, subtitleWindow: null,
    resetDocumentWorkspaceSession: () => undefined, screenshotPinManager: null,
    macosScreenCapture: null, globalShortcut: { unregisterAll: () => undefined }, tray: null,
    BrowserWindow: { getFocusedWindow: () => focused ? { isVisible: () => true } : null },
    canTreatActivateAsDockLaunch: (context: Parameters<typeof canTreatActivateAsDockLaunch>[0]) =>
      canTreatActivateAsDockLaunch({ ...context, now }),
    selectionInteraction, hiServicesRepairRunning: false,
    isSelectionButtonVisible: () => false, isPopupVisible: () => false,
    isOcrSelectionVisible: () => false,
    selectionListenerController: { isPausedForOcr: () => false, stop: () => undefined },
    isMacAppActiveByEvents: () => appActive, forceLowerRaisedInteractionWindows: () => undefined,
    captureSyncStack: () => 'Error', handleApplicationInitializationFailure: () => false,
    createActivateSourceRecord: () => ({ ok: true }), formatActivateDiagnosticLog: () => '',
    console: { log: () => undefined, error: () => undefined }, logCandidateProbe: () => undefined,
    collectOwnedWindowCandidates: () => [], ownedWindowFocusRecency: { resolveMostRecent: () => null },
    resumeSettingsWindowAfterExternalSelection: () => undefined,
    openSettings: async () => { resumed += 1 },
    setTimeout: (task: () => void, delay: number) => {
      timers.set(++timerId, { task, at: now + delay })
      return timerId
    },
    clearTimeout: (id: number) => { timers.delete(id) }
  }
  const dockModule = { exports: {} as any }
  runInNewContext(ts.transpileModule(readFileSync('src/main/contexts/platform/application/dockWindowActivation.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText, {
    module: dockModule, exports: dockModule.exports, Date: context.Date,
    setTimeout: context.setTimeout, clearTimeout: context.clearTimeout, console: context.console,
    require: () => ({ canTreatActivateAsDockLaunch: context.canTreatActivateAsDockLaunch })
  })
  Object.assign(context, { DeferredDockWindowActivation: dockModule.exports.DeferredDockWindowActivation })
  const protect: () => void = runInNewContext(`${code}\nsuppressSelectionActivationWindowGap`, context)
  return {
    protect,
    get resumed() { return resumed },
    get pendingTimers() { return timers.size },
    selectionInteraction,
    /** 派发应用退出事件，无参数，无返回值。@author zhenghq */
    quit() { app.emit('before-quit') },
    /** 推进模拟时钟并运行到期回调；参数为推进毫秒数，无返回值。@author zhenghq */
    advance(ms: number) {
      now += ms
      for (const [id, timer] of timers) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.task()
      }
    },
    /** 派发真实监听器并等待初始化微任务；参数为事件的窗口可见标志。@author zhenghq */
    async activate(hasVisibleWindows: boolean) {
      app.emit('activate', {}, hasVisibleWindows)
      await Promise.resolve()
      await Promise.resolve()
      await Promise.resolve()
    },
    /** 更新系统前台状态，模拟应用失活事件；参数为是否前台。@author zhenghq */
    setAppActive(active: boolean) {
      appActive = active
      if (!active) app.emit('did-resign-active')
    },
    /** 模拟其它自有窗口已获得焦点，无返回值。@author zhenghq */
    focusOtherWindow() { focused = true }
  }
}

test('弹窗收尾后约 110 毫秒点一次 Dock，应在保护期结束后自动恢复', async () => {
  const h = harness()
  h.protect()
  h.advance(110)
  await h.activate(false)
  // 系统的 did-become-active 可能比 activate 晚到。
  h.setAppActive(true)
  h.advance(389)
  assert.equal(h.resumed, 0, '不得在保护期内置前')
  h.advance(2)
  assert.equal(h.resumed, 1, '不应要求用户再次点击 Dock')
})

test('同一保护期内收到多个无可见窗口的激活，只恢复一次', async () => {
  const h = harness()
  h.setAppActive(true)
  h.protect()
  await h.activate(false)
  h.advance(130)
  await h.activate(false)
  h.advance(371)
  h.advance(600)
  assert.equal(h.resumed, 1)
})

test('保护期内的有窗口激活及仍在划词时的无窗口激活均不应延后恢复', async () => {
  const h = harness()
  h.setAppActive(true)
  h.protect()
  await h.activate(true)
  h.selectionInteraction.beginOcrSelection()
  await h.activate(false)
  h.selectionInteraction.invalidate()
  h.advance(501)
  assert.equal(h.resumed, 0)
})

test('延后恢复不能重新激活失活应用，也不能干扰新一轮交互', async () => {
  for (const [description, interrupt] of [
    ['一直未激活', (_h: ReturnType<typeof harness>) => undefined],
    ['切回外部应用再返回', (h: ReturnType<typeof harness>) => {
      h.setAppActive(false)
      h.setAppActive(true)
    }],
    ['退出应用', (h: ReturnType<typeof harness>) => h.quit()],
    ['新划词续期', (h: ReturnType<typeof harness>) => h.protect()],
    ['新 OCR 已结束', (h: ReturnType<typeof harness>) => {
      h.selectionInteraction.beginOcrSelection()
      h.selectionInteraction.invalidate()
    }],
    ['其它窗口已聚焦', (h: ReturnType<typeof harness>) => h.focusOtherWindow()]
  ] as const) {
    const h = harness()
    if (description !== '一直未激活') h.setAppActive(true)
    h.protect()
    await h.activate(false)
    h.advance(120)
    interrupt(h)
    h.advance(501)
    assert.equal(h.resumed, 0, description)
  }
})

test('保护期外的 Dock 恢复仍然立即执行', async () => {
  const h = harness()
  await h.activate(false)
  assert.equal(h.resumed, 1)
})

test('新的即时 Dock 恢复应取消旧定时请求，不得重复打开窗口', async () => {
  const h = harness()
  h.setAppActive(true)
  h.protect()
  await h.activate(false)
  assert.equal(h.pendingTimers, 1)
  h.advance(500)
  await h.activate(false)
  assert.equal(h.resumed, 1)
  assert.equal(h.pendingTimers, 0)
  h.advance(1)
  assert.equal(h.resumed, 1)
})

test('应用失活与退出必须立即清理定时请求', async () => {
  for (const quit of [false, true]) {
    const h = harness()
    h.protect()
    await h.activate(false)
    assert.equal(h.pendingTimers, 1)
    if (quit) h.quit()
    else h.setAppActive(false)
    assert.equal(h.pendingTimers, 0)
  }
})
