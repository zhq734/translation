import { readSettingsSource } from '../../../../helpers/settingsSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { recognizeAdaptiveOcr } from '../../../../../src/main/contexts/ocr/application/adaptiveOcr.ts'
import { OcrDispatcher } from '../../../../../src/main/contexts/ocr/application/ocrDispatcher.ts'
import { createLazyPaddleEngine } from '../../../../../src/main/contexts/ocr/infrastructure/optionalPaddleOcr.ts'
import { adaptComponentWorkerPort, createComponentRpcClient, registerComponentRpcHost } from '../../../../../src/main/contexts/core/application/optionalComponentRpc.ts'
import { OcrEngineError } from '../../../../../src/shared/contexts/ocr/domain/ocrEngine.ts'

/** 状态和安装共用发布策略，候选必须标明开发用途；无参数、无返回值。@author zhenghq */
test('Paddle 设置列表复用下载门禁并展示候选提示', () => {
  const service = readFileSync('src/main/contexts/core/application/optionalComponentService.ts', 'utf8')
  const settings = readSettingsSource()
  assert.match(service, /manager\.unavailableReason\(id\)/u)
  assert.match(service, /components\.runtimeCandidate/u)
  assert.match(service, /state: unavailable \? 'unavailable'/u)
  assert.match(settings, /button\.disabled = status\.state === 'unavailable'/u)
})

/** 模型只在调度到 Paddle 时准备，取消可恢复且成功后复用；无参数、无返回值。@author zhenghq */
test('Paddle 按功能延迟准备，不因构造或系统 OCR 自动下载', async () => {
  let prepares = 0
  const engine = createLazyPaddleEngine(async () => { prepares++; return prepares === 1 ? null : '/cache' }, () => ({
    id: 'paddle', isAvailable: async () => true, recognize: async () => ({ text: 'ok', lines: [], engine: 'paddle' })
  }))
  assert.equal(prepares, 0)
  assert.equal(await engine.isAvailable(), false)
  assert.equal(await engine.isAvailable(), true)
  assert.equal(await engine.isAvailable(), true)
  assert.equal(prepares, 2)
})

for (const failure of ['cancel', 'download-error'] as const) {
  /** 验证取消或下载失败不被换图重试，但下次主动识别仍可准备组件；无参数、无返回值。@author zhenghq */
  test(`Paddle ${failure} 同次识别只准备一次，下次操作可重试`, async () => {
    let prepares = 0
    const paddle = createLazyPaddleEngine(async allowDownload => {
      assert.equal(allowDownload, true)
      prepares++
      if (failure === 'download-error') throw new Error('download failed: HTTP 404')
      return null
    })
    const dispatcher = new OcrDispatcher({ platform: 'darwin', engines: { paddle } })
    for (let attempt = 1; attempt <= 2; attempt++) {
      await assert.rejects(recognizeAdaptiveOcr({ imageBytes: Buffer.from('image'), maxScale: 2 }, {
        createBaseline: bytes => Buffer.from(bytes),
        createFallback: () => { throw new Error('不应生成备用图片') },
        recognize: imageBytes => dispatcher.recognize({ imageBytes }, 'paddle')
      }), error => {
        assert.ok(error instanceof OcrEngineError)
        assert.equal(error.code, 'engine-unavailable')
        if (failure === 'download-error') assert.match(error.message, /download failed: HTTP 404/u)
        return true
      })
      assert.equal(prepares, attempt)
    }
  })
}

/** Worker 只能请求固定组件，拒绝未知 ID，释放后不接受请求；无参数、无返回值。@author zhenghq */
test('文档组件 RPC 只允许固定 ID 并返回受控结果', async () => {
  const hostListeners = new Set<(value: unknown) => void>()
  const clientListeners = new Set<(value: unknown) => void>()
  const requests: string[] = []
  const host = {
    on: (_event: 'message', listener: (value: unknown) => void) => { hostListeners.add(listener) },
    off: (_event: 'message', listener: (value: unknown) => void) => { hostListeners.delete(listener) },
    postMessage: (value: unknown) => { for (const listener of clientListeners) listener(value) }
  }
  const client = createComponentRpcClient({
    on: (_event, listener) => { clientListeners.add(listener) },
    off: (_event, listener) => { clientListeners.delete(listener) },
    postMessage: value => { for (const listener of hostListeners) listener(value) }
  })
  const stop = registerComponentRpcHost(host, async id => { requests.push(id); return '/cache' })
  assert.equal(await client.prepare('paddle-models'), '/cache')
  hostListeners.forEach(listener => listener({ type: 'component-request', requestId: 'invalid', id: 'shell' }))
  assert.deepEqual(requests, ['paddle-models'])
  client.dispose()
  stop()
  assert.equal(hostListeners.size, 0)
  assert.equal(clientListeners.size, 0)
})

