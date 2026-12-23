import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { createTranslationHistoryController } from '../src/main/translationHistoryController'
import { createTranslationRequestLifecycle } from '../src/main/translationRequestLifecycle'
import type { TranslatePayload, TranslationHistoryEntry } from '../src/shared/types'

const ts = createRequire(`${process.cwd()}/package.json`)('typescript')

test('controller.record 返回持久化稳定记录，相同原文不同语言精确关联', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'selection-toolbar-history-'))
  try {
    const controller = createTranslationHistoryController({
      getDirectory: () => directory, getOcrEngine: () => 'system',
      reportWarning: (message) => assert.fail(message)
    })
    const first = await controller.record('Hello', { translation: '你好' }, { sourceLang: 'EN', targetLang: 'ZH' }, 'selection')
    assert.ok(first)
    const other = await controller.record('Hello', { translation: 'Bonjour' }, { sourceLang: 'EN', targetLang: 'FR' }, 'selection')
    assert.ok(other)
    assert.notEqual(first.id, other.id)
    await controller.setFavorite(first.id, true)
    const updated = await controller.record('Hello', { translation: '您好' }, { sourceLang: 'EN', targetLang: 'ZH' }, 'selection')
    assert.ok(updated)
    assert.equal(updated.id, first.id)
    assert.equal(updated.favorite, true)
    const persisted = JSON.parse(await readFile(join(directory, 'translation-history.json'), 'utf8'))
    assert.deepEqual(persisted.entries.find((entry: TranslationHistoryEntry) => entry.id === updated.id), updated)
    assert.equal(await controller.record(' ', { translation: '空白' }, { sourceLang: 'EN', targetLang: 'ZH' }, 'selection'), null)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('controller.record 存储异常仅告警并返回 null', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'selection-toolbar-failure-'))
  try {
    const path = join(directory, 'not-a-directory')
    await writeFile(path, 'file')
    const warnings: string[] = []
    const controller = createTranslationHistoryController({
      getDirectory: () => path, getOcrEngine: () => undefined,
      reportWarning: (message) => warnings.push(message)
    })
    assert.equal(await controller.record('Hello', { translation: '你好' }, { sourceLang: 'EN', targetLang: 'ZH' }, 'selection'), null)
    assert.equal(warnings.length, 1)
    assert.match(warnings[0], /write failed/u)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('弹窗真实关闭开始回调先取消翻译请求并保留既有窗口焦点生命周期', async () => {
  const { createTranslationRequestLifecycle } = await import('../src/main/translationRequestLifecycle')
  const lifecycle = createTranslationRequestLifecycle()
  const request = lifecycle.begin()
  const order: string[] = []
  const source = readFileSync('src/main/index.ts', 'utf8')
  const ast = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const declaration = ast.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'handlePopupCloseStart')
  assert.ok(declaration)
  const code = ts.transpileModule(declaration.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  runInNewContext(`${code}; handlePopupCloseStart(7)`, {
    translationRequestLifecycle: lifecycle,
    handlePopupInternalWindowTransition: () => { assert.equal(request.signal.aborted, true); order.push('transition') },
    suspendSettingsWindowFocusForPopupClose: (token: number) => order.push(`suspend:${token}`)
  })
  assert.equal(request.signal.aborted, true)
  assert.deepEqual(order, ['transition', 'suspend:7'])
})

/**
 * 提取并执行真实 translateText，以可控历史 Promise 复现主进程竞态。
 * @param record 可控的历史存储替身。
 * @param translation 翻译流返回的译文，默认使用有效译文。
 * @returns 翻译入口、已展示 payload、请求失效与关窗控制器。
 * @author zhenghq
 */
function createHarness(record: (...args: any[]) => Promise<unknown>, translation = '你好') {
  const source = readFileSync('src/main/index.ts', 'utf8')
  const ast = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const declaration = ast.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'translateText')
  const clearDeclaration = ast.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'clearSelectionTranslation')
  assert.ok(declaration)
  assert.ok(clearDeclaration)
  const code = ts.transpileModule(`${declaration.getText(ast)}\n${clearDeclaration.getText(ast)}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022 }
  }).outputText
  const shown: TranslatePayload[] = []
  const deltas: unknown[] = []
  const errors: unknown[] = []
  const lifecycle = createTranslationRequestLifecycle()
  let onDelta: (delta: string) => void = () => undefined
  const runtime = runInNewContext(`
    let latestTranslationRequest = 0;
    let latestSelectionGesture = 0;
    let latestTranslationOrigin = 'selection';
    let closeVersion = 0;
    let lastSelectedText = '';
    let lastSelectionAnchor;
    let lastOcrText = '';
    let lastOcrAnchor;
    ${code}
    ({ translateText, invalidate: clearSelectionTranslation, close: () => { ++closeVersion; translationRequestLifecycle.cancel() },
       currentCloseVersion: () => closeVersion });
  `, {
    invalidateSelectionFlowWithFocusCleanup() {},
    hideSelectionButton() {},
    selectionCapture: { invalidate() {} },
    lastOcrEngine: 'system',
    applicationServicesGate: { isReady: () => true },
    translationRequestLifecycle: lifecycle,
    legacyTranslationSettings: (settings: unknown) => settings,
    getSettings: () => ({ sourceLang: 'EN', targetLang: 'ZH', autoHideMs: 0 }),
    resolveLanguagePair: () => ({ sourceLang: 'EN', targetLang: 'ZH' }),
    getPopupCloseVersion: () => runtime.currentCloseVersion(),
    showPopup: (payload: TranslatePayload) => shown.push(payload),
    translateStream: async (_text: string, _settings: unknown, _ding: unknown, _ai: unknown, callbacks: any) => {
      onDelta = callbacks.onDelta
      assert.ok(callbacks.signal, '真实入口必须传入请求级取消信号')
      return { translation, provider: 'microsoft' }
    },
    translationHistory: { record },
    recordTranslationUsage: () => undefined,
    sendPopupDelta: (payload: unknown) => deltas.push(payload),
    handleTranslateError: (error: unknown) => errors.push(error)
  })
  return { ...runtime, shown, errors, deltas, emitDelta: () => onDelta('迟到增量') }
}

test('同键已有历史时空白或缺失译文必须返回 null，成功 payload 不关联旧历史', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'selection-toolbar-invalid-history-'))
  try {
    const controller = createTranslationHistoryController({
      getDirectory: () => directory, getOcrEngine: () => undefined,
      reportWarning: (message) => assert.fail(message)
    })
    const pair = { sourceLang: 'EN', targetLang: 'ZH' }
    const original = await controller.record('Hello', { translation: '旧译文' }, pair, 'selection')
    assert.ok(original)
    const before = await readFile(join(directory, 'translation-history.json'), 'utf8')
    for (const translation of ['   ', '', undefined]) {
      assert.equal(await controller.record('Hello', { translation }, pair, 'selection'), null)
    }
    const harness = createHarness(controller.record, '   ')
    await harness.translateText('Hello')
    assert.equal(harness.shown.at(-1)?.ok, true)
    assert.equal(harness.shown.at(-1)?.historyId, undefined)
    assert.equal(harness.errors.length, 0)
    assert.equal(await readFile(join(directory, 'translation-history.json'), 'utf8'), before)
    assert.deepEqual(await controller.list(), [original])
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('成功结果等待历史持久化并携带精确 historyId', async () => {
  let finish!: (value: unknown) => void
  const harness = createHarness(() => new Promise((resolve) => { finish = resolve }))
  const pending = harness.translateText('Hello')
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(harness.shown.length, 1, '持久化期间仅有 loading')
  finish({ id: 'exact-history-id' })
  await pending
  assert.equal(harness.shown.length, 2)
  assert.equal(harness.shown[1].historyId, 'exact-history-id')
  assert.equal(harness.shown[1].translation, '你好')
})

for (const reason of ['invalidate', 'close'] as const) {
  test(`历史 await 期间 ${reason} 后不得回填结果或增量`, async () => {
    let finish!: (value: unknown) => void
    const harness = createHarness(() => new Promise((resolve) => { finish = resolve }))
    const pending = harness.translateText('Hello')
    await new Promise<void>((resolve) => setImmediate(resolve))
    harness[reason]()
    harness.emitDelta()
    finish({ id: 'old-id' })
    await pending
    assert.equal(harness.shown.length, 1)
    assert.equal(harness.deltas.length, 0)
    assert.equal(harness.errors.length, 0)
    const fresh = harness.translateText('New selection')
    await new Promise<void>((resolve) => setImmediate(resolve))
    finish({ id: 'fresh-id' })
    await fresh
    assert.equal(harness.shown.at(-1)?.historyId, 'fresh-id', '新的真实请求必须恢复工作')
  })
}

test('历史失败返回 null 时仍展示成功译文且无 historyId', async () => {
  const harness = createHarness(async () => null)
  await harness.translateText('Hello')
  assert.equal(harness.shown.at(-1)?.ok, true)
  assert.equal(harness.shown.at(-1)?.translation, '你好')
  assert.equal(harness.shown.at(-1)?.historyId, undefined)
  assert.equal(harness.errors.length, 0)
})

test('新请求先完成、旧历史后返回时只关联新请求的历史 ID', async () => {
  const finishes: Array<(value: unknown) => void> = []
  const harness = createHarness(() => new Promise((resolve) => { finishes.push(resolve) }))
  const old = harness.translateText('Old')
  await new Promise<void>((resolve) => setImmediate(resolve))
  const fresh = harness.translateText('Fresh')
  await new Promise<void>((resolve) => setImmediate(resolve))
  finishes[1]({ id: 'fresh-id' })
  await fresh
  finishes[0]({ id: 'old-id' })
  await old
  const successes = harness.shown.filter((payload) => !payload.loading)
  assert.equal(successes.length, 1)
  assert.equal(successes[0].historyId, 'fresh-id')
  assert.equal(successes[0].original, 'Fresh')
})

test('真实翻译入口在新请求和关闭弹窗时 abort 在途运行时请求', async () => {
  let firstSignal: AbortSignal | undefined
  const source = readFileSync('src/main/index.ts', 'utf8')
  const ast = ts.createSourceFile('index.ts', source, ts.ScriptTarget.Latest, true)
  const declaration = ast.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === 'translateText')
  assert.ok(declaration)
  const code = ts.transpileModule(declaration.getText(ast), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText
  const lifecycle = createTranslationRequestLifecycle()
  const harness = runInNewContext(`let latestTranslationRequest=0; let latestTranslationOrigin='selection'; ${code}; ({translateText})`, {
    applicationServicesGate: { isReady: () => true }, getSettings: () => ({ sourceLang: 'EN', targetLang: 'ZH', autoHideMs: 0 }),
    resolveLanguagePair: () => ({ sourceLang: 'EN', targetLang: 'ZH' }), getPopupCloseVersion: () => 0,
    translationRequestLifecycle: lifecycle,
    showPopup() {}, getDingTalkConfiguration: () => ({ getCredentialsSnapshot: () => null }), getAiConfiguration: () => ({ getApiKey: () => null }),
    translateStream: (_text: string, _settings: unknown, _ding: unknown, _ai: unknown, options: any) => {
      if (!firstSignal) firstSignal = options.signal
      return new Promise(() => undefined)
    }
  }) as { translateText: (...args: any[]) => Promise<void> }
  void harness.translateText('first')
  assert.ok(firstSignal)
  void harness.translateText('second')
  assert.equal(firstSignal.aborted, true)
})

for (const origin of ['ocr', 'manual'] as const) {
  test(`共用清空${origin === 'ocr' ? '取消' : '不取消'}正在等待历史的 ${origin} 请求`, async () => {
    let finish!: (value: unknown) => void
    const harness = createHarness(() => new Promise((resolve) => { finish = resolve }))
    const pending = harness.translateText('Hello', undefined, undefined, origin)
    await new Promise<void>((resolve) => setImmediate(resolve))
    const barrier = harness.invalidate()
    assert.equal(barrier, harness.shown[0].requestId! + (origin === 'ocr' ? 1 : 0))
    harness.emitDelta()
    finish({ id: `${origin}-id` })
    await pending
    if (origin === 'ocr') {
      assert.equal(harness.shown.length, 1, '清空截图后不得回填旧结果')
      assert.equal(harness.deltas.length, 0, '清空截图后不得回填旧增量')
    } else {
      assert.equal(harness.shown.at(-1)?.historyId, `${origin}-id`)
    }
    assert.equal(harness.shown.at(-1)?.origin, origin)
    assert.equal(harness.errors.length, 0)
  })
}
