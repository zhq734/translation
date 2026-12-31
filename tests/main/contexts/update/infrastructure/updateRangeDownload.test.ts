import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import {
  downloadSegments,
  parseRangeProbe,
  planDownloadSegments,
  MAX_DOWNLOAD_CONCURRENCY,
  MINIMUM_SEGMENT_SIZE
} from '../../../../../src/main/contexts/update/infrastructure/updateRangeDownload.ts'
import type { DownloadResumeSegment } from '../../../../../src/main/contexts/update/application/updateDownloadResume.ts'
import { setMainMessageTranslator } from '../../../../../src/main/contexts/core/application/messages.ts'
import { translatorForTest } from '../../../../helpers/i18n.ts'

// 更新下载错误文案默认跟随主进程界面语言；这里固定为中文以覆盖原有断言。
setMainMessageTranslator(translatorForTest('zh-CN'))

test('Range 探测在返回 206 且声明支持字节范围时应启用分片', () => {
  assert.deepEqual(
    parseRangeProbe({
      status: 206,
      acceptRanges: 'bytes',
      contentRange: 'bytes 0-0/104857600'
    }),
    { supported: true, total: 104_857_600 }
  )
})

test('Range 探测在状态码不是 206 时应回退单流', () => {
  assert.deepEqual(
    parseRangeProbe({ status: 200, acceptRanges: 'bytes', contentRange: 'bytes 0-0/1000' }),
    { supported: false, total: 0 }
  )
})

test('Range 探测在未声明 Accept-Ranges 时应回退单流', () => {
  assert.deepEqual(
    parseRangeProbe({ status: 206, acceptRanges: 'none', contentRange: 'bytes 0-0/1000' }),
    { supported: false, total: 0 }
  )
  assert.deepEqual(
    parseRangeProbe({ status: 206, acceptRanges: null, contentRange: 'bytes 0-0/1000' }),
    { supported: false, total: 0 }
  )
})

test('Range 探测缺少可信总长度时应回退单流', () => {
  assert.deepEqual(
    parseRangeProbe({ status: 206, acceptRanges: 'bytes', contentRange: null }),
    { supported: false, total: 0 }
  )
  assert.deepEqual(
    parseRangeProbe({ status: 206, acceptRanges: 'bytes', contentRange: 'bytes 0-0/*' }),
    { supported: false, total: 0 }
  )
})

test('Range 探测应接受清单提供的总长度作为兜底', () => {
  assert.deepEqual(
    parseRangeProbe({
      status: 206,
      acceptRanges: 'bytes',
      contentRange: 'bytes 0-0/*',
      manifestSize: 104_857_600
    }),
    { supported: true, total: 104_857_600 }
  )
})

test('分片规划应按并发上限覆盖完整字节区间且不重叠', () => {
  const total = 100 * 1024 * 1024
  const segments = planDownloadSegments(total, MAX_DOWNLOAD_CONCURRENCY)

  assert.ok(
    segments.length > MAX_DOWNLOAD_CONCURRENCY,
    '应生成动态任务队列，避免下载后期固定大分片陆续耗尽后并发下降'
  )
  assert.equal(segments[0].start, 0)
  assert.equal(segments[segments.length - 1].end, total - 1)
  for (let index = 1; index < segments.length; index += 1) {
    assert.equal(segments[index].start, segments[index - 1].end + 1)
  }
  const covered = segments.reduce((sum, segment) => sum + (segment.end - segment.start + 1), 0)
  assert.equal(covered, total)
  assert.ok(segments.every((segment) => segment.completed === 0))
})

test('分片规划应保证每个分片不小于最小分片体积', () => {
  const total = MINIMUM_SEGMENT_SIZE * 2 + 1024
  const segments = planDownloadSegments(total, 4)

  assert.equal(segments.length, 2, '总长度只够两个最小分片时不应切成四片')
  assert.ok(segments.every((segment) => segment.end - segment.start + 1 >= MINIMUM_SEGMENT_SIZE))
})

test('分片规划在更新包过小时应退化为单个分片', () => {
  const segments = planDownloadSegments(1024, 4)

  assert.deepEqual(segments, [{ start: 0, end: 1023, completed: 0 }])
  assert.deepEqual(planDownloadSegments(0, 4), [])
})

test('分片并发上限应为固定小值，避免触发下载源限流', () => {
  assert.equal(MAX_DOWNLOAD_CONCURRENCY, 8)
})

/**
 * 创建分片下载测试用的临时文件路径。
 * @returns 临时文件路径与清理函数。
 * @author zhenghq
 */
async function createTemporaryTarget(): Promise<{
  path: string
  cleanup: () => Promise<void>
}> {
  const directory = await mkdtemp(join(tmpdir(), 'selection-translator-segments-'))
  return {
    path: join(directory, 'update.dmg.part'),
    cleanup: async () => rm(directory, { recursive: true, force: true })
  }
}

