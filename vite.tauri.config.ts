import { defineConfig } from 'vite'
import { resolve } from 'node:path'
import { RENDERER_PAGES, renderTauriHtml } from './src/tauri/renderer'

export default defineConfig({
  root: resolve('src/renderer'),
  base: './',
  publicDir: resolve('src/renderer/public'),
  resolve: { alias: [{ find: /^electron$/u, replacement: resolve('src/tauri/electron.ts') }] },
  plugins: [{
    name: 'tauri-preload-bootstrap',
    transformIndexHtml: { order: 'pre', handler: renderTauriHtml },
    /** 提供不改原 renderer 的 bootstrap 模块地址；参数为开发服务器，无返回值。@author zhenghq */
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url?.startsWith('/src/tauri/')) request.url = `/@fs/${resolve('.')}${request.url}`
        next()
      })
    },
    /** 将根相对 bootstrap 解析到独立适配层；参数为模块路径，返回实际路径。@author zhenghq */
    resolveId(id) {
      if (id === '/src/tauri/bootstrap.ts') return resolve('src/tauri/bootstrap.ts')
    }
  }],
  server: { port: 1420, strictPort: true, host: '127.0.0.1' },
  build: {
    outDir: resolve('out/tauri'),
    emptyOutDir: true,
    rollupOptions: {
      input: Object.fromEntries(RENDERER_PAGES.map(page => [page, resolve(`src/renderer/${page}.html`)]))
    }
  }
})
