/**
 * 主进程共享常量与窗口等待工具。
 * @author zhenghq
 */
import { execFile, spawn } from 'node:child_process'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { promisify } from 'node:util'



export const isMac = process.platform === 'darwin'

export const execFileP = promisify(execFile)

/**
 * promisified spawn：启动进程并等待退出，返回退出码与 stdout/stderr。
 * 用于直接 spawn 预编译的 Windows 截图 helper exe。
 * @author zhenghq
 */
export const spawnP = (executable: string, args: string[], options?: { timeout?: number; windowsHide?: boolean }): Promise<{ exitCode: number; stdout: string; stderr: string }> => {
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
    let stdout = ''
    let stderr = ''
    child.stdout?.on('data', (data: Buffer) => { stdout += data.toString() })
    child.stderr?.on('data', (data: Buffer) => { stderr += data.toString() })
    child.on('error', reject)
    child.on('close', (code: number | null) => resolve({ exitCode: code ?? -1, stdout, stderr }))
  })
}

export const PRELOAD_PATH = join(__dirname, '../preload/index.js')

/** 应用唯一标识，与 electron-builder 的 appId 保持一致，用于 Linux 自启动桌面入口命名。 */
export const APP_ID = 'com.selection.translator'

export const DOCKER_IMAGE = 'ghcr.io/owo-network/deeplx:latest'

/** 自动翻译与按钮定位等待选区稳定的时长（毫秒）。 */
export const SELECTION_SETTLE_DELAY_MS = 80

/**
 * 划词状态空档的 activate 抑制时长（毫秒）。
 *
 * 划词流程从手势结束到翻译结果上屏、再到结果弹窗关闭都可能让 macOS 派发
 * 内部 activate；每次内部窗口动作都会把抑制截止时间向后顺延该时长，覆盖
 * 事件派发延迟。取值只需覆盖单次派发延迟，不能过长，否则会吞掉用户紧接着
 * 的真实 Dock 点击。
 */
export const SELECTION_ACTIVATION_SUPPRESS_MS = 500


/**
 * activate 回调在进入异步边界前采集的同步来源指纹。
 * @author zhenghq
 */
export interface ActivateSourceProbe {
  /** 同步调用栈。 */
  stack: string
  /** 精确到毫秒的本地时间戳。 */
  timestampMs: number
  /** Electron activate 回调提供的可见窗口标记。 */
  hasVisibleWindows?: boolean
}


/**
 * 设置页临时提升到 screen-saver 层级后的自动回收时间（毫秒）。
 *
 * nonactivating panel 在 macOS 上不保证派发 blur；若只依赖 blur 降级，
 * 设置页会长期保持最高层级，划词时概率性浮到最前。显式置前后必须有界回收。
 */
export const SETTINGS_PANEL_RAISE_LEVEL_TIMEOUT_MS = 400

export const UPDATE_CHECK_DELAY_MS = 5000

export const MIN_OCR_SELECTION_SIZE = 8

export const OCR_TIMEOUT_MS = 30000

/** 文件选择预检只读取有限文件头，避免 UI 阶段读取整份文档。 */
export const DOCUMENT_HEAD_BYTES = 8192


/**
 * 等待指定毫秒后继续，用于让系统完成焦点等异步状态切换。
 * @param ms 等待时长（毫秒）；小于等于 0 时立即返回。
 * @returns 等待完成后的 Promise。
 * @author zhenghq
 */
export function waitFor(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve()
  return new Promise((resolve) => setTimeout(resolve, ms))
}


/**
 * 等待源窗口快照任务完成。
 *
 * 窗口读取包含 lsappinfo 与 CGWindowList 子进程调用，任务本身对每一步都设置了
 * 硬超时，因此这里直接等待任务即可保持整体有界；不能再叠加更短的入口超时，
 * 否则慢枚举会被提前截断，后续 AX 读取与复制激活只能拿到应用级上下文。
 * @param task 正在执行的窗口快照任务。
 * @returns 任务成功完成时返回 true；无任务或任务失败时返回 false。
 * @author zhenghq
 */
export async function waitForSelectionWindowSnapshot(
  task: Promise<unknown> | undefined
): Promise<boolean> {
  if (!task) return false
  return task.then(() => true, () => false)
}
