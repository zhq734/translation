export const RENDERER_PAGES = ['index', 'selection', 'ocr-result', 'settings', 'web-reader', 'document', 'toast', 'pin', 'subtitle'] as const

/** 保留原页面结构并门控原脚本；参数为源 HTML，返回仅转换脚本的 HTML。@author zhenghq */
export function renderTauriHtml(html: string): string {
  const scripts: string[] = []
  const body = html.replace(/(<meta\b[^>]*http-equiv="Content-Security-Policy"[^>]*content=")([^"]*)(")/gu,
    (_meta, prefix: string, policy: string, suffix: string) => {
      if (/\bconnect-src\b/u.test(policy)) throw new Error('Tauri 页面 CSP 已定义 connect-src，必须显式审查后合并')
      return `${prefix}${policy}; connect-src 'self' ipc: http://ipc.localhost ws://localhost:1420${suffix}`
    }
  ).replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gu, (_script, attributes: string, contents: string) => {
    const source = attributes.match(/\bsrc=["']([^"']+)["']/u)?.[1]
    if (!source || contents.trim()) throw new Error('Tauri 页面仅支持原有外部脚本，拒绝忽略脚本内容')
    if (/\btype=["']module["']/u.test(attributes)) {
      scripts.push(`await import(${JSON.stringify(source)})`)
    } else {
      scripts.push(`await new Promise((resolve, reject) => {
        const script = document.createElement('script')
        script.src = ${JSON.stringify(source)}
        script.onload = resolve
        script.onerror = () => reject(new Error('页面脚本加载失败：' + script.src))
        document.head.append(script)
      })`)
    }
    return ''
  })
  const bootstrap = '<script type="module" src="/src/tauri/bootstrap.ts"></script>'
  const startup = `<script type="module">
    import { bootstrapReady, reportBridgeError } from '/src/tauri/bootstrap.ts'
    bootstrapReady.then(async () => {
      ${scripts.join('\n')}
    }).catch(reportBridgeError)
  </script>`
  if (!/<head>/u.test(body) || !/<\/body>/u.test(body)) throw new Error('Tauri 页面缺少 head 或 body')
  return body.replace('<head>', `<head>${bootstrap}`).replace('</body>', `${startup}</body>`)
}
