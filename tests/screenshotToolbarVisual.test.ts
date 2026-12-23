import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const { parse } = createRequire(`${process.cwd()}/package.json`)('postcss') as typeof import('postcss')
const selectionCss = readFileSync('src/renderer/src/selection.css', 'utf8')
const themeCss = readFileSync('src/renderer/src/theme.css', 'utf8')
const css = parse(selectionCss)
const theme = parse(themeCss)
const presets = ['sakura', 'emerald', 'sky', 'navy', 'platinum-black']

/** 读取桌面默认条件下的精确选择器声明；参数为选择器，返回保留 important 的属性映射。@author zhenghq */
function declarations(selector: string): Record<string, string> {
  const values: Record<string, string> = {}
  css.walkRules((rule) => {
    if (!rule.selectors.includes(selector)) return
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type === 'atrule' && parent.name === 'media') return
    }
    rule.walkDecls((decl) => { values[decl.prop] = `${decl.value}${decl.important ? ' !important' : ''}` })
  })
  return values
}

/** 计算指定预设、模式与系统偏好的主题；参数为预设、显式模式及系统偏好，返回变量映射。@author zhenghq */
function palette(preset: string, mode: string | undefined, systemDark: boolean): Record<string, string> {
  const values: Record<string, string> = {}
  const weights: Record<string, number> = {}
  theme.walkRules((rule) => {
    for (let parent = rule.parent; parent; parent = parent.parent) {
      if (parent.type === 'atrule' && parent.name === 'supports') return
      if (parent.type === 'atrule' && parent.params.includes('prefers-color-scheme: dark') && !systemDark) return
    }
    for (const selector of rule.selectors) {
      if (!/^:root(?:\[data-theme(?:-mode)?='[^']+'\])*$/u.test(selector)) continue
      const attributes = [...selector.matchAll(/\[(data-theme(?:-mode)?)='([^']+)'\]/gu)]
      if (attributes.some(([, name, value]) => value !== (name === 'data-theme' ? preset : mode))) continue
      const weight = attributes.length + 1
      rule.walkDecls(/^--/u, (decl) => {
        if (weight < (weights[decl.prop] ?? 0)) return
        weights[decl.prop] = weight
        values[decl.prop] = decl.value
      })
    }
  })
  return values
}

/** 展开主题变量并拒绝缺失或循环；参数为变量表、变量名及展开链，返回最终 CSS 值。@author zhenghq */
function resolve(values: Record<string, string>, name: string, chain: string[] = []): string {
  assert.ok(values[name], `缺少全局语义变量 ${name}`)
  assert.ok(!chain.includes(name), `变量循环 ${name}`)
  return values[name].replace(/var\((--[\w-]+)\)/gu, (_, ref: string) => resolve(values, ref, [...chain, name]))
}

/** 验证透明根容器与独立胶囊岛；无参数，无返回值。@author zhenghq */
test('截图根容器透明且工具岛拥有独立边框、圆角和精致阴影', () => {
  const root = declarations('.ocr-toolbar')
  assert.equal(root.background, 'transparent')
  assert.equal(root.border, '0')
  assert.equal(root['box-shadow'], 'none')
  assert.equal(root.overflow, 'visible')
  const island = declarations('.ocr-toolbar-island')
  assert.equal(island.background, 'var(--capture-toolbar-bg)')
  assert.match(island.border, /var\(--capture-toolbar-border\)/u)
  assert.equal(island['border-radius'], 'var(--capture-toolbar-radius)')
  assert.equal(island['box-shadow'], 'var(--capture-toolbar-shadow)')
  assert.equal(island['flex-wrap'], 'wrap')
  assert.equal(island['min-width'], '0')
})

/** 验证所有预设的变量解析及旧 Chromium 兜底；无参数，无返回值。@author zhenghq */
test('五预设明暗与系统回退均提供可展开的截图语义 token', () => {
  const names = ['bg', 'border', 'shadow', 'radius', 'button-size', 'hover', 'pressed-bg', 'pressed-text', 'primary-bg', 'primary-hover', 'primary-text', 'focus', 'disabled', 'size-bg', 'size-text']
  for (const preset of presets) {
    for (const mode of ['light', 'dark', undefined]) {
      for (const systemDark of [false, true]) {
        const values = palette(preset, mode, systemDark)
        for (const name of names) {
          const value = resolve(values, `--capture-toolbar-${name}`)
          assert.doesNotMatch(value, /var\(|color-mix\(|light-dark\(/u)
        }
        assert.equal(resolve(values, '--capture-toolbar-primary-bg'), resolve(values, '--button-bg'))
        assert.equal(resolve(values, '--capture-toolbar-primary-text'), resolve(values, '--text-on-accent'))
      }
    }
  }
})

/** 验证新岛统一紧凑尺寸与圆角线性图标；无参数，无返回值。@author zhenghq */
test('新工具岛按钮统一 32px，图标统一 20px 与圆角描边', () => {
  const button = declarations('.ocr-toolbar-island button')
  assert.equal(button.width, 'var(--capture-toolbar-button-size)')
  assert.equal(button.height, 'var(--capture-toolbar-button-size)')
  assert.equal(button.flex, '0 0 auto')
  assert.equal(resolve(palette('sky', 'light', false), '--capture-toolbar-button-size'), '32px')
  const icon = declarations('.ocr-toolbar button svg')
  assert.equal(icon.width, 'var(--icon-size-md)')
  assert.equal(icon.height, 'var(--icon-size-md)')
  assert.equal(icon['stroke-width'], '1.6')
  assert.equal(icon['stroke-linecap'], 'round')
})

/** 验证复制主操作和完整交互状态；无参数，无返回值。@author zhenghq */
test('复制完成为唯一强调按钮，hover focus disabled pressed 均明确', () => {
  const primary = declarations('#ocr-copy-image')
  assert.equal(primary.background, 'var(--capture-toolbar-primary-bg)')
  assert.equal(primary.color, 'var(--capture-toolbar-primary-text)')
  assert.equal(primary['border-radius'], '50%')
  assert.equal(declarations('#ocr-copy-image:hover:not(:disabled)').background, 'var(--capture-toolbar-primary-hover)')
  assert.equal(declarations('#ocr-recognize').background, 'transparent')
  assert.equal(declarations('.ocr-toolbar button:hover:not(:disabled)').background, 'var(--capture-toolbar-hover)')
  assert.match(declarations('.ocr-toolbar button:focus-visible').outline, /var\(--capture-toolbar-focus\)/u)
  assert.equal(declarations('.ocr-toolbar button:disabled').color, 'var(--capture-toolbar-disabled)')
  assert.equal(declarations(".ocr-toolbar button[aria-pressed='true']").background, 'var(--capture-toolbar-pressed-bg)')
  assert.equal(declarations('.ocr-toolbar .ocr-color-swatch:hover:not(:disabled)').background, 'var(--swatch-color)')
})

/** 验证上下文行由运行时 pressed/hidden 状态驱动且计入布局高度；无参数，无返回值。@author zhenghq */
test('上下文样式独立二级行且未选工具时不挤占初始工具栏', () => {
  const style = declarations(".ocr-toolbar > [data-group='annotation-style']")
  assert.equal(style.order, '3')
  assert.equal(style.position, 'relative')
  assert.equal(style['grid-column'], '1 / -1')
  assert.equal(style.width, 'fit-content')
  assert.equal(style['align-items'], 'flex-start')
  assert.equal(declarations('.ocr-toolbar').display, 'grid')
  assert.equal(style['box-sizing'], 'border-box')
  assert.match(selectionCss, /@supports selector\(:has\(\*\)\)/u)
  assert.match(selectionCss, /\.ocr-toolbar:not\(:has\(\[data-annotation-tool\]\[aria-pressed='true'\]\)\)[^{]*\{\s*display: none/su)
  assert.equal(declarations('.ocr-toolbar [hidden]').display, 'none !important')
})

/** 验证窄屏、矮屏弹层进入可测量布局而非被滚动父级裁剪；无参数，无返回值。@author zhenghq */
test('窄屏低高度允许换行，颜色与配置弹层保持可访问', () => {
  assert.equal(declarations('.ocr-toolbar').overflow, 'visible')
  const color = declarations(".ocr-toolbar > [data-group='annotation-style'] .ocr-color-panel")
  assert.equal(color.position, 'relative')
  assert.equal(color.top, 'auto')
  assert.equal(declarations('.ocr-style-panel')['flex-wrap'], 'wrap')
  assert.equal(declarations('.ocr-style-panel').background, 'var(--capture-toolbar-bg)')
  assert.equal(color['align-self'], 'flex-start')
  assert.match(selectionCss, /@media[^\{]*max-height:\s*480px/u)
  assert.match(selectionCss, /\.ocr-toolbar input\[type='range'\]/u)
  assert.equal(declarations('.ocr-toolbar input:focus-visible')['outline-offset'], '2px')
})

/** 验证尺寸提示独立于选区并在快捷 OCR 隐藏；无参数，无返回值。@author zhenghq */
test('尺寸提示为不拦截指针的语义胶囊，快捷 OCR 不显示', () => {
  const size = declarations('.ocr-selection-size')
  assert.equal(size.position, 'fixed')
  assert.equal(size['pointer-events'], 'none')
  assert.equal(size.background, 'var(--capture-toolbar-size-bg)')
  assert.equal(size.color, 'var(--capture-toolbar-size-text)')
  assert.equal(declarations(":root[data-ocr-quick-mode='true'] #ocr-selection-size").display, 'none !important')
  assert.equal(declarations('.ocr-selection-size[hidden]').display, 'none')
})

/** 验证组件颜色全部来自全局语义层且减少动态有效；无参数，无返回值。@author zhenghq */
test('截图组件不硬编码颜色，减少动态偏好保留', () => {
  assert.doesNotMatch(selectionCss, /#[\da-f]{3,8}\b|rgba?\(|hsla?\(/iu)
  assert.match(selectionCss, /@media \(prefers-reduced-motion: reduce\)/u)
  const declared = new Set<string>()
  theme.walkDecls(/^--/u, (decl) => { declared.add(decl.prop) })
  for (const [, name] of selectionCss.matchAll(/var\((--capture-toolbar-[\w-]+)\)/gu)) {
    assert.ok(declared.has(name), `${name} 必须由全局主题提供`)
  }
})

/** 验证色板网格与实际按钮尺寸一致，避免通用按钮规则撑破网格；无参数，无返回值。@author zhenghq */
test('颜色网格使用明确的 20px 色块尺寸和独立边框', () => {
  const swatch = declarations('#ocr-color-panel .ocr-color-swatch')
  assert.equal(swatch.width, '20px')
  assert.equal(swatch.height, '20px')
  assert.equal(swatch['border-radius'], '50%')
  assert.match(swatch.border, /var\(--border-control\)/u)
})
