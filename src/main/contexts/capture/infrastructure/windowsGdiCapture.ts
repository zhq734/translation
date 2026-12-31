/**
 * Windows GDI 原生截屏模块（koffi FFI 方案）。
 *
 * 通过 koffi 直接加载 gdi32.dll / user32.dll，在 Node.js 主进程内调用
 * Win32 GDI API（BitBlt + GetDIBits）完成屏幕采集，彻底消除 spawn 进程
 * 与文件 I/O 开销，将截图延迟从 3 秒+降到百毫秒级。
 *
 * 采集流程：
 * 1. SetProcessDpiAwarenessContext(-4) 设置 Per-Monitor DPI awareness
 * 2. GetDC(NULL) 获取屏幕 DC
 * 3. CreateCompatibleDC 创建兼容内存 DC
 * 4. CreateCompatibleBitmap 创建与屏幕兼容的位图
 * 5. SelectObject 选入位图
 * 6. BitBlt 从屏幕 DC 拷贝到内存 DC
 * 7. GetDIBits 以 BGRA 格式提取像素数据
 * 8. 预览路径直接把 BGRA 交给 nativeImage；仅兜底路径才转 RGBA 并 encodePng
 *
 * 所有 GDI 句柄用完后立即释放，避免资源泄漏。
 *
 * @author zhenghq
 */

import type { RgbaImage } from '../../../../shared/contexts/ocr/domain/imagePreprocess'
import { translateMain } from '../../core/application/messages'
import type { CaptureBounds } from './screenCapture'
import { ScreenCaptureError } from './screenCapture'
import { bgraToRgba as convertBgraToRgba, forceOpaqueBgra } from '../../ocr/infrastructure/ocrSnapshotImage'
import { encodePng } from '../../core/infrastructure/pngCodec'

/** BGRA 像素数据回调签名，用于依赖注入测试。 */
export interface GdiCaptureFn {
  /**
   * 通过 Win32 GDI 采集屏幕指定区域，返回 BGRA 像素数据。
   * @param x 物理屏幕 x 坐标。
   * @param y 物理屏幕 y 坐标。
   * @param width 采集区域宽度（像素）。
   * @param height 采集区域高度（像素）。
   * @returns BGRA 像素数据与尺寸；失败时抛出错误。
   */
  (x: number, y: number, width: number, height: number): Promise<{ data: Uint8Array; width: number; height: number }>
}

/** koffi 模块最小接口，仅覆盖本模块用到的成员，便于测试注入桩实现。 */
export interface KoffiLike {
  /** 加载动态库，返回库句柄。 */
  load(path: string): { func(prototype: string): (...args: unknown[]) => unknown }
  /** 注册命名指针类型。 */
  pointer(name: string, ref: unknown): unknown
  /** 创建不透明类型。 */
  opaque(): unknown
  /** 注册命名结构体类型。 */
  struct(name: string, def: Record<string, string>): unknown
  /** 注册类型别名。 */
  alias(name: string, type: string): unknown
  /** 将值按指定类型做指针转换。 */
  as(value: unknown, type: unknown): unknown
}

/** koffi 模块加载器签名，默认 require('koffi')，测试可注入桩。 */
export type KoffiLoader = () => KoffiLike

/** Windows GDI 截屏可注入依赖，便于单元测试替换 FFI 调用。 */
export interface WindowsGdiCaptureDeps {
  /** 运行平台标识。 */
  platform: NodeJS.Platform
  /** GDI 采集函数，默认由 koffi FFI 实现，测试可注入 mock。 */
  captureGdi?: GdiCaptureFn
  /** koffi 模块加载器，默认 require('koffi')，测试可注入桩以校验绑定契约。 */
  loadKoffi?: KoffiLoader
}

/**
 * 本模块在 koffi 中注册的自定义类型名集合。
 * 原型字符串只允许引用 koffi 内建原语或该集合中的名字；
 * 直接使用未注册的 Win32 别名（如 dword）会让 koffi 在解析原型时抛
 * "Unknown or invalid type name"，导致整个绑定加载失败。
 */
export const REGISTERED_TYPE_NAMES = [
  'HWND',
  'HDC',
  'HBITMAP',
  'HGDIOBJ',
  'BITMAPINFO',
  'DWORD'
] as const

