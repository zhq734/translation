import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, copyFileSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { createRequire } from 'node:module'
import { prepareOptionalComponents, componentFileSource } from './prepare-optional-components.mjs'

/** 在仓库外验证能力包的依赖闭包，不允许继承应用 node_modules；无参数，返回无值。@author zhenghq */
async function smoke() {
  prepareOptionalComponents(true)
  const directory = mkdtempSync(join(tmpdir(), 'translation-capability-'))
  try {
    const catalog = JSON.parse(readFileSync('src/shared/optional-components.json', 'utf8'))
    for (const component of catalog.components.filter(item => item.id.endsWith('-runtime'))) {
      for (const file of component.files) {
        const target = join(directory, component.id, file.path)
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(componentFileSource(component.id, file.path), target)
      }
    }
    const pdfRoot = join(directory, 'pdf-runtime')
    const require = createRequire(join(pdfRoot, 'test.cjs'))
    const canvas = require('@napi-rs/canvas')
    globalThis.DOMMatrix = canvas.DOMMatrix
    globalThis.Path2D = canvas.Path2D
    const pdf = require(join(pdfRoot, 'node_modules/pdf-lib/dist/pdf-lib.min.js'))
    const fontkit = require(join(pdfRoot, 'node_modules/@pdf-lib/fontkit/dist/fontkit.umd.min.js'))
    const document = await pdf.PDFDocument.create()
    document.registerFontkit(fontkit)
    const page = document.addPage([400, 200])
    page.drawText('PDF external runtime', { x: 20, y: 120, size: 24 })
    const bytes = await document.save()
    const pdfjs = require(join(pdfRoot, 'node_modules/pdfjs-dist/legacy/build/pdf.js'))
    globalThis.pdfjsWorker = require(join(pdfRoot, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.js'))
    const parsed = await pdfjs.getDocument({ data: bytes, standardFontDataUrl: join(pdfRoot, 'node_modules/pdfjs-dist/standard_fonts/') }).promise
    try {
      const parsedPage = await parsed.getPage(1)
      assert.match((await parsedPage.getTextContent()).items.map(item => item.str).join(' '), /PDF external runtime/)
      const output = canvas.createCanvas(400, 200)
      await parsedPage.render({ canvasContext: output.getContext('2d'), viewport: parsedPage.getViewport({ scale: 1 }) }).promise
      assert.ok(output.toBuffer('image/png').length > 100)
      assert.equal((await pdf.PDFDocument.load(bytes)).getPageCount(), 1)
      console.log('PDF 隔离验证通过：Canvas、解析、渲染、导出、worker')
    } finally { await parsed.destroy() }
    const tesseract = createRequire(join(directory, 'tesseract-runtime/test.cjs'))(join(directory, 'tesseract-runtime/node_modules/tesseract.js/src/index.js'))
    const image = canvas.createCanvas(500, 120)
    const ctx = image.getContext('2d')
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, 500, 120)
    ctx.fillStyle = 'black'; ctx.font = '48px Arial'; ctx.fillText('HELLO WORLD', 20, 78)
    const worker = await tesseract.createWorker('eng', 1, { cachePath: directory })
    try {
      const result = await worker.recognize(image.toBuffer('image/png'))
      assert.match(result.data.text, /HELLO\s+WORLD/i)
      console.log('Tesseract 隔离真实 OCR 通过：', result.data.text.trim())
    } finally { await worker.terminate() }
  } finally { rmSync(directory, { recursive: true, force: true }) }
}
await smoke()
