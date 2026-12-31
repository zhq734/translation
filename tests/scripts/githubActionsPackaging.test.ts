import assert from 'node:assert/strict'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import test from 'node:test'

const workflowPath = '.github/workflows/package.yml'
const gitignorePath = '.gitignore'
const chineseReadmePath = 'README.zh-CN.md'
const englishReadmePath = 'README.md'

/**
 * 校验工作流仅跳过 ONNX 的额外 GPU 库下载，不禁用 npm 生命周期或裁剪 CPU 运行库。
 * @returns 无返回值。
 * @author zhenghq
 */
test('CI 应跳过 ONNX GPU 下载并保留正常 npm ci 和 CPU 运行库', () => {
  const require = createRequire(resolve('package.json'))
  const { load } = require('js-yaml')
  const workflow = load(readPackagingWorkflow())
  for (const job of [workflow.jobs.verify, workflow.jobs.package]) {
    const step = job.steps.find((item: { run?: string }) => item.run === 'npm ci')
    assert.ok(step, '保留正常 npm ci，不使用 --ignore-scripts')
    const env = { ...workflow.env, ...job.env, ...step.env }
    assert.equal(env.ONNXRUNTIME_NODE_INSTALL, 'skip')
    assert.notEqual(env.npm_config_ignore_scripts, 'true')
  }
  const result = spawnSync(process.execPath, ['-e', `
    const https = require('node:https');
    const os = require('node:os');
    // 固定为触发 GPU 默认下载的 Linux x64，让 macOS 本地回归也覆盖 CI 分支；创建者：zhenghq。
    os.platform = function () { return 'linux'; };
    os.arch = function () { return 'x64'; };
    // 禁止测试访问网络，若 skip 无效则立即失败；创建者：zhenghq。
    https.get = function () { throw new Error('不应下载 GPU 库'); };
    require('./node_modules/onnxruntime-node/script/install.js');
  `], { env: { ...process.env, ONNXRUNTIME_NODE_INSTALL: workflow.env.ONNXRUNTIME_NODE_INSTALL }, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stderr)
  assert.match(readFileSync('src/main/contexts/ocr/infrastructure/paddleOcr.ts', 'utf8'), /executionProviders: \['cpu'\]/u)
  for (const arch of ['x64', 'arm64']) {
    for (const file of ['onnxruntime_binding.node', 'libonnxruntime.so.1']) {
      assert.ok(statSync(`node_modules/onnxruntime-node/bin/napi-v6/linux/${arch}/${file}`).size > 0)
    }
  }
})

/**
 * 读取多平台打包工作流内容。
 * @returns GitHub Actions 工作流的 UTF-8 文本。
 * @author zhenghq
 */
function readPackagingWorkflow(): string {
  assert.equal(existsSync(workflowPath), true, `缺少 GitHub Actions 工作流：${workflowPath}`)
  return readFileSync(workflowPath, 'utf8')
}

/**
 * 读取 Git 忽略规则内容。
 * @returns `.gitignore` 文件的 UTF-8 文本。
 * @author zhenghq
 */
function readGitignore(): string {
  assert.equal(existsSync(gitignorePath), true, `缺少 Git 忽略规则：${gitignorePath}`)
  return readFileSync(gitignorePath, 'utf8')
}

/**
 * 读取简体中文项目说明文档。
 * @returns README.zh-CN.md 的 UTF-8 文本。
 * @author zhenghq
 */
function readChineseReadme(): string {
  assert.equal(existsSync(chineseReadmePath), true, `缺少项目说明文档：${chineseReadmePath}`)
  return readFileSync(chineseReadmePath, 'utf8')
}

/**
 * 读取英文项目说明文档。
 * @returns README.md 的 UTF-8 文本。
 * @author zhenghq
 */
function readEnglishReadme(): string {
  assert.equal(existsSync(englishReadmePath), true, `缺少项目说明文档：${englishReadmePath}`)
  return readFileSync(englishReadmePath, 'utf8')
}

/**
 * 校验证书、私钥和签名请求不会被意外提交到仓库。
 * @returns 无返回值。
 * @author zhenghq
 */
test('Git 应忽略 Apple 签名私钥与证书文件', () => {
  const gitignore = readGitignore()

  assert.match(gitignore, /^\*\.key$/mu)
  assert.match(gitignore, /^\*\.p8$/mu)
  assert.match(gitignore, /^\*\.p12$/mu)
  assert.match(gitignore, /^\*\.cer$/mu)
  assert.match(gitignore, /^\*\.certSigningRequest$/mu)
})

/**
 * 校验工作流支持手动打包，并在推送版本标签时自动执行发布流程。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 应支持手动触发与版本标签触发', () => {
  const workflow = readPackagingWorkflow()

  assert.match(workflow, /workflow_dispatch:/u)
  assert.match(workflow, /push:\s*\n\s+tags:/u)
  assert.match(workflow, /['"]v\*['"]/u)
  assert.match(workflow, /['"]V\*['"]/u)
})

/**
 * 校验工作流在各自的原生运行器上构建 macOS、Windows 与 Linux 安装包。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 应覆盖 macOS、Windows 与 Linux 打包任务', () => {
  const workflow = readPackagingWorkflow()

  assert.match(workflow, /os:\s*macos-[\w-]+/u)
  assert.match(workflow, /command:\s*dist:mac:x64:ci/u)
  assert.match(workflow, /command:\s*dist:mac:arm64:ci/u)
  assert.match(workflow, /os:\s*windows-[\w-]+/u)
  assert.match(workflow, /command:\s*dist:win/u)
  assert.match(workflow, /os:\s*ubuntu-[\d.]+/u)
  assert.match(workflow, /command:\s*dist:linux/u)
  assert.match(workflow, /npm ci/u)
  assert.match(workflow, /npm test/u)
  assert.match(workflow, /npm run typecheck/u)
  assert.match(workflow, /npm run \$\{\{ matrix\.command \}\}/u)
})

/**
 * 校验 macOS 打包任务显式安装 universal 实时字幕 sidecar 所需的两个 Rust target。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 应为 macOS 构建安装双架构 Rust target', () => {
  const workflow = readPackagingWorkflow()

  assert.match(workflow, /if: matrix\.platform == 'macos'\s+[\s\S]*?rustup target add --toolchain stable aarch64-apple-darwin x86_64-apple-darwin/u)
})

/**
 * 校验 macOS 流水线在凭据完整时签名公证，在没有凭据时仍生成可发布的未签名安装包。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 的 macOS 安装包应支持签名构建与未签名发布构建', () => {
  const workflow = readPackagingWorkflow()

  assert.match(workflow, /id: macos_signing/u)
  assert.match(workflow, /secrets\.MACOS_CERTIFICATE_BASE64/u)
  assert.match(workflow, /secrets\.MACOS_CERTIFICATE_PASSWORD/u)
  assert.match(workflow, /secrets\.APPLE_API_KEY_P8/u)
  assert.match(workflow, /secrets\.APPLE_API_KEY_ID/u)
  assert.match(workflow, /secrets\.APPLE_API_ISSUER/u)
  assert.match(workflow, /CSC_LINK:\s*\$\{\{ secrets\.MACOS_CERTIFICATE_BASE64 \}\}/u)
  assert.match(workflow, /APPLE_API_KEY:\s*\$\{\{ runner\.temp \}\}\/AuthKey_\$\{\{ secrets\.APPLE_API_KEY_ID \}\}\.p8/u)
  assert.match(workflow, /echo "enabled=true" >> "\$GITHUB_OUTPUT"/u)
  assert.match(workflow, /echo "enabled=false" >> "\$GITHUB_OUTPUT"/u)
  assert.match(workflow, /run: npm run \$\{\{ matrix\.unsigned_command \}\}/u)
  assert.match(workflow, /run: npm run \$\{\{ matrix\.command \}\}/u)
  assert.match(workflow, /steps\.macos_signing\.outputs\.enabled == 'true'/u)
  assert.match(workflow, /CSC_IDENTITY_AUTO_DISCOVERY:\s*['"]false['"]/u)
  assert.match(workflow, /shopt -s nullglob/u)
  assert.match(workflow, /codesign --verify --deep --strict/u)
  assert.match(workflow, /Authority=Developer ID Application:/u)
  assert.match(workflow, /xcrun stapler validate/u)
  assert.match(workflow, /spctl --assess --type execute/u)
})

/**
 * 校验正式版本标签在没有 Apple 凭据时仍会构建未签名 macOS 安装包。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 正式发布应允许未签名 macOS 安装包', () => {
  const workflow = readPackagingWorkflow()

  assert.match(
    workflow,
    /if: matrix\.platform == 'macos' && steps\.macos_signing\.outputs\.enabled == 'false'\s+[\s\S]*run: npm run \$\{\{ matrix\.unsigned_command \}\}/u
  )
  assert.doesNotMatch(workflow, /版本标签发布必须配置完整的 macOS 签名与公证凭据/u)
  assert.doesNotMatch(
    workflow,
    /steps\.macos_signing\.outputs\.enabled == 'false' && !startsWith\(github\.ref, 'refs\/tags\/'\)/u
  )
})

/**
 * 校验中文文档说明未签名 macOS 测试包的 Gatekeeper 处理方式，并明确正式发布仍需签名公证。
 * @returns 无返回值。
 * @author zhenghq
 */
test('README 应包含未签名 macOS 测试包的安装说明', () => {
  const readme = readChineseReadme()

  assert.match(readme, /xattr -dr com\.apple\.quarantine/u)
  assert.match(readme, /未签名/u)
  assert.match(readme, /Developer ID/u)
  assert.match(readme, /公证/u)
})

/**
 * 校验中英文文档明确未签名发布方式、自动升级安全条件与手动回退要求。
 * @returns 无返回值。
 * @author zhenghq
 */
test('README 应说明 macOS 未签名发布、自动升级条件与手动回退方式', () => {
  const chineseReadme = readChineseReadme()
  const englishReadme = readEnglishReadme()

  assert.match(chineseReadme, /版本标签[\s\S]*没有[\s\S]*Apple[\s\S]*未签名[\s\S]*Release/u)
  assert.match(chineseReadme, /固定路径\s*`?\/Applications\/划词翻译\.app`?/u)
  assert.match(chineseReadme, /sha512[\s\S]*Bundle ID[\s\S]*版本[\s\S]*代码签名/u)
  assert.match(chineseReadme, /自动退出[\s\S]*备份旧应用[\s\S]*替换新应用[\s\S]*重新启动/u)
  assert.match(chineseReadme, /DMG、下载目录或其他路径[\s\S]*手动安装/u)
  assert.match(chineseReadme, /未签名[\s\S]*手动安装[\s\S]*代码签名校验/u)
  assert.match(chineseReadme, /拖入[“"]应用程序[”"][\s\S]*覆盖/u)

  assert.match(englishReadme, /version tag[\s\S]*without[\s\S]*Apple[\s\S]*unsigned[\s\S]*Release/iu)
  assert.match(englishReadme, /fixed\s+`?\/Applications\/划词翻译\.app`?/iu)
  assert.match(englishReadme, /sha512[\s\S]*Bundle ID[\s\S]*version[\s\S]*code signature/iu)
  assert.match(englishReadme, /quit[\s\S]*back up the old bundle[\s\S]*replace it[\s\S]*relaunch/iu)
  assert.match(englishReadme, /DMG, Downloads, or another path[\s\S]*manual installation/iu)
  assert.match(englishReadme, /Unsigned packages[\s\S]*manually[\s\S]*code-signature verification/iu)
  assert.match(englishReadme, /drag[\s\S]*Applications[\s\S]*replace/iu)
})

/**
 * 校验各平台安装包会作为工作流产物上传，缺少产物时立即失败。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 应上传各平台安装包产物', () => {
  const workflow = readPackagingWorkflow()

  assert.match(workflow, /actions\/upload-artifact@v7/u)
  assert.match(workflow, /dist\/SelectionTranslator-\*-mac-x64\.dmg/u)
  assert.match(workflow, /dist\/SelectionTranslator-\*-mac-arm64\.dmg/u)
  assert.match(workflow, /dist\/SelectionTranslator-\*-mac-x64\.zip/u)
  assert.match(workflow, /dist\/SelectionTranslator-\*-mac-arm64\.zip/u)
  assert.match(workflow, /dist\/SelectionTranslator-\*-Setup-\*\.exe/u)
  assert.match(workflow, /dist\/SelectionTranslator-\*\.AppImage/u)
  assert.match(workflow, /dist\/latest\*\.yml/u)
  assert.match(workflow, /dist\/\*\.blockmap/u)
  assert.match(workflow, /if-no-files-found:\s*error/u)
})

/**
 * 校验版本标签触发时会合并安装包、生成校验和并上传 GitHub Release。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 应在标签构建后发布 Release 与 SHA256SUMS', () => {
  const workflow = readPackagingWorkflow()

  assert.match(workflow, /startsWith\(github\.ref, 'refs\/tags\/'\)/u)
  assert.match(workflow, /VERSION="\$\{VERSION#v\}"/u)
  assert.match(workflow, /VERSION="\$\{VERSION#V\}"/u)
  assert.match(workflow, /npm version "\$VERSION" --no-git-tag-version --allow-same-version/u)
  assert.match(workflow, /contents:\s*write/u)
  assert.match(workflow, /actions\/download-artifact@v8/u)
  assert.match(workflow, /merge-multiple:\s*true/u)
  assert.match(workflow, /scripts\/generate-checksums\.mjs/u)
  assert.match(workflow, /gh release create/u)
  assert.match(workflow, /gh release upload/u)
})

/**
 * 校验新 Release 在全部安装包和更新清单上传完成后才公开，避免客户端读取到不完整资产。
 * @returns 无返回值。
 * @author zhenghq
 */
test('GitHub Actions 应先使用草稿 Release 上传全部资产再正式发布', () => {
  const workflow = readPackagingWorkflow()
  const createIndex = workflow.indexOf('gh release create "$GITHUB_REF_NAME"')
  const uploadIndex = workflow.indexOf('gh release upload "$GITHUB_REF_NAME"')
  const publishIndex = workflow.indexOf('gh release edit "$GITHUB_REF_NAME" --draft=false')

  assert.ok(createIndex >= 0)
  assert.match(workflow.slice(createIndex, uploadIndex), /--draft/u)
  assert.ok(uploadIndex > createIndex)
  assert.ok(publishIndex > uploadIndex)
})

/**
 * 校验 electron-builder 使用公开 GitHub Release 作为更新源。
 * @returns 无返回值。
 * @author zhenghq
 */
test('打包配置应生成 GitHub 自动更新元数据', () => {
  const packageJson = JSON.parse(readFileSync('package.json', 'utf8')) as {
    scripts?: Record<string, string>
    dependencies?: Record<string, string>
    build?: {
      publish?: Array<Record<string, string>>
      mac?: {
        identity?: string | null
        hardenedRuntime?: boolean
        notarize?: boolean
      }
    }
  }

  assert.ok(packageJson.dependencies?.['electron-updater'])
  assert.deepEqual(packageJson.build?.publish, [
    {
      provider: 'github',
      owner: 'zhq734',
      repo: 'translation'
    }
  ])
  assert.equal(
    packageJson.scripts?.['dist:mac:x64:ci'],
    'npm run build && electron-builder --mac --x64 --publish never --config.forceCodeSigning=true'
  )
  assert.equal(
    packageJson.scripts?.['dist:mac:arm64:ci'],
    'npm run build && electron-builder --mac --arm64 --publish never --config.forceCodeSigning=true'
  )
  assert.equal(
    packageJson.scripts?.['dist:mac:x64:unsigned'],
    'npm run build && electron-builder --mac --x64 --publish never --config.forceCodeSigning=false --config.mac.identity=- --config.mac.hardenedRuntime=false --config.mac.notarize=false'
  )
  assert.equal(
    packageJson.scripts?.['dist:mac:arm64:unsigned'],
    'npm run build && electron-builder --mac --arm64 --publish never --config.forceCodeSigning=false --config.mac.identity=- --config.mac.hardenedRuntime=false --config.mac.notarize=false'
  )
  assert.notEqual(packageJson.build?.mac?.identity, null)
  assert.equal(packageJson.build?.mac?.hardenedRuntime, true)
  assert.equal(packageJson.build?.mac?.notarize, true)
})
