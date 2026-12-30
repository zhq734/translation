import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { runInNewContext } from 'node:vm'
import test from 'node:test'
import { readSelectionSource } from '../../../../../helpers/selectionSource.ts'

const ts = createRequire(`${process.cwd()}/package.json`)('typescript')
const rendererPath = 'src/renderer/src/selection.ts'
const layoutPath = 'src/renderer/src/contexts/screenshot/domain/screenshotToolbarLayout.ts'

/** 提取真实函数并注入隔离上下文；参数为文件路径、函数名和上下文，返回可调用函数。@author zhenghq */
function loadFunction(path: string, name: string, context: Record<string, any>): any {
  const source = path === rendererPath ? readSelectionSource() : readFileSync(path, 'utf8')
  const parsed = ts.createSourceFile(path, source, ts.ScriptTarget.ES2022, true)
  const fn = parsed.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === name)
  assert.ok(fn, `缺少函数 ${name}`)
  const code = ts.transpileModule(`${fn.getText(parsed).replace(/^export /u, '')}\nglobalThis.loaded = ${name}`, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None }
  }).outputText
  runInNewContext(code, context)
  return context.loaded
}

/** 加载布局纯函数；无参数，返回注入内部辅助函数后的定位函数集合。@author zhenghq */
function loadLayout(): Record<string, any> {
  const context: Record<string, any> = {}
  for (const name of ['clampScreenshotFloatingPosition', 'resolveScreenshotToolbarPosition', 'resolveScreenshotSelectionSizePosition']) {
    context[name] = loadFunction(layoutPath, name, context)
  }
  return context
}

/** 对比坐标以消除隔离上下文对象原型差异；参数为实际值和期望值，无返回值。@author zhenghq */
function assertPosition(actual: { x: number; y: number }, expected: { x: number; y: number }): void {
  assert.deepEqual({ x: actual.x, y: actual.y }, expected)
}

/** 校验右下首选、底边翻转与顶边回退；无参数，无返回值。@author zhenghq */
test('布局默认选区右下，底边不足翻到上方，顶边选区仍放下方', () => {
  const { resolveScreenshotToolbarPosition: place } = loadLayout()
  const base = { viewport: { width: 1000, height: 700 }, toolbar: { width: 320, height: 60 } }
  assertPosition(place({ ...base, selection: { x: 200, y: 120, width: 500, height: 300 } }), { x: 380, y: 428 })
  assertPosition(place({ ...base, selection: { x: 200, y: 360, width: 500, height: 300 } }), { x: 380, y: 292 })
  assertPosition(place({ ...base, selection: { x: 0, y: 0, width: 100, height: 100 } }), { x: 8, y: 108 })
})

/** 校验换行真实高度、窄屏和两侧均不足时仍夹紧屏内；无参数，无返回值。@author zhenghq */
test('窄屏低屏与全屏选区使用真实尺寸夹紧，边缘保留间距', () => {
  const { resolveScreenshotToolbarPosition: place } = loadLayout()
  assertPosition(place({ viewport: { width: 360, height: 480 }, toolbar: { width: 344, height: 140 }, selection: { x: 10, y: 200, width: 340, height: 150 } }), { x: 8, y: 52 })
  assertPosition(place({ viewport: { width: 500, height: 180 }, toolbar: { width: 420, height: 100 }, selection: { x: 0, y: 0, width: 500, height: 180 } }), { x: 72, y: 8 })
  assertPosition(place({ viewport: { width: 1000, height: 700 }, toolbar: { width: 320, height: 60 }, selection: { x: 800, y: 560, width: 200, height: 64 } }), { x: 672, y: 632 })
})

