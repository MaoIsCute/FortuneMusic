import { fileURLToPath, URL } from 'node:url'

import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import vueDevTools from 'vite-plugin-vue-devtools'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    vue(),
    vueDevTools(),
    // Element Plus 元件依實際用到的才打包（原本 app.use(ElementPlus) 整包載入）；
    // 樣式仍由 main.js 引入整份 CSS，所以 importStyle 關掉，避免重複
    Components({
      resolvers: [ElementPlusResolver({ importStyle: false })],
      dts: false,
    }),
  ],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url))
    },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:8080',
      '/auth/google': 'http://localhost:8080',
      // refresh token 的 httpOnly cookie 要同網域才收得到，這三支走 proxy（正式環境是 vercel.json rewrite）
      '/auth/token': 'http://localhost:8080',
      '/auth/refresh': 'http://localhost:8080',
      '/auth/logout': 'http://localhost:8080',
    },
  },
  define: mode === 'production' ? {
    'import.meta.env.VITE_API_URL': JSON.stringify(
      process.env.VITE_API_URL || 'https://fortunemusictracker.onrender.com'
    ),
  } : {},
}))
