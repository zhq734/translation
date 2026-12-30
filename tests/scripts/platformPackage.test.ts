import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const require = createRequire(`${process.cwd()}/package.json`)
const { getNodeModuleFileMatcher, getMainFileMatchers } = require('app-builder-lib/out/fileMatcher.js')
const { assertPlatformEntries } = require('./scripts/verify-platform-package.cjs')
const verifyPlatformPackage = require('./scripts/verify-platform-package.cjs')
const { createPackage } = require('@electron/asar')
const { Arch } = require('builder-util')
const { build } = JSON.parse(readFileSync('package.json', 'utf8'))
const targets = { mac: 'darwin', win: 'win32', linux: 'linux' }

/** 复现 Builder 归一化后的全局文件集和平台规则合并，拒绝整个仓库误入包；无参数、无返回值。@author zhenghq */
test('平台排除不能把全局白名单变成整个项目通配符', () => {
  for (const target of Object.keys(targets)) {
    const config = { ...build, files: [{ filter: build.files }] }
    const matchers = getMainFileMatchers('/app', '/output', (pattern: string) => pattern.replaceAll('${arch}', 'arm64'),
      config[target], { info: { config, projectDir: '/app', buildResourcesDir: 'build', debugLogger: { isEnabled: false } } }, '/app/dist', false)
    for (const path of ['src/main/index.ts', '.codex/skills/example.md', 'dist-portable/old.zip', 'assets/fonts/NotoSansSC-Regular.otf', 'assets/fonts/NotoSansSC-Regular.ttf']) {
      assert.equal(matchers.some((matcher: any) => matcher.createFilter()(`/app/${path}`, { isDirectory: () => false })), false, `${target}: ${path}`)
    }
    for (const path of ['out/main/index.js', 'assets/fonts/OFL.txt', 'package.json']) {
      assert.equal(matchers.some((matcher: any) => matcher.createFilter()(`/app/${path}`, { isDirectory: () => false })), true, `${target}: ${path}`)
    }
  }
})

/** 通过 Builder 的真实文件过滤器校验跨平台/架构裁剪；无参数、无返回值。@author zhenghq */
test('实际 node_modules 过滤器只允许目标 OS 与架构，并保留公共 JS 和许可', () => {
  for (const [target, os] of Object.entries(targets)) {
    for (const arch of ['x64', 'arm64']) {
      const matcher = getNodeModuleFileMatcher('/app', '/output',
        (pattern: string) => pattern.replaceAll('${arch}', arch), build[target],
        { config: build, debugLogger: { isEnabled: false } })
      const accepts = matcher.createFilter()
      for (const [candidateTarget, candidateOS] of Object.entries(targets)) {
        for (const candidateArch of ['x64', 'arm64']) {
          const suffix = candidateTarget === 'linux' ? '-gnu' : candidateTarget === 'win' ? '-msvc' : ''
          for (const path of [
            `node_modules/@napi-rs/canvas-${candidateOS}-${candidateArch}${suffix}/skia.node`,
            `node_modules/@img/sharp-${candidateOS}-${candidateArch}/lib/sharp.node`,
            `node_modules/@img/sharp-libvips-${candidateOS}-${candidateArch}/lib/shared`,
            `node_modules/@koromix/koffi-${candidateOS}-${candidateArch}/koffi.node`,
            `node_modules/onnxruntime-node/bin/napi-v6/${candidateOS}/${candidateArch}/onnxruntime_binding.node`,
            `node_modules/uiohook-napi/prebuilds/${candidateOS}-${candidateArch}/uiohook-napi.node`,
            `node_modules/uiohook-napi/bin/${candidateOS}-${candidateArch}-130/uiohook-napi.node`
          ]) {
            assert.equal(accepts(`/app/${path}`, { isDirectory: () => false }), !/@img|onnxruntime/u.test(path) && os === candidateOS && arch === candidateArch,
              `${target}/${arch}: ${path}`)
          }
        }
      }
      for (const path of ['node_modules/onnxruntime-node/dist/index.js', 'node_modules/sharp/lib/index.js', 'node_modules/@napi-rs/canvas/index.js']) {
        assert.equal(accepts(`/app/${path}`, { isDirectory: () => false }), path.includes('@napi-rs'), path)
      }
    }
  }
})