/**
 * 生成可预测内容的测试数据。
 * @param length 数据长度。
 * @returns 每字节等于索引取模 251 的数据。
 * @author zhenghq
 */
function buildContent(length: number): Uint8Array {
  const content = new Uint8Array(length)
  for (let index = 0; index < length; index += 1) content[index] = index % 251
  return content
}

/**
 * 将总长度均分为指定数量的测试分片，不受生产最小分片体积限制。
 * @param total 总字节数。
 * @param count 分片数量。
 * @returns 测试用分片列表。
 * @author zhenghq
 */
function buildTestSegments(total: number, count: number): DownloadResumeSegment[] {
  const size = Math.ceil(total / count)
  const segments: DownloadResumeSegment[] = []
  for (let start = 0; start < total; start += size) {
    segments.push({ start, end: Math.min(start + size, total) - 1, completed: 0 })
  }
  return segments
}

/**
 * 从 Range 请求头解析起止偏移。
 * @param init 请求参数。
 * @returns 起止偏移。
 * @author zhenghq
 */
function parseRangeHeader(init?: RequestInit): { start: number; end: number } {
  const range = new Headers(init?.headers ?? {}).get('range') ?? ''
  const matched = /bytes=(\d+)-(\d+)/u.exec(range)
  if (!matched) throw new Error(`分片请求必须携带完整 Range，实际：${range}`)
  return { start: Number(matched[1]), end: Number(matched[2]) }
}

test('分片下载结果应与顺序下载字节一致且长度等于声明总长度', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(10_000)

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments: buildTestSegments(content.byteLength, 4),
      concurrency: 4,
      fetch: async (_url, init) => {
        const { start, end } = parseRangeHeader(init)
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    const written = await readFile(path)
    assert.equal(written.byteLength, content.byteLength)
    assert.equal(Buffer.from(content).equals(written), true)
  } finally {
    await cleanup()
  }
})

test('单个分片失败后应只重试该分片的剩余部分', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const requestedRanges: string[] = []
  let failuresInjected = 0

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments: buildTestSegments(content.byteLength, 4),
      concurrency: 4,
      maxRetries: 3,
      fetch: async (_url, init) => {
        const { start, end } = parseRangeHeader(init)
        requestedRanges.push(`${start}-${end}`)
        if (start === 1000 && failuresInjected === 0) {
          failuresInjected += 1
          throw new Error('连接被重置')
        }
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
    assert.equal(requestedRanges.filter((range) => range === '1000-1999').length, 2)
    assert.equal(requestedRanges.filter((range) => range === '0-999').length, 1)
  } finally {
    await cleanup()
  }
})

test('分片请求超时应中断悬挂连接并重试剩余字节', { timeout: 2000 }, async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 1)
  let attempts = 0
  let firstRequestAborted = false

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 1,
      maxRetries: 2,
      requestTimeoutMs: 20,
      fetch: (_url, init) => new Promise<Response>((resolve) => {
        attempts += 1
        if (attempts === 1) {
          init?.signal?.addEventListener('abort', () => {
            firstRequestAborted = true
            resolve(new Response(Buffer.alloc(0), { status: 206 }))
          }, { once: true })
          return
        }
        resolve(new Response(content, { status: 206 }))
      })
    })

    assert.equal(firstRequestAborted, true, '请求超时后必须中断悬挂连接')
    assert.equal(attempts, 2, '超时后应重试该分片')
    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
  } finally {
    await cleanup()
  }
})

test('分片读取超时应取消死响应流并重试剩余字节', { timeout: 2000 }, async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 1)
  let attempts = 0
  let stalledStreamCancelled = false

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 1,
      maxRetries: 2,
      readTimeoutMs: 20,
      fetch: async (_url, init) => {
        attempts += 1
        if (attempts === 1) {
          const stalledBody = new ReadableStream<Uint8Array>({
            pull: () => new Promise<ReadonlyArray<Uint8Array>>(() => {
              // 故意不 resolve，模拟已经建立但永远不再输出数据的响应流。
            }),
            cancel: async () => {
              stalledStreamCancelled = true
            }
          })
          return new Response(stalledBody, { status: 206 })
        }
        return new Response(content, { status: 206 })
      }
    })

    assert.equal(stalledStreamCancelled, true, '读取超时后必须取消死响应流')
    assert.equal(attempts, 2, '读取超时后应重试该分片')
    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
  } finally {
    await cleanup()
  }
})

