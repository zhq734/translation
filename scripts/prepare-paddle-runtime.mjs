import { createHash } from 'node:crypto'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const policy = JSON.parse(readFileSync(join(root, 'src/shared/paddle-runtime-policy.json'), 'utf8'))

/** 仅收集运行文件和许可，不携带源码、映射及安装脚本；参数为包内路径，返回是否保留。@author zhenghq */
function keep(path) {
  return !path.split('/').some(part => ['node_modules', 'src', 'test', 'tests', '__tests__', 'examples', 'docs', '.github', 'script', 'scripts'].includes(part)) &&
    !/\.(?:map|ts|md)$/iu.test(path) && !/(?:^|\/)(?:install|postinstall|binding\.gyp)(?:\.|$)/u.test(path)
}

/** 生成单平台运行时及可审查的内置清单；参数为目标目录与平台信息，返回未发布清单。@author zhenghq */
export function preparePaddleRuntime(output, platform = process.platform, arch = process.arch) {
  if (!['darwin', 'win32', 'linux'].includes(platform) || !['x64', 'arm64'].includes(arch)) throw new Error('不支持的 Paddle 平台')
  const target = `${platform}-${arch}`
  const runtime = join(resolve(output), 'runtime')
  if (existsSync(runtime)) throw new Error('输出 runtime 已存在，请使用新的空目录')
  mkdirSync(runtime, { recursive: true })
  const packages = [...policy.packages, `@img/sharp-${target}`]
  if (platform !== 'win32') packages.push(`@img/sharp-libvips-${target}`)
  const notices = ['PaddleOCR 可选运行时；各依赖按各自许可证分发。模型另见 paddle-models。\n']
  for (const name of packages) {
    const source = name === 'semver'
      ? dirname(createRequire(join(root, 'node_modules/sharp/package.json')).resolve('semver/package.json'))
      : join(root, 'node_modules', name)
    const manifest = JSON.parse(readFileSync(join(source, 'package.json'), 'utf8'))
    notices.push(`${name}@${manifest.version}: ${manifest.license ?? 'SEE LICENSE'}\n`)
    // 许可原文即使是 Markdown 也必须保留，不能跟随代码裁剪丢失。@author zhenghq
    const licenses = readdirSync(source).filter(file => /^(?:licen[sc]e|copying|notice|copyright)/iu.test(file))
    // libvips 的 README 包含逐项第三方许可与来源，必须与运行库一起保留。@author zhenghq
    const attribution = name.startsWith('@img/sharp-libvips-') ? ['README.md'] : []
    if (licenses.length === 0) {
      if (name.startsWith('@gutenye/')) notices.push(readFileSync(join(root, 'assets/ocr/GUTEN-OCR-LICENSE.txt'), 'utf8'))
      else notices.push(`RELEASE BLOCKED: ${name} 缺少许可原文，发布前必须补全许可证及第三方归属说明。\n`)
    }
    for (const file of [...licenses, ...attribution]) notices.push(`${file}\n${readFileSync(join(source, file), 'utf8')}\n`)
    /** 复制固定依赖的普通文件，拒绝符号链接；参数为相对路径，无返回值。@author zhenghq */
    function copy(relative = '') {
      for (const item of readdirSync(join(source, relative), { withFileTypes: true })) {
        const path = [relative, item.name].filter(Boolean).join('/')
        if (item.isSymbolicLink()) throw new Error(`依赖中存在符号链接：${name}/${path}`)
        const license = [...licenses, ...attribution].includes(item.name) && relative === ''
        if (!license && !keep(path)) continue
        if (name === '@gutenye/ocr-models' && path.startsWith('assets')) continue
        if (name === 'onnxruntime-node' && path.startsWith('bin/') &&
          !(`bin/napi-v6/${platform}/${arch}/`.startsWith(`${path}/`) || path.startsWith(`bin/napi-v6/${platform}/${arch}/`))) continue
        // macOS 绑定依赖 libonnxruntime.1.dylib，版本号副本内容相同。@author zhenghq
        if (platform === 'darwin' && /libonnxruntime\.\d+\.\d+\.\d+\.dylib$/u.test(path)) continue
        if (item.isDirectory()) copy(path)
        else if (item.isFile()) {
          const destination = join(runtime, 'node_modules', name, path)
          mkdirSync(dirname(destination), { recursive: true })
          cpSync(join(source, path), destination)
        }
      }
    }
    copy()
  }
  for (const path of [
    `node_modules/onnxruntime-node/bin/napi-v6/${platform}/${arch}/onnxruntime_binding.node`,
    `node_modules/@img/sharp-${target}/lib/sharp-${target}.node`
  ]) if (!existsSync(join(runtime, path))) throw new Error(`缺少原生运行文件：${path}`)
  writeFileSync(join(runtime, 'NOTICES.txt'), notices.join('\n'))
  const files = []
  /** 汇总普通文件以生成固定摘要清单；参数为相对目录，无返回值。@author zhenghq */
  function walk(relative = '') {
    for (const item of readdirSync(join(runtime, relative), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, 'en'))) {
      const path = [relative, item.name].filter(Boolean).join('/')
      if (item.isDirectory()) walk(path)
      else {
        const bytes = readFileSync(join(runtime, path))
        files.push({ path, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') })
      }
    }
  }
  walk()
  const version = `v1-${createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16)}`
  const assets = join(resolve(output), 'assets')
  mkdirSync(assets, { recursive: true })
  files.forEach((file, index) => {
    const asset = `paddle-${target}-${version}-${index}.bin`
    cpSync(join(runtime, file.path), join(assets, asset))
    file.url = `https://github.com/zhq734/translation/releases/download/components-paddle-v1/${asset}`
  })
  // shortcut: 生成器只产出未审核清单；签名、公证及目标机 OCR 通过后才能批准 releaseReady。@author zhenghq
  const catalog = { schemaVersion: 1, runtimes: [{ id: 'paddle-runtime', version, platform, arch,
    minNapi: policy.minNapi, releaseReady: false, license: 'SEE-NOTICES', files }] }
  writeFileSync(join(resolve(output), 'catalog.json'), `${JSON.stringify(catalog, null, 2)}\n`)
  return catalog
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const output = process.argv[2]
  if (!output) throw new Error('用法：node scripts/prepare-paddle-runtime.mjs <空输出目录> [platform] [arch]')
  const catalog = preparePaddleRuntime(output, process.argv[3], process.argv[4])
  console.log(`Paddle: ${catalog.runtimes[0].files.length} 文件，需签名及发布验收；清单 ${resolve(output)}/catalog.json`)
}
