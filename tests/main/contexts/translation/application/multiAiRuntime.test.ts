import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import { TranslationRuntime, legacyTranslationSettings } from '../../../../../src/main/translate.ts'
import { translateOcrResult } from '../../../../../src/main/contexts/ocr/application/ocrTranslate.ts'
import { normalizeSettings } from '../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'

const ts: typeof import('typescript') = createRequire(`${process.cwd()}/package.json`)('typescript')

/**
 * 提取并执行真实主进程函数，隔离 Electron 副作用而不复制待测实现。
 * @param names 需要加载的顶层函数名。
 * @param context 注入依赖及状态的 VM 上下文。
 * @returns 含真实函数的上下文。
 * @author zhenghq
 */
function mainFunctions(names: string[], context: Record<string, unknown>): Record<string, any> {
  const files = [
    'src/main/contexts/translation/application/translationFlow.ts',
    'src/main/contexts/ocr/application/ocrTranslationFlow.ts'
  ].map((path) => ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true))
  const functions = names.map((name) => {
    const source = files.find((item) => item.statements.some((node) => ts.isFunctionDeclaration(node) && node.name?.text === name))
    const node = source?.statements.find((item) => ts.isFunctionDeclaration(item) && item.name?.text === name)
    assert.ok(node && source, `主进程函数不存在：${name}`)
    return node.getText(source).replace(/^export\s+/u, '')
  })
  runInNewContext(ts.transpileModule(functions.join('\n'), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context)
  return context
}

/** 创建 OpenAI 兼容响应。 @param model 请求模型。 @returns 可解析的成功响应。 @author zhenghq */
function response(model: string): Response {
  return new Response(JSON.stringify({ choices: [{ message: { content: `译文-${model}` } }] }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' }
  })
}

/** 创建 OpenAI SSE 流响应。 @param model 请求模型。 @returns 可解析的流式响应。 @author zhenghq */
function streamResponse(model: string): Response {
  const body = `data: ${JSON.stringify({ choices: [{ delta: { content: `译文-${model}` } }] })}\n\ndata: [DONE]\n\n`
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } })
}

/** 创建含两个独立模型的测试设置。 @returns 已规范化设置。 @author zhenghq */
function settings() {
  return normalizeSettings({
    aiEnabled: true,
    aiProtocol: 'openai',
    aiBaseUrl: 'https://ai.example.com/v1',
    aiModel: 'model-a',
    aiTranslationModels: [
      { id: 'a', name: 'Alpha', model: 'model-a' },
      { id: 'b', name: 'Beta', model: 'model-b' }
    ],
    translationChannelOrder: ['ai:b', 'ai:a', 'google'],
    preferredTranslationProvider: 'auto',
    biliIndexTranslateEnabled: false,
    microsoftEnabled: false,
    deepLxUrl: ''
  })
}

test('普通翻译按通道顺序调用独立模型并返回准确通道标识', async () => {
  const models: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    models.push(model)
    return response(model)
  } })
  const output = await runtime.translate('hello', settings(), null, 'sk-test')
  assert.deepEqual(models, ['model-b'])
  assert.equal(output.translation, '译文-model-b')
  assert.equal(output.channelId, 'ai:b')
  assert.match(output.channel!, /Beta.*model-b/u)
  assert.equal(output.provider, 'ai')
})

test('具体模型首选优先且模型熔断隔离，失败后依序降级', async () => {
  const models: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    models.push(model)
    return model === 'model-b' ? new Response('失败', { status: 503 }) : response(model)
  } })
  const configured = settings()
  const output = await runtime.translate('first', { ...configured, preferredTranslationProvider: 'ai:b' }, null, 'sk-test')
  assert.deepEqual(models, ['model-b', 'model-a'])
  assert.equal(output.channelId, 'ai:a')
  const next = await runtime.translate('second', { ...configured, preferredTranslationProvider: 'ai:b' }, null, 'sk-test')
  assert.deepEqual(models, ['model-b', 'model-a', 'model-a'])
  assert.equal(next.channelId, 'ai:a')
})

