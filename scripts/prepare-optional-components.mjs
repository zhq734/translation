import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { buildSync } from 'esbuild'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const definitions = [
  { id: 'paddle-models', license: 'MIT', sources: [
    'node_modules/@gutenye/ocr-models/assets/ch_PP-OCRv4_det_infer.onnx',
    'node_modules/@gutenye/ocr-models/assets/ch_PP-OCRv4_rec_infer.onnx',
    'node_modules/@gutenye/ocr-models/assets/ppocr_keys_v1.txt',
    'assets/ocr/GUTEN-OCR-LICENSE.txt'
  ] },
  { id: 'pdf-font', license: 'OFL-1.1', sources: ['assets/fonts/NotoSansSC-Regular.ttf', 'assets/fonts/OFL.txt'] },
  { id: 'pdf-runtime', license: 'SEE-NOTICES', sources: [
    ...['package.json', 'index.js', 'js-binding.js', 'geometry.js', 'load-image.js', 'LICENSE'].map(file => `node_modules/@napi-rs/canvas/${file}`),
    'node_modules/@napi-rs/canvas-darwin-arm64/package.json',
    'node_modules/@napi-rs/canvas-darwin-arm64/skia.darwin-arm64.node',
    'node_modules/pdfjs-dist/package.json', 'node_modules/pdfjs-dist/LICENSE',
    'node_modules/pdfjs-dist/legacy/build/pdf.js', 'node_modules/pdfjs-dist/legacy/build/pdf.worker.js',
    'node_modules/pdf-lib/dist/pdf-lib.min.js', 'node_modules/pdf-lib/LICENSE.md',
    'node_modules/@pdf-lib/fontkit/dist/fontkit.umd.min.js', 'node_modules/@pdf-lib/fontkit/README.md'
  ], directories: ['node_modules/pdfjs-dist/standard_fonts'], generated: ['node_modules/canvas/index.js', 'node_modules/pdf-lib/NOTICES.txt'] },
  { id: 'tesseract-runtime', license: 'SEE-NOTICES', sources: [
    'node_modules/tesseract.js/LICENSE.md', 'node_modules/tesseract.js-core/LICENSE',
    ...['', '-simd', '-relaxedsimd'].flatMap(simd => ['', '-lstm'].flatMap(mode => ['js', 'wasm'].map(ext => `node_modules/tesseract.js-core/tesseract-core${simd}${mode}.${ext}`)))
  ], generated: ['node_modules/tesseract.js/src/index.js', 'node_modules/tesseract.js/src/worker-script/node/index.js',
    'node_modules/tesseract.js/NOTICES.txt'] }
]

/** 递归收集固定依赖目录内的普通文件；参数为仓库相对目录，返回相对路径列表。@author zhenghq */
function collect(directory) {
  return readdirSync(join(root, directory), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).flatMap(entry => {
    const source = `${directory}/${entry.name}`
    if (entry.isSymbolicLink()) throw new Error(`组件包含符号链接：${source}`)
    if (entry.isDirectory()) return collect(source)
    if (!entry.isFile()) return []
    return [source]
  })
}

