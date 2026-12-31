import { translateMain } from './messages'
import { createHash } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { lstat, readdir, mkdir, mkdtemp, open, rename, rm, statfs } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import runtimePolicy from '../../../../shared/paddle-runtime-policy.json'
import type { PaddleRuntimeCatalog } from '../../../../shared/optionalComponents'
import { createUpdateProgressReporter } from '../../update/application/updateDownloadProgress'

import type { ComponentId, OptionalComponent, ComponentCatalog, ComponentProgress, ComponentFile } from '../../../../shared/optionalComponents'
export type { ComponentId, OptionalComponent, ComponentCatalog, ComponentProgress } from '../../../../shared/optionalComponents'
interface Dependencies {
  userDataPath: string
  catalog: unknown
  runtimeCatalog?: unknown
  platform?: string
  arch?: string
  fetch: (url: string, init?: RequestInit) => Promise<Response>
  freeBytes?: (path: string) => Promise<number>
  onProgress?: (progress: ComponentProgress) => void
}
const allowedFiles: Record<Exclude<ComponentId, 'paddle-runtime'>, Set<string>> = {
  'paddle-models': new Set(['ch_PP-OCRv4_det_infer.onnx', 'ch_PP-OCRv4_rec_infer.onnx', 'ppocr_keys_v1.txt', 'GUTEN-OCR-LICENSE.txt']),
  'pdf-font': new Set(['NotoSansSC-Regular.ttf', 'OFL.txt']),
  'pdf-runtime': new Set(),
  'tesseract-runtime': new Set()
}

/** 校验固定 ID、不可变官方地址、普通数据文件和体积上限；参数为未知清单，返回可信清单。@author zhenghq */
export function parseComponentCatalog(raw: unknown): ComponentCatalog {
  const catalog = raw as ComponentCatalog
  if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.components) || catalog.components.length > 4) {
    throw new Error(translateMain('components.text1'))
  }
  const ids = new Set<string>()
  for (const component of catalog.components) {
    if (!component || !Object.hasOwn(allowedFiles, component.id) || ids.has(component.id) ||
      !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/u.test(component.version) ||
      component.license !== (component.id === 'paddle-models' ? 'MIT' : component.id === 'pdf-font' ? 'OFL-1.1' : 'SEE-NOTICES') ||
      !Array.isArray(component.files) || component.files.length < 1 || component.files.length > 4096 ||
      (component.id !== 'pdf-runtime' && component.id !== 'tesseract-runtime' && component.files.length !== allowedFiles[component.id as keyof typeof allowedFiles].size)) throw new Error(translateMain('components.text2'))
    ids.add(component.id)
    const paths = new Set<string>()
    let total = 0
    for (const file of component.files) {
      if (!file || typeof file.path !== 'string') throw new Error(translateMain('components.text3'))
      const path = file.path
      const runtimePath = (component.id === 'pdf-runtime' && /^node_modules\/(?:@napi-rs\/canvas(?:-darwin-arm64)?|canvas|pdfjs-dist|pdf-lib|@pdf-lib\/fontkit|path2d-polyfill)\/[a-zA-Z0-9@_.+-]+(?:\/[a-zA-Z0-9@_.+-]+)*$/u.test(path)) ||
        (component.id === 'tesseract-runtime' && /^node_modules\/(?:tesseract\.js|tesseract\.js-core|wasm-feature-detect)\/[a-zA-Z0-9@_.+-]+(?:\/[a-zA-Z0-9@_.+-]+)*$/u.test(path))
      if ((!runtimePath && !allowedFiles[component.id as keyof typeof allowedFiles].has(file.path)) || paths.has(file.path.toLowerCase()) ||
        path.split('/').some(part => !part || part === '.' || part === '..' || /[. ]$/u.test(part) || /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part)) ||
        !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 64 * 1024 * 1024 ||
        typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256) ||
        typeof file.url !== 'string' || !/^https:\/\/github\.com\/zhq734\/translation\/releases\/download\/components-[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/u.test(file.url)) throw new Error(translateMain('components.text3'))
      paths.add(file.path.toLowerCase())
      total += file.size
    }
    if (total > 512 * 1024 * 1024) throw new Error(translateMain('components.text3'))
  }
  return structuredClone(catalog)
}

