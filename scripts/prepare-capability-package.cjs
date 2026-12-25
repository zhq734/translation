'use strict'
const { Arch } = require('builder-util')
const originals = new WeakMap()

/** 仅在 macOS ARM64 排除已迁移的能力依赖，其他平台和 Win7 保持随包；参数为 Builder 上下文，无返回值。@author zhenghq */
module.exports = function prepareCapabilityPackage(context) {
  const packager = context.packager
  if (!originals.has(packager)) originals.set(packager, [...(packager.platformSpecificBuildOptions.files || [])])
  const files = [...originals.get(packager)]
  if (context.electronPlatformName === 'darwin' && context.arch === Arch.arm64) {
    for (const name of ['@napi-rs/canvas', '@napi-rs/canvas-*', 'canvas', 'pdfjs-dist', 'pdf-lib', '@pdf-lib/fontkit', 'path2d-polyfill', 'tesseract.js', 'tesseract.js-core']) {
      files.push(`!node_modules/${name}/**/*`)
    }
  }
  packager.platformSpecificBuildOptions.files = files
}
