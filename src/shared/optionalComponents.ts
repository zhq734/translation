export type ComponentId = 'paddle-models' | 'pdf-font' | 'pdf-runtime' | 'tesseract-runtime' | 'paddle-runtime'
export interface ComponentFile { path: string; size: number; sha256: string; url: string }
export interface OptionalComponent { id: ComponentId; version: string; license: string; files: ComponentFile[] }
export interface ComponentCatalog { schemaVersion: 1; components: OptionalComponent[] }
export interface ComponentProgress {
  id: ComponentId
  state: 'downloading' | 'ready' | 'failed'
  transferred: number
  total: number
  message?: string
}
export interface ComponentStatus extends Omit<ComponentProgress, 'state'> {
  state: ComponentProgress['state'] | 'missing' | 'unavailable'
  version: string
  license: string
}

/** 随应用审核发布的平台原生代码清单；不接受官网下发的新代码定义。 */
export interface PaddleRuntimeCatalog {
  schemaVersion: 1
  runtimes: Array<OptionalComponent & {
    id: 'paddle-runtime'
    platform: string
    arch: string
    minNapi: number
    releaseReady: boolean
    /** 仅表示候选已公开可下载，不授予正式版加载权限。@author zhenghq */
    published?: boolean
  }>
}