test('分片响应头返回后持续收到数据时不应被请求超时误中断', { timeout: 2000 }, async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(96)
  const chunks = Array.from({ length: 8 }, (_, index) =>
    content.slice(index * 12, (index + 1) * 12)
  )
  let chunkIndex = 0

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-win-x64.exe',
      temporaryPath: path,
      total: content.byteLength,
      segments: buildTestSegments(content.byteLength, 1),
      concurrency: 1,
      maxRetries: 0,
      requestTimeoutMs: 30,
      readTimeoutMs: 100,
      fetch: async () => new Response(new ReadableStream<Uint8Array>({
        async pull(controller) {
          // 首个数据块故意晚于请求超时到达，但仍在读取超时范围内；
          // 响应头已经返回后，不能再把整体传输耗时算作请求建立超时。
          await new Promise((resolve) => setTimeout(resolve, chunkIndex === 0 ? 50 : 10))
          const chunk = chunks[chunkIndex]
          chunkIndex += 1
          if (chunk) {
            controller.enqueue(chunk)
          } else {
            controller.close()
          }
        }
      }), { status: 206 })
    })

    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
  } finally {
    await cleanup()
  }
})

test('分片请求超时被 Electron 中断时应重试并翻译为中文超时错误', { timeout: 2000 }, async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 1)
  let attempts = 0

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/SelectionTranslator-1.0.4-Setup-x64.exe',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 1,
      maxRetries: 2,
      requestTimeoutMs: 20,
      fetch: (_url, init) => new Promise<Response>((resolve, reject) => {
        attempts += 1
        if (attempts === 1) {
          // 模拟 Electron net.fetch 被自身超时 abort 后抛出的 Chromium 原始
          // AbortError：消息为英文，且错误名不是标准的 AbortError。
          init?.signal?.addEventListener('abort', () => {
            reject(new Error('This operation was aborted'))
          }, { once: true })
          return
        }
        resolve(new Response(content, { status: 206 }))
      })
    })

    assert.equal(attempts, 2, 'Chromium 原始中断错误也必须触发重试')
    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
  } finally {
    await cleanup()
  }
})

test('分片重试耗尽时 Chromium 原始中断错误不应把英文原文抛给用户', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 2)

  try {
    await writeFile(path, Buffer.alloc(0))
    const error = await downloadSegments({
      url: 'https://example.com/SelectionTranslator-1.0.4-Setup-x64.exe',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 2,
      maxRetries: 1,
      fetch: async () => {
        throw new Error('This operation was aborted')
      }
    }).then(() => undefined, (reason: Error) => reason)

    assert.ok(error, '持续中断时应抛出错误')
    assert.doesNotMatch(error.message, /This operation was aborted/u)
    assert.match(error.message, /网络|中断|超时/u)
  } finally {
    await cleanup()
  }
})

test('分片传输被 Chromium 以不完整响应中断时应重试并保留已写入字节', { timeout: 2000 }, async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 1)
  const requestedRanges: string[] = []

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/SelectionTranslator-1.0.4-Setup-x64.exe',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 1,
      maxRetries: 2,
      fetch: async (_url, init) => {
        const { start, end } = parseRangeHeader(init)
        requestedRanges.push(`${start}-${end}`)
        if (requestedRanges.length === 1) {
          // 模拟响应体在传输中途被截断：Electron 会抛出 Chromium 错误码。
          throw new Error('net::ERR_INCOMPLETE_CHUNKED_ENCODING')
        }
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    assert.equal(requestedRanges.length, 2, '不完整响应必须触发重试')
    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
  } finally {
    await cleanup()
  }
})

test('分片重试耗尽时 Chromium 传输截断错误应归一化为中文网络提示', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 1)

  try {
    await writeFile(path, Buffer.alloc(0))
    const error = await downloadSegments({
      url: 'https://example.com/SelectionTranslator-1.0.4-Setup-x64.exe',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 1,
      maxRetries: 1,
      fetch: async () => {
        // 响应体中途被截断时 Electron 抛出的 Chromium 错误码。
        throw new Error('net::ERR_INCOMPLETE_CHUNKED_ENCODING')
      }
    }).then(() => undefined, (reason: Error) => reason)

    assert.ok(error, '持续截断时应抛出错误')
    assert.doesNotMatch(error.message, /ERR_INCOMPLETE_CHUNKED_ENCODING/u)
    assert.match(error.message, /网络连接被中断/u)
  } finally {
    await cleanup()
  }
})

test('分片重试耗尽时应抛出明确错误并保留已完成进度', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 4)

  try {
    await writeFile(path, Buffer.alloc(0))
    await assert.rejects(
      downloadSegments({
        url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
        temporaryPath: path,
        total: content.byteLength,
        segments,
        concurrency: 2,
        maxRetries: 2,
        fetch: async (_url, init) => {
          const { start, end } = parseRangeHeader(init)
          if (start === 3000) throw new Error('分片持续失败')
          return new Response(content.slice(start, end + 1), { status: 206 })
        }
      }),
      /分片下载失败/u
    )

    assert.equal(segments[3].completed, 0)
    assert.ok(
      segments.slice(0, 3).some((segment) => segment.completed > 0),
      '已完成分片的进度必须保留下来供续传'
    )
  } finally {
    await cleanup()
  }
})

