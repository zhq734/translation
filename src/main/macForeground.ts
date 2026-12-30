/**
 * macOS 前台应用交还入口，对外保持原有导出兼容。
 * @author zhenghq
 */
export {
  isMacAppActiveByEvents,
  isOwnWindowHoldingKeyWindow,
  parseFrontmostAppSnapshot,
  readFrontmostAppSnapshot,
  isProcessAlive,
  activateFrontmostApp
} from './contexts/platform/infrastructure/macForegroundSystem'
export type {
  FrontmostAppSnapshot
} from './contexts/platform/infrastructure/macForegroundSystem'
export {
  handBackKeyWindowToFrontmostApp,
  rememberFrontmostApp,
  rememberFrontmostAppIfInactiveAsync,
  rememberFrontmostWindowAtPoint,
  forgetFrontmostApp,
  handBackFrontmostThen,
  handBackFrontmostApp
} from './contexts/platform/infrastructure/macForegroundLifecycle'