/** 生成自包含的 Node 主入口和 worker，保留默认 worker 相对路径；无参数、无返回值。@author zhenghq */
function prepareRuntimeBundles() {
  for (const entry of ['src/index.js', 'src/worker-script/node/index.js']) {
    const outfile = join(root, '.tmp-component-runtime/node_modules/tesseract.js', entry)
    const input = entry === 'src/index.js' ? {
      stdin: { contents: `const t = require('tesseract.js');
// 主入口打包后默认 worker 相对位置已改变，固定到组件内的独立 worker。@author zhenghq
module.exports = {...t, createWorker: (lang, oem, options) => t.createWorker(lang, oem, {...options, workerPath: require('node:path').join(__dirname, 'worker-script/node/index.js')})};`, resolveDir: root }
    } : { entryPoints: [join(root, 'node_modules/tesseract.js', entry)] }
    buildSync({ ...input, outfile,
      bundle: true, platform: 'node', format: 'cjs', target: 'node18', legalComments: 'inline',
      external: ['tesseract.js-core/*', 'node-fetch'],
      define: { 'process.env.TESS_ENV': '"node"' } })
  }
  const notices = ['tesseract.js/LICENSE.md', 'tesseract.js-core/LICENSE', 'wasm-feature-detect/LICENSE',
    'bmp-js/LICENSE', 'idb-keyval/LICENCE', 'is-url/LICENSE-MIT',
    'regenerator-runtime/LICENSE', 'zlibjs/LICENSE']
    .map(file => `===== ${file} =====\n${readFileSync(join(root, 'node_modules', file), 'utf8')}`).join('\n\n')
  writeFileSync(join(root, '.tmp-component-runtime/node_modules/tesseract.js/NOTICES.txt'), notices)
  const pdfNotices = ['pdf-lib/LICENSE.md', '@pdf-lib/standard-fonts/LICENSE.md', '@pdf-lib/upng/LICENSE', 'pako/LICENSE', 'tslib/CopyrightNotice.txt', 'tslib/LICENSE.txt']
    .map(file => `===== ${file} =====\n${readFileSync(join(root, 'node_modules', file), 'utf8')}`).join('\n\n')
  const pdfDirectory = join(root, '.tmp-component-runtime/node_modules/pdf-lib')
  mkdirSync(pdfDirectory, { recursive: true })
  writeFileSync(join(pdfDirectory, 'NOTICES.txt'), `${pdfNotices}\n\n${readFileSync(join(root, 'assets/licenses/fontkit-MIT.txt'), 'utf8')}`)
  const directory = join(root, '.tmp-component-runtime/node_modules/canvas')
  mkdirSync(directory, { recursive: true })
  writeFileSync(join(directory, 'index.js'), "module.exports = require('@napi-rs/canvas')\n")
}

/** 定位固定清单文件的构建来源；参数为组件 ID 和相对路径，返回绝对来源路径。@author zhenghq */
export function componentFileSource(id, path) {
  const definition = definitions.find(item => item.id === id)
  if (definition.generated?.includes(path)) return join(root, '.tmp-component-runtime', path)
  if (id === 'pdf-font') return join(root, 'assets/fonts', path)
  if (id === 'paddle-models') return join(root, path.endsWith('LICENSE.txt') ? 'assets/ocr' : 'node_modules/@gutenye/ocr-models/assets', path)
  return join(root, path)
}

/** 按仓库固定资源生成不可变下载清单；参数为是否校验及可选产物目录，返回无值。@author zhenghq */
export function prepareOptionalComponents(check = false, output) {
  prepareRuntimeBundles()
  const components = definitions.map(({ sources = [], directories = [], generated = [], ...definition }) => {
    const componentSources = [...sources, ...directories.flatMap(collect), ...generated]
    const files = componentSources.map(source => {
      const bytes = readFileSync(generated.includes(source) ? join(root, '.tmp-component-runtime', source) : join(root, source))
      const path = definition.id === 'pdf-runtime' || definition.id === 'tesseract-runtime'
        ? source.slice('node_modules/'.length) : basename(source)
      return { path: definition.id === 'pdf-runtime' || definition.id === 'tesseract-runtime' ? `node_modules/${path}` : path,
        source, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    })
    const version = `v1-${createHash('sha256').update(JSON.stringify(files.map(({ source, ...file }) => file))).digest('hex').slice(0, 16)}`
    return { ...definition, version, files: files.map((file, index) => {
      const asset = `${definition.id}-${version}-${definition.id.endsWith('-runtime') ? `${index}.bin` : file.path}`
      if (output) {
        mkdirSync(output, { recursive: true })
        copyFileSync(componentFileSource(definition.id, file.path), join(output, asset))
      }
      const { source, ...catalogFile } = file
      return { ...catalogFile, url: `https://github.com/zhq734/translation/releases/download/components-v1/${asset}` }
    }) }
  })
  const text = `${JSON.stringify({ schemaVersion: 1, components }, null, 2)}\n`
  for (const path of ['src/shared/optional-components.json', 'site/components/catalog-v1.json']) {
    if (check) {
      if (readFileSync(join(root, path), 'utf8') !== text) throw new Error(`资源摘要已变更，请重新生成清单：${path}`)
    } else writeFileSync(join(root, path), text)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2)
  let output
  let check = false
  for (let index = 0; index < args.length; index++) {
    if (args[index] === '--check' && !check) check = true
    else if (args[index] === '--output' && !output && args[index + 1] && !args[index + 1].startsWith('--')) output = args[++index]
    else throw new Error('仅支持 --check 和 --output <目录>')
  }
  prepareOptionalComponents(check, output)
}
