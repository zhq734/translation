/**
 * OCR 提示与图片动作可用性状态。
 * @author zhenghq
 */
import { ocrCopyImageButton, ocrPinImageButton, ocrRecognizeButton, ocrReselectButton, ocrSaveImageButton, ocrTip, ocrTranslateButton } from '../infrastructure/selectionDom'
import { t } from '../infrastructure/selectionRuntime'
import { selectionState } from './selectionState'

/**
 * 按当前快照状态渲染覆盖层顶部提示文案。
 * 采集中告知用户画面正在获取，就绪后切回框选操作说明。
 * @returns 无返回值。
 * @author zhenghq
 */
export function renderOcrTip(message?: string): void {
  if (selectionState.quickOcrAutoTranslate) {
    ocrTip.hidden = true
    return
  }
  ocrTip.hidden = false
  const pendingMessage = selectionState.screenshotActionPending && t({
    'copy-image': 'selection.copyingImage',
    'save-image': 'selection.preparingSave',
    'pin-image': 'selection.pinImageCreating'
  }[selectionState.screenshotActionPending])
  ocrTip.textContent = message ?? pendingMessage ?? (selectionState.ocrSnapshotState === 'ready'
    ? t(!selectionState.currentRect && selectionState.windowSelectionState?.candidates.length ? 'selection.windowSpotlightTip' : 'selection.tip')
    : t('selection.tipLoading'))
}

/**
 * 按当前快照状态同步依赖图像的动作可用性。
 * 采集中（loading）或加载失败（error）时禁用识别、翻译、复制、保存与贴图，
 * 避免用户对着尚未就绪的画面执行会读取像素的操作。
 * @returns 无返回值。
 * @author zhenghq
 */
export function updateOcrImageActionAvailability(): void {
  const blocked = selectionState.ocrSnapshotState !== 'ready'
  ocrRecognizeButton.disabled = blocked || selectionState.screenshotRecognizePending
  ocrTranslateButton.disabled = blocked
  const exportPending = selectionState.screenshotActionPending !== null || selectionState.pendingScreenshotRequestId !== null
  ocrCopyImageButton.disabled = blocked || exportPending
  ocrSaveImageButton.disabled = blocked || exportPending
  ocrPinImageButton.disabled = blocked || exportPending
  ocrReselectButton.disabled = exportPending
}