/**
 * koffi 3.x 内建原语类型名集合，用于绑定契约测试校验原型字符串。
 * 与 koffi 文档 "Number types" / "String types" 章节保持一致。
 */
export const KOFFI_BUILTIN_TYPE_NAMES = [
  'void', 'bool', 'char', 'uchar', 'unsigned char',
  'char16', 'char16_t', 'char32', 'char32_t',
  'short', 'ushort', 'unsigned short',
  'int', 'uint', 'unsigned int',
  'long', 'ulong', 'unsigned long',
  'longlong', 'long long', 'ulonglong', 'unsigned long long',
  'int8', 'int8_t', 'uint8', 'uint8_t',
  'int16', 'int16_t', 'uint16', 'uint16_t',
  'int32', 'int32_t', 'uint32', 'uint32_t',
  'int64', 'int64_t', 'uint64', 'uint64_t',
  'intptr', 'intptr_t', 'uintptr', 'uintptr_t',
  'size_t', 'float', 'double', 'float32', 'float64',
  'str', 'str16', 'str32', 'string', 'string16', 'string32',
  'wchar', 'wchar_t'
] as const

/**
 * 本模块声明的全部 Win32 函数原型。
 * 集中导出以便绑定契约测试在非 Windows 环境校验类型名与调用约定，
 * 无需真实加载 koffi 或执行 GDI 调用。
 * @author zhenghq
 */
export const WIN32_PROTOTYPES = {
  SetProcessDpiAwarenessContext: 'bool __stdcall SetProcessDpiAwarenessContext(void *value)',
  SetProcessDPIAware: 'bool __stdcall SetProcessDPIAware()',
  GetDC: 'HDC __stdcall GetDC(HWND hwnd)',
  ReleaseDC: 'int __stdcall ReleaseDC(HWND hwnd, HDC hdc)',
  CreateCompatibleDC: 'HDC __stdcall CreateCompatibleDC(HDC hdc)',
  CreateCompatibleBitmap: 'HBITMAP __stdcall CreateCompatibleBitmap(HDC hdc, int width, int height)',
  SelectObject: 'HGDIOBJ __stdcall SelectObject(HDC hdc, HGDIOBJ obj)',
  DeleteObject: 'bool __stdcall DeleteObject(HGDIOBJ obj)',
  DeleteDC: 'bool __stdcall DeleteDC(HDC hdc)',
  BitBlt:
    'bool __stdcall BitBlt(HDC hdcDest, int xDest, int yDest, int width, int height, HDC hdcSrc, int xSrc, int ySrc, DWORD rop)',
  GetDIBits:
    'int __stdcall GetDIBits(HDC hdc, HBITMAP hbm, uint start, uint cLines, void *lpvBits, BITMAPINFO *lpbi, uint usage)'
} as const

/** BITMAPINFOHEADER 字段定义（40 字节，32bpp BI_RGB 无调色板）。 */
export const BITMAPINFO_FIELDS: Record<string, string> = {
  biSize: 'uint32',
  biWidth: 'int32',
  biHeight: 'int32',
  biPlanes: 'uint16',
  biBitCount: 'uint16',
  biCompression: 'uint32',
  biSizeImage: 'uint32',
  biXPelsPerMeter: 'int32',
  biYPelsPerMeter: 'int32',
  biClrUsed: 'uint32',
  biClrImportant: 'uint32'
}

/** koffi 模块惰性加载状态。 */
let koffiModule: GdiCaptureFn | null = null

/** koffi 加载失败详情；错误文案在抛出时按当前界面语言即时生成。 */
let koffiLoadErrorDetail: string | null = null

/** 上次 koffi 绑定失败的时间戳（毫秒）；为 0 表示当前没有待冷却的失败。 */
let koffiLoadFailedAt = 0

/** 可注入时钟，默认 Date.now，测试用它模拟冷却时间流逝。 */
let koffiBindingClock: () => number = () => Date.now()

/**
 * koffi 绑定失败后的重试冷却时间（毫秒）。
 *
 * 绑定失败在旧实现里是进程内终态：只要启动预热时被杀毒软件拦截、或 DLL 被短暂占用，
 * 整个会话的每一次截图都会永久退化到 1.5-3 秒的 PowerShell / helper exe 回退路径，
 * 用户观感就是「按了快捷键要等 3 秒」。这里改为冷却后自动重试，让失败可以自愈；
 * 冷却窗口本身仍能避免连续截图反复付出绑定失败的代价。
 */
