/** 三击空格识别状态。 */
export interface TripleSpaceState {
  count: number
  lastAt: number
}

/**
 * 累计短时间内连续的空格按下次数；其他按键和超时会重置序列。
 * @param state 当前识别状态。
 * @param keycode 本次按键码。
 * @param spaceKeycode 空格键码。
 * @param at 当前时间戳（毫秒）。
 * @returns 更新后的状态及是否触发三击。
 * @author zhenghq
 */
export function observeTripleSpace(
  state: TripleSpaceState,
  keycode: number,
  spaceKeycode: number,
  at: number
): { state: TripleSpaceState; triggered: boolean } {
  const count = keycode === spaceKeycode && at - state.lastAt <= 700 ? state.count + 1 : keycode === spaceKeycode ? 1 : 0
  return { state: { count: count === 3 ? 0 : count, lastAt: keycode === spaceKeycode ? at : 0 }, triggered: count === 3 }
}
