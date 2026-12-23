/** Electron 工作集软预算（MiB），不限制 Chromium 的虚拟地址预留。 */
export const ELECTRON_MEMORY_BUDGET_MIB = 600
const SAMPLE_INTERVAL_MS = 5000

type ProcessMemory = { pid: number; type: string; memory: { workingSetSize: number } }

/**
 * 对连续超预算采样去抖；尝试回收空闲资源，回收后仍超额才记录一次告警。
 * @param limitMiB Electron 各进程工作集之和的软预算。
 * @returns 接收 Electron 进程指标的采样器。
 * @author zhenghq
 */
export function createElectronMemoryBudget(limitMiB = ELECTRON_MEMORY_BUDGET_MIB) {
  let overBudgetSamples = 0
  return {
    /**
     * 计算本轮工作集；RSS 求和可能重复计算进程之间的共享内存。
     * @param metrics Electron 各进程指标，workingSetSize 单位为 KiB。
     * @returns 当前 MiB 数、是否回收空闲资源、是否记录告警。
     * @author zhenghq
     */
    sample(metrics: readonly { memory: { workingSetSize: number } }[]) {
      const mib = metrics.reduce((sum, process) => sum + process.memory.workingSetSize, 0) / 1024
      if (mib > limitMiB) overBudgetSamples += 1
      else overBudgetSamples = 0
      return {
        mib,
        // 工作尚未结束时允许下一轮重试，不打断可见窗口与正在保存的截图。
        reclaim: overBudgetSamples > 0 && overBudgetSamples % 2 === 0,
        warn: overBudgetSamples === 6
      }
    }
  }
}

/**
 * 轮询 Electron 进程工作集并释放已确认闲置的资源，持续超额时输出进程明细。
 * @param getMetrics 进程工作集采样入口。
 * @param reclaimIdle 回收空闲资源的回调，不得中断活跃任务。
 * @returns 停止采样的函数。
 * @author zhenghq
 */
export function monitorElectronMemory(getMetrics: () => ProcessMemory[], reclaimIdle: () => void): () => void {
  const budget = createElectronMemoryBudget()
  const timer = setInterval(() => {
    const metrics = getMetrics()
    const usage = budget.sample(metrics)
    if (usage.reclaim) reclaimIdle()
    if (usage.warn) {
      console.warn(`[memory] Electron 工作集持续高于 ${ELECTRON_MEMORY_BUDGET_MIB} MiB：${Math.round(usage.mib)} MiB`,
        metrics.map(({ pid, type, memory }) => ({ pid, type, mib: Math.round(memory.workingSetSize / 1024) })))
    }
  }, SAMPLE_INTERVAL_MS)
  timer.unref()
  return () => clearInterval(timer)
}