export const KOFFI_BINDING_RETRY_INTERVAL_MS = 10_000

/**
 * 已经成功注册到 koffi 全局类型表的具名类型对象。
 *
 * koffi 的具名类型注册在进程级全局注册表里，无法反注册；绑定失败重试时
 * 必须复用上一次已经注册成功的类型对象，否则会抛 "Duplicate type name"。
 */
const registeredKoffiTypes = new Map<string, unknown>()

/** 上面这份类型缓存所属的 koffi 模块实例；实例变化时必须重新注册。 */
let registeredKoffiModule: KoffiLike | null = null

/**
 * 覆盖 koffi 绑定使用的时钟，仅供测试使用。
 * @param clock 时钟函数；传入 null 恢复默认的 Date.now。
 * @returns 无返回值。
 * @author zhenghq
 */
export function setKoffiBindingClockForTests(clock: (() => number) | null): void {
  koffiBindingClock = clock ?? (() => Date.now())
}

/**
 * 幂等注册一个 koffi 具名类型。
 *
 * koffi 的具名类型进的是进程级全局注册表，重复注册同名类型会抛
 * "Duplicate type name"。绑定失败重试时，上一轮已经注册成功的类型仍然留在注册表里，
 * 若不加判断地重新注册，重试必然再次失败并重新落入终态降级。
 * 因此这里按名字记忆注册结果，已注册过的直接跳过。
 * 记忆以 koffi 模块实例为界：若重试拿到的是另一个实例（其类型表是空的），
 * 必须为新实例重新注册，否则原型解析会报 Unknown or invalid type name。
 * @param name 具名类型名。
 * @param register 实际执行注册的工厂函数。
 * @returns 注册得到的类型对象；已注册过时返回上次缓存的对象。
 * @author zhenghq
 */
function registerKoffiTypeOnce(
  koffi: KoffiLike,
  name: string,
  register: () => unknown
): unknown {
  if (registeredKoffiModule !== koffi) {
    registeredKoffiTypes.clear()
    registeredKoffiModule = koffi
  }
  if (registeredKoffiTypes.has(name)) return registeredKoffiTypes.get(name)
  const registered = register()
  registeredKoffiTypes.set(name, registered)
  return registered
}

/**
 * 重置 koffi 绑定缓存，仅供测试使用。
 * 生产代码不调用：真实环境里 koffi 具名类型无法反注册，清空记忆会让重试重复注册并报错。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetKoffiBindingCacheForTests(): void {
  koffiModule = null
  koffiLoadErrorDetail = null
  koffiLoadFailedAt = 0
  registeredKoffiTypes.clear()
  registeredKoffiModule = null
  koffiBindingClock = () => Date.now()
}

/**
 * 构造 GetDIBits 所需的 BITMAPINFO 值。
 * biHeight 取负值表示 top-down DIB，保证行序从上到下、通道顺序为 BGRA。
 * @param width 图像宽度（像素）。
 * @param height 图像高度（像素）。
 * @returns BITMAPINFO 字段值对象。
 * @author zhenghq
 */
export function buildBitmapInfo(width: number, height: number): Record<string, number> {
  return {
    biSize: 40,
    biWidth: width,
    biHeight: -height,
    biPlanes: 1,
    biBitCount: 32,
    biCompression: 0,
    biSizeImage: width * height * 4,
    biXPelsPerMeter: 0,
    biYPelsPerMeter: 0,
    biClrUsed: 0,
    biClrImportant: 0
  }
}

/**
 * 惰性加载 koffi FFI 模块，返回 GDI 采集函数。
 * 首次调用时加载 koffi 并绑定 Win32 API；后续调用直接返回缓存的函数。
 * 加载失败后进入冷却窗口：冷却期内直接抛出上次的错误避免反复重试，
 * 冷却结束后自动重新加载，让被拦截或短暂失败的绑定能够自愈。
 * @param loadKoffi koffi 模块加载器，默认 require('koffi')。
 * @returns GDI 采集函数。
 * @author zhenghq
 */
