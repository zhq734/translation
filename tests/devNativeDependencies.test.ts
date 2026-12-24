import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { pathToFileURL } from 'node:url'

// 保留脚本原始 URL，避免测试打包后 import.meta.url 变成测试入口而误执行 CLI。
const { prepareDevNativeDependencies } = await import(pathToFileURL(resolve('scripts/prepare-dev-native-dependencies.mjs')).href)

/**
 * 按顺序模拟原生依赖检查与修复子进程，不加载或启动全局钩子。
 * @param results 每次子进程调用返回的结果。
 * @returns 子进程调用记录与模拟执行函数。
 * @author zhenghq
 */
function createRunner(results: Array<Record<string, unknown>>) {
  const calls: Array<{ command: string; args: string[]; options: any }> = []
  return {
    calls,
    /** 记录命令、参数和执行选项，返回下一项模拟结果。@author zhenghq */
    run(command: string, args: string[], options: any) {
      calls.push({ command, args, options })
      assert.ok(results.length > 0, '不应启动额外子进程')
      return results.shift()
    }
  }
}

/**
 * 创建 Electron 原生加载检查结果。
 * @param arch Electron 实际运行架构。
 * @param error 原生模块加载错误，缺省表示成功。
 * @returns 模拟的成功退出子进程结果。
 * @author zhenghq
 */
function probe(arch: string, error?: string) {
  return { status: 0, stdout: JSON.stringify({ arch, error }) }
}

test('开发启动必须先检查原生依赖，再准备 Electron 元数据', () => {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.match(scripts.dev, /^node scripts\/prepare-dev-native-dependencies\.mjs && node scripts\/prepare-dev-electron-plist\.mjs/u)
})

test('导入原生依赖脚本不得误执行命令行入口或设置失败退出码', () => {
  assert.equal(process.exitCode, undefined)
})

test('临时项目未安装 Electron 时应只使用注入的解析器', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'dev-native-fixture-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const { calls, run } = createRunner([probe('arm64')])
  const electron = join(root, 'mock-electron')
  prepareDevNativeDependencies(root, run, (projectRoot: string) => {
    assert.equal(projectRoot, root)
    return electron
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, electron)
  assert.equal(calls[0].options.cwd, root)
})

test('当前 Electron 可加载 uiohook 时不重复重建', () => {
  const { calls, run } = createRunner([probe('arm64')])
  prepareDevNativeDependencies(process.cwd(), run, () => '/fixture/electron')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].command, '/fixture/electron')
  assert.equal(calls[0].options.env.ELECTRON_RUN_AS_NODE, '1')
  assert.match(calls[0].args[1], /require\('uiohook-napi'\)/u)
  assert.doesNotMatch(calls[0].args[1], /\.start\(/u)
})

for (const arch of ['arm64', 'x64']) {
  test(`错配时应按 Electron 实际架构 ${arch} 修复并重新检查`, () => {
    const { calls, run } = createRunner([
      probe(arch, 'incompatible architecture'),
      { status: 0 },
      probe(arch)
    ])
    prepareDevNativeDependencies(process.cwd(), run, () => '/fixture/electron')
    assert.equal(calls.length, 3)
    assert.equal(calls[1].command, process.execPath)
    assert.deepEqual(calls[1].args, [
      join(process.cwd(), 'node_modules/electron-builder/cli.js'),
      'install-app-deps',
      `--arch=${arch}`
    ])
    assert.equal(calls[1].options.cwd, process.cwd())
    assert.deepEqual(calls[2].args, calls[0].args)
  })
}

test('重建失败必须阻止继续启动', () => {
  const { calls, run } = createRunner([
    probe('arm64', 'incompatible architecture'),
    { status: 1 }
  ])
  assert.throws(() => prepareDevNativeDependencies(process.cwd(), run, () => '/fixture/electron'), /原生依赖修复失败/u)
  assert.equal(calls.length, 2)
})

test('重建后依然无法加载时必须报告原始原因并阻止启动', () => {
  const { run } = createRunner([
    probe('arm64', 'incompatible architecture'),
    { status: 0 },
    probe('arm64', 'still incompatible')
  ])
  assert.throws(() => prepareDevNativeDependencies(process.cwd(), run, () => '/fixture/electron'), /still incompatible/u)
})

test('Electron 本身无法执行时不能误判为原生模块错配', () => {
  const { calls, run } = createRunner([{ status: null, error: new Error('spawn failed') }])
  assert.throws(() => prepareDevNativeDependencies(process.cwd(), run, () => '/fixture/electron'), /spawn failed/u)
  assert.equal(calls.length, 1)
})
