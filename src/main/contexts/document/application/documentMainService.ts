/**
 * 文档翻译主进程任务服务。
 * @author zhenghq
 */
import { getOptionalComponents, prepareOptionalComponent, registerOptionalComponentIpc } from '../../core/application/optionalComponentService'
import {
  app,
  Tray,
  Menu,
  nativeImage,
  net,
  globalShortcut,
  ipcMain,
  clipboard,
  shell,
  BrowserWindow,
  desktopCapturer,
  safeStorage,
  screen,
  dialog,
  utilityProcess,
  type NativeImage,
  type SourcesOptions,
  type BrowserView
} from 'electron'
import { createHash } from 'node:crypto'
import { copyFile, open as openFile, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join } from 'node:path'
import { openDocumentExportFolder } from '../infrastructure/documentExportFolder'
import type { DocumentWorkerProcess } from './worker/documentWorkerClient'
import type { DocumentWorkspaceTaskServiceLike } from './documentWorkspaceTaskServiceLike'
import { createDocumentWorkerSourceAccess } from './worker/documentWorkerSourceAccess'
import { loadSettings, saveSettings, getSettings } from '../../settings/application/settings'
import { recordTranslationUsage, recordUsage, recordWebPageUsage } from '../../core/application/usageReporter'
import {
  checkDingTalk as checkDingTalkTranslation,
  checkBilibiliIndex as checkBilibiliIndexTranslation,
  checkMicrosoft as checkMicrosoftTranslation,
  configureTranslationFetch,
  resetDingTalkTranslationRuntime,
  resetBilibiliIndexTranslationRuntime,
  resetMicrosoftTranslationRuntime,
  resetAiTranslationRuntime,
  resetDeepLxTranslationRuntime,
  legacyTranslationSettings,
  translate,
  translateStream
} from '../../../translate'
import type {
  BilibiliIndexCheckStatus,
  DingTalkCheckStatus,
  DingTalkConfigPatch,
  MicrosoftCheckStatus,
  AiConfigPatch,
  AiCheckStatus,
  AiModelListResult,
  DeepLxConfigPatch,
  Settings,
  DeepLxStatus,
  MacOSQuarantineResult,
  OcrEnginePreference,
  UpdateStatus,
  ManualTranslateRequest,
  TranslationOrigin,
  TranslationProviderId,
  TranslatePayload,
  TranslateDeltaPayload,
  DocumentFileSelectionResult,
  DeepgramConfigPatch,
  DashScopeConfigPatch,
  OpenAIRealtimeConfigPatch,
  GeminiLiveConfigPatch,
  WhisperConfigPatch
} from '../../../../shared/types'
import { createDocumentRuntimeController, type DocumentMainRuntime } from './documentRuntime'
import {
  DOCUMENT_MAX_FILE_BYTES,
  DOCUMENT_ZIP_TAIL_BYTES,
  getDocumentZipCentralDirectoryRange,
  validateDocumentFile
} from '../../../../shared/contexts/document/domain/documentFormat'
import {
  DOCUMENT_WORKSPACE_CHANNELS,
  normalizeDocumentExportCancelRequest,
  normalizeDocumentApprovedExportRequest,
  normalizeDocumentExportRequest,
  normalizeDocumentOpenExportFolderRequest,
  normalizeDocumentRunRequest,
  normalizeDocumentTargetId,
  normalizeDocumentTaskIdentityRequest,
  type DocumentApprovedAssetRequest,
  type DocumentApprovedSourceRequest,
  type DocumentExportRequest,
  type DocumentRunRequest
} from '../../../../shared/contexts/document/domain/documentWorkspace'
import { DOCUMENT_PARSER_VERSION } from '../../../../shared/contexts/document/domain/documentParserVersion'
import { DOCUMENT_HEAD_BYTES } from '../../core/application/mainConstants'
import { getAiConfiguration, getDingTalkConfiguration } from '../../core/application/mainRuntimeAccessors'
import { approvedDocumentPaths, documentRuntime, documentWorkspaceTaskServices, t } from '../../core/application/mainRuntimeState'
import { resolveOcrEnginePreference } from '../../ocr/application/ocrWebImage'