export function getKoffiGdiCapture(loadKoffi?: KoffiLoader): GdiCaptureFn {
  if (koffiModule) return koffiModule
  if (
    koffiLoadErrorDetail &&
    koffiBindingClock() - koffiLoadFailedAt < KOFFI_BINDING_RETRY_INTERVAL_MS
  ) {
    throw new Error(
      translateMain('capture.error.gdiBindingLoadFailed', {
        interval: KOFFI_BINDING_RETRY_INTERVAL_MS,
        detail: koffiLoadErrorDetail
      })
    )
  }
  try {
    const koffi = loadKoffi
      ? loadKoffi()
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      : (require('koffi') as KoffiLike)
    const user32 = koffi.load('user32.dll')
    const gdi32 = koffi.load('gdi32.dll')

    // ---- 类型注册 ----
    // 句柄注册为具名不透明指针；DWORD 必须显式 alias，koffi 不预置 Win32 别名。
    // 重试时这些类型已经在 koffi 全局注册表中，必须复用而不能重复注册。
    registerKoffiTypeOnce(koffi, 'HWND', () => koffi.pointer('HWND', koffi.opaque()))
    registerKoffiTypeOnce(koffi, 'HDC', () => koffi.pointer('HDC', koffi.opaque()))
    registerKoffiTypeOnce(koffi, 'HBITMAP', () => koffi.pointer('HBITMAP', koffi.opaque()))
    registerKoffiTypeOnce(koffi, 'HGDIOBJ', () => koffi.pointer('HGDIOBJ', koffi.opaque()))
    registerKoffiTypeOnce(koffi, 'DWORD', () => koffi.alias('DWORD', 'uint32_t'))
    registerKoffiTypeOnce(koffi, 'BITMAPINFO', () => koffi.struct('BITMAPINFO', BITMAPINFO_FIELDS))
    registerKoffiTypeOnce(
      koffi,
      'DPI_AWARENESS_CONTEXT',
      () => koffi.pointer('DPI_AWARENESS_CONTEXT', koffi.opaque())
    )

    // ---- user32 函数 ----
    const SetProcessDpiAwarenessContext = user32.func(WIN32_PROTOTYPES.SetProcessDpiAwarenessContext)
    const SetProcessDPIAware = user32.func(WIN32_PROTOTYPES.SetProcessDPIAware)
    const GetDC = user32.func(WIN32_PROTOTYPES.GetDC)
    const ReleaseDC = user32.func(WIN32_PROTOTYPES.ReleaseDC)

    // ---- gdi32 函数 ----
    const CreateCompatibleDC = gdi32.func(WIN32_PROTOTYPES.CreateCompatibleDC)
    const CreateCompatibleBitmap = gdi32.func(WIN32_PROTOTYPES.CreateCompatibleBitmap)
    const SelectObject = gdi32.func(WIN32_PROTOTYPES.SelectObject)
    const DeleteObject = gdi32.func(WIN32_PROTOTYPES.DeleteObject)
    const DeleteDC = gdi32.func(WIN32_PROTOTYPES.DeleteDC)
    const BitBlt = gdi32.func(WIN32_PROTOTYPES.BitBlt)
    const GetDIBits = gdi32.func(WIN32_PROTOTYPES.GetDIBits)

    // DPI awareness 只需设置一次（进程级别）。
    // -4 = DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2，旧系统回退 SetProcessDPIAware。
    const PER_MONITOR_DPI_AWARE = koffi.as(
      -4,
      registeredKoffiTypes.get('DPI_AWARENESS_CONTEXT')
    )
    if (!SetProcessDpiAwarenessContext(PER_MONITOR_DPI_AWARE)) {
      SetProcessDPIAware()
    }

    /**
     * 通过 GDI BitBlt + GetDIBits 采集屏幕指定区域的 BGRA 像素数据。
     * 所有句柄用完后释放，避免 GDI 泄漏。
     * @param x 物理屏幕 x 坐标。
     * @param y 物理屏幕 y 坐标。
     * @param width 采集宽度（像素）。
     * @param height 采集高度（像素）。
     * @returns BGRA 像素数据与尺寸。
     * @author zhenghq
     */
    koffiModule = async function captureGdi(
      x: number, y: number, width: number, height: number
    ): Promise<{ data: Uint8Array; width: number; height: number }> {
      const hdcScreen = GetDC(null)
      if (!hdcScreen) {
        throw new Error(translateMain('capture.error.gdiGetDcFailed'))
      }
      const hdcMem = CreateCompatibleDC(hdcScreen)
      if (!hdcMem) {
        ReleaseDC(null, hdcScreen)
        throw new Error(translateMain('capture.error.gdiCreateCompatibleDcFailed'))
      }
      const hBitmap = CreateCompatibleBitmap(hdcScreen, width, height)
      if (!hBitmap) {
        DeleteDC(hdcMem)
        ReleaseDC(null, hdcScreen)
        throw new Error(translateMain('capture.error.gdiCreateCompatibleBitmapFailed'))
      }
      const hOld = SelectObject(hdcMem, hBitmap)

      // SRCCOPY = 0x00CC0020
      const SRCCOPY = 0x00CC0020
      const ok = BitBlt(hdcMem, 0, 0, width, height, hdcScreen, x, y, SRCCOPY)
      if (!ok) {
        SelectObject(hdcMem, hOld)
        DeleteObject(hBitmap)
        DeleteDC(hdcMem)
        ReleaseDC(null, hdcScreen)
        throw new Error(translateMain('capture.error.gdiBitBltFailed'))
      }

      // BITMAPINFO 以 JS 对象按结构体指针传入，由 koffi 负责编组；
      // GDI 调用返回后不再持有该指针，无需 koffi.alloc 提供稳定地址。
      const bi = buildBitmapInfo(width, height)
      // 4K 整屏约 33MB：这里刻意不再复制一份 Uint8Array（实测多出约 3-4ms 停顿），
      // 而是用零拷贝视图直接复用 Buffer 背后的内存，GetDIBits 写入后即可返回。
      const pixels = Buffer.alloc(width * height * 4)

      // DIB_RGB_COLORS = 0
      const scanLines = GetDIBits(hdcMem, hBitmap, 0, height, pixels, bi, 0) as number

      // 释放所有 GDI 资源
      SelectObject(hdcMem, hOld)
      DeleteObject(hBitmap)
      DeleteDC(hdcMem)
      ReleaseDC(null, hdcScreen)

      if (!scanLines) {
        throw new Error(translateMain('capture.error.gdiGetDIBitsFailed'))
      }

      return {
        data: new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength),
        width,
        height
      }
    }

    // 绑定成功后清掉上次失败的残留状态，避免日志与诊断信息继续指向已经自愈的旧错误。
    koffiLoadErrorDetail = null
    koffiLoadFailedAt = 0
    return koffiModule
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    koffiLoadFailedAt = koffiBindingClock()
    koffiLoadErrorDetail = detail
    throw new Error(
      translateMain('capture.error.gdiBindingLoadFailed', {
        interval: KOFFI_BINDING_RETRY_INTERVAL_MS,
        detail
      })
    )
  }
}

