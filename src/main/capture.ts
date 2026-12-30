export {
  SELECTION_INSPECTION_TIMEOUT_MS,
  NATIVE_SELECTION_RETRY_COUNT,
  CHROMIUM_AX_ENHANCE_RETRY_COUNT,
  CHROMIUM_AX_ENHANCE_RETRY_DELAY_MS,
  CHROMIUM_LATE_SETTLE_TIMEOUT_MS,
  CHROMIUM_LATE_SETTLE_POLL_INTERVAL_MS,
  warmChromiumAccessibility,
  PermissionError,
  inspectSelectedTextPresence,
  readSelectionByNative,
  checkAccessibilityPermission
} from './contexts/capture/infrastructure/nativeSelectionReader'
export {
  setPendingCopyModifierRelease,
  setPendingMacOSCommandWasDown,
  simulateCopy,
  captureFocusedInput,
  replaceFocusedInput
} from './contexts/capture/application/clipboardCopy'
export {
  captureSelectionByNativeOnly,
  captureSelectionAfterButtonClick,
  captureSelection,
  hasScreenRecordingPermission
} from './contexts/capture/application/captureSelection'
