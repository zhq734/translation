import assert from 'node:assert/strict'
import test from 'node:test'
import { AiTranslationClient, type AiFetch } from '../../../../../src/main/contexts/ai/application/aiTranslationClient.ts'
import {
  MAX_RETRY_AFTER_MS,
  createAiResponseError,
  parseRetryAfterMs
} from '../../../../../src/main/contexts/ai/infrastructure/aiErrors.ts'
import type { AiProtocol } from '../../../../../src/shared/types.ts'
import { tForTest } from '../../../../helpers/i18n.ts'

/**
 * 构造一个 JSON 响应。
 * @param body 响应体。
 * @param status HTTP 状态码。
 * @returns 可供客户端解析的 Response。
 * @author zhenghq
 */
function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

const baseInput = {
  baseUrl: 'https://api.example.com',
  model: 'gpt-4o',
  text: 'hello',
  sourceLang: 'EN',
  targetLang: 'ZH'
} as const

/**
 * 构造一个可注入网络请求的 AI 翻译客户端。
 * @param fetch 可注入的请求函数。
 * @returns AI 翻译客户端实例。
 * @author zhenghq
 */
function makeClient(fetch: AiFetch): AiTranslationClient {
  return new AiTranslationClient({ fetch, timeoutMs: 200 })
}

test('HTTP 401 应分类为鉴权错误且不含 API Key', async () => {
  const calls: Record<string, string | null>[] = []
  const client = makeClient(async (url, init) => {
    const headers = init?.headers as Record<string, string>
    calls.push({ url: String(url), auth: headers?.['Authorization'] ?? null })
    return jsonResponse({ error: 'invalid api key sk-leak' }, 401)
  })
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-secret' }),
    (error: Error) => {
      assert.equal(error.message, tForTest('en-US', 'ai.error.authentication'))
      assert.equal(error.message.includes('sk-secret'), false)
      assert.equal(error.message.includes('sk-leak'), false)
      return true
    }
  )
  assert.equal(calls[0].auth, 'Bearer sk-secret')
})

test('HTTP 429 应分类为限流错误', async () => {
  const client = makeClient(async () => jsonResponse({ error: 'rate limited' }, 429))
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-x' }),
    (error: Error) => { assert.equal(error.message, tForTest('en-US', 'ai.error.rateLimit')); return true }
  )
})

test('HTTP 429 应保留 Retry-After 建议的等待时间', async () => {
  const client = makeClient(async () => new Response(JSON.stringify({ error: 'rate limited' }), {
    status: 429,
    headers: {
      'Content-Type': 'application/json',
      'Retry-After': '2'
    }
  }))
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-x' }),
    (error: Error & { retryAfterMs?: number }) => {
      assert.equal(error.message, tForTest('en-US', 'ai.error.rateLimit'))
      assert.equal(error.retryAfterMs, 2_000)
      return true
    }
  )
})

/**
 * 校验异常超长的 Retry-After 不会让字幕预览长期停更。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Retry-After 应限制在安全等待上限内', () => {
  assert.equal(parseRetryAfterMs('86400'), MAX_RETRY_AFTER_MS)
  const error = createAiResponseError(429, '86400')
  assert.equal(error.retryAfterMs, MAX_RETRY_AFTER_MS)
})

test('HTTP 404 应分类为模型不存在错误', async () => {
  const client = makeClient(async () => jsonResponse({ error: 'model not found' }, 404))
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-x' }),
    (error: Error) => { assert.equal(error.message, tForTest('en-US', 'ai.error.notFound')); return true }
  )
})

test('空译文应分类为服务错误', async () => {
  const client = makeClient(async () => jsonResponse({ choices: [{ message: { content: '   ' } }] }))
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-x' }),
    (error: Error) => { assert.equal(error.message, tForTest('en-US', 'ai.error.emptyTranslation')); return true }
  )
})

test('响应结构异常应分类为服务错误', async () => {
  const client = makeClient(async () => jsonResponse({ unexpected: true }))
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'ollama', apiKey: null }),
    (error: Error) => { assert.equal(error.message, tForTest('en-US', 'ai.error.emptyTranslation')); return true }
  )
})

test('超时应分类为超时错误且可熔断', async () => {
  const client = makeClient(async () => {
    await new Promise((r) => setTimeout(r, 500))
    return jsonResponse({ message: { content: 'late' } })
  })
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'ollama', apiKey: null }),
    (error: Error) => { assert.equal(error.message, tForTest('en-US', 'ai.error.timeout')); return true }
  )
})

test('网络错误应分类为网络错误且不含 URL', async () => {
  const client = makeClient(async () => { throw new TypeError('fetch failed for https://api.example.com') })
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-x' }),
    (error: Error) => {
      assert.equal(error.message, tForTest('en-US', 'ai.error.network'))
      assert.equal(error.message.includes('https://api.example.com'), false)
      return true
    }
  )
})

test('非 JSON 响应应分类为服务错误', async () => {
  const client = makeClient(async () => new Response('<html>bad gateway</html>', { status: 502, headers: { 'Content-Type': 'text/html' } }))
  await assert.rejects(
    client.translate({ ...baseInput, protocol: 'openai', apiKey: 'sk-x' }),
    (error: Error) => { assert.equal(error.message, tForTest('en-US', 'ai.error.serviceUnavailable')); return true }
  )
})
