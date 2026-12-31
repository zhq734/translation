import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parsePaddleRuntimeCatalog } from '../../../../../src/main/contexts/core/application/optionalComponents.ts'

/** 真实构建候选包验证平台闭包和许可不被瘦身丢弃；无参数、无返回值。@author zhenghq */
test('Paddle 候选包保留 libvips 第三方归属且永远不会自动获准发布', async () => {
  const { preparePaddleRuntime } = await import(pathToFileURL(resolve('scripts/prepare-paddle-runtime.mjs')).href)
  const output = await mkdtemp(join(tmpdir(), 'paddle-package-'))
  try {
    const catalog = parsePaddleRuntimeCatalog(preparePaddleRuntime(output))
    const entry = catalog.runtimes[0]
    assert.equal(entry.releaseReady, false)
    assert.ok(entry.files.some(file => file.path.endsWith('/sharp/lib/index.js')))
    if (process.platform !== 'win32') {
      const notice = `node_modules/@img/sharp-libvips-${process.platform}-${process.arch}/README.md`
      assert.ok(entry.files.some(file => file.path === notice), 'libvips 第三方许可表必须保留')
      assert.match(await readFile(join(output, 'runtime', notice), 'utf8'), /licen[sc]e/iu)
    }
    assert.match(await readFile(join(output, 'runtime/NOTICES.txt'), 'utf8'), /RELEASE BLOCKED/u)
  } finally { await rm(output, { recursive: true, force: true }) }
})
