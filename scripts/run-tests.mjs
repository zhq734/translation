import { build } from 'esbuild'
import { mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { spawnSync } from 'node:child_process'

/**
 * 递归发现 tests 目录下的 TypeScript 测试入口。
 * @param directory 待扫描的目录，默认 tests。
 * @returns 按相对路径排序的测试入口列表。
 * @author zhenghq
 */
function discoverTestEntries(directory = 'tests') {
  const entries = []
  for (const dirent of readdirSync(directory, { withFileTypes: true })) {
    if (dirent.name === 'helpers' || dirent.name === 'fixtures') continue
    const entry = join(directory, dirent.name)
    if (dirent.isDirectory()) entries.push(...discoverTestEntries(entry))
    else if (dirent.name.endsWith('.test.ts')) entries.push(entry)
  }
  return entries.sort()
}

/**
 * 将 TypeScript 测试临时打包后交给 Node.js 内置测试运行器执行，兼容项目声明的 Node.js 18+。
 * 可选原生模块（未安装时不报错）通过 external 排除在 bundle 外，测试中用依赖注入替代。
 * @returns 测试进程退出码。
 * @author zhenghq
 */
async function runTests() {
  const temporaryDirectory = mkdtempSync(join(tmpdir(), 'selection-translator-tests-'))
  try {
    const requestedTests = process.argv.slice(2).map((file) => file.replace(/^\.\//u, ''))
    const entryPoints = requestedTests.length > 0 ? requestedTests : discoverTestEntries()
    await build({
      entryPoints,
      bundle: true,
      platform: 'node',
      format: 'esm',
      target: 'node18',
      outdir: temporaryDirectory,
      outbase: 'tests',
      outExtension: { '.js': '.mjs' },
      logLevel: 'silent',
      // 排除 Electron 环境模块与可选原生依赖，单元测试通过依赖注入替代
      external: [
        'electron',
        'nodemailer',
        'uiohook-napi',
        'koffi',
        '@gutenye/ocr-node',
        'tesseract.js',
        // PDF.js 内部仍硬编码 require("canvas")；生产代码直接使用 N-API Canvas。
        // 两者都必须外部化，单元测试通过注入的栅格化器替代真实绘制。
        '@napi-rs/canvas',
        'canvas',
        // TypeScript 以 CommonJS 发布，测试内通过 createRequire 从项目根目录加载，避免打进 ESM 后动态 require 失败。
        'typescript'
      ]
    })
    const outputFiles = entryPoints.map((entry) =>
      join(temporaryDirectory, relative('tests', entry).replace(/\.ts$/u, '.mjs'))
    )
    const result = spawnSync(process.execPath, ['--test', ...outputFiles], { stdio: 'inherit' })
    return result.status ?? 1
  } finally {
    rmSync(temporaryDirectory, { recursive: true, force: true })
  }
}

process.exitCode = await runTests()
