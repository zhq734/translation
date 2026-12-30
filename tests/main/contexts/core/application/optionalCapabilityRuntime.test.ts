import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { createRequire } from 'node:module'
import { configureCapabilityRuntime, loadCapabilityModule, preparePdfCapability } from '../../../../../src/main/contexts/core/application/optionalCapabilityRuntime'

/** 下载拒绝与离线探测均不回退宿主依赖，重新确认后可加载；无参数、无返回值。@author zhenghq */
test('能力加载器仅使用已校验目录，传递离线授权并支持重试', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'capability-loader-'))
  const calls: Array<[string, boolean | undefined]> = []
  let accepted = false
  configureCapabilityRuntime(async (id, allowDownload) => {
    calls.push([id, allowDownload])
    return accepted ? directory : null
  }, true)
  try {
    await assert.rejects(loadCapabilityModule('pdf-lib'), /not installed/)
    await assert.rejects(loadCapabilityModule('tesseract.js', false), /not installed/)
    assert.deepEqual(calls, [['pdf-runtime', true], ['tesseract-runtime', false]])
    accepted = true
    await mkdir(join(directory, 'node_modules/pdf-lib/dist'), { recursive: true })
    await writeFile(join(directory, 'node_modules/pdf-lib/dist/pdf-lib.min.js'), 'module.exports = { external: true }')
    assert.equal((await loadCapabilityModule('pdf-lib')).external, true)
    assert.equal(await preparePdfCapability(), directory)
    await assert.rejects(loadCapabilityModule('@napi-rs/canvas'), /Cannot find module/)
  } finally {
    configureCapabilityRuntime(undefined, false)
    await rm(directory, { recursive: true, force: true })
  }
})

/** 目标架构才剥离能力依赖，多架构连续构建不污染下一包；无参数、无返回值。@author zhenghq */
test('打包钩子仅裁 macOS ARM64，保留 x64 和 Windows 能力', () => {
  const require = createRequire(join(process.cwd(), 'package.json'))
  const hook = require('./scripts/prepare-capability-package.cjs')
  const { Arch } = require('builder-util')
  const packager = { platformSpecificBuildOptions: { files: ['out/**/*'] } }
  hook({ packager, electronPlatformName: 'darwin', arch: Arch.arm64 })
  assert.ok(packager.platformSpecificBuildOptions.files.includes('!node_modules/tesseract.js-core/**/*'))
  hook({ packager, electronPlatformName: 'darwin', arch: Arch.x64 })
  assert.deepEqual(packager.platformSpecificBuildOptions.files, ['out/**/*'])
  hook({ packager, electronPlatformName: 'win32', arch: Arch.arm64 })
  assert.deepEqual(packager.platformSpecificBuildOptions.files, ['out/**/*'])
})
