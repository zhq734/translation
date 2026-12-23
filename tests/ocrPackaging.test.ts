import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
  scripts: Record<string, string>
  overrides: Record<string, string>
  build: {
    files: string[]
    asarUnpack: string[]
    mac: {
      files?: string[]
      minimumSystemVersion?: string
      extendInfo?: Record<string, unknown>
      extraResources: Array<{ from: string; to: string }>
    }
    win: { files?: string[]; target: Array<{ target: string; arch: string[] }>; extraResources: Array<{ from: string; to: string }> }
    linux: { files?: string[]; target: Array<{ target: string; arch: string[] }>; extraResources: Array<{ from: string; to: string }> }
  }
}
const packagingDoc = readFileSync('docs/ocr-packaging-verification.md', 'utf8')
const packageWorkflow = readFileSync('.github/workflows/package.yml', 'utf8')
const screenCaptureHelperSource = readFileSync('helpers/macos-screen-capture/main.m', 'utf8')
const screenCaptureBuildScript = readFileSync('scripts/build-macos-screen-capture.mjs', 'utf8')

/**
 * 校验 OCR 模型和 native runtime 已进入 Electron 三平台打包配置。
 * @returns 无返回值。
 * @author zhenghq
 */
test('OCR 模型及完整 Paddle 原生运行时必须从基础包移除', () => {
  assert.ok(packageJson.build.files.includes('!assets/ocr/**/*'))
  for (const name of ['@gutenye', '@techstark', '@img', 'onnxruntime-node', 'onnxruntime-common', 'sharp']) {
    assert.ok(packageJson.build.files.includes(`!node_modules/${name}/**/*`))
    assert.ok(!packageJson.build.asarUnpack.includes(`node_modules/${name}/**/*`))
  }
  assert.equal(packageJson.overrides.sharp, '0.34.2')
})

/**
 * 校验 macOS Vision OCR helper 会在构建时生成并复制到 Electron Resources 根目录。
 * @returns 无返回值。
 * @author zhenghq
 */
test('macOS Vision OCR helper 应纳入构建和 macOS 打包资源', () => {
  assert.match(packageJson.scripts.build, /build-macos-vision-ocr\.mjs/u)
  assert.match(packageJson.scripts.dev, /build-macos-vision-ocr\.mjs/u)
  assert.ok(
    packageJson.build.mac.extraResources?.some((resource) =>
      resource.from === 'build/macos-vision-ocr' && resource.to === 'macos-vision-ocr'
    ),
    'macOS 打包应复制 macos-vision-ocr 到 Resources 根目录'
  )
})

/**
 * 校验 OCR 截图所用的 ScreenCaptureKit helper 会在构建时生成并复制到
 * Electron Resources 根目录，避免打包后回退到会挂起的 screencapture。
 * @returns 无返回值。
 * @author zhenghq
 */
test('macOS ScreenCaptureKit 截图 helper 应纳入构建和打包资源', () => {
  assert.match(packageJson.scripts.build, /build-macos-screen-capture\.mjs/u)
  assert.match(packageJson.scripts.dev, /build-macos-screen-capture\.mjs/u)
  assert.ok(
    packageJson.build.mac.extraResources?.some((resource) =>
      resource.from === 'build/macos-screen-capture' && resource.to === 'macos-screen-capture'
    ),
    'macOS 打包应复制 macos-screen-capture 到 Resources 根目录'
  )
})

/**
 * 校验 ScreenCaptureKit 截图 helper 与应用的 macOS 最低支持版本一致，
 * 并在 macOS 14.2 至 15.1 上使用可用的区域截图回退 API。
 * @returns 无返回值。
 * @author zhenghq
 */