/** 复用真实任务协议路由验证资源请求和结果互不干扰；无参数、无返回值。@author zhenghq */
test('组件 RPC 经 utility 消息适配器不会触发任务协议错误，释放可结束等待', async () => {
  const { DocumentWorkerHost } = await import('../../../../../src/main/documentWorker.ts')
  const { DocumentWorkerClient } = await import('../../../../../src/main/contexts/document/application/worker/documentWorkerClient.ts')
  const hostListeners = new Set<(value: unknown) => void>()
  const workerListeners = new Set<(value: { data: unknown }) => void>()
  const errors: unknown[] = []
  const process = {
    on: (event: string, listener: (value: unknown) => void) => { if (event === 'message') hostListeners.add(listener) },
    off: (event: string, listener: (value: unknown) => void) => { if (event === 'message') hostListeners.delete(listener) },
    kill: () => true,
    postMessage: (value: unknown) => { for (const listener of workerListeners) listener({ data: value }) }
  }
  const port = {
    on: (_event: 'message', listener: (value: { data: unknown }) => void) => { workerListeners.add(listener) },
    off: (_event: 'message', listener: (value: { data: unknown }) => void) => { workerListeners.delete(listener) },
    postMessage: (value: unknown) => { for (const listener of hostListeners) listener(value) }
  }
  const taskClient = new DocumentWorkerClient(process, { onMessage: value => errors.push(value), onError: value => errors.push(value) })
  const taskHost = new DocumentWorkerHost({ execute: async () => { throw new Error('must not run') } }, value => errors.push(value))
  const route = (event: { data: unknown }): void => { void taskHost.handle(event.data) }
  port.on('message', route)
  const rpc = createComponentRpcClient(adaptComponentWorkerPort(port))
  let finish: ((path: string | null) => void) | undefined
  const stop = registerComponentRpcHost(process, () => new Promise(resolve => { finish = resolve }))
  const first = rpc.prepare('pdf-font')
  finish!('/verified/font')
  assert.equal(await first, '/verified/font')
  assert.deepEqual(errors, [])
  await new Promise(resolve => setImmediate(resolve))
  const pending = rpc.prepare('paddle-models')
  rpc.dispose()
  assert.equal(await pending, null)
  stop()
  finish!(null)
  taskClient.dispose()
  taskHost.dispose()
  port.off('message', route)
  assert.equal(hostListeners.size, 0)
  assert.equal(workerListeners.size, 0)
})

/** 自动识别只检查缓存，显式选择才允许准备下载；无参数、无返回值。@author zhenghq */
test('自动降级不得授权 Paddle 下载，显式选择可以授权', async () => {
  const { OcrDispatcher } = await import('../../../../../src/main/contexts/ocr/application/ocrDispatcher.ts')
  const authorizations: boolean[] = []
  const paddle = createLazyPaddleEngine(async allowDownload => {
    authorizations.push(allowDownload)
    return null
  })
  const dispatcher = new OcrDispatcher({ platform: 'darwin', engines: { paddle } })
  const input = { image: Buffer.alloc(0), lang: 'auto', timeoutMs: 1000 }
  await assert.rejects(dispatcher.recognize(input as never, 'auto'))
  await assert.rejects(dispatcher.recognize(input as never, 'paddle'))
  assert.deepEqual(authorizations, [false, true])
})

/** 主/文档共用入口必须先准备运行时，再准备模型，拒绝时不继续；无参数、无返回值。@author zhenghq */
test('Paddle 整套组件入口不再只下载模型且保留下载授权', async () => {
  const { createOptionalPaddleEngine } = await import('../../../../../src/main/contexts/ocr/infrastructure/paddleRuntime.ts')
  const requests: Array<[string, boolean]> = []
  const engine = createOptionalPaddleEngine(async (id, allow) => {
    requests.push([id, allow])
    return null
  }, false)
  assert.equal(await engine.isAvailable(false), false)
  assert.equal(await engine.isAvailable(true), false)
  assert.deepEqual(requests, [['paddle-runtime', false], ['paddle-runtime', true]])
})

/** 跨进程查询不能丢失禁止下载标志；无参数、无返回值。@author zhenghq */
test('文档 RPC 往返保留 allowDownload=false', async () => {
  const hostListeners = new Set<(value: unknown) => void>()
  const clientListeners = new Set<(value: unknown) => void>()
  const received: unknown[] = []
  const stop = registerComponentRpcHost({
    on: (_event, listener) => { hostListeners.add(listener) },
    off: (_event, listener) => { hostListeners.delete(listener) },
    postMessage: value => { for (const listener of clientListeners) listener(value) }
  }, async (id, allow) => { received.push([id, allow]); return null })
  const client = createComponentRpcClient({
    on: (_event, listener) => { clientListeners.add(listener) },
    off: (_event, listener) => { clientListeners.delete(listener) },
    postMessage: value => { for (const listener of hostListeners) listener(value) }
  })
  try {
    assert.equal(await client.prepare('paddle-runtime', false), null)
    assert.deepEqual(received, [['paddle-runtime', false]])
  } finally { client.dispose(); stop() }
})
