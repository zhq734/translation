import { readSharedTypesSource } from '../../../../helpers/sharedTypesSource.ts'
import { readPreloadSource } from '../../../../helpers/preloadSource.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import {
  computeExportCanvasSize,
  computeExportScale,
  SCREENSHOT_ANNOTATION_LIMITS
} from '../../../../../src/renderer/src/screenshotAnnotation.ts'
import type { ScreenshotPinCreateRequest, ScreenshotPinInitPayload } from '../../../../../src/shared/types.ts'
import { readMainSource } from '../../../../helpers/mainSource.ts'
import { readSelectionSource } from '../../../../helpers/selectionSource.ts'

/** 读取源码文件。 */
function source(path: string): string {
  if (path === 'src/main/index.ts') {
    return readMainSource()
  }
  if (path === 'src/renderer/src/selection.ts') {
    return readSelectionSource()
  }
  if (path === 'src/preload/index.ts') {
    return readPreloadSource()
  }
  if (path === 'src/shared/types.ts') {
    return readSharedTypesSource()
  }
  return readFileSync(path, 'utf8')
}

test('贴图应注册独立 Renderer 入口与主题基础样式', () => {
  const vite = source('electron.vite.config.ts')
  const html = source('src/renderer/pin.html')
  assert.match(vite, /pin:\s*resolve\('src\/renderer\/pin\.html'\)/u)
  assert.match(html, /localeBootstrap\.js/u)
  assert.match(html, /themeBootstrap\.js/u)
  assert.match(html, /src\/pin\.ts/u)
})

/** 使用测试替身 mock 校验关闭按钮独立于拖动区且只关闭当前贴图；无返回值。@author zhenghq */
test('贴图关闭按钮应独立于拖动区，点击只关闭当前贴图', ({ mock }) => {
  assert.match(source('src/renderer/pin.html'), /<\/main>\s*<button\b[^>]*id="pin-close"[^>]*type="button"/u)
  const { transformSync } = createRequire(`${process.cwd()}/package.json`)('esbuild') as typeof import('esbuild')
  const renderer = source('src/renderer/src/pin.ts').replace(/^import .+$/gmu, '')
  const button = new EventTarget()
  const elements = {
    'pin-root': Object.assign(new EventTarget(), { dataset: {}, style: {}, setAttribute: mock.fn() }),
    'pin-image': {},
    'pin-close': button
  }
  const closeScreenshotPin = mock.fn<(pinId: number) => void>()
  const onScreenshotPinInit = mock.fn<(init: (payload: ScreenshotPinInitPayload) => void) => void>()
  runInNewContext(transformSync(renderer, { loader: 'ts' }).code, {
    document: { getElementById: (id: keyof typeof elements) => elements[id] },
    window: Object.assign(new EventTarget(), { api: { closeScreenshotPin, onScreenshotPinInit } }),
    applyWin7CompatibilityAttribute: mock.fn(),
    startThemeRuntime: mock.fn(),
    startLocaleRuntime: () => ({ translator: { t: (key: string) => key }, onLocaleChanged: mock.fn() })
  })
  onScreenshotPinInit.mock.calls[0].arguments[0]({
    pinId: 17, dataUrl: '', width: 200, height: 100, bordered: true, scale: 1, opacity: 0.05
  })
  button.dispatchEvent(new Event('click'))
  assert.equal(closeScreenshotPin.mock.callCount(), 1)
  assert.equal(closeScreenshotPin.mock.calls[0].arguments[0], 17)
})