/**
 * 将 BGRA 像素数据转换为 RGBA。
 * 实际转换复用 `ocrSnapshotImage.bgraToRgba`，此处保留导出以兼容既有调用方与测试。
 * @param bgra BGRA 像素数据。
 * @param width 图像宽度。
 * @param height 图像高度。
 * @returns RGBA 图像。
 * @author zhenghq
 */
export function bgraToRgba(bgra: Uint8Array, width: number, height: number): RgbaImage {
  return convertBgraToRgba(bgra, width, height)
}

/** GDI 物理像素采集结果：BGRA 缓冲与物理像素尺寸。 */
export interface WindowsPixelCapture {
  /** 物理像素宽度。 */
  width: number
  /** 物理像素高度。 */
  height: number
  /** BGRA 像素缓冲，alpha 已补为不透明，可直接交给 nativeImage.createFromBitmap。 */
  data: Uint8Array
}

/**
 * 将显示器逻辑矩形按缩放因子换算为物理像素矩形。
 * @param displayBounds 目标显示器矩形（虚拟屏幕逻辑坐标）。
 * @param scaleFactor 目标显示器缩放因子。
 * @returns 物理像素矩形。
 * @author zhenghq
 */
function toPhysicalRect(
  displayBounds: CaptureBounds,
  scaleFactor: number
): { x: number; y: number; width: number; height: number } {
  const scale = scaleFactor || 1
  return {
    x: Math.round(displayBounds.x * scale),
    y: Math.round(displayBounds.y * scale),
    width: Math.max(1, Math.round(displayBounds.width * scale)),
    height: Math.max(1, Math.round(displayBounds.height * scale))
  }
}