/**
 * 按需加载文档运行时，保持原有调用点语义不变。
 * @returns 已加载的文档运行时。
 * @author zhenghq
 */
export async function loadDocumentRuntime(): Promise<DocumentMainRuntime> {
  return documentRuntime.load()
}


/**
 * 获取主进程共享的文档翻译缓存存储。
 * @param runtime 已加载的文档运行时。
 * @returns 文档翻译缓存存储。
 * @author zhenghq
 */
export function getDocumentTranslationCacheStore(
  runtime: DocumentMainRuntime
): ReturnType<typeof documentRuntime.getTranslationCacheStore> {
  return documentRuntime.getTranslationCacheStore(runtime)
}


/**
 * 获取主进程共享的文档任务历史存储。
 * @param runtime 已加载的文档运行时。
 * @returns 文档任务历史存储。
 * @author zhenghq
 */
export function getDocumentTaskHistoryStore(
  runtime: DocumentMainRuntime
): ReturnType<typeof documentRuntime.getTaskHistoryStore> {
  return documentRuntime.getTaskHistoryStore(runtime)
}


/**
 * 释放当前文档窗口批准的文件路径和任务服务。
 * @returns 无返回值。
 * @author zhenghq
 */
export function resetDocumentWorkspaceSession(): void {
  for (const service of documentWorkspaceTaskServices.values()) service.dispose()
  documentWorkspaceTaskServices.clear()
  approvedDocumentPaths.clear()
}


/**
 * 从任务服务集合中移除并释放指定任务。
 * @param jobId 任务标识。
 * @returns 是否找到并释放了任务服务。
 * @author zhenghq
 */
export function releaseDocumentWorkspaceTask(jobId: string): boolean {
  const service = documentWorkspaceTaskServices.get(jobId)
  if (!service) return false
  documentWorkspaceTaskServices.delete(jobId)
  service.dispose()
  return true
}


/**
 * 创建当前文档窗口使用的任务服务，复用主进程翻译、OCR 与 PDF 导出能力。
 * @returns 已创建的任务服务。
 * @author zhenghq
 */
