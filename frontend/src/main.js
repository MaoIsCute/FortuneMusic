import { createApp } from 'vue'
import { createPinia } from 'pinia'
// Element Plus 元件由 vite.config.js 的 unplugin-vue-components 依實際用到的自動引入，
// 這裡只載入整份樣式（含 ElMessage／ElMessageBox／v-loading 會用到的樣式）
import 'element-plus/dist/index.css'
import 'element-plus/theme-chalk/dark/css-vars.css'
import App from './App.vue'
import router from './router/index'

const app = createApp(App)
const pinia = createPinia()

app.use(pinia)
app.use(router)
app.mount('#app')
