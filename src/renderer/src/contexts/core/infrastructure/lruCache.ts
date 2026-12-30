/**
 * 基于最近使用顺序淘汰的通用 LRU 缓存组件。
 * @author zhenghq
 */
export class LruCache<K, V> {
  private readonly entries = new Map<K, { value: V; lastUsedAt: number }>()
  private clock = 0
  private readonly capacity: number

  /**
   * 创建固定容量的 LRU 缓存。
   * @param capacity 最大条目数，至少为 1。
   * @author zhenghq
   */
  constructor(capacity: number) {
    this.capacity = Math.max(1, capacity)
  }

  /**
   * 返回当前缓存条目数。
   * @returns 当前条目数。
   * @author zhenghq
   */
  get size(): number {
    return this.entries.size
  }

  /**
   * 判断缓存键是否存在，不改变最近使用顺序。
   * @param key 缓存键。
   * @returns 是否存在。
   * @author zhenghq
   */
  has(key: K): boolean {
    return this.entries.has(key)
  }

  /**
   * 读取缓存值但不刷新最近使用顺序。
   * @param key 缓存键。
   * @returns 缓存值，未命中返回 undefined。
   * @author zhenghq
   */
  peek(key: K): V | undefined {
    return this.entries.get(key)?.value
  }

  /**
   * 刷新指定键的最近使用顺序。
   * @param key 缓存键。
   * @returns 无返回值。
   * @author zhenghq
   */
  touch(key: K): void {
    const entry = this.entries.get(key)
    if (entry) entry.lastUsedAt = ++this.clock
  }

  /**
   * 读取缓存值并刷新最近使用顺序。
   * @param key 缓存键。
   * @returns 缓存值，未命中返回 undefined。
   * @author zhenghq
   */
  get(key: K): V | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    entry.lastUsedAt = ++this.clock
    return entry.value
  }

  /**
   * 写入缓存值并刷新最近使用顺序，不做容量淘汰。
   * @param key 缓存键。
   * @param value 缓存值。
   * @returns 无返回值。
   * @author zhenghq
   */
  set(key: K, value: V): void {
    this.entries.set(key, { value, lastUsedAt: ++this.clock })
  }

  /**
   * 删除指定缓存条目。
   * @param key 缓存键。
   * @returns 被删除的缓存值，未命中返回 undefined。
   * @author zhenghq
   */
  delete(key: K): V | undefined {
    const entry = this.entries.get(key)
    if (!entry) return undefined
    this.entries.delete(key)
    return entry.value
  }

  /**
   * 返回当前缓存的全部键。
   * @returns 缓存键迭代器。
   * @author zhenghq
   */
  keys(): IterableIterator<K> {
    return this.entries.keys()
  }

  /**
   * 按最久未使用顺序移除超出容量的条目。
   * @returns 被淘汰的键值对列表，按淘汰顺序排列。
   * @author zhenghq
   */
  evictBeyondCapacity(): Array<[K, V]> {
    const evicted: Array<[K, V]> = []
    while (this.entries.size > this.capacity) {
      let oldestKey: K | undefined
      let oldestAt = Number.POSITIVE_INFINITY
      for (const [key, entry] of this.entries) {
        if (entry.lastUsedAt < oldestAt) {
          oldestAt = entry.lastUsedAt
          oldestKey = key
        }
      }
      if (oldestKey === undefined) break
      const entry = this.entries.get(oldestKey)
      this.entries.delete(oldestKey)
      if (entry) evicted.push([oldestKey, entry.value])
    }
    return evicted
  }
}
