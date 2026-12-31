import axios from 'axios'
import { ElMessage } from 'element-plus'
import { useAuthStore } from '../stores/auth'
import { useImpersonateStore } from '../stores/impersonate'
import { trackSlowRequests } from '../utils/serverWake'

const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL || 'http://localhost:8080',
})

// /auth/token、/auth/refresh、/auth/logout 走同網域（Vercel rewrite／Vite proxy 轉發到後端），
// 後端設的 httpOnly refresh cookie 才會是第一方 cookie（見 backend/handlers/auth.go）
const authApi = axios.create({ baseURL: '', withCredentials: true })

// 請求太久沒回來時顯示「伺服器喚醒中」（見 utils/serverWake.js）；要比下面的 interceptor 先掛，
// 401 重試時才會先結束舊請求的計數再開始新的
trackSlowRequests(api)
trackSlowRequests(authApi)

// 同時間只發一個 refresh，其他人共用同一個 promise
let refreshPromise = null
function refreshAccessToken() {
  if (!refreshPromise) {
    // 舊版前端把 refresh token 存在 localStorage：第一次送上去讓後端改發 cookie，之後刪掉
    const legacy = localStorage.getItem('refreshToken')
    refreshPromise = authApi.post('/auth/refresh', legacy ? { refresh_token: legacy } : {})
      .then((res) => {
        useAuthStore().setToken(res.data.token)
        return res.data.token
      })
      .finally(() => {
        localStorage.removeItem('refreshToken')
        localStorage.removeItem('token')
        refreshPromise = null
      })
  }
  return refreshPromise
}

// 重新整理頁面後用 cookie 換回 access token（記憶體裡的已經不見了），一個頁面只試一次
let restoreTried = false
export async function restoreSession() {
  const auth = useAuthStore()
  if (auth.isLoggedIn || restoreTried) return auth.isLoggedIn
  restoreTried = true
  try {
    await refreshAccessToken()
    const me = await api.get('/api/me')
    auth.setUser(me.data)
  } catch {}
  return auth.isLoggedIn
}

export async function logout() {
  try { await authApi.post('/auth/logout') } catch {}
  useAuthStore().clear()
}

api.interceptors.request.use((config) => {
  const token = useAuthStore().token
  if (token) config.headers.Authorization = 'Bearer ' + token
  const impersonateStore = useImpersonateStore()
  if (impersonateStore.user) {
    config.headers['X-Impersonate-User'] = String(impersonateStore.user.id)
  }
  return config
})

let networkErrorShown = false
let loggedOutShown = false

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    if (!error.response && !networkErrorShown) {
      networkErrorShown = true
      ElMessage({ type: 'error', message: '無法連線到伺服器，請稍後再試', duration: 4000,
        onClose: () => { networkErrorShown = false } })
    }
    if (error.response?.status === 401 && !error.config._retry) {
      error.config._retry = true
      try {
        const newToken = await refreshAccessToken()
        error.config.headers.Authorization = 'Bearer ' + newToken
        return api(error.config)
      } catch {
        if (!loggedOutShown) {
          loggedOutShown = true
          useAuthStore().clear()
          ElMessage.warning('登入已過期，請重新登入')
          setTimeout(() => { window.location.href = '/' }, 1500)
        }
      }
    }
    return Promise.reject(error)
  }
)

