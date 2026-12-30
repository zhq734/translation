import assert from 'node:assert/strict'
import test from 'node:test'
import { LruCache } from '../../../../../../src/renderer/src/contexts/core/infrastructure/lruCache.ts'

test('通用LRU缓存超限时按最久未使用顺序淘汰并返回被淘汰条目', () => {
  const cache = new LruCache<string, number>(2)
  cache.set('a', 1)
  cache.set('b', 2)
  assert.equal(cache.get('a'), 1)
  cache.set('c', 3)
  assert.deepEqual(cache.evictBeyondCapacity(), [['b', 2]])
  assert.equal(cache.has('b'), false)
  assert.deepEqual([...cache.keys()], ['a', 'c'])
})

test('通用LRU缓存支持不刷新顺序的读取、手动刷新和删除返回旧值', () => {
  const cache = new LruCache<string, number>(2)
  cache.set('a', 1)
  cache.set('b', 2)
  assert.equal(cache.peek('a'), 1)
  cache.set('c', 3)
  assert.deepEqual(cache.evictBeyondCapacity(), [['a', 1]])
  cache.touch('b')
  assert.equal(cache.delete('b'), 2)
  assert.equal(cache.delete('b'), undefined)
})