test('macOS ScreenCaptureKit 截图 helper 应兼容最低系统版本 14.2', () => {
  assert.equal(packageJson.build.mac.minimumSystemVersion, '14.2')
  assert.match(screenCaptureBuildScript, /-mmacosx-version-min=14\.2/u)
  assert.doesNotMatch(screenCaptureBuildScript, /-mmacosx-version-min=15\.2/u)
  assert.match(screenCaptureHelperSource, /@available\(macOS 15\.2,/u)
  assert.match(screenCaptureHelperSource, /captureImageWithFilter:/u)
  assert.match(screenCaptureHelperSource, /getShareableContentWithCompletionHandler:/u)
  assert.match(screenCaptureHelperSource, /sourceRect/u)
})

/**
 * 校验 OCR 三平台打包验证文档覆盖路径、权限和测试门禁。
 * @returns 无返回值。
 * @author zhenghq
 */
test('OCR 打包验证文档应覆盖三平台路径、权限与测试结果', () => {
  assert.match(packagingDoc, /macOS/u)
  assert.match(packagingDoc, /Windows/u)
  assert.match(packagingDoc, /Linux/u)
  assert.match(packagingDoc, /app\.asar\.unpacked\/node_modules\/@gutenye\/ocr-models\/assets/u)
  assert.match(packagingDoc, /Screen Recording/u)
  assert.match(packagingDoc, /Windows\.Media\.Ocr/u)
  assert.match(packagingDoc, /npm test/u)
  assert.match(packagingDoc, /npm run build/u)
})

/**
 * 校验三平台打包脚本仍保留目标架构。
 * @returns 无返回值。
 * @author zhenghq
 */
test('三平台打包脚本应覆盖 macOS Windows Linux', () => {
  assert.match(packageJson.scripts['dist:mac'], /--mac --x64 --arm64/u)
  assert.match(packageJson.scripts['dist:win'], /--win nsis --x64 --arm64/u)
  assert.match(packageJson.scripts['dist:linux'], /--linux AppImage --x64 --arm64/u)
  assert.deepEqual(packageJson.build.win.target, [{ target: 'nsis', arch: ['x64', 'arm64'] }])
  assert.deepEqual(packageJson.build.linux.target, [{ target: 'AppImage', arch: ['x64', 'arm64'] }])
})

/**
 * 校验 macOS 每个架构都必须在匹配架构的原生运行器上打包，避免 PaddleOCR 的
 * sharp native binding 被错误复制到另一种架构的应用包中。
 * @returns 无返回值。
 * @author zhenghq
 */
test('macOS 打包应按原生架构拆分并保留双架构更新清单', () => {
  assert.match(packageJson.scripts['dist:mac:x64:ci'], /--mac --x64/u)
  assert.match(packageJson.scripts['dist:mac:arm64:ci'], /--mac --arm64/u)
  assert.match(
    packageWorkflow,
    /name: macOS x64[\s\S]*?os: macos-15-intel[\s\S]*?command: dist:mac:x64:ci/u
  )
  assert.match(
    packageWorkflow,
    /name: macOS arm64[\s\S]*?os: macos-15[\s\S]*?command: dist:mac:arm64:ci/u
  )
  assert.match(packageWorkflow, /latest-mac-\$\{\{ matrix\.arch \}\}\.yml/u)
  assert.match(packageWorkflow, /merge-mac-update-info\.mjs/u)
})

/** 校验跨系统依赖排除规则；无参数、无返回值。@author zhenghq */
test('各平台安装包必须排除其他操作系统的 OCR 与文档原生运行时', () => {
  const exclusions: Record<'mac' | 'win' | 'linux', string[]> = {
    mac: [
      '!node_modules/@napi-rs/canvas-linux-*/**/*',
      '!node_modules/@napi-rs/canvas-win32-*/**/*',
      '!node_modules/@img/sharp-linux-*/**/*',
      '!node_modules/@img/sharp-win32-*/**/*',
      '!node_modules/@img/sharp-libvips-linux-*/**/*',
      '!node_modules/@img/sharp-libvips-win32-*/**/*'
    ],
    win: [
      '!node_modules/@napi-rs/canvas-linux-*/**/*',
      '!node_modules/@napi-rs/canvas-darwin-*/**/*',
      '!node_modules/@img/sharp-linux-*/**/*',
      '!node_modules/@img/sharp-darwin-*/**/*',
      '!node_modules/@img/sharp-libvips-linux-*/**/*',
      '!node_modules/@img/sharp-libvips-darwin-*/**/*'
    ],
    linux: [
      '!node_modules/@img/sharp-win32-*/**/*',
      '!node_modules/@img/sharp-darwin-*/**/*',
      '!node_modules/@img/sharp-libvips-win32-*/**/*',
      '!node_modules/@img/sharp-libvips-darwin-*/**/*'
    ]
  }
  for (const [platform, patterns] of Object.entries(exclusions) as Array<[keyof typeof exclusions, string[]]>) {
    const files = packageJson.build[platform].files ?? []
    for (const pattern of patterns) assert.ok(files.includes(pattern), `${platform} 应排除 ${pattern}`)
  }
})

/** PDF 字体改为按需组件，预览字体由 Renderer CSS 构建资源提供；无参数、无返回值。@author zhenghq */
test('PDF 字体不额外随包，预览字体仍由 CSS 构建产物提供', () => {
  const fontFiles = packageJson.build.files.filter((pattern) => pattern.includes('assets/fonts'))
  assert.deepEqual(fontFiles, ['assets/fonts/OFL.txt'])
  assert.match(readFileSync('src/renderer/src/document.css', 'utf8'), /NotoSansSC-Regular\.ttf/u)
  for (const platform of ['mac', 'win', 'linux'] as const) {
    assert.equal(packageJson.build[platform].extraResources.some((resource) => resource.to.startsWith('assets/fonts')), false)
  }
})
