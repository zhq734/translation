import { createHash } from 'node:crypto'
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const definitions = [
  { id: 'paddle-models', license: 'MIT', sources: [
    'node_modules/@gutenye/ocr-models/assets/ch_PP-OCRv4_det_infer.onnx',
    'node_modules/@gutenye/ocr-models/assets/ch_PP-OCRv4_rec_infer.onnx',
    'node_modules/@gutenye/ocr-models/assets/ppocr_keys_v1.txt',
    'assets/ocr/GUTEN-OCR-LICENSE.txt'
  ] },
  { id: 'pdf-font', license: 'OFL-1.1', sources: ['assets/fonts/NotoSansSC-Regular.ttf', 'assets/fonts/OFL.txt'] }
]

/** 按仓库固定资源生成不可变下载清单；参数为是否校验及可选产物目录，返回无值。@author zhenghq */
export function prepareOptionalComponents(check = false, output) {
  const components = definitions.map(({ sources, ...definition }) => {
    const files = sources.map(source => {
      const bytes = readFileSync(join(root, source))
      return { path: basename(source), size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }
    })
    const version = `v1-${createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 16)}`
    return { ...definition, version, files: files.map((file, index) => {
      const asset = `${definition.id}-${version}-${file.path}`
      if (output) {
        mkdirSync(output, { recursive: true })
        copyFileSync(join(root, sources[index]), join(output, asset))
      }
      return { ...file, url: `https://github.com/zhq734/translation/releases/download/components-v1/${asset}` }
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