test('分片下载的并发连接数不应超过配置上限', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(16_000)
  let active = 0
  let peak = 0

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments: buildTestSegments(content.byteLength, 16),
      concurrency: 4,
      fetch: async (_url, init) => {
        active += 1
        peak = Math.max(peak, active)
        await new Promise((resolve) => setTimeout(resolve, 5))
        active -= 1
        const { start, end } = parseRangeHeader(init)
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    assert.ok(peak > 1, '应确实存在并发下载')
    assert.ok(peak <= 4, `并发连接数不应超过 4，实际峰值 ${peak}`)
  } finally {
    await cleanup()
  }
})

test('分片进度应合计所有分片已完成字节且百分比单调不减', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(8000)
  const percents: number[] = []
  let lastTransferred = 0

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments: buildTestSegments(content.byteLength, 4),
      concurrency: 4,
      onProgress: (progress) => {
        percents.push(progress.percent)
        lastTransferred = progress.transferred
      },
      fetch: async (_url, init) => {
        const { start, end } = parseRangeHeader(init)
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    assert.equal(lastTransferred, content.byteLength)
    for (let index = 1; index < percents.length; index += 1) {
      assert.ok(percents[index] >= percents[index - 1], `百分比不应回退：${percents.join(',')}`)
    }
  } finally {
    await cleanup()
  }
})

test('分片下载应透传调用方请求头并保留 Range 请求头', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const requestHeaders: string[] = []

  try {
    await writeFile(path, Buffer.alloc(0))
    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments: buildTestSegments(content.byteLength, 4),
      concurrency: 4,
      headers: { authorization: 'Bearer update-token' },
      fetch: async (_url, init) => {
        const headers = new Headers(init?.headers ?? {})
        requestHeaders.push(`${headers.get('authorization')}|${headers.get('range')}`)
        const { start, end } = parseRangeHeader(init)
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    assert.equal(requestHeaders.length, 4)
    assert.ok(
      requestHeaders.every((value) => value.startsWith('Bearer update-token|bytes=')),
      `所有分片请求都应透传鉴权头：${requestHeaders.join(', ')}`
    )
  } finally {
    await cleanup()
  }
})

test('分片请求收到 200 响应时不应按分片偏移写入完整文件', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const segments = buildTestSegments(content.byteLength, 4)
  let requestCount = 0

  try {
    await writeFile(path, Buffer.alloc(0))
    await assert.rejects(
      downloadSegments({
        url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
        temporaryPath: path,
        total: content.byteLength,
        segments,
        concurrency: 4,
        maxRetries: 2,
        fetch: async (_url, init) => {
          parseRangeHeader(init)
          requestCount += 1
          // 忽略 Range 的服务器会返回 200 和完整文件，分片下载必须拒绝它。
          return new Response(content, { status: 200 })
        }
      }),
      /分片下载失败/u
    )

    assert.equal(requestCount, 4 * 3, '每个分片都应在重试耗尽前拒绝 200 响应')
    assert.equal(segments.every((segment) => segment.completed === 0), true)
  } finally {
    await cleanup()
  }
})

test('分片下载应支持从各分片已完成偏移续传', async () => {
  const { path, cleanup } = await createTemporaryTarget()
  const content = buildContent(4000)
  const requestedRanges: string[] = []
  const segments = buildTestSegments(content.byteLength, 4)
  segments[0].completed = 400
  segments[2].completed = 1000

  try {
    // 预置已完成字节，模拟上次中断留下的临时文件。
    const partial = Buffer.alloc(content.byteLength)
    Buffer.from(content.slice(0, 400)).copy(partial, 0)
    Buffer.from(content.slice(2000, 3000)).copy(partial, 2000)
    await writeFile(path, partial)

    await downloadSegments({
      url: 'https://example.com/App-1.0.4-mac-arm64.dmg',
      temporaryPath: path,
      total: content.byteLength,
      segments,
      concurrency: 4,
      fetch: async (_url, init) => {
        const { start, end } = parseRangeHeader(init)
        requestedRanges.push(`${start}-${end}`)
        return new Response(content.slice(start, end + 1), { status: 206 })
      }
    })

    assert.equal(requestedRanges.includes('400-999'), true, '第一个分片应只请求剩余字节')
    assert.equal(requestedRanges.includes('3000-2999'), false)
    assert.equal(requestedRanges.includes('0-999'), false, '不应重新下载已完成部分')
    assert.equal(Buffer.from(content).equals(await readFile(path)), true)
  } finally {
    await cleanup()
  }
})
