import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** 在发布安装包前流式核验全部官方不可变资源；参数为受控 fetch，返回无值，失败中止发布。@author zhenghq */
export async function verifyPublishedComponents(fetchResource = fetch, runtimeCatalog = JSON.parse(readFileSync(new URL('../src/shared/paddle-runtimes.json', import.meta.url), 'utf8'))) {
  const catalog = JSON.parse(readFileSync(new URL('../src/shared/optional-components.json', import.meta.url), 'utf8'))
  // 已公开开发候选同样必须回验整套文件，不代表已批准生产加载。@author zhenghq
  const approved = runtimeCatalog.runtimes.filter(entry => entry.releaseReady || entry.published)
  for (const component of [...catalog.components, ...approved]) for (const file of component.files) {
    const response = await fetchResource(file.url, { signal: AbortSignal.timeout(120_000) })
    if (!response.ok || !response.body) throw new Error(`组件尚未发布：${file.url} (${response.status})`)
    const hash = createHash('sha256')
    let count = 0
    const reader = response.body.getReader()
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        count += value.byteLength
        if (count > file.size) throw new Error(`资源超过清单大小：${file.path}`)
        hash.update(value)
      }
      if (count !== file.size || hash.digest('hex') !== file.sha256) throw new Error(`已发布资源不匹配：${file.path}`)
    } finally { await reader.cancel().catch(() => {}) }
    console.log(`已验证 ${component.id}/${file.path} (${count} bytes)`)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await verifyPublishedComponents()