test('流式翻译请求按排序模型执行并回传该模型通道', async () => {
  const models: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    models.push(model)
    return streamResponse(model)
  } })
  const output = await runtime.translateStream('hello stream', settings(), null, 'sk-test', { onDelta: () => undefined })
  assert.deepEqual(models, ['model-b'])
  assert.equal(output.channelId, 'ai:b')
  assert.match(output.channel!, /Beta.*model-b/u)
})

test('具体模型首选与旧 ai 首选均仅提升指定模型，不改变后备顺序', async () => {
  for (const preferredTranslationProvider of ['ai:a', 'ai'] as const) {
    const models: string[] = []
    const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
      const model = JSON.parse(String(init?.body)).model as string
      models.push(model)
      return response(model)
    } })
    const output = await runtime.translate('hello', { ...settings(), preferredTranslationProvider }, null, 'shared-key')
    assert.deepEqual(models, ['model-a'])
    assert.equal(output.channelId, 'ai:a')
  }
})

test('普通与流式通道支持 AI、Google、AI 交错顺序并按顺序降级', async () => {
  for (const streaming of [false, true]) {
    const calls: string[] = []
    const credentials: string[] = []
    const runtime = new TranslationRuntime({ fetch: async (url, init) => {
      if (String(url).includes('googleapis')) {
        calls.push('google')
        throw new Error('Google unavailable')
      }
      const model = JSON.parse(String(init?.body)).model as string
      calls.push(model)
      credentials.push(new Headers(init?.headers).get('Authorization') ?? '')
      if (model === 'model-a') return new Response('失败', { status: 503 })
      return streaming ? streamResponse(model) : response(model)
    } })
    const configured = { ...settings(), translationChannelOrder: ['ai:a', 'google', 'ai:b'] }
    const deltas: string[] = []
    const output = streaming
      ? await runtime.translateStream('hello', configured, null, 'shared-key', { onDelta: (delta) => deltas.push(delta) })
      : await runtime.translate('hello', configured, null, 'shared-key')
    assert.deepEqual(calls, ['model-a', 'google', 'model-b'])
    assert.deepEqual(credentials, ['Bearer shared-key', 'Bearer shared-key'])
    assert.equal(output.channelId, 'ai:b')
    assert.ok(streaming ? deltas.length > 0 && output.translation.startsWith(deltas.join('')) : deltas.length === 0)
  }
})

test('同文缓存隔离用户顺序、模型名称/配置及具体首选，缓存命中保留模型身份', async () => {
  for (const streaming of [false, true]) {
    const models: string[] = []
    const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
      const model = JSON.parse(String(init?.body)).model as string
      models.push(model)
      return streaming ? streamResponse(model) : response(model)
    } })
    const configured = settings()
    /** 根据测试路径执行同文翻译。 @param value 设置快照。 @returns 统一译文。 @author zhenghq */
    const run = (value: ReturnType<typeof settings>) => streaming
      ? runtime.translateStream('same text', value, null, 'key', { onDelta: () => undefined })
      : runtime.translate('same text', value, null, 'key')
    await run(configured)
    const hit = await run(configured)
    assert.equal(hit.channelId, 'ai:b')
    assert.match(hit.channel!, /model-b/u)
    await run({ ...configured, translationChannelOrder: ['ai:a', 'ai:b'] })
    await run({ ...configured, preferredTranslationProvider: 'ai:a' })
    await run({ ...configured, aiTranslationModels: configured.aiTranslationModels.map((m) => m.id === 'b' ? { ...m, model: 'model-c' } : m) })
    const renamed = await run({ ...configured, aiTranslationModels: configured.aiTranslationModels.map((m) => ({ ...m, name: '重命名' })) })
    assert.match(renamed.channel!, /重命名.*model-b/u)
    assert.deepEqual(models, ['model-b', 'model-a', 'model-a', 'model-c', 'model-b'])
  }
})

