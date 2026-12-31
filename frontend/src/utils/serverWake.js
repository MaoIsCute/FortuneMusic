import { ref } from 'vue'

// 後端在 Render 免費方案，閒置一段時間會休眠，第一次連線要 30～60 秒才會回應。
// 任何一個後端請求超過 SLOW_MS 還沒回來，就讓 App.vue 顯示「伺服器喚醒中」提示，
// 全部請求都結束後自動收起來。
const SLOW_MS = 4000

export const serverSlow = ref(false)
let pending = 0
let timer = null

function begin() {
  pending++
  if (pending === 1) {
    clearTimeout(timer)
    timer = setTimeout(() => { if (pending > 0) serverSlow.value = true }, SLOW_MS)
  }
}

function end() {
  pending = Math.max(0, pending - 1)
  if (pending === 0) {
    clearTimeout(timer)
    serverSlow.value = false
  }
}

// 掛到 axios instance 上（request 開始計數，成功或失敗都結束計數）
export function trackSlowRequests(instance) {
  instance.interceptors.request.use((config) => { begin(); config._tracked = true; return config })
  instance.interceptors.response.use(
    (res) => { if (res.config?._tracked) { res.config._tracked = false; end() } return res },
    (err) => { if (err.config?._tracked) { err.config._tracked = false; end() } return Promise.reject(err) },
  )
}
