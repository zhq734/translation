import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm, writeFile, rename, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { OptionalComponents, parsePaddleRuntimeCatalog } from '../src/main/optionalComponents.ts'

/** 构造只用于校验边界的运行时清单；无参数，返回平台清单。@author zhenghq */
function fixture() {
  return { schemaVersion: 1, runtimes: [{
    id: 'paddle-runtime', version: 'v1-0000000000000000', platform: process.platform, arch: process.arch,
    minNapi: 9, releaseReady: false, license: 'SEE-NOTICES',
    files: ['node_modules/@gutenye/ocr-node/build/index.js', 'NOTICES.txt'].map(path => ({
      path, size: 2, sha256: createHash('sha256').update('ok').digest('hex'),
      url: 'https://github.com/zhq734/translation/releases/download/components-paddle-v1/test.bin'
    }))
  }] }
}

/** 原生清单与纯数据隔离并拒绝危险路径及异源地址；无参数、无返回值。@author zhenghq */
test('Paddle 原生清单限制平台、依赖根、路径和官方来源', () => {
  assert.equal(parsePaddleRuntimeCatalog(fixture()).runtimes.length, 1)
  for (const path of ['../escape', 'node_modules/@gutenye/ocr-node/../../escape', '/absolute', 'node_modules/evil/index.js', 'node_modules/sharp\\escape', 'node_modules/sharp/CON', 'node_modules/sharp/file:stream']) {
    const catalog = fixture(); catalog.runtimes[0].files[0].path = path
    assert.throws(() => parsePaddleRuntimeCatalog(catalog), /无效|Invalid/u, path)
  }
  const foreign = fixture(); foreign.runtimes[0].files[0].url = 'https://evil.example/code.js'
  assert.throws(() => parsePaddleRuntimeCatalog(foreign))
})

/** 校验运行时代码缓存、完整性、跨平台隔离及生产发布门禁；无参数、无返回值。@author zhenghq */
test('Paddle 完整运行时复用原子下载，损坏与未审核发布不能加载', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paddle-runtime-test-'))
  try {
    const raw = fixture()
    raw.runtimes[0].releaseReady = true
    const dependencies = { userDataPath: root, catalog: { schemaVersion: 1, components: [] }, runtimeCatalog: raw,
      fetch: async () => new Response('ok'), freeBytes: async () => 1e9 }
    const manager = new OptionalComponents(dependencies)
    assert.equal(await manager.installed('paddle-runtime'), null)
    const directory = await manager.ensure('paddle-runtime', async () => true)
    assert.ok(directory)
    assert.equal(await readFile(join(directory, raw.runtimes[0].files[0].path), 'utf8'), 'ok')
    assert.equal(await manager.installed('paddle-runtime'), directory)
    const packageRoot = join(directory, 'node_modules/@gutenye/ocr-node')
    await rename(packageRoot, `${packageRoot}-original`)
    await symlink(`${packageRoot}-original`, packageRoot, process.platform === 'win32' ? 'junction' : 'dir')
    assert.equal(await manager.installed('paddle-runtime'), null)
    await rm(packageRoot)
    await rename(`${packageRoot}-original`, packageRoot)
    await writeFile(join(directory, 'injected.js'), 'evil')
    assert.equal(await manager.installed('paddle-runtime'), null)
    await rm(join(directory, 'injected.js'))
    await writeFile(join(directory, raw.runtimes[0].files[0].path), 'no')
    assert.equal(await manager.installed('paddle-runtime'), null)
    const packaged = new OptionalComponents({ ...dependencies, runtimeCatalog: fixture(), requireReleaseReady: true })
    await assert.rejects(packaged.ensure('paddle-runtime', async () => true), /发布验证|release validation/u)
    assert.equal(await packaged.installed('paddle-runtime'), null)
    const other = new OptionalComponents({ ...dependencies, arch: process.arch === 'arm64' ? 'x64' : 'arm64' })
    assert.match(other.unavailableReason('paddle-runtime')!, /平台|platform/u)
    assert.throws(() => other.ensure('paddle-runtime', async () => true), /平台|platform/u)
  } finally { await rm(root, { recursive: true, force: true }) }
})

/** 未发布候选即使在开发模式也不能诱导确认或访问不存在的下载；无参数、无返回值。@author zhenghq */
test('开发模式不得确认或下载未发布 Paddle 运行时', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paddle-unpublished-test-'))
  let confirmations = 0
  let requests = 0
  try {
    const manager = new OptionalComponents({
      userDataPath: root, catalog: { schemaVersion: 1, components: [] }, runtimeCatalog: fixture(),
      requireReleaseReady: false,
      fetch: async () => { requests++; throw new Error('不应联网') }
    })
    for (let attempt = 0; attempt < 2; attempt++) {
      await assert.rejects(manager.ensure('paddle-runtime', async () => { confirmations++; return true }), /尚未发布|not been published/u)
    }
    assert.equal(confirmations, 0)
    assert.equal(requests, 0)
  } finally { await rm(root, { recursive: true, force: true }) }
})

/** 已公开候选允许开发验证下载和离线复用，生产环境仍保留发布门禁；无参数、无返回值。@author zhenghq */
test('已公开 Paddle 候选可在开发版安装，正式版仍拒绝下载和加载', async () => {
  const root = await mkdtemp(join(tmpdir(), 'paddle-candidate-test-'))
  let requests = 0
  let confirmations = 0
  try {
    const raw = { schemaVersion: 1, runtimes: [{ ...fixture().runtimes[0], published: true }] }
    const dependencies = { userDataPath: root, catalog: { schemaVersion: 1, components: [] }, runtimeCatalog: raw,
      fetch: async () => { requests++; return new Response('ok') }, freeBytes: async () => 1e9 }
    const dev = new OptionalComponents({ ...dependencies, requireReleaseReady: false })
    assert.equal(dev.unavailableReason('paddle-runtime'), undefined)
    const directory = await dev.ensure('paddle-runtime', async () => { confirmations++; return true })
    assert.ok(directory)
    assert.equal(await dev.installed('paddle-runtime'), directory)
    assert.equal(await dev.ensure('paddle-runtime', async () => { throw new Error('缓存不应再次确认') }), directory)
    assert.equal(requests, 2)
    assert.equal(confirmations, 1)
    const packaged = new OptionalComponents({ ...dependencies, requireReleaseReady: true })
    assert.match(packaged.unavailableReason('paddle-runtime')!, /发布验证|release validation/u)
    assert.equal(await packaged.installed('paddle-runtime'), null)
    await assert.rejects(packaged.ensure('paddle-runtime', async () => { throw new Error('正式版不应确认') }), /发布验证|release validation/u)
    assert.equal(requests, 2)
    const invalid = structuredClone(raw)
    Object.assign(invalid.runtimes[0], { published: 'true' })
    assert.throws(() => parsePaddleRuntimeCatalog(invalid))
  } finally { await rm(root, { recursive: true, force: true }) }
})
