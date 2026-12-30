import { dirname, resolve } from 'node:path'
import { readSharedTypesSource } from '../../helpers/sharedTypesSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createTranslationRequestLifecycle } from '../../../src/main/contexts/translation/application/translationRequestLifecycle.ts'
import { SelectionInteractionController } from '../../../src/shared/contexts/selection/domain/selectionInteraction'
import { readMainSource } from '../../helpers/mainSource.ts'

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
  assert.ok(declaration, `需要真实 ${name}`)
  return declaration.getText(ast).replace(/^export\s+/u, '')
}

/**
 * 执行真实取词队列、按钮及翻译入口，用真实交互控制器控制清空前后的取词返回。
 * @param waitSnapshot 是否让取词先等待窗口快照。
 * @returns 队列入口、清空入口、延迟完成控制器和可观测状态。
 * @author zhenghq
 */
function createCaptureHarness(waitSnapshot = false) {
  const selectionFlowPath = 'src/main/contexts/selection/application/selectionActionFlow.ts'
  const declarations = [
    extractFunctionSource(selectionFlowPath, 'queueSelectionTranslation'),
    extractFunctionSource(selectionFlowPath, 'clearSelectionTranslation'),
    extractFunctionSource('src/main/contexts/translation/application/translationFlow.ts', 'translateText'),
    extractFunctionSource(selectionFlowPath, 'handleSelectionCaptureResult'),
    extractFunctionSource('src/main/contexts/settings/application/settingsWindowLifecycle.ts', 'invalidateSelectionFlowWithFocusCleanup'),
    extractFunctionSource(selectionFlowPath, 'translateSelectionButton'),
    extractFunctionSource(selectionFlowPath, 'showSelectionReadingPopup')
  ].join('\n')
  const code = ts.transpileModule(declarations, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText
  const selectionInteraction = new SelectionInteractionController()
  const shown: any[] = []
  const hidden: unknown[][] = []
  const buttonEffects: string[] = []
  let buttonVisible = true
  const pending: Array<(result: unknown) => void> = []
  let invalidations = 0
  let finishSnapshot!: () => void
  const snapshot = new Promise<void>((resolve) => { finishSnapshot = resolve })
  const runtime = runInNewContext(`
    let latestTranslationRequest = 7;
    let latestTranslationOrigin = 'selection';
    let latestSelectionGesture = 1;
    let selectionWindowSnapshotGestureId = ${waitSnapshot ? 1 : 0};
    let lastSelectedText = '旧原文';
    let lastSelectionAnchor = { x: 1, y: 2 };
    ${code}
    ({ queueSelectionTranslation, clearSelectionTranslation, translateSelectionButton,
       newButton: () => { lastSelectionAnchor = { x: 300, y: 400 }; selectionInteraction.showButton(); },
       state: () => ({ latestTranslationRequest, latestSelectionGesture, lastSelectedText, lastSelectionAnchor }) });
  `, {
    translationRequestLifecycle: createTranslationRequestLifecycle(),
    process: { platform: 'linux' }, selectionInteraction,
    selectionWindowSnapshotTask: snapshot,
    waitForSelectionWindowSnapshot: () => snapshot,
    lastSelectionWindowContext: undefined,
    selectionCapture: {
      setWindowContext: () => buttonEffects.push('setWindowContext'),
      markEntry() {},
      consumePreparedBounded: async () => {
        buttonEffects.push('consumePreparedBounded')
        return { status: 'hit', waitedMs: 0, result: { text: '新按钮原文', anchor: { x: 300, y: 400 } } }
      },
      capture: () => new Promise((resolve) => pending.push(resolve)),
      invalidate: () => { invalidations += 1 }
    },
    applicationServicesGate: { isReady: () => true },
    getPopupCloseVersion: () => 0,
    getSettings: () => ({ sourceLang: 'EN', targetLang: 'ZH' }),
    resolveLanguagePair: () => ({ sourceLang: 'EN', targetLang: 'ZH' }),
    showPopup: (payload: unknown) => shown.push(payload),
    hidePopup: (...args: unknown[]) => hidden.push(args),
    translateStream: async () => ({ translation: '迟到译文' }),
    translationHistory: { record: async () => ({ id: 'late-id' }) },
    recordTranslationUsage() {},
    console: { log() {} },
    screen: { getCursorScreenPoint: () => ({ x: 1, y: 2 }) },
    isSelectionButtonVisible: () => buttonVisible,
    hideSelectionButton: () => { buttonEffects.push('hideSelectionButton'); buttonVisible = false },
    suppressExternalPointerDismissForButtonClick() {},
    setPendingMacOSCommandWasDown() {},
    suppressSelectionActivationWindowGap() {},
    beginSelectionFocusLease() {},
    shouldRestoreForegroundBeforeCapture: () => false,
    isPopupActivated: () => false,
    t: (key: string) => key,
    recordCaptureOutcome: () => false,
    releaseSelectionInteraction: (token: number) => selectionInteraction.release(token),
    handleTranslateError: (error: unknown) => assert.fail(String(error))
  })
  return { ...runtime, newButton: () => { runtime.newButton(); buttonVisible = true },
    selectionInteraction, shown, hidden, pending, finishSnapshot, buttonEffects,
    buttonVisible: () => buttonVisible,
    invalidations: () => invalidations }
}

/**
 * 在隔离环境中执行真实 TypeScript 模块。
 * @param path 模块路径。
 * @param electron Electron 替身。
 * @returns 模块导出对象。
 * @author zhenghq
 */
function loadModule(path: string, electron: object): any {
  const cache = new Map<string, any>()
  /** 递归加载 TypeScript 模块并以 electron 替身替换外部依赖；参数为模块路径，返回导出对象。@author zhenghq */
  function load(filePath: string): any {
    const resolved = resolve(filePath)
    if (cache.has(resolved)) return cache.get(resolved)
    const exports = {}
    cache.set(resolved, exports)
    const code = ts.transpileModule(readFileSync(filePath, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
    }).outputText
    /** 解析当前模块依赖；参数为依赖标识，返回依赖导出。@author zhenghq */
    const localRequire = (id: string): any => {
      if (id === 'electron') return electron
      if (id.startsWith('.')) {
        const target = resolve(dirname(resolved), id)
        return load(target.endsWith('.ts') ? target : `${target}.ts`)
      }
      throw new Error(`不支持依赖 ${id}`)
    }
    runInNewContext(code, { exports, require: localRequire })
    return exports
  }
  return load(path)
}

test('清空 IPC 仅信任弹窗 sender，返回 barrier 且不触及历史或窗口', () => {
  const handlers = new Map<string, Function>()
  const popup = { id: 1 }
  let clears = 0
  const { registerTranslationIpc } = loadModule('src/main/ipc/translationIpc.ts', {
    ipcMain: { on() {}, handle: (name: string, handler: Function) => handlers.set(name, handler) }
  })
  registerTranslationIpc({
    isPopupWebContents: (sender: unknown) => sender === popup,
    clearSelectionTranslation: () => { clears += 1; return 42 },
    translationHistory: new Proxy({}, { get: () => { throw new Error('禁止修改历史') } })
  })
  const clear = handlers.get('popup:clear-selection')
  assert.equal(typeof clear, 'function', '必须注册清空 IPC')
  assert.throws(() => clear!({ sender: { id: 2 } }), /untrusted|trusted|popup|可信/iu)
  assert.equal(clears, 0)
  assert.equal(clear!({ sender: popup }), 42)
  assert.equal(clears, 1)
})

test('preload 将 clearSelectionTranslation 原样转发为 invoke 并返回 barrier', async () => {
  let api: any
  const calls: unknown[][] = []
  loadModule('src/preload/index.ts', {
    contextBridge: { exposeInMainWorld: (name: string, value: unknown) => { if (name === 'api') api = value } },
    ipcRenderer: {
      sendSync: () => 'zh-CN',
      invoke: (...args: unknown[]) => { calls.push(args); return Promise.resolve(17) }
    }
  })
  assert.equal(typeof api?.clearSelectionTranslation, 'function')
  assert.equal(await api.clearSelectionTranslation(), 17)
  assert.deepEqual(calls, [['popup:clear-selection']])
  const types = readSharedTypesSource()
  assert.match(types, /clearSelectionTranslation\(\): Promise<number>/u)
  assert.match(types, /historyId\?: string/u)
})

/** 验证 Edge 分段诊断通过 preload 转发，并由主进程过滤；无参数、无返回值。@author zhenghq */
test('Edge IPC 仅转发合法的播放目标与片段序号，不影响旧调用', async () => {
  const handlers = new Map<string, Function>()
  const calls: unknown[][] = []
  const { registerTranslationIpc } = loadModule('src/main/ipc/translationIpc.ts', {
    ipcMain: { on() {}, handle: (name: string, handler: Function) => handlers.set(name, handler) }
  })
  registerTranslationIpc({
    synthesizeEdgeSpeech: (...args: unknown[]) => {
      calls.push(args)
      return Promise.resolve({ ok: true })
    }
  })
  let api: any
  loadModule('src/preload/index.ts', {
    contextBridge: { exposeInMainWorld: (name: string, value: unknown) => { if (name === 'api') api = value } },
    ipcRenderer: { sendSync: () => 'zh-CN', invoke: (name: string, ...args: unknown[]) => handlers.get(name)!({}, ...args) }
  })

  assert.deepEqual(await api.synthesizeEdgeSpeech('Really?!', 'EN', 'request-1', undefined, {
    target: 'source', chunkIndex: 1, chunkCount: 2, privateText: '不得进入诊断信息'
  }), { ok: true })
  await api.synthesizeEdgeSpeech('Yes.', 'EN', 'request-2', undefined, { target: 'source', chunkIndex: 3, chunkCount: 2 })
  await api.synthesizeEdgeSpeech('read', 'EN', 'request-3', 'ɹiːd')

  const [requestId, text, language, ipa, chunk] = calls[0]
  assert.deepEqual([requestId, text, language, ipa, { ...(chunk as object) }], [
    'request-1', 'Really?!', 'EN', '', { target: 'source', chunkIndex: 1, chunkCount: 2 }
  ])
  assert.deepEqual(calls[1], ['request-2', 'Yes.', 'EN', '', undefined])
  assert.deepEqual(calls[2], ['request-3', 'read', 'EN', 'ɹiːd', undefined])
})

test('主进程清空使划词请求失效、清原文和锚点，不隐藏窗口或删除历史', () => {
  const source = readMainSource()
  const code = ts.transpileModule(
    extractFunctionSource('src/main/contexts/selection/application/selectionActionFlow.ts', 'clearSelectionTranslation'),
    { compilerOptions: { target: ts.ScriptTarget.ES2022 } }
  ).outputText
  let cancellations = 0
  const clearDependencies = {
    translationRequestLifecycle: { cancel() { cancellations += 1 } },
    invalidateSelectionFlowWithFocusCleanup: () => new SelectionInteractionController().invalidateSelectionFlow(),
    hideSelectionButton() {},
    selectionCapture: { invalidate() {} }
  }
  const state = runInNewContext(`
    let latestSelectionGesture = 0;
    let latestTranslationRequest = 7;
    let latestTranslationOrigin = 'selection';
    let lastSelectedText = '旧原文';
    let lastSelectionAnchor = { x: 10, y: 20 };
    let lastOcrText = 'OCR 原文';
    let lastOcrAnchor = { x: 30, y: 40 };
    ${code}
    const barrier = clearSelectionTranslation();
    ({ barrier, latestTranslationRequest, lastSelectedText, lastSelectionAnchor, lastOcrText, lastOcrAnchor });
  `, { ...clearDependencies })
  assert.equal(cancellations, 1, '清空必须取消在途划词请求')
  assert.equal(state.barrier, 8)
  assert.equal(state.latestTranslationRequest, 8)
  assert.equal(state.lastSelectedText, '')
  assert.equal(state.lastSelectionAnchor, undefined)
  assert.equal(state.lastOcrText, 'OCR 原文')
  assert.equal(state.lastOcrAnchor.x, 30)
  assert.match(source, /registerTranslationIpc\(\{[^]*?\bisPopupWebContents\b[^]*?\bclearSelectionTranslation\b/u)
  const ocr = runInNewContext(`
    let latestSelectionGesture = 0;
    let latestTranslationRequest = 9;
    let latestTranslationOrigin = 'ocr';
    let lastOcrText = '截图原文';
    let lastOcrAnchor = { x: 3, y: 4 };
    let lastSelectedText = '旧选区';
    let lastSelectionAnchor = { x: 1, y: 2 };
    ${code}
    const barrier = clearSelectionTranslation();
    ({ barrier, latestTranslationRequest, lastSelectedText, lastSelectionAnchor, lastOcrText, lastOcrAnchor });
  `, { ...clearDependencies })
  assert.equal(cancellations, 2, '共用清空必须取消正在进行的 OCR 翻译')
  assert.equal(ocr.latestTranslationRequest, 10)
  assert.equal(ocr.barrier, 10)
  assert.equal(ocr.lastOcrText, '')
  assert.equal(ocr.lastOcrAnchor, undefined)
  assert.equal(ocr.lastSelectedText, '')
  assert.equal(ocr.lastSelectionAnchor, undefined)
})

for (const result of [{ text: '迟到原文', anchor: { x: 100, y: 200 } }, null]) {
  test(`清空使未完成取词失效，迟到 ${result ? '文本' : 'null'} 不回填、不关窗且新划词恢复`, async () => {
    const harness = createCaptureHarness()
    await harness.queueSelectionTranslation()
    const token = harness.selectionInteraction.snapshot().token
    assert.equal(harness.pending.length, 1)
    assert.equal(harness.clearSelectionTranslation(), 8)
    harness.pending[0](result)
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(harness.shown.length, 0, '旧取词不能触发 loading 或成功结果')
    assert.equal(harness.hidden.length, 0, '旧 null 不能关闭清空后的弹窗')
    assert.equal(harness.state().lastSelectedText, '')
    assert.equal(harness.state().lastSelectionAnchor, undefined)
    assert.equal(harness.selectionInteraction.isCurrent(token), false)
    assert.equal(harness.invalidations(), 1, '同时清理捕获缓存和队列')
    await harness.queueSelectionTranslation()
    harness.pending[1]({ text: '新选区', anchor: { x: 300, y: 400 } })
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(harness.shown.length, 2)
    assert.equal(harness.shown[0].requestId, 9)
    assert.equal(harness.shown[1].original, '新选区')
    assert.equal(harness.state().lastSelectionAnchor.x, 300)
  })
}

test('清空发生于窗口快照等待期间，旧队列不得再次启动取词', async () => {
  const harness = createCaptureHarness(true)
  const queue = harness.queueSelectionTranslation()
  harness.clearSelectionTranslation()
  harness.finishSnapshot()
  await queue
  assert.equal(harness.pending.length, 0)
  assert.equal(harness.shown.length, 0)
  assert.equal(harness.hidden.length, 0)
})

test('清空隐藏仍在等待快照的旧按钮，迟到快照不恢复按钮或关闭翻译窗口', async () => {
  const harness = createCaptureHarness(true)
  harness.selectionInteraction.showButton()
  const old = harness.translateSelectionButton()
  harness.clearSelectionTranslation()
  assert.equal(harness.buttonVisible(), false, '清空应同步移除旧的悬浮译按钮')
  assert.equal(harness.selectionInteraction.snapshot().state, 'idle')
  assert.deepEqual(harness.buttonEffects, ['hideSelectionButton'])
  harness.finishSnapshot()
  await old
  assert.equal(harness.buttonVisible(), false, '迟到快照不能重新显示旧按钮')
  assert.deepEqual(harness.buttonEffects, ['hideSelectionButton'], '失效流程不得继续取词')
  assert.equal(harness.shown.length, 0)
  assert.equal(harness.hidden.length, 0, '隐藏悬浮按钮不能关闭翻译窗口')
})

test('旧按钮流程快照等待后不得隐藏新按钮、推进手势或展示旧读取状态', async () => {
  const harness = createCaptureHarness(true)
  harness.selectionInteraction.showButton()
  const old = harness.translateSelectionButton()
  const oldToken = harness.selectionInteraction.snapshot().token
  assert.equal(harness.clearSelectionTranslation(), 8)
  assert.equal(harness.selectionInteraction.isCurrent(oldToken), false)
  const effectsAfterClear = [...harness.buttonEffects]
  harness.newButton()
  const newInteraction = harness.selectionInteraction.snapshot()
  const gesture = harness.state().latestSelectionGesture
  harness.finishSnapshot()
  await old
  assert.equal(harness.buttonVisible(), true, '旧流程不能隐藏新一轮按钮')
  assert.deepEqual(harness.buttonEffects, effectsAfterClear, '旧流程不能隐藏新按钮、写窗口上下文或启动预取消费')
  assert.equal(harness.state().latestSelectionGesture, gesture, '旧流程不能推进新手势代际')
  assert.equal(harness.shown.length, 0, '旧流程不能发送读取 loading 或改变弹窗自动隐藏状态')
  assert.equal(harness.hidden.length, 0)
  assert.deepEqual(harness.selectionInteraction.snapshot(), newInteraction)
  assert.equal(harness.state().lastSelectionAnchor.x, 300)
  await harness.translateSelectionButton()
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(harness.buttonVisible(), false, '新按钮点击仍可正常消费')
  assert.equal(harness.shown.length, 3, '新流程依次展示读取、翻译 loading 和成功结果')
  assert.equal(harness.shown.at(-1)?.original, '新按钮原文')
  assert.equal(harness.shown.at(-1)?.requestId, 9)
})