/**
 * 通过 koffi FFI 调用 Win32 GDI 采集屏幕区域的原始 BGRA 像素。
 * 该入口不做任何 PNG 编码：预览路径把 BGRA 直接交给 `nativeImage.createFromBitmap`，
 * 由 Chromium 的原生编码器承担后续工作，避免整屏 JS PNG 编码阻塞窗口显示。
 * @param displayBounds 目标显示器矩形（虚拟屏幕逻辑坐标）。
 * @param scaleFactor 目标显示器缩放因子。
 * @param deps 可注入依赖（测试用）。
 * @returns 物理像素尺寸与 BGRA 缓冲。
 * @author zhenghq
 */
export async function captureWindowsRegionPixels(
  displayBounds: CaptureBounds,
  scaleFactor: number,
  deps: WindowsGdiCaptureDeps
): Promise<WindowsPixelCapture> {
  if (deps.platform !== 'win32') {
    throw new ScreenCaptureError('no-source', translateMain('capture.error.windowsOnlyGdi'))
  }
  const rect = toPhysicalRect(displayBounds, scaleFactor)
  try {
    const captureFn = deps.captureGdi ?? getKoffiGdiCapture(deps.loadKoffi)
    const captured = await captureFn(rect.x, rect.y, rect.width, rect.height)
    return {
      width: captured.width,
      height: captured.height,
      // GetDIBits 不写 alpha（恒为 0），直接交给 Chromium 会得到全透明图像；
      // 原地补 255 而不复制，避免 4K 整屏多出一次 30MB 级别的内存拷贝。
      data: forceOpaqueBgra(captured.data)
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new ScreenCaptureError(
      'no-source',
      translateMain('capture.error.gdiCaptureFailed', { message })
    )
  }
}

/**
 * 预热 koffi/GDI 绑定：在应用空闲时提前加载 DLL 与函数签名，
 * 消除首次截图时的 require + 杀毒扫描延迟。失败只返回 false，不抛异常。
 * @param platform 当前运行平台。
 * @param loadKoffi koffi 模块加载器，默认 require('koffi')，测试可注入桩。
 * @returns 预热是否成功。
 * @author zhenghq
 */
export function warmUpWindowsGdiCapture(platform: NodeJS.Platform, loadKoffi?: KoffiLoader): boolean {
  if (platform !== 'win32') return false
  try {
    getKoffiGdiCapture(loadKoffi)
    return true
  } catch {
    return false
  }
}

/**
 * 通过 koffi FFI 直接调用 Win32 GDI API 采集屏幕区域为 PNG。
 *
 * 与旧方案（spawn PowerShell / spawn C# helper exe）相比：
 * - 零进程启动开销（无需 spawn 任何外部进程）
 * - 零文件 I/O（直接内存中获取像素 → encodePng → 返回 Buffer）
 * - 延迟从 3 秒+降到 ~50-100ms
 *
 * @param displayBounds 目标显示器矩形（虚拟屏幕坐标）。
 * @param scaleFactor 目标显示器缩放因子。
 * @param deps 可注入依赖（测试用）。
 * @returns PNG 图片字节。
 * @author zhenghq
 */
export async function captureWindowsRegionAsPngGdi(
  displayBounds: CaptureBounds,
  scaleFactor: number,
  deps: WindowsGdiCaptureDeps
): Promise<Buffer> {
  const captured = await captureWindowsRegionPixels(displayBounds, scaleFactor, deps)
  return encodePng(bgraToRgba(captured.data, captured.width, captured.height))
}

/** GDI 原生采集成功时的来源标识。 */
export const WINDOWS_GDI_CAPTURE_SOURCE = 'windows-gdi-copyscreen'

/** GDI 失败后回退到 PowerShell / helper exe 时的来源标识。 */
export const WINDOWS_GDI_FALLBACK_SOURCE = 'windows-gdi-fallback-powershell'

/** Windows OCR 采集优先 GDI、失败回退时可注入的依赖。 */
export interface WindowsOcrPreferGdiDeps extends WindowsGdiCaptureDeps {
  /**
   * GDI 失败后的回退采集函数，通常指向 captureWindowsRegionAsPng。
   * @param displayBounds 目标显示器矩形。
   * @param scaleFactor 显示器缩放因子。
   * @returns PNG 图片字节。
   */
  captureFallback(displayBounds: CaptureBounds, scaleFactor: number): Promise<Buffer>
  /**
   * GDI 失败时的诊断回调，用于记录降级原因。
   * @param message GDI 失败详情。
   * @returns 无返回值。
   */
  onGdiFailure?(message: string): void
}

/**
 * 优先走 koffi GDI 原生截屏；绑定或采集失败时回退 PowerShell / helper exe。
 * 两条路径都失败时归类为 no-source，错误信息同时包含两侧原因。
 * @param displayBounds 目标显示器矩形（虚拟屏幕坐标）。
 * @param scaleFactor 目标显示器缩放因子。
 * @param deps 可注入依赖（测试用）。
 * @returns PNG 字节与采集来源标识。
 * @author zhenghq
 */
export async function captureWindowsOcrPngPreferGdi(
  displayBounds: CaptureBounds,
  scaleFactor: number,
  deps: WindowsOcrPreferGdiDeps
): Promise<{ png: Buffer; source: string }> {
  try {
    const png = await captureWindowsRegionAsPngGdi(displayBounds, scaleFactor, deps)
    return { png, source: WINDOWS_GDI_CAPTURE_SOURCE }
  } catch (gdiError) {
    const gdiMessage = gdiError instanceof Error ? gdiError.message : String(gdiError)
    deps.onGdiFailure?.(gdiMessage)
    try {
      const png = await deps.captureFallback(displayBounds, scaleFactor)
      return { png, source: WINDOWS_GDI_FALLBACK_SOURCE }
    } catch (fallbackError) {
      const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
      throw new ScreenCaptureError(
        'no-source',
        translateMain('capture.error.gdiAndFallbackFailed', { gdiMessage, fallbackMessage })
      )
    }
  }
}

/**
 * Windows OCR 预览采集结果：优先返回 GDI 物理像素，回退路径只能返回 PNG。
 * 用可辨识联合表达两种来源，让调用方各自交给 `nativeImage.createFromBitmap`
 * 或 `nativeImage.createFromBuffer`，两条路径都不经过 JS 版 PNG 编解码。
 */
export type WindowsPreviewCapture =
  | {
      /** 采集形态：GDI 物理像素直采。 */
      kind: 'pixels'
      /** BGRA 像素缓冲与物理像素尺寸。 */
      pixels: WindowsPixelCapture
      /** 采集来源标识。 */
      source: string
    }
  | {
      /** 采集形态：回退路径产出的 PNG 字节。 */
      kind: 'png'
      /** PNG 图片字节。 */
      png: Buffer
      /** 采集来源标识。 */
      source: string
    }

/**
 * 采集 Windows OCR 预览：优先 koffi GDI 直采 BGRA 物理像素，
 * 绑定或采集失败时回退 PowerShell / helper exe 的 PNG 产物。
 *
 * 与 `captureWindowsOcrPngPreferGdi` 的区别：成功路径不做任何 PNG 编码，
 * 把像素原样交给调用方，避免整屏 JS `encodePng` 阻塞覆盖窗口显示。
 * 两条路径都失败时归类为 no-source，错误信息同时包含两侧原因。
 * @param displayBounds 目标显示器矩形（虚拟屏幕坐标）。
 * @param scaleFactor 目标显示器缩放因子。
 * @param deps 可注入依赖（测试用）。
 * @returns 物理像素或 PNG 形态的采集结果与来源标识。
 * @author zhenghq
 */
export async function captureWindowsOcrPreviewPreferGdi(
  displayBounds: CaptureBounds,
  scaleFactor: number,
  deps: WindowsOcrPreferGdiDeps
): Promise<WindowsPreviewCapture> {
  try {
    const pixels = await captureWindowsRegionPixels(displayBounds, scaleFactor, deps)
    return { kind: 'pixels', pixels, source: WINDOWS_GDI_CAPTURE_SOURCE }
  } catch (gdiError) {
    const gdiMessage = gdiError instanceof Error ? gdiError.message : String(gdiError)
    deps.onGdiFailure?.(gdiMessage)
    try {
      const png = await deps.captureFallback(displayBounds, scaleFactor)
      return { kind: 'png', png, source: WINDOWS_GDI_FALLBACK_SOURCE }
    } catch (fallbackError) {
      const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError)
      throw new ScreenCaptureError(
        'no-source',
        translateMain('capture.error.gdiAndFallbackFailed', { gdiMessage, fallbackMessage })
      )
    }
  }
}