test('贴图应暴露创建与窗口交互 IPC，并限制发送窗口', () => {
  const types = source('src/shared/types.ts')
  const preload = source('src/preload/index.ts')
  const main = source('src/main/index.ts')
  for (const method of [
    'createScreenshotPin',
    'dragScreenshotPin',
    'wheelScreenshotPin',
    'closeScreenshotPin',
    'showScreenshotPinContextMenu',
    'onScreenshotPinInit'
  ]) {
    assert.match(types, new RegExp(`\\b${method}\\b`, 'u'), `Api 缺少 ${method}`)
    assert.match(preload, new RegExp(`\\b${method}\\b`, 'u'), `preload 缺少 ${method}`)
  }
  assert.match(main, /ipcMain\.handle\('ocr-selection:create-pin'/u)
  assert.match(main, /isOcrSelectionSender/u)
  assert.match(main, /isScreenshotPinSender/u)
  assert.match(source('src/main/contexts/capture/application/screenshotPinWindow.ts'), /MAX_SCREENSHOT_PINS/u)
})

test('贴图窗口应无边框置顶、支持拖动缩放透明度和右键菜单', () => {
  const manager = source('src/main/contexts/capture/application/screenshotPinWindow.ts')
  assert.match(manager, /frame:\s*false/u)
  assert.match(manager, /transparent:\s*true/u)
  assert.match(manager, /alwaysOnTop:\s*true/u)
  assert.match(manager, /setVisibleOnAllWorkspaces\(true, ALL_WORKSPACES_VISIBILITY_OPTIONS\)/u)
  assert.match(manager, /setPosition\(/u)
  assert.match(manager, /clampPinScale/u)
  assert.match(manager, /clampPinOpacity/u)
  assert.match(manager, /Menu\.buildFromTemplate/u)
})

test('贴图保存失败应捕获异常并显示本地化错误提示', () => {
  const manager = source('src/main/contexts/capture/application/screenshotPinWindow.ts')
  assert.match(manager, /screenshot\.pin\.saveFailed/u)
  assert.match(
    manager,
    /const savePin = async[\s\S]*?try\s*\{[\s\S]*?await writeFile\(result\.filePath, session\.png\)[\s\S]*?catch\s*\(error\)[\s\S]*?showToast/u
  )
})

test('贴图透明度应只由 Renderer 应用，避免窗口与内容透明度叠加', () => {
  const manager = source('src/main/contexts/capture/application/screenshotPinWindow.ts')
  const renderer = source('src/renderer/src/pin.ts')
  assert.match(renderer, /root\.style\.opacity\s*=\s*String\(payload\.opacity\)/u)
  assert.doesNotMatch(manager, /\.setOpacity\(/u)
})

test('贴图会话应使用初始适配倍率，避免大图首次缩放跳变', () => {
  const manager = source('src/main/contexts/capture/application/screenshotPinWindow.ts')
  assert.match(manager, /const initialView = computePinInitialView\(/u)
  assert.match(manager, /scale:\s*initialView\.scale/u)
})

/** 校验贴图窗口按选区逻辑尺寸而非 PNG 像素尺寸适配；无返回值。@author zhenghq */
test('贴图窗口应使用逻辑尺寸适配', () => {
  const manager = source('src/main/contexts/capture/application/screenshotPinWindow.ts')
  assert.match(manager, /width:\s*request\.displayWidth,\s*height:\s*request\.displayHeight/u)
  assert.match(manager, /computePinInitialView\(/u)
  assert.doesNotMatch(
    manager,
    /fitPinBounds\(\s*\{ x: 0, y: 0, width: request\.width, height: request\.height \}/u
  )
})

/** 执行实际贴图和导出函数，校验原图、标注与重复提交保护；无返回值。@author zhenghq */
test('普通和带标注截图均应打包为贴图，保留逻辑尺寸并避免重复创建', async ({ mock }) => {
  const { transformSync } = createRequire(`${process.cwd()}/package.json`)('esbuild') as typeof import('esbuild')
  const selection = source('src/renderer/src/selection.ts')
  // 从真实覆盖层提取函数，仅替换画布和 IPC 依赖。@author zhenghq
  const functions = ['buildAnnotatedExportPayload', 'pinCurrentOcrSelectionImage'].map((name) => {
    const start = selection.indexOf(`async function ${name}(`)
    assert.notEqual(start, -1, `缺少 ${name}`)
    return selection.slice(start, selection.indexOf('\n}', start) + 2)
  }).join('\n')
  const program = transformSync(`${functions}\npinCurrentOcrSelectionImage`, { loader: 'ts' }).code

  for (const annotations of [[], [{ type: 'rectangle' }]]) {
    const bounds = { x: 5, y: 10, width: 80, height: 50 }
    const png = Uint8Array.of(1, 2, 3)
    const crop = mock.fn(async () => ({ png }))
    const pin = mock.fn(async (_request: ScreenshotPinCreateRequest) => ({ ok: true, count: 1 }))
    const leave = mock.fn()
    const drawAnnotations = mock.fn<(...args: unknown[]) => void>()
    const click = runInNewContext(program, {
      Uint8Array,
      selectionState: {
        currentRect: bounds,
        ocrSnapshotLoadToken: 1,
        pendingScreenshotRequestId: null,
        screenshotActionPending: null
      },
      annotationController: { annotations },
      hasOcrSnapshotImage: () => true,
      buildScreenshotActionRequest: (action: string) => ({ action, sessionId: 1, requestId: 'pin-1', bounds }),
      decodeScreenshotPng: async () => ({ width: 160, height: 100, close: mock.fn() }),
      computeExportCanvasSize,
      computeExportScale,
      SCREENSHOT_ANNOTATION_LIMITS,
      drawAnnotations,
      sampleSnapshotColor: mock.fn(),
      document: { createElement: () => ({
        getContext: () => ({ drawImage: mock.fn(), setTransform: mock.fn() }),
        toBlob: (callback: (blob: Blob) => void) => callback(new Blob([png]))
      }) },
      updateOcrImageActionAvailability: mock.fn(),
      renderOcrTip: mock.fn(),
      t: (key: string) => key,
      leaveOcrSelectionMode: leave,
      window: { api: { requestOcrSelectionExportImage: crop, createScreenshotPin: pin, showScreenshotToast: mock.fn() } }
    }) as () => Promise<void>

    await Promise.all([click(), click()])

    assert.equal(crop.mock.callCount(), 1)
    assert.equal(pin.mock.callCount(), 1)
    assert.deepEqual({ ...pin.mock.calls[0].arguments[0] }, {
      sessionId: 1,
      requestId: 'pin-1',
      width: 160,
      height: 100,
      displayWidth: 80,
      displayHeight: 50,
      png
    })
    assert.equal(drawAnnotations.mock.calls[0].arguments[1], annotations)
    assert.equal(leave.mock.callCount(), 1)
  }
})
