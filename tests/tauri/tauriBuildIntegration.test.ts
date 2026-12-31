import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const packageJson = JSON.parse(readFileSync('package.json', 'utf8'))

/** 验证并行迁移不改变旧入口且独立提供 Tauri 构建检查；无参数，无返回值。@author zhenghq */
test('Tauri 迁移保持 Electron 默认入口并提供独立构建命令', () => {
  assert.match(packageJson.scripts.dev, /electron-vite.*dev/u)
  assert.match(packageJson.scripts.build, /electron-vite build/u)
  assert.equal(packageJson.scripts['tauri:dev'], 'tauri dev')
  assert.equal(packageJson.scripts['tauri:build:renderer'], 'vite build --config vite.tauri.config.ts')
  assert.equal(packageJson.scripts['tauri:build'], 'tauri build')
  assert.equal(packageJson.scripts['tauri:check'], 'cargo check --locked --manifest-path src-tauri/Cargo.toml')
  assert.equal(packageJson.scripts['tauri:test'], 'cargo test --locked --manifest-path src-tauri/Cargo.toml')
  assert.match(packageJson.devDependencies['@tauri-apps/api'], /^2\./u)
  assert.match(packageJson.devDependencies['@tauri-apps/cli'], /^2\./u)
})

/** 验证预览构建不会被 Electron 的宽泛 out glob 重新带入包中；无参数，无返回值。@author zhenghq */
test('Electron 各平台安装包排除独立 Tauri 前端产物', () => {
  for (const platform of [undefined, 'mac', 'win', 'linux']) {
    const config = platform ? packageJson.build[platform] : packageJson.build
    if (!config.files) continue
    assert.ok(config.files.includes('!out/tauri/**/*'), `${platform ?? 'global'} 缺少 Tauri 产物排除`)
  }
})

/** 验证新配置进入类型检查，且原生产编译缓存不进入版本控制；无参数，无返回值。@author zhenghq */
test('Tauri 配置进入类型检查且 Rust 构建缓存被忽略', () => {
  const tsconfig = JSON.parse(readFileSync('tsconfig.json', 'utf8'))
  assert.ok(tsconfig.include.includes('vite.tauri.config.ts'))
  const ignore = readFileSync('.gitignore', 'utf8')
  assert.match(ignore, /^src-tauri\/target\/$/mu)
  assert.match(ignore, /^src-tauri\/gen\/$/mu)
})

/** 验证干净 CI 可运行纯 Rust 契约，不要求离线缓存或桌面库；无参数，无返回值。@author zhenghq */
test('迁移契约测试配置明确 Rust 工具链且不依赖离线缓存', () => {
  const workflow = readFileSync('.github/workflows/package.yml', 'utf8')
  const verify = workflow.split('\n  package:')[0]
  assert.match(verify, /uses: dtolnay\/rust-toolchain@1\.90\.0/u)
  assert.ok(verify.indexOf('dtolnay/rust-toolchain@1.90.0') < verify.indexOf('run: npm test'))
  const nativeTest = readFileSync('tests/tauri/tauriNative.test.ts', 'utf8')
  assert.match(nativeTest, /--no-default-features/u)
  assert.doesNotMatch(nativeTest, /--offline/u)
})
