import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'

const { installFixture, prepareInteractionHtml, auditPassed } = createRequire(resolve('package.json'))('./scripts/browser-interaction-audit.mjs')

/** 校验交互全过仍不能掩盖运行时错误，参数为空，无返回值。@author zhenghq */
test('业务审计门禁：拒绝运行时错误、缺失覆盖、坏资源及清理失败', () => {
  const report = { results: Array.from({ length: 12 }, (_, index) => ({ name: `check-${index}`, passed: true })), diagnostics: { settings: { errors: [] }, index: { errors: [] } }, requests: [{ status: 200 }] }
  assert.equal(auditPassed(report), true)
  assert.equal(auditPassed({ ...report, diagnostics: { ...report.diagnostics, settings: { errors: ['未迁移字幕'] } } }), false)
  assert.equal(auditPassed({ ...report, results: [] }), false)
  assert.equal(auditPassed({ ...report, requests: [{ status: 404 }] }), false)
  assert.equal(auditPassed({ ...report, fatalError: 'close failed' }), false)
})

/** 校验合成宿主拒绝未知与危险操作，参数为空，返回测试完成状态。@author zhenghq */
test('业务审计夹具：只允许固定频道，不访问真实剪贴板或网络', async () => {
  const host = installFixture((value: Record<string, unknown>) => ({ ...value }))
  assert.deepEqual(await host.invoke('legacy_invoke', { channel: 'settings:get', args: [] }), { uiLocale: 'zh-CN', themePreset: 'sakura', themeMode: 'light', shortcutGuideSeen: true })
  for (const channel of ['clipboard:read-text', 'components:install', 'shell:open', 'translation-history:list']) {
    await assert.rejects(host.invoke('legacy_invoke', { channel, args: [] }), /未迁移|拒绝/)
  }
  await assert.rejects(host.invoke('arbitrary', { channel: 'settings:get', args: [] }), /拒绝/)
  await assert.rejects(host.invoke('legacy_send', { channel: 'settings:get', args: [] }), /拒绝/)
})

/** 校验复制必须先确认，失败不得记录成功，参数为空，返回测试完成状态。@author zhenghq */
test('业务审计夹具：复制等待显式确认并传播失败', async () => {
  const host = installFixture((value: Record<string, unknown>) => value)
  const pending = host.invoke('legacy_invoke', { channel: 'popup:copy', args: ['合成译文'] })
  assert.equal(host.copies.length, 0)
  host.finishCopy(false)
  await assert.rejects(pending, /合成复制失败/)
  const success = host.invoke('legacy_invoke', { channel: 'popup:copy', args: ['合成译文'] })
  host.finishCopy(true)
  await success
  assert.deepEqual(host.copies, ['合成译文'])
})

/** 校验业务入口不丢失 HTML 与样式且只接受两页，参数为空，无返回值。@author zhenghq */
test('业务审计入口：只替换启动脚本，不剥除业务入口或修改样式', () => {
  const html = '<html><head><link href="./src/style.css"></head><body><script src="./localeBootstrap.js"></script><script type="module" src="./src/popup.ts"></script></body></html>'
  const result = prepareInteractionHtml('index', html)
  assert.match(result, /src="\/index.js"/)
  assert.match(result, /href="\.\/src\/style.css"/)
  assert.throws(() => prepareInteractionHtml('document', html), /拒绝/)
  assert.throws(() => prepareInteractionHtml('index', ''), /HTML/)
})