/** 校验真实 asar 内容和体积报告，避免只测配置字符串；无参数、无返回值。@author zhenghq */
test('afterPack 必须检查真实 asar 并将体积写入构建输出目录', async () => {
  const root = mkdtempSync(join(tmpdir(), 'platform-package-'))
  const source = join(root, 'source')
  const resources = join(root, 'app', 'resources')
  const outDir = join(root, 'reports')
  try {
    for (const directory of [source, resources, outDir]) mkdirSync(directory, { recursive: true })
    writeFileSync(join(source, 'index.js'), 'module.exports = 1')
    await createPackage(source, join(resources, 'app.asar'))
    await verifyPlatformPackage({ appOutDir: join(root, 'app'), outDir, electronPlatformName: 'linux', arch: Arch.arm64 })
    const report = JSON.parse(readFileSync(join(outDir, 'package-size-linux-arm64.json'), 'utf8'))
    assert.equal(report.platform, 'linux')
    assert.equal(report.arch, 'arm64')
    assert.ok(report.asarBytes > 0)
    assert.ok(report.appBytesBeforeSigning >= report.asarBytes)
    const foreign = join(source, 'node_modules', '@napi-rs', 'canvas-win32-arm64-msvc')
    mkdirSync(foreign, { recursive: true })
    writeFileSync(join(foreign, 'skia.node'), 'foreign')
    await createPackage(source, join(resources, 'app.asar'))
    await assert.rejects(verifyPlatformPackage({ appOutDir: join(root, 'app'), outDir, electronPlatformName: 'linux', arch: Arch.arm64 }), /非目标平台资源/u)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

/** 校验最终产物字节数与 CI 摘要，空产物不能通过；无参数、无返回值。@author zhenghq */
test('体积报告只统计安装包并写入 GitHub 摘要', () => {
  const root = mkdtempSync(join(tmpdir(), 'package-report-'))
  const previous = process.env.GITHUB_STEP_SUMMARY
  try {
    const summary = join(root, 'summary.md')
    process.env.GITHUB_STEP_SUMMARY = summary
    assert.throws(() => verifyPlatformPackage.reportArtifacts([root]), /未找到/u)
    for (const name of ['test.dmg', 'test.zip', 'test.exe', 'test.AppImage', 'latest.yml', 'test.exe.blockmap']) {
      writeFileSync(join(root, name), '1234')
    }
    verifyPlatformPackage.reportArtifacts([root])
    const report = readFileSync(summary, 'utf8')
    assert.match(report, /test\.dmg \| 4 \|/u)
    assert.match(report, /test\.AppImage/u)
    assert.doesNotMatch(report, /latest\.yml|blockmap/u)
  } finally {
    if (previous === undefined) delete process.env.GITHUB_STEP_SUMMARY
    else process.env.GITHUB_STEP_SUMMARY = previous
    rmSync(root, { recursive: true, force: true })
  }
})

/** 校验安装包门禁接入标准构建与 CI；无参数、无返回值。@author zhenghq */
test('标准打包与便携打包必须接入平台门禁，CI 上传安装包前记录大小', () => {
  assert.equal(build.afterPack, 'scripts/verify-platform-package.cjs')
  const workflow = readFileSync('.github/workflows/package.yml', 'utf8')
  const report = workflow.indexOf('node scripts/verify-platform-package.cjs')
  assert.ok(report > 0 && report < workflow.indexOf('name: 上传安装包'))
  assert.match(workflow, /package-size-\*\.json/u)
})

/** 校验内容门禁不依赖配置本身，错误产物必须失败；无参数、无返回值。@author zhenghq */
test('包内容检查拒绝其他 OS/架构依赖，允许公共文件和目标平台运行库', () => {
  assert.doesNotThrow(() => assertPlatformEntries([
    '/node_modules/@napi-rs/canvas/index.js',
    '/node_modules/@napi-rs/canvas-darwin-arm64/skia.darwin-arm64.node',
    '/node_modules/koffi/build/koffi/darwin_arm64/koffi.node'
  ], 'darwin', 'arm64'))
  for (const path of [
    '/node_modules/@napi-rs/canvas-win32-arm64-msvc/package.json',
    '/node_modules/@napi-rs/canvas-linux-x64-gnu/skia.node',
    '/node_modules/@napi-rs/canvas-darwin-x64/skia.node',
    '/node_modules/@img/sharp-libvips-linux-arm64/lib/libvips.so',
    '/node_modules/onnxruntime-node/bin/napi-v6/win32/x64/onnxruntime.dll',
    '/node_modules/uiohook-napi/prebuilds/darwin-x64/uiohook-napi.node',
    '/node_modules/uiohook-napi/bin/darwin-x64-130/uiohook-napi.node',
    '/node_modules/@koromix/koffi-win32-x64/koffi.node'
  ]) {
    assert.throws(() => assertPlatformEntries([path], 'darwin', 'arm64'), /非目标平台资源|不应随包/u, path)
  }
  assert.throws(() => assertPlatformEntries([], 'darwin', 'universal'), /不支持/u)
})

/** 内容门禁也阻止源码、历史产物和已外置资源回流；无参数、无返回值。@author zhenghq */
test('包内容检查拒绝误打包仓库和已拆分的数据副本', () => {
  for (const path of ['/src/main/index.ts', '/.codex/skills/a.md', '/dist-portable/old.zip',
    '/assets/ocr/paddle/a.onnx', '/assets/fonts/NotoSansSC-Regular.otf', '/assets/fonts/NotoSansSC-Regular.ttf',
    '/node_modules/onnxruntime-node/dist/index.js', '/node_modules/sharp/lib/index.js',
    '/node_modules/@gutenye/ocr-models/assets/ch_PP-OCRv4_det_infer.onnx']) {
    assert.throws(() => assertPlatformEntries([path], 'darwin', 'arm64'), /不应随包/u)
  }
  assert.doesNotThrow(() => assertPlatformEntries(['/assets/fonts/OFL.txt', '/out/renderer/assets/NotoSansSC-Regular-hash.ttf'], 'darwin', 'arm64'))
})