/** 校验用户位置优先和窗口缩小时的边界限制；无参数，无返回值。@author zhenghq */
test('手动位置不被选区或 OCR 面板重置，零坐标和越界位置可夹紧', () => {
  const { resolveScreenshotToolbarPosition: place, clampScreenshotFloatingPosition: clamp } = loadLayout()
  const base = { viewport: { width: 600, height: 400 }, toolbar: { width: 300, height: 80 }, selection: { x: 200, y: 100, width: 250, height: 200 } }
  assertPosition(place({ ...base, manualPosition: { x: 32, y: 40 }, panel: { x: 32, y: 40, width: 250, height: 200 } }), { x: 32, y: 40 })
  assertPosition(place({ ...base, manualPosition: { x: 900, y: -20 } }), { x: 292, y: 8 })
  // 总剩余空间只有 4px 时，两侧边距分别收敛到 2px。
  assertPosition(clamp({ x: 0, y: 0 }, { width: 20, height: 20 }, { width: 24, height: 24 }), { x: 2, y: 2 })
})

/** 校验亚像素剩余空间不会因取整而溢出；无参数，无返回值。@author zhenghq */
test('窄屏低屏仅剩亚像素空间时降为零边距，保持完整控件在屏内', () => {
  const { clampScreenshotFloatingPosition: clamp } = loadLayout()
  assertPosition(clamp({ x: 200, y: 200 }, { width: 99.5, height: 99.75 }, { width: 100, height: 100 }), { x: 0, y: 0 })
})

/** 校验自动工具栏避让 OCR 内容并在无解时保留屏内位置；无参数，无返回值。@author zhenghq */
test('自动位置避让 OCR 面板，无可行空位也不会越界', () => {
  const { resolveScreenshotToolbarPosition: place } = loadLayout()
  const base = { viewport: { width: 1000, height: 700 }, toolbar: { width: 320, height: 60 }, selection: { x: 200, y: 120, width: 500, height: 300 } }
  assertPosition(place({ ...base, panel: { x: 350, y: 400, width: 400, height: 200 } }), { x: 380, y: 332 })
  assertPosition(place({ ...base, panel: { x: 0, y: 0, width: 1000, height: 700 } }), { x: 380, y: 428 })
})

/** 校验尺寸提示锚定左上并在贴顶、右侧和矮屏时夹紧；无参数，无返回值。@author zhenghq */
test('尺寸提示位于选区左上，边缘回退到内部且保持屏内', () => {
  const { resolveScreenshotSelectionSizePosition: place } = loadLayout()
  const badge = { width: 110, height: 24 }
  const viewport = { width: 800, height: 600 }
  assertPosition(place({ x: 100, y: 100, width: 400, height: 300 }, badge, viewport), { x: 100, y: 68 })
  assertPosition(place({ x: 760, y: 0, width: 40, height: 20 }, badge, viewport), { x: 682, y: 8 })
  assertPosition(place({ x: 0, y: 0, width: 30, height: 20 }, badge, { width: 126, height: 40 }), { x: 8, y: 8 })
})

/** 创建有真实显隐测量行为的工具栏；参数为宽高，返回工具栏元素替身。@author zhenghq */
function createToolbar(width = 640, height = 80): any {
  return {
    hidden: true,
    style: { left: '', top: '', maxHeight: '', overflowY: '' },
    /** 读取显隐后的宽度；无参数，返回宽度。@author zhenghq */
    get offsetWidth() { return this.hidden ? 0 : width },
    /** 读取显隐后的高度；无参数，返回高度。@author zhenghq */
    get offsetHeight() { return this.hidden ? 0 : height },
    /** 读取客户区域高度；无参数，返回高度。@author zhenghq */
    get clientHeight() { return this.hidden ? 0 : height },
    /** 读取完整内容高度；无参数，返回高度。@author zhenghq */
    get scrollHeight() { return this.hidden ? 0 : height },
    /** 按显隐及限高模拟布局矩形；无参数，返回边界矩形。@author zhenghq */
    getBoundingClientRect() {
      const actualHeight = Math.min(height, Number.parseFloat(this.style.maxHeight) || height)
      const left = Number.parseFloat(this.style.left) || 0
      const top = Number.parseFloat(this.style.top) || 0
      return { left, top, right: left + width, bottom: top + actualHeight, width: this.offsetWidth, height: this.hidden ? 0 : actualHeight }
    }
  }
}

