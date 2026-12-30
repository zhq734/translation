/**
 * 设置、服务配置与诊断相关 preload API。
 * @author zhenghq
 */

import { ipcRenderer } from 'electron'
import type {
  Api,
  AiCheckStatus,
  AiConfigPatch,
  AiModelListResult,
  CaptureDiagnosticsSummary,
  DashScopeConfigPatch,
  DeepLxConfigPatch,
  DeepLxStatus,
  DeepgramConfigPatch,
  DingTalkConfigPatch,
  GeminiLiveConfigPatch,
  GlobalShortcutRegistrationState,
  LogEntry,
  OcrStatus,
  OpenAIRealtimeConfigPatch,
  Settings,
  WhisperConfigPatch
} from '../../../shared/types'

/**
 * preload API 分组对象，最终由入口装配为完整 Api。
 * @author zhenghq
 */
export const settingsApi = {
  /**
   * 停止后台翻译服务并退出应用。
   * @returns 无返回值。
   * @author zhenghq
   */
  stopService() {
    ipcRenderer.send('settings:stop-service')
  },
  /**
   * 读取便携状态，无参数。
   * @returns 本次进程的便携模式及数据目录，不包含凭证。
   * @author zhenghq
   */
  getPortableInfo: () => ipcRenderer.invoke('app:get-portable-info'),
  /**
   * 获取完整设置。
   * @returns 当前设置。
   * @author zhenghq
   */
  getSettings: () => ipcRenderer.invoke('settings:get'),
  /**
   * 保存设置补丁。
   * @param patch 设置补丁。
   * @returns 保存后的设置。
   * @author zhenghq
   */
  setSettings: (patch: Partial<Settings>) => ipcRenderer.invoke('settings:set', patch),
  /**
   * 查询全局快捷键最近一次注册状态。
   * @returns 各快捷键的注册状态。
   * @author zhenghq
   */
  getShortcutRegistrationStates: (): Promise<GlobalShortcutRegistrationState[]> =>
    ipcRenderer.invoke('shortcuts:get-registration'),
  /**
   * 订阅全局快捷键注册状态变化。
   * @param callback 注册状态回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onShortcutRegistrationChanged(callback: (states: GlobalShortcutRegistrationState[]) => void) {
    const listener = (_event: unknown, states: GlobalShortcutRegistrationState[]): void => callback(states)
    ipcRenderer.on('shortcuts:registration-changed', listener)
    return () => ipcRenderer.removeListener('shortcuts:registration-changed', listener)
  },
  /**
   * 订阅设置变化。
   * @param callback 设置变化回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onSettingsChanged(callback: (settings: Settings) => void) {
    const listener = (_event: unknown, settings: Settings): void => callback(settings)
    ipcRenderer.on('settings:changed', listener)
    return () => ipcRenderer.removeListener('settings:changed', listener)
  },
  /**
   * 标记快捷动作引导已查看。
   * @returns 保存后的完整设置。
   * @author zhenghq
   */
  dismissShortcutGuide: (): Promise<Settings> => ipcRenderer.invoke('shortcut-guide:dismiss'),
  /**
   * 订阅托盘或菜单发起的快捷动作引导展示请求。
   * @param callback 引导展示回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onShortcutGuideOpen(callback: () => void) {
    const listener = (): void => callback()
    ipcRenderer.on('shortcut-guide:open', listener)
    return () => ipcRenderer.removeListener('shortcut-guide:open', listener)
  },
  /**
   * 获取内存缓冲中的近期主进程日志。
   * @returns 按时间升序排列的结构化日志条目。
   * @author zhenghq
   */
  getLogHistory: (): Promise<LogEntry[]> => ipcRenderer.invoke('logs:get-history'),
  /**
   * 订阅主进程日志增量推送。
   * @param callback 日志条目批次回调。
   * @returns 取消订阅方法。
   * @author zhenghq
   */
  onLogEntry(callback: (entries: LogEntry[]) => void) {
    const listener = (_event: unknown, entries: LogEntry[]): void => callback(entries)
    ipcRenderer.on('logs:entry', listener)
    return () => ipcRenderer.removeListener('logs:entry', listener)
  },
  /**
   * 弹出保存对话框导出当日日志文件。
   * @returns 保存路径；用户取消时返回 null。
   * @author zhenghq
   */
  exportLogs: (): Promise<string | null> => ipcRenderer.invoke('logs:export'),
  /**
   * 获取近两天取词诊断聚合摘要。
   * @returns 两天聚合摘要。
   * @author zhenghq
   */
  getCaptureDiagnosticsSummary: (): Promise<CaptureDiagnosticsSummary> =>
    ipcRenderer.invoke('capture-diagnostics:get-summary'),
  /**
   * 弹出保存对话框导出取词诊断 JSON。
   * @returns 保存路径；用户取消时返回 null。
   * @author zhenghq
   */
  exportCaptureDiagnostics: (): Promise<string | null> =>
    ipcRenderer.invoke('capture-diagnostics:export'),
  /**
   * 获取 OCR 引擎与模型资产状态。
   * @returns OCR 状态。
   * @author zhenghq
   */
  getOcrStatus: (): Promise<OcrStatus> => ipcRenderer.invoke('ocr:get-status'),
  /** 获取可选组件状态，无参数，返回状态列表。@author zhenghq */
  getOptionalComponents: () => ipcRenderer.invoke('components:list'),
  /** 请求安装固定组件，参数为 ID，返回是否可用。@author zhenghq */
  installOptionalComponent: id => ipcRenderer.invoke('components:install', id),
  /** 取消固定组件，参数为 ID，无返回值。@author zhenghq */
  cancelOptionalComponent: id => ipcRenderer.invoke('components:cancel', id),
  /** 订阅组件进度，参数为回调，返回取消订阅函数。@author zhenghq */
  onOptionalComponentProgress: cb => {
    const listener = (_event: Electron.IpcRendererEvent, progress: Parameters<typeof cb>[0]): void => cb(progress)
    ipcRenderer.on('components:progress', listener)
    return () => ipcRenderer.removeListener('components:progress', listener)
  },
  /**
   * 保存 DeepLX 多地址。
   * @param patch DeepLX 配置补丁。
   * @returns 保存后的设置。
   * @author zhenghq
   */
  setDeepLxConfig: (patch: DeepLxConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('deeplx:configure', patch),
  /**
   * 检测当前保存的 DeepLX 服务。
   * @returns 多地址汇总状态。
   * @author zhenghq
   */
  checkDeepLx: (): Promise<DeepLxStatus> => ipcRenderer.invoke('deeplx:check'),
  /**
   * 保存钉钉公开配置和可选 ClientSecret。
   * @param patch 钉钉配置补丁。
   * @returns 保存后的脱敏设置。
   * @author zhenghq
   */
  setDingTalkConfig: (patch: DingTalkConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('dingtalk:configure', patch),
  /**
   * 显式清除钉钉 ClientSecret。
   * @returns 清除后的脱敏设置。
   * @author zhenghq
   */
  clearDingTalkSecret: (): Promise<Settings> => ipcRenderer.invoke('dingtalk:clear-secret'),
  /**
   * 保存 Deepgram ASR 配置及可选新 API Key。
   * @param patch Deepgram 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setDeepgramConfig: (patch: DeepgramConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('deepgram:configure', patch),
  /**
   * 显式清除已保存的 Deepgram API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearDeepgramApiKey: (): Promise<Settings> => ipcRenderer.invoke('deepgram:clear-key'),
  /**
   * 保存 Whisper OpenAI 兼容服务配置及可选新 API Key。
   * @param patch Whisper 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setWhisperConfig: (patch: WhisperConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('whisper:configure', patch),
  /**
   * 显式清除已保存的 Whisper API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearWhisperApiKey: (): Promise<Settings> => ipcRenderer.invoke('whisper:clear-key'),
  /**
   * 保存 DashScope 实时 ASR 配置及可选新 API Key。
   * @param patch DashScope 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setDashScopeConfig: (patch: DashScopeConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('dashscope:configure', patch),
  /**
   * 显式清除已保存的 DashScope API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearDashScopeApiKey: (): Promise<Settings> =>
    ipcRenderer.invoke('dashscope:clear-key'),
  /**
   * 保存 OpenAI Realtime 转写配置及可选新 API Key。
   * @param patch OpenAI Realtime 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setOpenAIRealtimeConfig: (patch: OpenAIRealtimeConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('openai-realtime:configure', patch),
  /**
   * 显式清除已保存的 OpenAI Realtime API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearOpenAIRealtimeApiKey: (): Promise<Settings> =>
    ipcRenderer.invoke('openai-realtime:clear-key'),
  /**
   * 保存 Gemini Live 原生翻译配置及可选新 API Key。
   * @param patch Gemini Live 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setGeminiLiveConfig: (patch: GeminiLiveConfigPatch): Promise<Settings> =>
    ipcRenderer.invoke('gemini-live:configure', patch),
  /**
   * 显式清除已保存的 Gemini API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearGeminiLiveApiKey: (): Promise<Settings> =>
    ipcRenderer.invoke('gemini-live:clear-key'),
  /**
   * 检测钉钉 Token 和文本翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkDingTalk: () => ipcRenderer.invoke('dingtalk:check'),
  /**
   * 检测 Bilibili Index-Translate 在线翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkBiliIndexTranslate: () => ipcRenderer.invoke('bili-index:check'),
  /**
   * 检测免订阅微软 Bing 在线翻译链路。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkMicrosoft: () => ipcRenderer.invoke('microsoft:check'),
  /**
   * 保存 AI 公共配置及可选新 API Key。
   * @param patch AI 配置补丁。
   * @returns 保存成功后的脱敏公开设置。
   * @author zhenghq
   */
  setAiConfig: (patch: AiConfigPatch): Promise<Settings> => ipcRenderer.invoke('ai:configure', patch),
  /**
   * 显式清除已保存的 AI API Key。
   * @returns 清除后的脱敏公开设置。
   * @author zhenghq
   */
  clearAiApiKey: (): Promise<Settings> => ipcRenderer.invoke('ai:clear-key'),
  /**
   * 根据当前 AI 配置加载模型列表。
   * @returns 结构化脱敏模型列表结果。
   * @author zhenghq
   */
  listAiModels: (): Promise<AiModelListResult> => ipcRenderer.invoke('ai:list-models'),
  /**
   * 检测 AI 配置能否完成一次最小翻译请求。
   * @returns 结构化脱敏检测状态。
   * @author zhenghq
   */
  checkAi: (): Promise<AiCheckStatus> => ipcRenderer.invoke('ai:check'),
  /**
   * 生成 DeepLX Docker 命令。
   * @param port 本机映射端口。
   * @returns Docker 命令。
   * @author zhenghq
   */
  getDockerCommand: (port: number): Promise<string> =>
    ipcRenderer.invoke('deeplx:docker-command', port),
  /**
   * 打开 DeepLX 部署文档。
   * @returns 无返回值。
   * @author zhenghq
   */
  openDeployDoc: () => ipcRenderer.send('deeplx:open-doc'),
} satisfies Partial<Api>
