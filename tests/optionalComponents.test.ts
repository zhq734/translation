import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import test from 'node:test'
import { OptionalComponents, parseComponentCatalog } from '../src/main/optionalComponents.ts'

const bytes = Buffer.from('test-model')
const fixture = {
  schemaVersion: 1,
  components: [{ id: 'paddle-models', version: '1', license: 'MIT', files: ['ch_PP-OCRv4_det_infer.onnx', 'ch_PP-OCRv4_rec_infer.onnx', 'ppocr_keys_v1.txt', 'GUTEN-OCR-LICENSE.txt'].map(path => ({
    path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'),
    url: 'https://github.com/zhq734/translation/releases/download/components-v1/det.onnx'
  })) }]
}

/** 创建隔离缓存和受控网络依赖；参数为覆盖项，返回资源管理器及清理函数。@author zhenghq */
async function setup(overrides: Record<string, unknown> = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'optional-components-'))
  let requests = 0
  const service = new OptionalComponents({ userDataPath: directory, catalog: fixture, fetch: async () => {
    requests++
    return new Response(bytes)
  }, ...overrides })
  return { service, directory, requests: () => requests, clean: () => rm(directory, { recursive: true, force: true }) }
}

/** 校验纯资源的受信任边界；无参数、无返回值。@author zhenghq */
test('组件清单拒绝未知 ID、路径穿越、可执行资源、非官方地址与异常大小', () => {
  assert.equal(parseComponentCatalog(fixture).components.length, 1)
  for (const patch of [
    { path: '../det.onnx' }, { path: 'a/../../det.onnx' }, { path: 'a\\det.onnx' },
    { path: '/tmp/det.onnx' }, { path: 'evil.node' }, { path: 'a.js' },
    { url: 'http://github.com/zhq734/translation/releases/download/v1/det.onnx' },
    { url: 'https://github.com/attacker/repo/releases/download/v1/det.onnx' },
    { url: 'https://github.com/zhq734/translation/releases/download/latest/det.onnx?token=a' },
    { size: -1 }, { size: 9999999999 }, { sha256: 'bad' }
  ]) {
    const bad = structuredClone(fixture)
    Object.assign(bad.components[0]!.files[0]!, patch)
    assert.throws(() => parseComponentCatalog(bad))
  }
  assert.throws(() => parseComponentCatalog({ ...fixture, components: [{ ...fixture.components[0], files: fixture.components[0]!.files.slice(1) }] }))
  assert.throws(() => parseComponentCatalog({ ...fixture, components: [{ ...fixture.components[0], id: 'shell' }] }))
  assert.throws(() => parseComponentCatalog({ ...fixture, components: [{ ...fixture.components[0], version: '../2' }] }))
})

/** 启动只读取本地资源，下载必须经过确认，并合并并发请求；无参数、无返回值。@author zhenghq */
test('离线启动零网络请求；确认后下载、原子安装并复用缓存', async () => {
  const env = await setup()
  try {
    assert.equal(await env.service.installed('paddle-models'), null)
    assert.equal(env.requests(), 0)
    assert.equal(await env.service.ensure('paddle-models', async () => false), null)
    assert.equal(env.requests(), 0)
    let confirmations = 0
    const confirm = async () => { confirmations++; return true }
    const [first, second] = await Promise.all([
      env.service.ensure('paddle-models', confirm), env.service.ensure('paddle-models', confirm)
    ])
    assert.equal(confirmations, 1)
    assert.equal(first, second)
    assert.equal(env.requests(), 4)
    assert.deepEqual(await readFile(join(first!, 'ch_PP-OCRv4_det_infer.onnx')), bytes)
    await env.service.ensure('paddle-models', confirm)
    assert.equal(env.requests(), 4)
    await writeFile(join(first!, 'ch_PP-OCRv4_det_infer.onnx'), 'corrupted!')
    assert.equal(await env.service.installed('paddle-models'), null)
    await env.service.ensure('paddle-models', confirm)
    assert.equal(env.requests(), 8)
  } finally { await env.clean() }
})

/** 检查失败、取消、磁盘不足及重试边界，不能留下可见的半成品；无参数、无返回值。@author zhenghq */
test('损坏、超长、取消、磁盘不足均不提交；重试可以成功', async () => {
  for (const body of [Buffer.from('wrong-size'), Buffer.alloc(bytes.length), Buffer.alloc(bytes.length + 1)]) {
    const env = await setup({ fetch: async () => new Response(body) })
    try {
      await assert.rejects(env.service.ensure('paddle-models', async () => true))
      assert.equal(await env.service.installed('paddle-models'), null)
      assert.equal((await readdir(join(env.directory, 'components'))).some(name => name.startsWith('.staging-')), false)
    } finally { await env.clean() }
  }
  const env = await setup({ freeBytes: async () => 0 })
  try {
    await assert.rejects(env.service.ensure('paddle-models', async () => true), /disk space/u)
    assert.equal(env.requests(), 0)
  } finally { await env.clean() }
  let attempts = 0
  const cancelled = await setup({ fetch: async (_url: string, init: RequestInit) => {
    attempts++
    if (attempts > 1) return new Response(bytes)
    return new Promise<Response>((_resolve, reject) => {
      init.signal!.addEventListener('abort', () => reject(new Error('cancelled')), { once: true })
    })
  } })
  try {
    const pending = cancelled.service.ensure('paddle-models', async () => true)
    while (attempts === 0) await new Promise(resolve => setTimeout(resolve, 5))
    cancelled.service.cancel('paddle-models')
    await assert.rejects(pending)
    assert.equal(await cancelled.service.installed('paddle-models'), null)
    assert.ok(await cancelled.service.ensure('paddle-models', async () => true))
  } finally { await cancelled.clean() }
})

/** 缓存遵循指定 userData，不覆盖旧版本且拒绝链接资源；无参数、无返回值。@author zhenghq */
test('便携 userData 隔离、旧版本保留和符号链接校验', async () => {
  const env = await setup()
  const other = await setup()
  try {
    const old = join(env.directory, 'components', 'paddle-models-previous')
    await mkdir(old, { recursive: true })
    await writeFile(join(old, 'keep.txt'), 'old-version')
    const installed = await env.service.ensure('paddle-models', async () => true)
    assert.equal(installed, join(env.directory, 'components', 'paddle-models-1'))
    assert.equal(await other.service.installed('paddle-models'), null)
    assert.equal(await readFile(join(old, 'keep.txt'), 'utf8'), 'old-version')
    const path = join(installed!, 'ch_PP-OCRv4_det_infer.onnx')
    const external = join(env.directory, 'external.onnx')
    await writeFile(external, bytes)
    await rm(path)
    await symlink(external, path)
    assert.equal(await env.service.installed('paddle-models'), null)
    await env.service.ensure('paddle-models', async () => true)
    assert.deepEqual(await readFile(external), bytes)
    await rm(installed!, { recursive: true })
    await symlink(old, installed!, 'junction')
    assert.equal(await env.service.installed('paddle-models'), null)
    await env.service.ensure('paddle-models', async () => true)
    assert.equal(await readFile(join(old, 'keep.txt'), 'utf8'), 'old-version')
  } finally { await env.clean(); await other.clean() }
})
