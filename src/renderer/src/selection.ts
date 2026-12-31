/**
 * 截图选区页面入口：初始化运行时、绑定 DOM 事件并注册主进程 IPC 与语言切换。
 * @author zhenghq
 */
import { localeRuntime } from './contexts/selection/infrastructure/selectionRuntime'
import { bindSelectionDomEvents } from './contexts/selection/presentation/selectionDomEvents'
import { updateAnnotationUi } from './contexts/selection/application/annotationEditor'
import { renderOcrPanel } from './contexts/selection/application/ocrPanel'
import { handleOcrActionResult, handleOcrRecognizeResult, localizedOcrPanelStatus } from './contexts/selection/application/screenshotActions'
import { enterOcrSelectionMode } from './contexts/selection/application/selectionInteraction'
import { applyOcrSnapshot, handleOcrSelectionFailed, renderWindowSpotlight } from './contexts/selection/application/selectionSession'
import { selectionState } from './contexts/selection/application/selectionState'
import { renderOcrTip } from './contexts/selection/application/selectionStatus'
import { ocrPanelText } from './contexts/selection/infrastructure/selectionDom'
import { populateTripleSpaceLanguages } from './contexts/selection/presentation/selectionTripleSpacePicker'

bindSelectionDomEvents()

window.api.onOcrSelectionBegin(enterOcrSelectionMode)

window.api.onOcrSelectionSnapshot(applyOcrSnapshot)

window.api.onOcrSelectionFailed(handleOcrSelectionFailed)

window.api.onOcrRecognizeResult(handleOcrRecognizeResult)

window.api.onOcrActionResult(handleOcrActionResult)

localeRuntime.onLocaleChanged(() => {
  populateTripleSpaceLanguages()
  renderOcrTip()
  renderWindowSpotlight()
  updateAnnotationUi()
  if (selectionState.ocrPanelState === 'pending') {
    renderOcrPanel('pending', '', localizedOcrPanelStatus())
  } else if (selectionState.ocrPanelState === 'ready') {
    renderOcrPanel('ready', ocrPanelText.value, localizedOcrPanelStatus())
  }
})