/** 创建真实运行时工具栏函数上下文；无参数，返回元素、状态和渲染函数。@author zhenghq */
function createToolbarRuntime(): Record<string, any> {
  const context: Record<string, any> = {
    ...(existsSync(layoutPath) ? loadLayout() : {}),
    selectionState: {
      ocrMode: true, quickOcrAutoTranslate: false, windowSelectionState: null,
      currentRect: { x: 200, y: 100, width: 500, height: 200 }, ocrToolbarUserPosition: false
    },
    MIN_SELECTION_SIZE: 4,
    ocrToolbar: createToolbar(), ocrPanel: { hidden: true },
    /** 返回测试视口；无参数，返回逻辑尺寸。@author zhenghq */
    getOverlaySize: () => ({ width: 1000, height: 700 }),
    /** 维持旧函数注入边界；参数为数值和上下界，返回夹紧值。@author zhenghq */
    clamp: (value: number, min: number, max: number) => Math.max(min, Math.min(value, max)),
    /** 面板布局替身；无参数，无返回值。@author zhenghq */
    layoutOcrPanel: () => {}
  }
  for (const name of ['syncOcrToolbarLayout', 'avoidOcrToolbarPanelOverlap', 'renderOcrToolbar']) {
    context[name] = loadFunction(rendererPath, name, context)
  }
  return context
}

/** 校验颜色面板显隐后重测尺寸，防止贴边工具栏越界；无参数，无返回值。@author zhenghq */
test('颜色面板展开和收起均重新测量工具栏布局', () => {
  const context = createToolbarRuntime()
  context.selectionState.currentRect = { x: 200, y: 400, width: 500, height: 200 }
  context.ocrColorPanel = { hidden: true }
  const attributes: Record<string, string> = {}
  context.ocrColorToggle = { setAttribute: (name: string, value: string) => { attributes[name] = value } }
  const toggle = loadFunction(rendererPath, 'toggleColorPanel', context)
  context.renderOcrToolbar()
  assert.equal(context.ocrToolbar.style.top, '608px')
  // 展开后下方空间不足，应使用面板展开后的真实高度翻转到选区上方。
  context.ocrToolbar = createToolbar(640, 150)
  context.ocrToolbar.hidden = false
  toggle()
  assert.equal(context.ocrColorPanel.hidden, false)
  assert.equal(attributes['aria-expanded'], 'true')
  assert.equal(context.ocrToolbar.style.top, '242px')
  context.ocrToolbar = createToolbar(640, 80)
  context.ocrToolbar.hidden = false
  toggle()
  assert.equal(context.ocrColorPanel.hidden, true)
  assert.equal(attributes['aria-expanded'], 'false')
  assert.equal(context.ocrToolbar.style.top, '608px')
})

/** 校验显示后再测量，尺寸变化重新右对齐和翻转；无参数，无返回值。@author zhenghq */
test('首次显示后使用真实尺寸定位，换行高度变化重新翻转', () => {
  const context = createToolbarRuntime()
  context.renderOcrToolbar()
  assert.equal(context.ocrToolbar.hidden, false)
  assert.equal(context.ocrToolbar.style.left, '60px')
  assert.equal(context.ocrToolbar.style.top, '308px')
  context.selectionState.currentRect = { x: 200, y: 500, width: 500, height: 120 }
  context.ocrToolbar = createToolbar(640, 120)
  context.ocrToolbar.hidden = false
  context.syncOcrToolbarLayout()
  assert.equal(context.ocrToolbar.style.left, '60px')
  assert.equal(context.ocrToolbar.style.top, '372px')
})

