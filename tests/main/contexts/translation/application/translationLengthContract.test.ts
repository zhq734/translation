import assert from 'node:assert/strict'
import test from 'node:test'
import { TranslationRuntime } from '../../../../../src/main/translate.ts'
import { normalizeSettings } from '../../../../../src/shared/contexts/settings/domain/settingsDefaults.ts'
import { splitText } from '../../../../../src/shared/contexts/webReader/domain/webBlockSplitter.ts'

const settings = normalizeSettings({
  biliIndexTranslateEnabled: false,
  deepLxUrl: 'https://translation.example/translate',
  sourceLang: 'EN', targetLang: 'ZH'
})

/** 创建记录分段并返回可辨识译文的运行时；参数为请求列表，返回独立运行时。@author zhenghq */
function runtimeFor(calls: string[]): TranslationRuntime {
  return new TranslationRuntime({ fetch: async (_url, init) => {
    calls.push(JSON.parse(String(init?.body)).text)
    return Response.json({ code: 200, data: `译文${calls.length}`, source_lang: 'EN' })
  } })
}

test('超长输入应按靠近上限的标点拆分、顺序请求并合并译文', async () => {
  const calls: string[] = []
  const runtime = runtimeFor(calls)
  const first = `${'a'.repeat(4800)}，`
  const source = `${first}${'b'.repeat(400)}。`
  const output = await runtime.translate(source, settings)
  assert.deepEqual(calls, [first, `${'b'.repeat(400)}。`])
  assert.equal(calls.join(''), source)
  assert.ok(calls.every((part) => part.length <= 5000))
  assert.equal(output.translation, '译文1\n译文2')
  assert.equal(output.provider, 'deeplx-self')
  await runtime.translate(source, settings)
  assert.equal(calls.length, 2, '重复翻译应复用分段缓存')
})

test('无标点文本应硬切但不得拆开 emoji，原文和换行不得丢失', () => {
  const source = `${'a'.repeat(4999)}😀${'b'.repeat(5000)}\n末尾`
  const parts = splitText(source, 5000)
  assert.equal(parts.join(''), source)
  assert.ok(parts.every((part) => part.length > 0 && part.length <= 5000))
  assert.ok(parts.every((part) => !/[\uD800-\uDBFF]$/u.test(part) && !/^[\uDC00-\uDFFF]/u.test(part)))
})

test('分段器应支持中英文标点和空白边界', () => {
  for (const boundary of ['，', ',', '；', ';', '：', ':', '。', '！', '?', '\n', ' ']) {
    assert.deepEqual(splitText(`aaaaaa${boundary}bbbbbb`, 10), [`aaaaaa${boundary}`, 'bbbbbb'])
  }
  assert.deepEqual(splitText('1234567890', 10), ['1234567890'])
})

test('长文本流式入口应逐段展示最终结果，缓存命中也不遗漏增量', async () => {
  const calls: string[] = []
  const runtime = runtimeFor(calls)
  const source = `${'a'.repeat(4999)}。tail`
  for (let i = 0; i < 2; i += 1) {
    const deltas: string[] = []
    const output = await runtime.translateStream(source, settings, null, null, { onDelta: (delta) => deltas.push(delta) })
    assert.deepEqual(deltas, ['译文1', '\n译文2'])
    assert.equal(deltas.join(''), output.translation)
  }
  assert.equal(calls.length, 2)
  await runtime.translateStream(source, settings, null, null, { bypassCache: true, onDelta: () => {} })
  assert.equal(calls.length, 4)
})

test('长文本取消后应停止后续分段请求和增量回填', async () => {
  const calls: string[] = []
  const runtime = runtimeFor(calls)
  const controller = new AbortController()
  const deltas: string[] = []
  await assert.rejects(runtime.translateStream(`${'a'.repeat(4999)}。tail`, settings, null, null, {
    signal: controller.signal,
    onDelta: (delta) => { deltas.push(delta); controller.abort() }
  }), { name: 'AbortError' })
  assert.equal(calls.length, 1)
  assert.deepEqual(deltas, ['译文1'])
})

test('后续段全部通道失败时应报错而非返回不完整成功结果', async () => {
  let calls = 0
  const runtime = new TranslationRuntime({ fetch: async () => {
    calls += 1
    if (calls === 1) return Response.json({ code: 200, data: '第一段译文' })
    throw new Error('模拟网络失败')
  } })
  const deltas: string[] = []
  await assert.rejects(runtime.translateStream(`${'a'.repeat(4999)}。${'b'.repeat(5000)}`, settings, null, null, {
    onDelta: (delta) => deltas.push(delta)
  }), /模拟网络失败/u)
  assert.deepEqual(deltas, ['第一段译文'])
})

test('短文本降级通道长度不足时仍应跳过而不是截断请求', async () => {
  const urls: string[] = []
  const runtime = new TranslationRuntime({ fetch: async (url) => {
    urls.push(String(url))
    throw new Error('模拟失败')
  } })
  await assert.rejects(runtime.translate('长'.repeat(2100), normalizeSettings({ schemaVersion: 12 })))
  assert.equal(urls.some((url) => url.includes('translate.googleapis.com')), false)
  assert.equal(urls.some((url) => url.includes('mymemory.translated.net')), false)
})
