'use strict'

const { appendFileSync, lstatSync, readdirSync, writeFileSync } = require('node:fs')
const { join } = require('node:path')
const { Arch } = require('builder-util')
const { listPackage, uncache } = require('@electron/asar')

/**
 * 拒绝安装包中与目标操作系统或 CPU 架构不符的平台依赖。
 * @param {string[]} entries 归档中的资源路径。
 * @param {string} platform Electron 平台名。
 * @param {string} arch CPU 架构。
 * @returns {void} 校验通过无返回值，否则抛出含路径的错误。
 * @author zhenghq
 */
function assertPlatformEntries(entries, platform, arch) {
  if (!['darwin', 'win32', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch)) {
    throw new Error(`不支持的平台/架构：${platform}/${arch}`)
  }
  const patterns = [
    /\/node_modules\/@napi-rs\/canvas-(darwin|win32|linux|linuxmusl|android|freebsd)-([^-\/]+)(?:-[^\/]+)?(?:\/|$)/u,
    /\/node_modules\/@img\/sharp-(?:libvips-)?(darwin|win32|linux|linuxmusl|android|freebsd)-([^-\/]+)(?:\/|$)/u,
    /\/node_modules\/@koromix\/koffi-(darwin|win32|linux|freebsd)-([^-\/]+)(?:\/|$)/u,
    /\/node_modules\/onnxruntime-node\/bin\/napi-v\d+\/([^/]+)\/([^/]+)(?:\/|$)/u,
    /\/node_modules\/uiohook-napi\/(?:prebuilds|bin)\/(darwin|win32|linux)-([^-\/]+)(?:-[^/]+)?(?:\/|$)/u,
    /\/node_modules\/koffi\/build\/koffi\/([^/_]+)_([^/]+)(?:\/|$)/u
  ]
  for (const entry of entries) {
    const path = `/${entry.replaceAll('\\', '/').replace(/^\/+|\/+$/gu, '')}`
    if (/^\/(?:src|\.codex|\.agents|dist[^/]*)(?:\/|$)/u.test(path) ||
      /^\/assets\/ocr(?:\/|$)/u.test(path) ||
      /^\/assets\/fonts\/NotoSansSC-Regular\.(?:otf|ttf)$/u.test(path) ||
      /^\/node_modules\/(?:@gutenye|@techstark|@img|onnxruntime-node|onnxruntime-common|sharp)(?:\/|$)/u.test(path)) {
      throw new Error(`不应随包的源码或已外置资源：${entry}`)
    }
    for (const pattern of patterns) {
      const match = pattern.exec(path)
      if (match && (match[1] !== platform || match[2] !== arch)) {
        throw new Error(`非目标平台资源（${platform}/${arch}）：${entry}`)
      }
    }
  }
}

/**
 * 累计目录中普通文件的逻辑字节数，不跟随符号链接。
 * @param {string} directory 待测量目录。
 * @returns {number} 文件逻辑字节总数。
 * @author zhenghq
 */
function directoryBytes(directory) {
  let bytes = 0
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) bytes += directoryBytes(path)
    else if (entry.isFile()) bytes += lstatSync(path).size
  }
  return bytes
}

/**
 * 在签名前检查真实归档的平台资源，记录未压缩应用大小。
 * @param {object} context electron-builder 的 afterPack 上下文。
 * @returns {Promise<void>} 检查及报告完成后无返回值。
 * @author zhenghq
 */
async function verifyPlatformPackage(context) {
  const platform = context.electronPlatformName
  const arch = Arch[context.arch]
  const resources = platform === 'darwin'
    ? join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : join(context.appOutDir, 'resources')
  const asarPath = join(resources, 'app.asar')
  uncache(asarPath)
  assertPlatformEntries(listPackage(asarPath), platform, arch)
  const report = {
    platform, arch,
    appBytesBeforeSigning: directoryBytes(context.appOutDir),
    asarBytes: lstatSync(asarPath).size,
    resourcesBytes: directoryBytes(resources)
  }
  writeFileSync(join(context.outDir, `package-size-${platform}-${arch}.json`), `${JSON.stringify(report, null, 2)}\n`)
  console.log(`[package-size] ${JSON.stringify(report)}`)
}

/**
 * 汇总最终安装包的精确字节数，并在 GitHub Actions 中写入构建摘要。
 * @param {string[]} directories 本次构建的产物目录。
 * @returns {void} 报告完成无返回值；没有找到安装包则抛出错误。
 * @author zhenghq
 */
function reportArtifacts(directories) {
  const rows = []
  for (const directory of directories) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      if (!entry.isFile() || !/\.(?:dmg|zip|exe|AppImage)$/u.test(entry.name)) continue
      const path = join(directory, entry.name)
      const bytes = lstatSync(path).size
      rows.push(`| ${entry.name} | ${bytes} | ${(bytes / 1024 / 1024).toFixed(2)} |`)
    }
  }
  if (rows.length === 0) throw new Error('未找到可报告体积的安装包')
  const report = `## 安装包体积\n\n| 文件 | 字节 | MiB |\n| --- | ---: | ---: |\n${rows.join('\n')}\n`
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
}

module.exports = verifyPlatformPackage
module.exports.assertPlatformEntries = assertPlatformEntries
module.exports.reportArtifacts = reportArtifacts

if (require.main === module) {
  try {
    reportArtifacts(process.argv.slice(2))
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