test('具体首选失败后的后备不写入首选缓存，冷却后重试并可重置全部模型熔断', async () => {
  let now = 0
  let fail = true
  const models: string[] = []
  const runtime = new TranslationRuntime({ now: () => now, fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    models.push(model)
    return fail && model === 'model-b' ? new Response('失败', { status: 503 }) : response(model)
  } })
  const configured = { ...settings(), preferredTranslationProvider: 'ai:b' as const }
  assert.equal((await runtime.translate('same', configured)).channelId, 'ai:a')
  fail = false
  now = 60_001
  assert.equal((await runtime.translate('same', configured)).channelId, 'ai:b')
  runtime.resetAiRuntime()
  assert.equal((await runtime.translate('same', configured)).channelId, 'ai:b')
  assert.deepEqual(models, ['model-b', 'model-a', 'model-b', 'model-b'])
})

test('显式删除全部模型后不可复活旧 aiModel；修改模型配置也不沿用旧熔断', async () => {
  const models: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (url, init) => {
    if (String(url).includes('googleapis')) return new Response(JSON.stringify([[['谷歌译文']]]), { headers: { 'Content-Type': 'application/json' } })
    const model = JSON.parse(String(init?.body)).model as string
    models.push(model)
    return model === 'model-b' ? new Response('失败', { status: 503 }) : response(model)
  } })
  const configured = settings()
  await runtime.translate('first', configured)
  const changed = await runtime.translate('second', { ...configured, aiTranslationModels: configured.aiTranslationModels.map((m) => m.id === 'b' ? { ...m, model: 'model-new' } : m) })
  assert.equal(changed.channelId, 'ai:b')
  const emptied = await runtime.translate('third', { ...configured, aiTranslationModels: [], translationChannelOrder: ['google'] })
  assert.equal(emptied.channelId, 'google')
  assert.deepEqual(models, ['model-b', 'model-a', 'model-new'])
})

test('DeepLX 多端点作为单排序组保持轮询并保留稳定通道 ID', async () => {
  const calls: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (url) => {
    calls.push(String(url))
    return new Response(JSON.stringify({ code: 200, data: '译文' }), { headers: { 'Content-Type': 'application/json' } })
  } })
  const configured = { ...settings(), deepLxUrl: 'https://one.example/translate,https://two.example/translate', translationChannelOrder: ['deeplx-self', 'ai:b'] }
  assert.equal((await runtime.translate('first', configured)).channelId, 'deeplx-self')
  assert.equal((await runtime.translateStream('second', configured, null, null, { onDelta: () => undefined })).channelId, 'deeplx-self')
  assert.deepEqual(calls, ['https://one.example/translate', 'https://two.example/translate'])
})

test('流式取消必须停止降级，不请求下一个模型或免费通道', async () => {
  const controller = new AbortController()
  const calls: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)).model)
    controller.abort()
    throw new DOMException('Aborted', 'AbortError')
  } })
  await assert.rejects(runtime.translateStream('hello', settings(), null, null, { onDelta: () => undefined, signal: controller.signal }), { name: 'AbortError' })
  assert.deepEqual(calls, ['model-b'])
  await assert.rejects(runtime.translateStream('hello', settings(), null, null, { onDelta: () => undefined, signal: controller.signal }), { name: 'AbortError' })
  assert.deepEqual(calls, ['model-b'])
})