/** 校验随应用内置的原生代码清单，不能用于接纳官网新清单；参数为清单，返回可信副本。@author zhenghq */
export function parsePaddleRuntimeCatalog(raw: unknown): PaddleRuntimeCatalog {
  const catalog = raw as PaddleRuntimeCatalog
  if (!catalog || catalog.schemaVersion !== 1 || !Array.isArray(catalog.runtimes) || catalog.runtimes.length > 6) {
    throw new Error(translateMain('components.runtimeCatalogInvalid'))
  }
  const targets = new Set<string>()
  for (const entry of catalog.runtimes) {
    const target = `${entry.platform}-${entry.arch}`
    if (!['darwin', 'win32', 'linux'].includes(entry.platform) || !['x64', 'arm64'].includes(entry.arch) || targets.has(target) ||
      entry.id !== 'paddle-runtime' || !/^v1-[a-f0-9]{16}$/u.test(entry.version) ||
      entry.minNapi !== runtimePolicy.minNapi || typeof entry.releaseReady !== 'boolean' || entry.license !== 'SEE-NOTICES' ||
      (entry.published !== undefined && typeof entry.published !== 'boolean') ||
      !Array.isArray(entry.files) || entry.files.length < 2 || entry.files.length > 4096) throw new Error(translateMain('components.runtimeDefinitionInvalid'))
    targets.add(target)
    const paths = new Set<string>()
    let total = 0
    const packages = [...runtimePolicy.packages, `@img/sharp-${target}`, `@img/sharp-libvips-${target}`]
    for (const file of entry.files) {
      if (!file || typeof file.path !== 'string' || paths.has(file.path.toLowerCase()) || file.path.length > 240 ||
        file.path.split('/').some(part => !/^[a-zA-Z0-9@_.+-]+$/u.test(part) || part === '.' || part === '..' || /[. ]$/u.test(part) || /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/iu.test(part)) ||
        !(file.path === 'NOTICES.txt' || packages.some(name => file.path.startsWith(`node_modules/${name}/`))) ||
        !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 256 * 1024 * 1024 ||
        typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/u.test(file.sha256) ||
        typeof file.url !== 'string' || !/^https:\/\/github\.com\/zhq734\/translation\/releases\/download\/components-paddle-[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/u.test(file.url)) throw new Error(translateMain('components.runtimeFileInvalid'))
      paths.add(file.path.toLowerCase())
      total += file.size
    }
    if (!paths.has('notices.txt') || !paths.has('node_modules/@gutenye/ocr-node/build/index.js') || total > 512 * 1024 * 1024) throw new Error(translateMain('components.runtimeFilesInvalid'))
  }
  return structuredClone(catalog)
}

/** 流式计算本地普通文件摘要；参数为文件路径，返回 SHA-256。@author zhenghq */
async function digest(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

/** 管理固定组件的下载与完整性；不解压、不执行安装脚本，代码加载由独立模块负责。@author zhenghq */
export class OptionalComponents {
  private readonly catalog: ComponentCatalog
  private readonly runtime?: PaddleRuntimeCatalog['runtimes'][number]
  private readonly root: string
  private readonly pending = new Map<ComponentId, Promise<string | null>>()
  private readonly controllers = new Map<ComponentId, AbortController>()

  /** 创建无网络副作用的资源管理器；参数为缓存、清单与网络依赖。@author zhenghq */
  constructor(private readonly dependencies: Dependencies) {
    this.catalog = parseComponentCatalog(dependencies.catalog)
    if (dependencies.runtimeCatalog) {
      const runtimes = parsePaddleRuntimeCatalog(dependencies.runtimeCatalog).runtimes
      const entry = runtimes.find(item => item.platform === (dependencies.platform ?? process.platform) && item.arch === (dependencies.arch ?? process.arch))
      if (entry) this.catalog.components.push({ ...entry, version: `${entry.version}-${entry.platform}-${entry.arch}` })
      this.runtime = entry
    }
    this.root = join(dependencies.userDataPath, 'components')
  }

  /** 只接受内置登记 ID；参数为 ID，返回资源定义，否则拒绝。@author zhenghq */
  definition(id: ComponentId): OptionalComponent {
    const component = this.catalog.components.find(item => item.id === id)
    if (!component) throw new Error(id === 'paddle-runtime' ? translateMain('components.runtimePlatformMissing') : translateMain('components.text4'))
    return structuredClone(component)
  }

  /** 检查版本目录、大小及摘要；参数为组件 ID，返回完整缓存目录或 null，不发起网络请求。@author zhenghq */
  async installed(id: ComponentId): Promise<string | null> {
    const component = this.definition(id)
    const directory = join(this.root, `${component.id}-${component.version}`)
    try {
      if (!(await lstat(this.root)).isDirectory() || !(await lstat(directory)).isDirectory()) return null
      if (id === 'paddle-runtime' && !this.runtimeAllowed()) return null
      for (const file of component.files) {
        let parent = directory
        for (const part of file.path.split('/').slice(0, -1)) {
          parent = join(parent, part)
          if (!(await lstat(parent)).isDirectory()) return null
        }
        const path = join(directory, file.path)
        const stats = await lstat(path)
        if (!stats.isFile() || stats.size !== file.size || await digest(path) !== file.sha256) return null
      }
      if (id === 'paddle-runtime' || id === 'pdf-runtime' || id === 'tesseract-runtime') {
        const expected = new Set(component.files.map(file => file.path))
        /** 原生代码只能来自固定文件全集，额外文件可能改变模块解析；参数为相对目录，返回是否完全匹配。@author zhenghq */
        const matches = async (relative = ''): Promise<boolean> => {
          for (const entry of await readdir(join(directory, relative), { withFileTypes: true })) {
            const path = relative ? `${relative}/${entry.name}` : entry.name
            if (entry.isDirectory()) {
              if (!component.files.some(file => file.path.startsWith(`${path}/`)) || !await matches(path)) return false
            } else if (!entry.isFile() || !expected.delete(path)) return false
          }
          return true
        }
        if (!await matches() || expected.size !== 0) return null
      }
      return directory
    } catch { return null }
  }

  /** 合并同一组件的确认和下载；参数为 ID 与确认回调，返回安装目录，拒绝确认时返回 null。@author zhenghq */
  ensure(id: ComponentId, confirm: (component: OptionalComponent) => Promise<boolean>): Promise<string | null> {
    this.definition(id)
    const existing = this.pending.get(id)
    if (existing) return existing
    const promise = this.install(id, confirm).finally(() => this.pending.delete(id))
    this.pending.set(id, promise)
    return promise
  }

  /** 取消整个共享下载，已安装版本不受影响；参数为 ID，无返回值。@author zhenghq */
  cancel(id: ComponentId): void {
    this.definition(id)
    this.controllers.get(id)?.abort()
  }

  /** 共用状态展示与安装门禁；参数为组件 ID，返回不可用原因或 undefined。@author zhenghq */
  unavailableReason(id: ComponentId): string | undefined {
    if (id === 'paddle-runtime' && !this.runtime) return translateMain('components.runtimePlatformMissing')
    this.definition(id)
    if (id === 'pdf-runtime' && ((this.dependencies.platform ?? process.platform) !== 'darwin' || (this.dependencies.arch ?? process.arch) !== 'arm64')) return translateMain('components.pdfRuntimePlatformMissing')
    if (id !== 'paddle-runtime') return undefined
    if (!this.runtime?.releaseReady && !this.runtime?.published) return translateMain('components.runtimeUnpublished')
    if (!this.runtimeAllowed()) return translateMain('components.runtimeNotApproved')
    return undefined
  }

  /** 已公开资源可进入安装流程，实际加载时仍由 macOS 签名策略验证；无参数，返回兼容性。@author zhenghq */
  private runtimeAllowed(): boolean {
    return Boolean(this.runtime && Number(process.versions.napi ?? 0) >= this.runtime.minNapi &&
      (this.runtime.releaseReady || this.runtime.published))
  }

  /** 拒绝下载未发布代码，其余资源下载到隔离目录后校验并原子提交；参数为 ID 与确认回调，返回可用目录或 null。@author zhenghq */
  private async install(id: ComponentId, confirm: (component: OptionalComponent) => Promise<boolean>): Promise<string | null> {
    const installed = await this.installed(id)
    if (installed) return installed
    const component = this.definition(id)
    const unavailable = this.unavailableReason(id)
    if (unavailable) throw new Error(unavailable)
    if (!await confirm(component)) return null
    const controller = new AbortController()
    this.controllers.set(id, controller)
    let staging: string | undefined
    const total = component.files.reduce((size, file) => size + file.size, 0)
    const reporter = createUpdateProgressReporter({ total, onProgress: progress => {
      this.dependencies.onProgress?.({ id, state: 'downloading', transferred: progress.transferred, total })
    } })
    try {
      await mkdir(this.root, { recursive: true })
      if (!(await lstat(this.root)).isDirectory()) throw new Error(translateMain('components.text5'))
      const free = this.dependencies.freeBytes ? await this.dependencies.freeBytes(this.root)
        : await statfs(this.root).then(stats => stats.bavail * stats.bsize)
      if (free < total + 16 * 1024 * 1024) throw new Error(translateMain('components.text6'))
      controller.signal.throwIfAborted()
      staging = await mkdtemp(join(this.root, '.staging-'))
      reporter.start()
      for (const file of component.files) {
        await this.download(file, join(staging, file.path), controller.signal, size => reporter.add(size))
      }
      controller.signal.throwIfAborted()
      const directory = join(this.root, `${id}-${component.version}`)
      // 同版本损坏缓存已不可用；其它版本目录始终保留。@author zhenghq
      await rm(directory, { recursive: true, force: true })
      await rename(staging, directory)
      staging = undefined
      reporter.finish()
      this.dependencies.onProgress?.({ id, state: 'ready', transferred: total, total })
      return directory
    } catch (error) {
      this.dependencies.onProgress?.({ id, state: 'failed', transferred: reporter.getTransferred(), total,
        message: controller.signal.aborted ? translateMain('components.text7') : translateMain('components.text8') })
      throw error
    } finally {
      this.controllers.delete(id)
      if (staging) await rm(staging, { recursive: true, force: true })
    }
  }

  /** 有界流式下载并校验字节和摘要，复用更新进度器；参数为文件、路径、取消信号及进度函数，无返回值。@author zhenghq */
  // shortcut: 逐文件下载中断后重下组件，不复用部分文件；弱网大运行时需另行接入断点续传。
  private async download(file: ComponentFile, path: string, signal: AbortSignal, progress: (bytes: number) => void): Promise<void> {
    const controller = new AbortController()
    const abort = (): void => controller.abort()
    signal.addEventListener('abort', abort, { once: true })
    let timer = setTimeout(abort, 30_000)
    let handle: Awaited<ReturnType<typeof open>> | undefined
    let reader: ReadableStreamDefaultReader<Uint8Array> | undefined
    try {
      signal.throwIfAborted()
      const response = await this.dependencies.fetch(file.url, { signal: controller.signal })
      if (!response.ok || !response.body) throw new Error(translateMain('components.http', { status: response.status }))
      const length = response.headers.get('content-length')
      if (length !== null && Number(length) !== file.size) throw new Error(translateMain('components.text9'))
      await mkdir(dirname(path), { recursive: true })
      handle = await open(path, 'wx')
      reader = response.body.getReader()
      const hash = createHash('sha256')
      let count = 0
      while (true) {
        clearTimeout(timer)
        timer = setTimeout(abort, 30_000)
        const { done, value } = await reader.read()
        signal.throwIfAborted()
        if (controller.signal.aborted) throw new Error(translateMain('components.text10'))
        if (done) break
        count += value.byteLength
        if (count > file.size) throw new Error(translateMain('components.text11'))
        hash.update(value)
        await handle.writeFile(value)
        progress(value.byteLength)
      }
      if (count !== file.size || hash.digest('hex') !== file.sha256) throw new Error(translateMain('components.text12'))
      await handle.sync()
    } finally {
      clearTimeout(timer)
      controller.abort()
      signal.removeEventListener('abort', abort)
      await reader?.cancel().catch(() => {})
      await handle?.close()
    }
  }
}
