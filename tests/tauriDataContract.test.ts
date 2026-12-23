import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import test from 'node:test'

/** 核验 Windows 明确启用原子覆盖而非先删目标；无参数、无返回值。@author zhenghq */
test('Windows 设置替换显式使用支持覆盖已有文件的系统调用', () => {
  const source = readFileSync('src-tauri/src/data.rs', 'utf8')
  assert.match(source, /#\[cfg\(windows\)\][\s\S]*fn atomic_replace\(/u)
  assert.match(source, /MoveFileExW\(/u)
  assert.match(source, /const MOVEFILE_REPLACE_EXISTING: u32 = 1;/u)
  assert.match(source, /MoveFileExW\(from\.as_ptr\(\), to\.as_ptr\(\), MOVEFILE_REPLACE_EXISTING\)/u)
  assert.doesNotMatch(source, /remove_file\([^\n]*(?:settings\.json|destination)/u)
})

/** 使用临时 Cargo 工程执行真实 Rust 契约测试；无参数，返回测试完成状态。@author zhenghq */
test('Tauri 数据契约通过临时目录 Rust 单测，不启动宿主或读取用户数据', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'tauri-data-contract-'))
  try {
    const source = resolve('src-tauri/src/data.rs')
    assert.match(readFileSync(source, 'utf8'), /pub struct MigrationData/u)
    writeFileSync(join(directory, 'Cargo.toml'), [
      '[package]', 'name = "tauri-data-contract"', 'version = "0.0.0"', 'edition = "2021"',
      '[lib]', `path = ${JSON.stringify(source)}`,
      '[dependencies]', 'serde_json = "1"', ''
    ].join('\n'))
    const result = spawnSync('cargo', [
      'test', '--manifest-path', join(directory, 'Cargo.toml'),
      '--target-dir', join(directory, 'target'), '--', '--nocapture'
    ], { encoding: 'utf8', timeout: 180_000 })
    assert.ifError(result.error)
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`)
    assert.match(result.stdout, /test result: ok\. [1-9]\d* passed/u)
    context.diagnostic(result.stdout)
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
})
