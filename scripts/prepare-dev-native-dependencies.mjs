import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// 仅加载模块验证兼容性，不启动全局监听，也不注入按键。
const probeSource = `
const result = { arch: process.arch }
try { require('uiohook-napi') }
catch (error) { result.error = error.message || String(error) }
console.log(JSON.stringify(result))
`

/**
 * 检查开发态 Electron 的原生依赖，跨架构打包造成错配时按实际运行架构恢复。
 * @param root 项目根目录。
 * @param run 子进程执行函数，测试时可注入模拟实现。
 * @param resolveElectron Electron 可执行文件解析函数，测试时可注入夹具路径。
 * @returns 无返回值；检查或修复失败时抛出异常，阻止带故障启动。
 * @author zhenghq
 */
export function prepareDevNativeDependencies(
  root,
  run = spawnSync,
  resolveElectron = (projectRoot) => createRequire(join(projectRoot, 'package.json'))('electron')
) {
  const electron = resolveElectron(root)

  /**
   * 在 Electron 的 Node 模式下检查模块，避免宿主 Node 与 Electron 架构不同导致误判。
   * @returns Electron 架构及可选的原生模块加载错误。
   * @author zhenghq
   */
  function probe() {
    const result = run(electron, ['-e', probeSource], {
      cwd: root,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
      encoding: 'utf8'
    })
    if (result.error || result.status !== 0) {
      throw new Error(`开发态 Electron 检查失败: ${result.error?.message || result.stderr || result.signal || result.status}`)
    }
    const report = JSON.parse(result.stdout.trim())
    if (!['arm64', 'x64', 'arm', 'ia32'].includes(report.arch)) {
      throw new Error(`开发态 Electron 返回未知架构: ${report.arch}`)
    }
    return report
  }

  const initial = probe()
  if (!initial.error) {
    console.log(`[dev-native] 原生依赖已就绪 (${initial.arch})，跳过重建`)
    return
  }

  console.warn(`[dev-native] 原生模块无法加载，按 Electron ${initial.arch} 修复: ${initial.error}`)
  const repaired = run(process.execPath, [
    join(root, 'node_modules/electron-builder/cli.js'),
    'install-app-deps',
    `--arch=${initial.arch === 'arm' ? 'armv7l' : initial.arch}`
  ], { cwd: root, stdio: 'inherit' })
  if (repaired.error || repaired.status !== 0) {
    throw new Error(`开发态原生依赖修复失败: ${repaired.error?.message || repaired.signal || repaired.status}`)
  }
  const verified = probe()
  if (verified.error) {
    throw new Error(`开发态原生依赖修复后仍无法加载: ${verified.error}`)
  }
  console.log(`[dev-native] 原生依赖修复并验证完成 (${verified.arch})`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    prepareDevNativeDependencies(join(dirname(fileURLToPath(import.meta.url)), '..'))
  } catch (error) {
    console.error(`[dev-native] ${error.message}`)
    process.exitCode = 1
  }
}
