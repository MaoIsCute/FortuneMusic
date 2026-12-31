import { defineStore } from 'pinia'

// access token 只放記憶體，refresh token 是後端設的 httpOnly cookie，兩者都不放 localStorage
// （XSS 偷不到）。重新整理頁面後由 api/index.js 的 restoreSession() 用 cookie 換回 access token。
export const useAuthStore = defineStore('auth', {
  state: () => ({
    user: null,
    token: null,
  }),
  getters: {
    isLoggedIn: (state) => !!state.token,
  },
  actions: {
    setToken(token) {
      this.token = token
    },
    setUser(user) {
      this.user = user
    },
    clear() {
      this.token = null
      this.user = null
    },
  },
})