/** 校验低屏限高及手动位置保留；无参数，无返回值。@author zhenghq */
test('低屏工具栏限高可滚动，手动位置在重测后继续保留', () => {
  const context = createToolbarRuntime()
  context.getOverlaySize = () => ({ width: 1000, height: 120 })
  context.ocrToolbar = createToolbar(640, 180)
  context.renderOcrToolbar()
  assert.equal(context.ocrToolbar.style.maxHeight, '104px')
  assert.equal(context.ocrToolbar.style.overflowY, 'auto')
  assert.equal(context.ocrToolbar.style.top, '8px')
  context.getOverlaySize = () => ({ width: 1000, height: 700 })
  context.selectionState.ocrToolbarUserPosition = true
  context.ocrToolbar.style.left = '45px'
  context.ocrToolbar.style.top = '55px'
  context.renderOcrToolbar()
  assert.equal(context.ocrToolbar.style.left, '45px')
  assert.equal(context.ocrToolbar.style.top, '55px')
  assert.equal(context.ocrToolbar.style.overflowY, '')
})

/** 校验尺寸提示与导出同源并同步清理生命周期；无参数，无返回值。@author zhenghq */
test('尺寸提示按快照实际导出比例实时刷新，无选区、快捷 OCR 和退出隐藏', () => {
  const { resolveScreenshotSelectionSizePosition } = loadLayout()
  const annotationPath = 'src/renderer/src/contexts/screenshot/domain/annotationGeometry.ts'
  const context: Record<string, any> = {
    selectionState: {
      ocrMode: true, quickOcrAutoTranslate: false, currentRect: { x: 100, y: 100, width: 201, height: 101 },
      ocrSnapshotBounds: { width: 1000, height: 700 }
    },
    ocrSnapshot: { width: 1500, height: 1400 },
    ocrSelectionSize: { hidden: true, textContent: '', style: { left: '', top: '' },
      /** 提示显示后提供尺寸；无参数，返回矩形。@author zhenghq */
      getBoundingClientRect() { return { width: this.hidden ? 0 : 110, height: this.hidden ? 0 : 24 } } },
    SCREENSHOT_ANNOTATION_LIMITS: { maxExportPixels: 16_000_000 }, resolveScreenshotSelectionSizePosition,
    /** 返回测试视口；无参数，返回逻辑尺寸。@author zhenghq */
    getOverlaySize: () => ({ width: 1000, height: 700 }),
    /** 快照可用性替身；无参数，返回就绪状态。@author zhenghq */
    hasOcrSnapshotImage: () => true
  }
  for (const name of ['computeExportScale', 'computeExportCanvasSize']) context[name] = loadFunction(annotationPath, name, context)
  context.renderOcrSelectionSize = loadFunction(rendererPath, 'renderOcrSelectionSize', context)
  context.renderOcrSelectionSize()
  assert.equal(context.ocrSelectionSize.textContent, '302 × 202')
  assert.equal(context.ocrSelectionSize.style.left, '100px')
  assert.equal(context.ocrSelectionSize.style.top, '68px')
  // 导出 IPC 先将逻辑选区取整再裁剪，避免分数缩放下 badge 比实际 PNG 多出 1px。
  context.selectionState.currentRect = { x: 100.4, y: 100.4, width: 200.4, height: 100.4 }
  context.renderOcrSelectionSize()
  assert.equal(context.ocrSelectionSize.textContent, '300 × 200')
  // 横纵比例分别取自快照，不受设备 DPR 和视口缩放影响；超大选区遵循导出像素上限。
  context.ocrSnapshot = { width: 8000, height: 8000 }
  context.selectionState.currentRect = { x: 0, y: 0, width: 1000, height: 700 }
  context.renderOcrSelectionSize()
  assert.equal(context.ocrSelectionSize.textContent, '4000 × 4000')
  for (const state of [{ currentRect: null }, { quickOcrAutoTranslate: true }, { ocrMode: false }, { hasOcrSnapshotImage: () => false }]) {
    Object.assign(context.selectionState, { currentRect: { x: 100, y: 100, width: 201, height: 101 }, quickOcrAutoTranslate: false, ocrMode: true }, state)
    context.hasOcrSnapshotImage = state.hasOcrSnapshotImage ?? (() => true)
    context.renderOcrSelectionSize()
    assert.equal(context.ocrSelectionSize.hidden, true)
    assert.equal(context.ocrSelectionSize.textContent, '')
  }
})

