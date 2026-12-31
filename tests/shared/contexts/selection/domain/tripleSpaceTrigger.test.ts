import assert from 'node:assert/strict'
import test from 'node:test'
import { observeTripleSpace } from '../../../../../src/shared/contexts/selection/domain/tripleSpaceTrigger.ts'

test('三次连续空格触发，其他按键和间隔过长重置计数', () => {
  let state = { count: 0, lastAt: 0 }
  for (const at of [10, 100]) {
    const result = observeTripleSpace(state, 57, 57, at)
    state = result.state
    assert.equal(result.triggered, false)
  }
  const third = observeTripleSpace(state, 57, 57, 180)
  assert.equal(third.triggered, true)
  assert.equal(observeTripleSpace(third.state, 57, 57, 220).triggered, true)
  assert.equal(observeTripleSpace(third.state, 57, 57, 220).state.count, 3)
  assert.equal(observeTripleSpace(state, 1, 57, 120).state.count, 0)
  assert.equal(observeTripleSpace(state, 57, 57, 900).state.count, 1)
})