test('一个模型可见片段后失败不能开始另一模型增量，保留原错误保护', async () => {
  const calls: string[] = []
  const deltas: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)).model)
    let pulls = 0
    return new Response(new ReadableStream<Uint8Array>({
      /** 分两次拉取模拟可见片段后的断连。 @param controller 流控制器。 @returns 无返回值。 @author zhenghq */
      pull(controller) {
        if (++pulls === 1) {
          controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '已有译文' } }] })}\n\n`))
        } else controller.error(new Error('connection reset'))
      }
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  } })
  await assert.rejects(runtime.translateStream('hello', settings(), null, null, { onDelta: (delta) => deltas.push(delta) }))
  assert.deepEqual(calls, ['model-b'])
  assert.deepEqual(deltas, ['已有译文'])
})

test('非划词兼容设置仅保留原首模型和固定提供商顺序，网页/文档/字幕显式使用该策略', async () => {
  const calls: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    calls.push(model)
    return response(model)
  } })
  const configured = legacyTranslationSettings({ ...settings(), preferredTranslationProvider: 'ai:b' })
  assert.deepEqual(configured.aiTranslationModels.map((m) => m.id), ['a'])
  assert.equal(configured.preferredTranslationProvider, 'ai')
  assert.equal((await runtime.translate('hello', configured)).channelId, 'ai:a')
  assert.deepEqual(calls, ['model-a'])
  const manuallyPreferred = legacyTranslationSettings({ ...settings(), preferredTranslationProvider: 'ai:b' }, true)
  assert.equal(manuallyPreferred.preferredTranslationProvider, 'ai:b')
  const manualOutput = await runtime.translate('manual', manuallyPreferred, null, 'sk-test')
  assert.equal(manualOutput.channelId, 'ai:b')
  assert.deepEqual(calls, ['model-a', 'model-b'])
  const source = readMainSource()
  assert.match(source, /const translationSettings = legacyTranslationSettings\(/u)
  assert.match(source, /const settings = legacyTranslationSettings\(\{ \.\.\.getSettings\(\), sourceLang, targetLang \}\)/u)
  assert.match(source, /text, legacyTranslationSettings\(settings\), dingTalkCredentials, aiApiKey, options/u)
  assert.match(source, /channelId: output\.channelId/u)
})

test('模型已展示片段后超时保留原完整结果降级，但跳过其它模型避免混合增量', async () => {
  const calls: string[] = []
  const deltas: string[] = []
  const runtime = new TranslationRuntime({ aiTimeoutMs: 30, fetch: async (url, init) => {
    if (String(url).includes('googleapis')) {
      calls.push('google')
      return new Response(JSON.stringify([[['完整后备译文']]]), { headers: { 'Content-Type': 'application/json' } })
    }
    calls.push(JSON.parse(String(init?.body)).model)
    return new Response(new ReadableStream<Uint8Array>({
      /** 发送可见译文后等待超时中止。 @param controller 流控制器。 @returns 无返回值。 @author zhenghq */
      start(controller) {
        controller.enqueue(new TextEncoder().encode(`data: ${JSON.stringify({ choices: [{ delta: { content: '半' } }] })}\n\n`))
        init?.signal?.addEventListener('abort', () => controller.error(new DOMException('Aborted', 'AbortError')))
      }
    }), { headers: { 'Content-Type': 'text/event-stream' } })
  } })
  const output = await runtime.translateStream('hello', settings(), null, null, { onDelta: (delta) => deltas.push(delta) })
  assert.deepEqual(calls, ['model-b', 'google'])
  assert.deepEqual(deltas, ['半'])
  assert.equal(output.translation, '完整后备译文')
  assert.equal(output.channelId, 'google')
})

test('关闭流式时仍按具体模型首选发出非流式请求且不回调增量', async () => {
  const bodies: { model: string; stream: boolean }[] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as { model: string; stream: boolean }
    bodies.push(body)
    return response(body.model)
  } })
  const deltas: string[] = []
  const output = await runtime.translateStream('hello', { ...settings(), aiStreamEnabled: false, preferredTranslationProvider: 'ai:a' }, null, null, { onDelta: (delta) => deltas.push(delta) })
  assert.equal(output.channelId, 'ai:a')
  assert.equal(bodies[0]?.model, 'model-a')
  assert.equal(bodies[0]?.stream, false)
  assert.deepEqual(deltas, [])
})

test('真实共用弹窗入口按来源区分策略：手动首模型固定降级，划词保留用户排序', async () => {
  for (const origin of ['manual', 'selection'] as const) {
    for (const failFirst of [false, true]) {
      const calls: string[] = []
      const payloads: Record<string, unknown>[] = []
      const usage: unknown[][] = []
      const configured = { ...settings(), aiStreamEnabled: false }
      const runtime = new TranslationRuntime({ fetch: async (url, init) => {
        if (String(url).includes('googleapis')) {
          calls.push('google')
          return new Response(JSON.stringify([[['谷歌后备译文']]]), { headers: { 'Content-Type': 'application/json' } })
        }
        if (!String(url).includes('ai.example')) throw new Error('固定中间通道失败')
        const model = JSON.parse(String(init?.body)).model as string
        calls.push(model)
        return failFirst && model === 'model-a' ? new Response('失败', { status: 503 }) : response(model)
      } })
      const context = mainFunctions(['translateText'], {
        applicationServicesGate: { isReady: () => true },
        translationRequestLifecycle: { begin: () => new AbortController(), cancel: () => undefined, finish: () => undefined },
        getSettings: () => configured,
        resolveLanguagePair: () => ({ sourceLang: 'EN', targetLang: 'ZH' }),
        legacyTranslationSettings,
        latestTranslationRequest: 0,
        latestTranslationOrigin: '',
        lastSelectedText: '',
        getPopupCloseVersion: () => 0,
        showPopup: (payload: Record<string, unknown>) => payloads.push(payload),
        getAiConfiguration: () => ({ getApiKey: () => 'shared-key' }),
        translateStream: runtime.translateStream.bind(runtime),
        sendPopupDelta: () => undefined,
        recordTranslationUsage: (...args: unknown[]) => usage.push(args),
        translationHistory: { record: async () => null },
        handleTranslateError: (error: Error) => { throw error }
      })
      await context.translateText('hello', undefined, undefined, origin)
      assert.deepEqual(calls, origin === 'selection' ? ['model-b'] : failFirst ? ['model-a', 'google'] : ['model-a'])
      assert.equal(payloads.at(-1)?.origin, origin)
      assert.equal(payloads.at(-1)?.channelId, origin === 'selection' ? 'ai:b' : failFirst ? 'google' : 'ai:a')
      assert.deepEqual(usage, [[origin, origin === 'manual' && failFirst ? 'google' : 'ai', 'ZH']])
    }
  }
})

test('真实手动翻译入口使用用户明确选择的 AI 模型 B', async () => {
  const calls: string[] = []
  const configured = { ...settings(), preferredTranslationProvider: 'ai:b' as const, aiStreamEnabled: false }
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    calls.push(model)
    return response(model)
  } })
  const payloads: Record<string, unknown>[] = []
  const context = mainFunctions(['translateText'], {
    applicationServicesGate: { isReady: () => true },
    translationRequestLifecycle: { begin: () => new AbortController(), cancel: () => undefined, finish: () => undefined },
    latestTranslationRequest: 0,
    latestTranslationOrigin: 'selection',
    getSettings: () => configured,
    resolveLanguagePair: () => ({ sourceLang: 'EN', targetLang: 'ZH' }),
    legacyTranslationSettings,
    getPopupCloseVersion: () => 0,
    showPopup: (payload: Record<string, unknown>) => payloads.push(payload),
    getAiConfiguration: () => ({ getApiKey: () => 'shared-key' }),
    translateStream: runtime.translateStream.bind(runtime),
    sendPopupDelta: () => undefined,
    recordTranslationUsage: () => undefined,
    translationHistory: { record: async () => null }
  })
  await context.translateText('manual', undefined, undefined, 'manual')
  assert.deepEqual(calls, ['model-b'])
  assert.equal(payloads.at(-1)?.channelId, 'ai:b')
})

test('真实 OCR 翻译包装及弹窗展示完整保留运行时具体 channelId', async () => {
  const calls: string[] = []
  const payloads: Record<string, unknown>[] = []
  const configured = { ...settings(), aiStreamEnabled: false }
  const usage: unknown[][] = []
  const runtime = new TranslationRuntime({ fetch: async (_url, init) => {
    const model = JSON.parse(String(init?.body)).model as string
    calls.push(model)
    return response(model)
  } })
  const context = mainFunctions(['translateRecognizedOcrResult', 'showOcrTranslationResult'], {
    applicationServicesGate: { isReady: () => true },
    translationRequestLifecycle: { begin: () => new AbortController(), cancel: () => undefined, finish: () => undefined },
    translateOcrResult,
    legacyTranslationSettings,
    getAiConfiguration: () => ({ getApiKey: () => 'shared-key' }),
    translateStream: runtime.translateStream.bind(runtime),
    lastOcrEngine: '',
    lastOcrText: '',
    lastOcrAnchor: null,
    resolveLanguagePair: () => ({ sourceLang: 'EN', targetLang: 'ZH' }),
    translationHistory: { record: async () => null },
    recordTranslationUsage: (...args: unknown[]) => usage.push(args),
    showPopup: (payload: Record<string, unknown>) => payloads.push(payload)
  })
  const result = await context.translateRecognizedOcrResult({ text: 'This is normal recognized source text.', engine: 'vision' }, configured)
  assert.deepEqual(calls, ['model-a'])
  assert.equal(result.channelId, 'ai:a', 'OCR 包装不能丢失实际运行时通道标识')
  context.showOcrTranslationResult(result, configured, 42, { x: 10, y: 20 })
  assert.equal(payloads.at(-1)?.origin, 'ocr')
  assert.equal(payloads.at(-1)?.channelId, 'ai:a', 'OCR 最终弹窗不能丢失实际通道标识')
  assert.match(String(payloads.at(-1)?.channel), /model-a/u)
  context.showOcrTranslationResult({ ...result, translation: ' ' }, configured, 43, { x: 10, y: 20 })
  context.showOcrTranslationResult({ ...result, error: '翻译失败' }, configured, 44, { x: 10, y: 20 })
  assert.deepEqual(usage, [['ocr', 'ai', 'ZH']])
})

test('OCR 请求级通道透传以运行时结果为准，并发乱序完成及失败不串用身份', async () => {
  const pending = new Map<string, (output: { translation: string; provider: string; channelId: string }) => void>()
  const context = mainFunctions(['translateRecognizedOcrResult'], {
    applicationServicesGate: { isReady: () => true },
    translationRequestLifecycle: { begin: () => new AbortController(), cancel: () => undefined, finish: () => undefined },
    translateOcrResult,
    legacyTranslationSettings,
    getAiConfiguration: () => ({ getApiKey: () => 'shared-key' }),
    translateStream: (text: string) => {
      if (text.includes('failed')) return Promise.reject(new Error('upstream failed'))
      return new Promise((resolve) => pending.set(text, resolve))
    }
  })
  const configured = settings()
  const first = context.translateRecognizedOcrResult({ text: 'The first recognized sentence.', engine: 'vision' }, configured)
  const second = context.translateRecognizedOcrResult({ text: 'The second recognized sentence.', engine: 'vision' }, configured)
  pending.get('The second recognized sentence.')!({ translation: '第二条完整译文', provider: 'ai', channelId: 'ai:b' })
  pending.get('The first recognized sentence.')!({ translation: '第一条完整译文', provider: 'google', channelId: 'google' })
  const [firstResult, secondResult] = await Promise.all([first, second])
  assert.equal(firstResult.channelId, 'google')
  assert.equal(secondResult.channelId, 'ai:b')
  const failed = await context.translateRecognizedOcrResult({ text: 'The failed recognized sentence.', engine: 'vision' }, configured)
  assert.equal(failed.channelId, undefined)
  assert.match(failed.error, /upstream failed/u)
})