/** 校验选区、快照就绪和会话重置均刷新提示；无参数，无返回值。@author zhenghq */
test('尺寸提示接入选区变化、快照就绪和会话重置', () => {
  const source = readSelectionSource()
  const parsed = ts.createSourceFile(rendererPath, source, ts.ScriptTarget.ES2022, true)
  for (const name of ['renderSelectionRect', 'handleOcrSnapshotLoad', 'resetOcrSessionUi']) {
    const fn = parsed.statements.find((node: any) => ts.isFunctionDeclaration(node) && node.name?.text === name)
    assert.ok(fn, `缺少函数 ${name}`)
    assert.match(fn.getText(parsed), /renderOcrSelectionSize\(\)/u)
  }
})

/** 验证切换到无颜色的工具会收起残留色板；无参数，无返回值。@author zhenghq */
test('无颜色工具与取消工具时同步收起色板', () => {
  const source = readSelectionSource()
  assert.match(source, /if \(!tool \|\| ocrColorToggle.hidden\) ocrColorPanel.hidden = true/u)
  assert.match(source, /ocrColorToggle.setAttribute\('aria-expanded', String\(!ocrColorPanel.hidden\)\)/u)
})

/** 验证无可见样式控件时隐藏整个二级栏，切换回有控件的工具时恢复；无参数，无返回值。@author zhenghq */
test('聚光灯隐藏空二级栏，矩形和马赛克仍显示有效控件', () => {
  const context: Record<string, any> = {
    selectionState: { quickOcrAutoTranslate: false },
    annotationController: { tool: 'spotlight', style: {}, annotations: [] },
    ocrAnnotationToolButtons: [],
    /** 隔离选中框刷新；无参数，无返回值。@author zhenghq */
    updateAnnotationSelectionBox: () => {},
    /** 隔离布局刷新；无参数，无返回值。@author zhenghq */
    syncOcrToolbarLayout: () => {}
  }
  const controls = ['ocrStrokeWidth', 'ocrFillToggle', 'ocrFillOpacity', 'ocrCornerRadius', 'ocrColorToggle',
    'ocrFontSize', 'ocrTextBold', 'ocrMosaicBrush', 'ocrMosaicIntensity', 'ocrBlurRadius']
  for (const name of [...controls, 'ocrColorPanel', 'ocrUndoButton', 'ocrRedoButton', 'ocrClearAnnotationsButton',
    'ocrSelectionBox', 'ocrColorIndicator']) {
    context[name] = { hidden: true, style: {},
      /** 忽略不影响显隐的属性更新；无参数，无返回值。@author zhenghq */
      setAttribute: () => {} }
  }
  context.ocrAnnotationStyle = { hidden: false,
    /** 查询可见控件，不包含色板按钮及 datalist；参数为选择器，返回可见控件或空值。@author zhenghq */
    querySelector: () => controls.map((name) => context[name]).find((control) => !control.hidden) ?? null }
  const update = loadFunction(rendererPath, 'updateAnnotationUi', context)
  for (const [tool, hidden] of [['spotlight', true], ['rect', false], ['mosaic', false], ['blur', false], ['text', false], [null, true]] as const) {
    context.annotationController.tool = tool
    update()
    assert.equal(context.ocrAnnotationStyle.hidden, hidden, `工具 ${tool} 的二级栏显隐错误`)
  }
})
