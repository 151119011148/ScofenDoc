import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// base 由环境变量控制：
//   本地开发/预览：不设置 → '/'
//   生产部署（挂在 /scofendoc/ 前缀下）：VITE_BASE=/scofendoc/ npm run build
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [vue(), {
    name: 'whiteboard-public-assets',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.startsWith('/drawio/')) response.setHeader('Access-Control-Allow-Origin', '*')
        next()
      })
    },
  }],
  server: {
    port: 5173,
    host: true, // 允许同网段/服务器访问
    proxy: {
      // 本地开发时把 /api 转到 Java 后端，避免跨域；生产由 Nginx 反代，不走这里
      '/api': { target: process.env.VITE_BACKEND_URL || 'http://localhost:8080', changeOrigin: true },
    },
  },
})
