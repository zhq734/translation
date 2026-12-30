import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  DOCUMENT_PDF_CJK_FONT_RELATIVE_PATH,
  loadDocumentPdfFontBytes,
  resetDocumentPdfFontCache,
  resolveDocumentPdfFontPath
} from '../../../../../../src/main/contexts/document/infrastructure/pdf/documentPdfFont.ts'

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  dependencies: Record<string, string>
  overrides?: Record<string, string>
  build: {
    npmRebuild: boolean
    files: string[]
    asarUnpack: string[]
    mac: { extraResources: Array<{ from: string; to: string }> }
    win: { extraResources: Array<{ from: string; to: string }> }
    linux: { extraResources: Array<{ from: string; to: string }> }
  }
}

test('开发环境应从应用根目录读取内置 CJK 字体', () => {
  const path = resolveDocumentPdfFontPath({
    isPackaged: false,
    appPath: '/app',
    resourcesPath: '/app/resources'
  })

  assert.equal(path, `/app/${DOCUMENT_PDF_CJK_FONT_RELATIVE_PATH}`)
})

test('打包环境保留 PDF 字体组件的旧路径回退契约', () => {
  const path = resolveDocumentPdfFontPath({ isPackaged: true, appPath: '/app.asar', resourcesPath: '/resources' })
  assert.equal(path, `/resources/${DOCUMENT_PDF_CJK_FONT_RELATIVE_PATH}`)
})

test('字体读取失败时返回 null 并允许后续重试', async () => {
  resetDocumentPdfFontCache()
  let calls = 0
  const dependencies = {
    isPackaged: false,
    appPath: '/app',
    resourcesPath: '/resources',
    readFile: async () => {
      calls += 1
      throw new Error('missing')
    }
  }

  assert.equal(await loadDocumentPdfFontBytes(dependencies), null)
  assert.equal(await loadDocumentPdfFontBytes(dependencies), null)
  assert.equal(calls, 2)
})

test('字体读取成功后必须缓存字节避免重复 IO', async () => {
  resetDocumentPdfFontCache()
  let calls = 0
  const dependencies = {
    isPackaged: false,
    appPath: '/app',
    resourcesPath: '/resources',
    readFile: async () => {
      calls += 1
      return new Uint8Array([1, 2, 3])
    }
  }

  assert.deepEqual(await loadDocumentPdfFontBytes(dependencies), new Uint8Array([1, 2, 3]))
  assert.deepEqual(await loadDocumentPdfFontBytes(dependencies), new Uint8Array([1, 2, 3]))
  assert.equal(calls, 1)
})

test('PDF 字体与文档运行时依赖必须纳入打包配置', () => {
  for (const dependency of [
    'canvas',
    'path2d-polyfill',
    'pdfjs-dist',
    'pdf-lib',
    '@pdf-lib/fontkit',
    'jszip',
    'mammoth',
    'fast-xml-parser'
  ]) {
    assert.equal(typeof packageJson.dependencies[dependency], 'string', `${dependency} 应为直接依赖`)
    assert.ok(packageJson.build.files.includes(`node_modules/${dependency}/**/*`), `${dependency} 应进入安装包`)
  }
  assert.ok(!packageJson.build.files.some((file) => file.includes('assets/fonts/NotoSansSC-Regular.ttf')))
  assert.ok(packageJson.build.asarUnpack.includes('node_modules/canvas/**/*'))
  assert.ok(packageJson.build.files.includes('node_modules/@napi-rs/**/*'))
  assert.ok(packageJson.build.asarUnpack.includes('node_modules/@napi-rs/**/*'))
})

test('PDF 画布依赖必须使用带 Windows ARM64 预编译包的实现', () => {
  assert.equal(
    packageJson.dependencies['@napi-rs/canvas'],
    '1.1.0',
    '应用应直接依赖带跨平台预编译包的 N-API Canvas'
  )
  assert.equal(
    packageJson.dependencies.canvas,
    'npm:@napi-rs/canvas@1.1.0',
    'node-canvas 不提供 win32-arm64 预编译包，electron-builder 会回退到需要 GTK/Cairo 的源码编译'
  )
  assert.equal(
    packageJson.overrides?.canvas,
    'npm:@napi-rs/canvas@1.1.0',
    '必须同时覆盖 pdfjs-dist 的间接 canvas 依赖，避免 npm 重新安装 node-canvas'
  )
})

test('PDF 生产运行时必须直接加载 N-API Canvas，避免别名包被 bundler 展开', () => {
  for (const sourcePath of [
    'src/main/contexts/document/infrastructure/pdf/documentPdfRuntime.ts',
    'src/main/contexts/document/infrastructure/pdf/pdfRuntime.ts',
    'src/main/contexts/document/infrastructure/pdf/debug/pdfRuntime.ts'
  ]) {
    const source = readFileSync(sourcePath, 'utf8')
    assert.match(source, /@napi-rs\/canvas/u, `${sourcePath} 应直接引用 @napi-rs/canvas`)
    assert.doesNotMatch(
      source,
      /(?:from\s+|require\(|import\()['"]canvas['"]/u,
      `${sourcePath} 不应引用 npm alias canvas，否则 bundler 会跟随平台 .node 文件`
    )
  }
})

test('Electron 打包必须重建原生依赖以匹配 canvas 的 Node ABI', () => {
  assert.equal(
    packageJson.build.npmRebuild,
    true,
    'canvas 是原生模块，npmRebuild=false 会把系统 Node ABI 的二进制带入 Electron 33 产物'
  )
})

/** 预览继续随包分发并附许可，PDF 不重复携带原始字体；无参数、无返回值。@author zhenghq */
test('预览保留字体许可，PDF 字体使用按需组件且不重复随包', () => {
  assert.ok(packageJson.build.files.includes('assets/fonts/OFL.txt'))
  assert.ok(!packageJson.build.files.includes('assets/fonts/NotoSansSC-Regular.ttf'))
  for (const platform of ['mac', 'win', 'linux'] as const) {
    assert.ok(!packageJson.build[platform].extraResources.some(entry => entry.from.endsWith('NotoSansSC-Regular.ttf')))
  }
  assert.match(readFileSync('src/renderer/src/document.css', 'utf8'), /NotoSansSC-Regular\.ttf/u)
})

/** 字体不存在时才向固定组件入口求助，允许取消后重试；无参数、无返回值。@author zhenghq */
test('缺失的 PDF 字体按需准备，命中后读取缓存目录', async () => {
  resetDocumentPdfFontCache()
  let prepared = 0
  const paths: string[] = []
  const bytes = new Uint8Array([1, 2, 3])
  const result = await loadDocumentPdfFontBytes({
    isPackaged: true, appPath: '/app.asar', resourcesPath: '/resources', userDataPath: '/user',
    prepareComponent: async id => { assert.equal(id, 'pdf-font'); prepared++; return '/verified/font' },
    readFile: async path => { paths.push(path); if (!path.startsWith('/verified')) throw new Error('missing'); return bytes }
  })
  assert.deepEqual(result, bytes)
  assert.equal(prepared, 1)
  assert.equal(paths.at(-1), '/verified/font/NotoSansSC-Regular.ttf')
  resetDocumentPdfFontCache()
})
