/**
 * 文档文件选择相关共享类型。
 * @author zhenghq
 */

import type { DocumentCapabilities, DocumentFormat } from './documentTypes.ts'

/** 文档文件选择成功结果，只向 Renderer 暴露校验后的元数据。 */
export interface DocumentFileSelectionSuccess {
  /** 选择成功。 */
  status: 'selected'
  /** 用户选择的本地文件绝对路径。 */
  path: string
  /** 文件名，用于界面展示。 */
  fileName: string
  /** 文件字节数。 */
  size: number
  /** 已校验的文档格式。 */
  format: DocumentFormat
  /** 完整文件内容的 SHA-256 指纹，用于安全恢复旧译文。 */
  sha256: string
  /** 当前格式可用的解析、OCR 与导出能力。 */
  capabilities: DocumentCapabilities
}

/** 用户取消文件选择。 */
export interface DocumentFileSelectionCancelled {
  /** 用户主动取消。 */
  status: 'cancelled'
}

/** 文件在选择阶段被拒绝的稳定分类。 */
export type DocumentFileSelectionRejectionCode =
  | 'unsupported-format'
  | 'invalid-header'
  | 'empty-file'
  | 'too-large'
  | 'unreadable'

/** 文件在选择阶段被拒绝；不得携带路径、文件对象或任务字段。 */
export interface DocumentFileSelectionRejected {
  /** 文件未通过校验。 */
  status: 'rejected'
  /** 可本地化的稳定错误分类。 */
  code: DocumentFileSelectionRejectionCode
  /** 扩展名可识别时返回的格式。 */
  format?: DocumentFormat
}

/** 文档文件选择结果。 */
export type DocumentFileSelectionResult =
  | DocumentFileSelectionSuccess
  | DocumentFileSelectionCancelled
  | DocumentFileSelectionRejected
