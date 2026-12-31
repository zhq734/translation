import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { parseComponentCatalog } from '../../../../../src/main/contexts/core/application/optionalComponents.ts'

assert.equal(spawnSync(process.execPath, ['scripts/prepare-optional-components.mjs', '--check']).status, 0)

/** 定位固定资源或预构建入口；参数为组件 ID、相对路径，返回来源路径。@author zhenghq */
const componentFileSource = (id: string, path: string) => id === 'pdf-font' ? `assets/fonts/${path}` : id === 'paddle-models' ? path.endsWith('LICENSE.txt') ? `assets/ocr/${path}` : `node_modules/@gutenye/ocr-models/assets/${path}` : ['node_modules/canvas/index.js', 'node_modules/pdf-lib/NOTICES.txt', 'node_modules/tesseract.js/src/index.js', 'node_modules/tesseract.js/src/worker-script/node/index.js', 'node_modules/tesseract.js/NOTICES.txt'].includes(path) ? `.tmp-component-runtime/${path}` : path

/** 固定清单与官网一致且所有纯资源有许可、大小和摘要；无参数、无返回值。@author zhenghq */
test('发布清单与实际文件和官网副本保持一致', () => {
  const text = readFileSync('src/shared/optional-components.json', 'utf8')
  assert.equal(text, readFileSync('site/components/catalog-v1.json', 'utf8'))
  const catalog = parseComponentCatalog(JSON.parse(text))
  assert.equal(catalog.components.length, 4)
  for (const component of catalog.components) for (const file of component.files) {
    const source = componentFileSource(component.id, file.path)
    const bytes = readFileSync(source)
    assert.equal(bytes.length, file.size)
    assert.equal(createHash('sha256').update(bytes).digest('hex'), file.sha256)
  }
  assert.equal(spawnSync(process.execPath, ['scripts/prepare-optional-components.mjs', '--check']).status, 0)
  assert.notEqual(spawnSync(process.execPath, ['scripts/prepare-optional-components.mjs', '--output']).status, 0)
})

/** 应用剥离模型前必须校验远端，发布工作流不得覆盖不可变资源；无参数、无返回值。@author zhenghq */
test('安装包剥离模型且正式发布先验证远端资源', () => {
  const { build } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.ok(build.files.includes('!assets/ocr/**/*'))
  for (const target of ['mac', 'win', 'linux']) assert.ok(build[target].files.includes('!node_modules/@gutenye/ocr-models/assets/**/*'))
  const workflowPackage = readFileSync('.github/workflows/package.yml', 'utf8')
  assert.match(workflowPackage, /components:verify-published/u)
  const workflow = readFileSync('.github/workflows/components.yml', 'utf8')
  assert.match(workflow, /components-v1/u)
  assert.doesNotMatch(workflow, /--clobber/u)
})

/** 发布前回验接受真实资源，拒绝不存在、超长及同长摘要错误；无参数、无返回值。@author zhenghq */
test('远端发布门禁校验每一个资源，而不是只检查 HTTP 状态', async () => {
  const { verifyPublishedComponents } = await import(pathToFileURL(resolve('scripts/verify-published-components.mjs')).href)
  const catalog = JSON.parse(readFileSync('src/shared/optional-components.json', 'utf8'))
  const resources = new Map<string, Buffer>()
  for (const component of catalog.components) for (const file of component.files) {
    const source = componentFileSource(component.id, file.path)
    resources.set(file.url, readFileSync(source))
  }
  const noRuntimes = { schemaVersion: 1, runtimes: [] }
  let requests = 0
  await verifyPublishedComponents(async (url: string) => { requests++; return new Response(resources.get(url)) }, noRuntimes)
  assert.equal(requests, catalog.components.reduce((total: number, component: { files: unknown[] }) => total + component.files.length, 0))
  await assert.rejects(verifyPublishedComponents(async () => new Response('', { status: 404 }), noRuntimes), /尚未发布/u)
  await assert.rejects(verifyPublishedComponents(async (url: string) => new Response(Buffer.alloc(resources.get(url)!.length + 1)), noRuntimes), /超过/u)
  await assert.rejects(verifyPublishedComponents(async (url: string) => new Response(Buffer.alloc(resources.get(url)!.length)), noRuntimes), /不匹配/u)

  const runtimeUrl = 'https://github.com/zhq734/translation/releases/download/components-paddle-v1/test.bin'
  const runtime = { schemaVersion: 1, runtimes: [{ id: 'paddle-runtime', releaseReady: true, files: [{
    path: 'NOTICES.txt', url: runtimeUrl, size: 2, sha256: createHash('sha256').update('ok').digest('hex')
  }] }] }
  let checkedRuntime = false
  await verifyPublishedComponents(async (url: string) => {
    if (url === runtimeUrl) { checkedRuntime = true; return new Response('ok') }
    return new Response(resources.get(url))
  }, runtime)
  assert.equal(checkedRuntime, true)
  const candidate = structuredClone(runtime)
  Object.assign(candidate.runtimes[0], { releaseReady: false, published: true })
  checkedRuntime = false
  await verifyPublishedComponents(async (url: string) => {
    if (url === runtimeUrl) { checkedRuntime = true; return new Response('ok') }
    return new Response(resources.get(url))
  }, candidate)
  assert.equal(checkedRuntime, true, '已公开候选也必须核验实际下载')
  await assert.rejects(verifyPublishedComponents(async (url: string) => url === runtimeUrl
    ? new Response('', { status: 404 }) : new Response(resources.get(url)), runtime), /尚未发布/u)
})