export async function createDocumentWorkspaceTaskService(): Promise<DocumentWorkspaceTaskServiceLike> {
  const runtime = await loadDocumentRuntime()
  const settings = getSettings()
  const cacheStore = getDocumentTranslationCacheStore(runtime)
  const historyStore = getDocumentTaskHistoryStore(runtime)
  const { DocumentWorkerSession } = await import('../../../documentWorkerSession')
  const sourceAccess = createDocumentWorkerSourceAccess({
    isApprovedPath: (path) => approvedDocumentPaths.has(path),
    readFile
  })

  return new DocumentWorkerSession({
    prepareComponent: prepareOptionalComponent,
    isApprovedPath: (path) => approvedDocumentPaths.has(path),
    createProcess: (path) => {
      // utility process 在 spawn 前不能接收消息，先缓冲启动配置再按序发送。
      const child = utilityProcess.fork(path, [], {
        serviceName: 'document-worker'
      })
      let spawned = false
      const pendingMessages: unknown[] = []
      child.on('spawn', () => {
        spawned = true
        const queued = pendingMessages.splice(0)
        for (const message of queued) child.postMessage(message)
      })
      return {
        postMessage(message: unknown): void {
          if (!spawned) {
            pendingMessages.push(message)
            return
          }
          child.postMessage(message)
        },
        on(event: 'message' | 'exit', listener: (payload: unknown) => void): void {
          if (event === 'message') child.on('message', listener)
          else child.on('exit', listener as (code: number) => void)
        },
        off(event: 'message' | 'exit', listener: (payload: unknown) => void): void {
          if (event === 'message') child.off('message', listener)
          else child.off('exit', listener as (code: number) => void)
        },
        kill: () => child.kill()
      } as unknown as DocumentWorkerProcess
    },
    startOptions: () => ({
      userDataPath: app.getPath('userData'),
      appPath: app.getAppPath(),
      resourcesPath: process.resourcesPath,
      isPackaged: app.isPackaged,
      ocrLang: settings.ocrLang,
      ocrEnginePreference: resolveOcrEnginePreference(settings),
      ocrScale: settings.ocrScale,
      ocrTesseractEnabled: settings.ocrTesseractEnabled,
      modelFingerprint: createHash('sha256').update(JSON.stringify([
        settings.preferredTranslationProvider,
        settings.aiEnabled,
        settings.aiProtocol,
        settings.aiBaseUrl,
        settings.aiModel
      ])).digest('hex'),
      translationConcurrency: settings.webTranslationConcurrency,
      // 文档 OCR 默认单并发，避免大 PDF 在 ONNX Arena 扩展时触发原生崩溃。
      ocrConcurrency: 1,
      maxFileBytes: settings.documentTranslationMaxFileBytes,
      maxPages: settings.documentTranslationMaxPages,
      maxOcrImages: settings.documentTranslationMaxOcrImages,
      glossary: settings.documentGlossary,
      parserVersion: DOCUMENT_PARSER_VERSION
    }),
    sendProgress: (snapshot) => {
      sourceAccess.rememberSnapshot(snapshot)
      documentWorkspace?.send(DOCUMENT_WORKSPACE_CHANNELS.progress, snapshot)
    },
    sendCompleted: (snapshot) => {
      sourceAccess.rememberSnapshot(snapshot)
      documentWorkspace?.send(DOCUMENT_WORKSPACE_CHANNELS.completed, snapshot)
    },
    onTranslationCompleted: (targetLang) => recordUsage('document', undefined, targetLang),
    sendTranslationUpdate: (update) => {
      documentWorkspace?.send(DOCUMENT_WORKSPACE_CHANNELS.blockTranslated, update)
    },
    sendExportProgress: (progress) => {
      documentWorkspace?.send(DOCUMENT_WORKSPACE_CHANNELS.exportProgress, progress)
    },
    openExportFolder: async (filePath) => {
      const opened = await openDocumentExportFolder(filePath, {
        showItemInFolder: (targetPath) => shell.showItemInFolder(targetPath),
        openPath: (path) => shell.openPath(path)
      })
      if (!opened) throw new Error('open-export-folder-failed')
    },
    translate: async (request, signal, onDelta) => {
      const settingsSnapshot = getSettings()
      const translationSettings = legacyTranslationSettings({
        ...settingsSnapshot,
        sourceLang: request.languagePair.sourceLang,
        targetLang: request.languagePair.targetLang
      })
      const dingTalkCredentials = translationSettings.dingTalkEnabled
        ? getDingTalkConfiguration().getCredentialsSnapshot()
        : null
      const aiApiKey = translationSettings.aiEnabled ? getAiConfiguration().getApiKey() : null
      const output = await translateStream(
        request.text,
        translationSettings,
        dingTalkCredentials,
        aiApiKey,
        {
          onDelta,
          signal,
          context: {
            jobId: request.jobId,
            generation: request.generation,
            glossaryVersion: request.glossaryVersion ?? 'none',
            glossaryContext: request.glossaryContext ?? '',
            ...(request.contextSummary ? { contextSummary: request.contextSummary } : {})
          },
          bypassCache: request.bypassCache === true
        }
      )
      return output.translation
    },
    showSaveDialog: async (suggestedName) => {
      const window = documentWorkspace?.getWindow()
      const result = window
        ? await dialog.showSaveDialog(window, {
          title: t('document.export'),
          defaultPath: suggestedName,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
        : await dialog.showSaveDialog({
          title: t('document.export'),
          defaultPath: suggestedName,
          filters: [{ name: 'PDF', extensions: ['pdf'] }]
        })
      return {
        canceled: result.canceled,
        ...(result.filePath ? { filePath: result.filePath } : {})
      }
    },
    writeFile: async (path, bytes) => {
      await writeFile(path, bytes)
    },
    rename: async (source, target) => {
      await rename(source, target)
    },
    unlink,
    getAssetBytes: async () => null,
    getSourceBytes: (path) => sourceAccess.getSourceBytes(path),
    readTranslationCache: (key) => cacheStore.read(key),
    writeTranslationCache: (key, value) => cacheStore.write(key, value),
    saveHistory: (snapshot) => historyStore.save(snapshot),
    updateHistoryExportStatus: (jobId, generation, status) =>
      historyStore.updateExportStatus(jobId, generation, status)
  })
}


/**
 * 重新校验一个候选本地文档路径，并返回不泄漏未授权信息的稳定结果。
 *
 * 文件选择与拖放批准共用此入口。文件头、尾与 ZIP 目录只读取有限片段，
 * 完整内容则通过流式计算 SHA-256，避免把整份文档载入主进程内存。
 * 路径必须为绝对路径，校验失败时结果不携带路径或文件名。
 * @param path 候选文件绝对路径。
 * @returns 选择、取消或拒绝结果。
 * @author zhenghq
 */
export async function validateApprovedDocumentPath(path: string): Promise<DocumentFileSelectionResult> {
  if (typeof path !== 'string' || !path.trim() || !isAbsolute(path)) {
    return { status: 'rejected', code: 'unreadable' }
  }
  const maxBytes = getSettings().documentTranslationMaxFileBytes
  let handle: Awaited<ReturnType<typeof openFile>> | null = null
  try {
    const fileStat = await stat(path)
    if (!fileStat.isFile()) return { status: 'rejected', code: 'unreadable' }
    if (fileStat.size > maxBytes) {
      return { status: 'rejected', code: 'too-large' }
    }
    handle = await openFile(path, 'r')
    const head = Buffer.alloc(Math.min(fileStat.size, DOCUMENT_HEAD_BYTES))
    if (head.length > 0) await handle.read(head, 0, head.length, 0)
    const tailLength = Math.min(fileStat.size, DOCUMENT_ZIP_TAIL_BYTES)
    const tail = Buffer.alloc(tailLength)
    if (tail.length > 0) await handle.read(tail, 0, tail.length, fileStat.size - tail.length)
    const zipRange = getDocumentZipCentralDirectoryRange(tail, fileStat.size)
    let zipDirectory: Buffer | undefined
    if (zipRange) {
      zipDirectory = Buffer.alloc(zipRange.end - zipRange.start)
      await handle.read(zipDirectory, 0, zipDirectory.length, zipRange.start)
    }
    const validation = validateDocumentFile({
      fileName: basename(path),
      size: fileStat.size,
      head,
      tail,
      ...(zipDirectory ? { zipDirectory } : {}),
      readable: true,
      maxBytes: getSettings().documentTranslationMaxFileBytes
    })
    if (!validation.ok) {
      return {
        status: 'rejected',
        code: validation.code,
        ...(validation.format ? { format: validation.format } : {})
      }
    }
    const sha256 = await new Promise<string>((resolve, reject) => {
      const hash = createHash('sha256')
      const stream = handle!.createReadStream()
      stream.on('data', (chunk) => hash.update(chunk))
      stream.on('error', reject)
      stream.on('end', () => resolve(hash.digest('hex')))
    })
    return {
      status: 'selected',
      path,
      fileName: basename(path),
      size: validation.size,
      format: validation.format,
      sha256,
      capabilities: validation.capabilities
    }
  } catch {
    return { status: 'rejected', code: 'unreadable' }
  } finally {
    await handle?.close().catch(() => undefined)
  }
}
