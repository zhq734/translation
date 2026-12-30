import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createDocumentWorkerProductionDependencies,
  type DocumentWorkerTranslationRpc,
  type DocumentWorkerTranslationRpcRequest
} from '../../../../../../src/main/contexts/document/application/worker/documentWorkerProductionDependenciesFactory.ts'
import type { DocumentModel } from '../../../../../../src/shared/contexts/document/domain/documentTypes.ts'

/**
 * 创建最小生产依赖选项。
 * @param translationRpc 翻译 RPC 替身。
 * @returns 可创建生产依赖的选项。
 * @author zhenghq
 */
function options(translationRpc: DocumentWorkerTranslationRpc) {
  return {
    userDataPath: '/tmp/document-worker-user-data',
    appPath: '/tmp/document-worker-app',
    resourcesPath: '/tmp/document-worker-resources',
    isPackaged: false,
    ocrLang: 'eng',
    ocrEnginePreference: 'system' as const,
    ocrScale: 1,
    ocrTesseractEnabled: false,
    translationRpc,
    platform: 'darwin' as const,
    isWindows7Runtime: () => false,
    createOcrEngines: () => ({})
  }
}

test('生产依赖应把真实任务上下文、语言对与增量透传到翻译 RPC', async () => {
  const requests: DocumentWorkerTranslationRpcRequest[] = []
  const rpc: DocumentWorkerTranslationRpc = {
    async translate(request, signal, onDelta) {
      requests.push(request)
      assert.equal(signal.aborted, false)
      onDelta('译')
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 3
  }
  const dependencies = createDocumentWorkerProductionDependencies(options(rpc))
  const deltas: string[] = []
  const translation = await dependencies.translate(
    'hello',
    new AbortController().signal,
    { sourceLang: 'EN', targetLang: 'ZH' },
    (delta) => deltas.push(delta),
    { jobId: 'job-production', generation: 9 }
  )

  assert.equal(translation, '译文')
  assert.deepEqual(deltas, ['译'])
  assert.equal(requests.length, 1)
  assert.equal(requests[0]?.jobId, 'job-production')
  assert.equal(requests[0]?.generation, 9)
  assert.deepEqual(requests[0]?.languagePair, { sourceLang: 'EN', targetLang: 'ZH' })
  assert.equal(typeof requests[0]?.requestId, 'string')
  assert.ok(requests[0]?.requestId)
})

test('生产依赖应为相同文本在不同任务代际生成不同请求标识', async () => {
  const requestIds: string[] = []
  const rpc: DocumentWorkerTranslationRpc = {
    async translate(request) {
      requestIds.push(request.requestId)
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 1
  }
  const dependencies = createDocumentWorkerProductionDependencies(options(rpc))
  const signal = new AbortController().signal
  const languagePair = { sourceLang: 'EN', targetLang: 'ZH' } as const

  await dependencies.translate('same', signal, languagePair, undefined, { jobId: 'job-a', generation: 1 })
  await dependencies.translate('same', signal, languagePair, undefined, { jobId: 'job-a', generation: 2 })

  assert.equal(new Set(requestIds).size, 2)
})

test('生产依赖应默认以 1 个并发执行文档 OCR', () => {
  const rpc: DocumentWorkerTranslationRpc = {
    async translate() {
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 1
  }
  const dependencies = createDocumentWorkerProductionDependencies(options(rpc))

  assert.equal(dependencies.getOcrConcurrency?.(), 1)
})

test('生产依赖应透传动态文件、页数与 OCR 图片预算', () => {
  const rpc: DocumentWorkerTranslationRpc = {
    async translate() {
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 1
  }
  const glossary = {
    entries: [{ source: 'hello', target: '你好' }]
  }
  const cache = new Map<string, unknown>()
  const dependencies = createDocumentWorkerProductionDependencies({
    ...options(rpc),
    maxFileBytes: 512 * 1024 * 1024,
    maxPages: 1500,
    maxOcrImages: 800,
    glossary: () => glossary,
    readTranslationCache: async (_jobId, _generation, key) => cache.get(key) ?? null,
    writeTranslationCache: async (_jobId, _generation, key, value) => {
      cache.set(key, value)
    },
    getParserVersion: () => 'parser-v9'
  })

  assert.equal(dependencies.getMaxFileBytes?.(), 512 * 1024 * 1024)
  assert.equal(dependencies.getMaxOcrImages?.(), 800)
  assert.deepEqual(dependencies.getGlossary?.(), glossary)
  assert.equal(dependencies.getParserVersion?.(), 'parser-v9')
})

test('生产依赖应透传显式文档 OCR 并发配置', () => {
  const rpc: DocumentWorkerTranslationRpc = {
    async translate() {
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 1
  }
  const dependencies = createDocumentWorkerProductionDependencies({
    ...options(rpc),
    ocrConcurrency: 3
  })

  assert.equal(dependencies.getOcrConcurrency?.(), 3)
})

test('生产依赖应把最大页数预算透传给解析器', async () => {
  const rpc: DocumentWorkerTranslationRpc = {
    async translate() {
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 1
  }
  const calls: unknown[] = []
  const dependencies = createDocumentWorkerProductionDependencies({
    ...options(rpc),
    maxPages: 1500,
    parseDocument: (async (_input, parseOptions) => {
      calls.push(parseOptions)
      return {
        schemaVersion: 1,
        documentId: 'parse-budget',
        source: {
          path: '/tmp/parse-budget.txt',
          fileName: 'parse-budget.txt',
          format: 'txt',
          sha256: 'hash',
          size: 1
        },
        pages: [],
        assets: [],
        warnings: [],
        metadata: { direction: 'ltr' }
      } as DocumentModel
    }) as never
  })

  await dependencies.parse({
    path: '/tmp/parse-budget.txt',
    fileName: 'parse-budget.txt',
    format: 'txt',
    sha256: 'hash',
    bytes: new Uint8Array([1])
  }, new AbortController().signal)

  assert.equal(calls.length, 1)
  assert.equal((calls[0] as { maxPages?: number }).maxPages, 1500)
})

test('生产依赖应把取消信号、文字层与进度传给译文 PDF 导出器', async () => {
  const rpc: DocumentWorkerTranslationRpc = {
    async translate() {
      return '译文'
    },
    getModelFingerprint: () => 'model:test',
    getTranslationConcurrency: () => 1
  }
  const calls: Array<Record<string, unknown>> = []
  const model = {
    schemaVersion: 1,
    documentId: 'production-export',
    source: {
      path: '/tmp/production-export.txt',
      fileName: 'production-export.txt',
      format: 'txt',
      sha256: 'hash',
      size: 1
    },
    pages: [],
    assets: [],
    warnings: [],
    metadata: { direction: 'ltr' }
  } as DocumentModel
  const signal = new AbortController().signal
  const dependencies = createDocumentWorkerProductionDependencies({
    ...options(rpc),
    exportDocumentToPdf: async (...args) => {
      calls.push({ args })
      return { bytes: new Uint8Array([1]), warnings: [] }
    }
  } as never)

  await dependencies.exportPdf(
    model,
    { loadFontBytes: async () => null, loadAssetBytes: async () => null },
    {
      textLayer: true,
      sourceOnly: false,
      signal,
      onProgress: () => undefined
    }
  )

  assert.equal(calls.length, 1)
  const args = calls[0]?.args as unknown[]
  assert.equal(args[0], model)
  assert.deepEqual(args[2], {
    includeOcrTextLayer: true,
    signal,
    onProgress: args[2] && (args[2] as { onProgress?: unknown }).onProgress
  })
  assert.equal(typeof (args[2] as { onProgress?: unknown }).onProgress, 'function')
})