export const exchangeToken = (code) => authApi.post('/auth/token', { code })
export const getStats = () => api.get('/api/stats/overall')
export const getStatsByDate = () => api.get('/api/stats/by-date')
export const getStatsBySession = () => api.get('/api/stats/by-session')
export const getStatsByMember = (params = {}) => api.get('/api/stats/by-member', { params })
export const getDetailStats = (params = {}) => api.get('/api/stats/detail', { params })
export const getOrderSequenceStats = (params = {}) => api.get('/api/stats/order-sequence', { params })
export const getRecords = (params = {}) => api.get('/api/records', { params: { page_size: 100, ...params } })
export const getMe = () => api.get('/api/me')
export const getScrapeToken = () => api.get('/api/scrape-token')
export const regenerateScrapeToken = () => api.post('/api/scrape-token/regenerate')
export const getAdminTitleIssues = () => api.get('/api/admin/title-issues')
export const getAdminKnownTitles = () => api.get('/api/admin/titles')
export const fixSingleTitle = (group, single_number, single_name, org_album_name = '', release_date = '') => api.put('/api/admin/title', { group, single_number, single_name, org_album_name, release_date })
export const bulkSetTitles = (titles) => api.post('/api/admin/titles/bulk', { titles })
export const getAdminVenueIssues = () => api.get('/api/admin/venue-issues')
export const fixVenue = (group, single_number, event_date, venue) => api.put('/api/admin/venue', { group, single_number, event_date, venue })
export const bulkSetVenues = (venues) => api.post('/api/admin/venues/bulk', { venues })
export const getAdminKnownVenues = () => api.get('/api/admin/venues')
export const getAdminPurchaseTitleIssues = () => api.get('/api/admin/purchase-title-issues')
export const fixPurchaseTitle = (single_number, single_name) => api.put('/api/admin/purchase-title', { single_number, single_name })
export const normalizeMemberNames = () => api.post('/api/admin/normalize-member-names')
export const getAdminUsers = () => api.get('/api/admin/users')
export const deleteFortuneAccount = (id) => api.delete(`/api/admin/fortune-accounts/${id}`)
export const getMyFortuneAccounts = () => api.get('/api/fortune-accounts')
export const previewUserRecords     = (id, params = {}) => api.get(`/api/admin/users/${id}/records/preview`, { params })
export const previewUserFullRecords = (id, params = {}) => api.get(`/api/admin/users/${id}/full-records/preview`, { params })
export const previewUserPurchases   = (id, params = {}) => api.get(`/api/admin/users/${id}/purchases/preview`, { params })
export const deleteUserRecords      = (id, params = {}) => api.delete(`/api/admin/users/${id}/records`, { params })
export const deleteUserFullRecords  = (id, params = {}) => api.delete(`/api/admin/users/${id}/full-records`, { params })
export const deleteUserPurchases    = (id, params = {}) => api.delete(`/api/admin/users/${id}/purchases`, { params })
export const previewUserSignEvents  = (id, params = {}) => api.get(`/api/admin/users/${id}/sign-events/preview`, { params })
export const deleteUserSignEvents   = (id, params = {}) => api.delete(`/api/admin/users/${id}/sign-events`, { params })
export const previewUserPrizes      = (id, params = {}) => api.get(`/api/admin/users/${id}/prizes/preview`, { params })
export const deleteUserPrizes       = (id, params = {}) => api.delete(`/api/admin/users/${id}/prizes`, { params })
export const getFullRecords = (params = {}) => api.get('/api/full/records', { params: { page_size: 50, ...params } })
// 全握總覽／依成員／依地區統計預設不含全握專輯（中選率性質不同，見 CLAUDE.md #149）；
// params.album = 'only' 只查專輯、'all' 兩者合計
export const getFullOverallStats = (params = {}) => api.get('/api/full/stats/overall', { params })
export const getFullStatsByMember = (params = {}) => api.get('/api/full/stats/by-member', { params })
export const getFullStatsBySingle = (params = {}) => api.get('/api/full/stats/by-single', { params })
export const getFullDetailStats = (params = {}) => api.get('/api/full/stats/detail', { params })
export const getFullStatsByRegion = (params = {}) => api.get('/api/full/stats/by-region', { params })
export const getFullSpendingTree = () => api.get('/api/full/spending')
export const getOnlineCalcSingles = () => api.get('/api/online-calc/singles')
export const getOnlineCalcSummary = (params = {}) => api.get('/api/online-calc/summary', { params })
export const getPriceTiers = () => api.get('/api/admin/price-tiers')
export const getUnpricedSingles = () => api.get('/api/admin/price-tiers/unpriced')
export const bulkSetPriceTiers = (tiers) => api.post('/api/admin/price-tiers/bulk', { tiers })
export const deletePriceTier = (id) => api.delete(`/api/admin/price-tiers/${id}`)
export const getPurchases = (params = {}) => api.get('/api/purchases', { params: { page_size: 50, ...params } })
export const getPurchaseTree = () => api.get('/api/purchases/tree')
export const getPurchaseOverallStats = () => api.get('/api/purchases/stats/overall')
export const getPurchaseStatsBySingle = () => api.get('/api/purchases/stats/by-single')
export const getPurchaseStatsByMember = () => api.get('/api/purchases/stats/by-member')
export const getAdminScrapeLogs = () => api.get('/api/admin/scrape-logs')
export const getAdminPurchaseAudits = () => api.get('/api/admin/purchase-audits')
export const getAdminSignEvents = (params = {}) => api.get('/api/admin/sign-events', { params })
export const getAdminPrizes = (params = {}) => api.get('/api/admin/prizes', { params })
export const getSignEvents = (params = {}) => api.get('/api/sign-events', { params })
export const getPrizes = (params = {}) => api.get('/api/prizes', { params })
export const updatePrizeResult = (id, wonStatus) => api.put(`/api/prizes/${id}/result`, { won_status: wonStatus })
export const getStatus = () => api.get('/status')
export const updateStatus = (maintenance, message) => api.put('/api/admin/status', { maintenance, message })
export const getGlobalOverallStats = () => api.get('/api/global/stats/overall')
export const getGlobalDetailStats = (params = {}) => api.get('/api/global/stats/detail', { params })
export const getGlobalOrderSequenceStats = (params = {}) => api.get('/api/global/stats/order-sequence', { params })
export const getGlobalStatsByMember = (params = {}) => api.get('/api/global/stats/by-member', { params })
export const getGlobalStatsBySingle = (params = {}) => api.get('/api/global/stats/by-single', { params })
export const getGlobalFullOverallStats = (params = {}) => api.get('/api/global/full/stats/overall', { params })
export const getGlobalFullStatsByMember = (params = {}) => api.get('/api/global/full/stats/by-member', { params })
export const getGlobalFullStatsByRegion = (params = {}) => api.get('/api/global/full/stats/by-region', { params })
export const getGlobalFullDetailStats = (params = {}) => api.get('/api/global/full/stats/detail', { params })
export const getGlobalFullStatsBySingle = (params = {}) => api.get('/api/global/full/stats/by-single', { params })

export default api
