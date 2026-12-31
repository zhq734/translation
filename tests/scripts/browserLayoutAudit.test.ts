import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { RENDERER_PAGES } from '../../src/tauri/renderer'
const { createScenarios, prepareLayoutHtml, validatePageSources, AUDIT_PAGES, AUDIT_THEMES, AUDIT_MODES, AUDIT_LOCALES } = createRequire(resolve('package.json'))('./scripts/browser-layout-audit.mjs')

/** 验证矩阵与九页原入口一致且包含全部组合；无参数，返回无。@author zhenghq */
test('布局审计：九页五主题三模式双语言双尺寸共 540 场景', () => {
  assert.deepEqual(Object.keys(AUDIT_PAGES), [...RENDERER_PAGES])
  const scenes = createScenarios({ pages: Object.keys(AUDIT_PAGES), themes: AUDIT_THEMES, modes: AUDIT_MODES, locales: AUDIT_LOCALES })
  assert.equal(scenes.length, 540)
  assert.equal(new Set(scenes.map((scene: any) => scene.id)).size, 540)
  assert.deepEqual(scenes.find((scene: any) => scene.page === 'selection' && scene.size === 'compact').viewport, [36, 36])
  assert.deepEqual(scenes.find((scene: any) => scene.page === 'toast' && scene.size === 'compact').viewport, [260, 56])
})

/** 验证非法或缺失参数直接拒绝而非静默减少覆盖；无参数，返回无。@author zhenghq */
test('布局审计：拒绝未知主题、缺失语言、非法模式、未知页面和缺页', () => {
  const valid = { pages: Object.keys(AUDIT_PAGES), themes: AUDIT_THEMES, modes: AUDIT_MODES, locales: AUDIT_LOCALES }
  assert.throws(() => createScenarios(undefined), /输入/)
  for (const [key, value] of [['themes', ['unknown']], ['modes', ['auto']], ['locales', []], ['pages', ['missing']]] as const) {
    assert.throws(() => createScenarios({ ...valid, [key]: value }), /非法|缺失/)
  }
  assert.throws(() => createScenarios({ ...valid, locales: undefined }), /缺失/)
  assert.throws(() => createScenarios({ ...valid, themes: ['sky', 'sky'] }), /非法/)
  assert.throws(() => validatePageSources({ index: '<html></html>' }), /缺页/)
  assert.throws(() => prepareLayoutHtml('missing', '<html></html>'), /非法/)
  assert.throws(() => prepareLayoutHtml('index', ''), /HTML/)
})

/** 独立进程只导入入口且禁止寻找浏览器程序；无参数，返回无。@author zhenghq */
test('布局审计：默认 import 静默且不启动浏览器或写证据', () => {
  const url = pathToFileURL(resolve('scripts/browser-layout-audit.mjs')).href
  /** 记录可选证据目录文件及修改时间；无参数，返回快照，不要求单测已有浏览器产物。@author zhenghq */
  const evidenceSnapshot = () => existsSync('.tmp-browser-parity/B2')
    ? readdirSync('.tmp-browser-parity/B2').sort().map(file => [file, statSync(`.tmp-browser-parity/B2/${file}`).mtimeMs])
    : []
  const before = evidenceSnapshot()
  const stdout = execFileSync(process.execPath, ['--input-type=module', '-e', `await import(${JSON.stringify(url)})`], {
    encoding: 'utf8', timeout: 5000, env: { ...process.env, PATH: '/B2-no-executables' }
  })
  assert.equal(stdout, '')
  assert.deepEqual(evidenceSnapshot(), before)
})

/** 验证仅剥离脚本，保留原 CSP、样式及隐藏状态；无参数，返回无。@author zhenghq */
test('布局审计：保留隐藏节点和原 CSP，不强行展示所有控件', () => {
  const sources = Object.fromEntries(Object.keys(AUDIT_PAGES).map(page => [page, readFileSync(`src/renderer/${page}.html`, 'utf8')]))
  assert.doesNotThrow(() => validatePageSources(sources))
  const html = prepareLayoutHtml('index', sources.index)
  assert.doesNotMatch(html, /<script\b/)
  assert.match(html, /id="popup-menu"[^>]*hidden/)
  assert.match(html, /Content-Security-Policy/)
  assert.match(html, /\.\/src\/style.css/)
})
