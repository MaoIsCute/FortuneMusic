import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { restoreSession } from '../api/index'

const routes = [
  { path: '/', name: 'Login', component: () => import('../views/LoginView.vue'), meta: { public: true } },
  { path: '/auth/callback', name: 'AuthCallback', component: () => import('../views/AuthCallbackView.vue'), meta: { public: true } },
  { path: '/dashboard', name: 'Dashboard', component: () => import('../views/DashboardView.vue') },
  { path: '/records', name: 'Records', component: () => import('../views/RecordsView.vue') },
  { path: '/records/analysis', name: 'RecordsAnalysis', component: () => import('../views/RecordsAnalysisView.vue') },
  { path: '/full', name: 'Full', component: () => import('../views/FullView.vue') },
  { path: '/full/spending', name: 'FullSpending', component: () => import('../views/FullSpendingView.vue') },
  { path: '/full/analysis', name: 'FullAnalysis', component: () => import('../views/FullAnalysisView.vue') },
  { path: '/full/sign-events', name: 'FullSignEvents', component: () => import('../views/FullSignEventsView.vue') },
  { path: '/full/prizes', name: 'FullPrizes', component: () => import('../views/FullPrizesView.vue') },
  { path: '/spending', name: 'Spending', component: () => import('../views/SpendingView.vue') },
  // 付款模擬還沒做完，暫時只開放管理者：一般使用者直接打網址會被導回首頁（見 CLAUDE.md #147）
  { path: '/online-calc', name: 'OnlineCalc', component: () => import('../views/OnlineCalcView.vue'), meta: { admin: true } },
  { path: '/scrape', name: 'Scrape', component: () => import('../views/ScrapeView.vue') },
  { path: '/admin', redirect: '/admin/users' },
  { path: '/admin/users', name: 'AdminUsers', component: () => import('../views/AdminUsersView.vue'), meta: { admin: true } },
  { path: '/admin/maintenance', name: 'AdminMaintenance', component: () => import('../views/AdminMaintenanceView.vue'), meta: { admin: true } },
  { path: '/admin/titles', name: 'AdminTitles', component: () => import('../views/AdminTitlesView.vue'), meta: { admin: true } },
  { path: '/admin/venues', name: 'AdminVenues', component: () => import('../views/AdminVenuesView.vue'), meta: { admin: true } },
  { path: '/admin/sign-events', name: 'AdminSignEvents', component: () => import('../views/AdminSignEventsView.vue'), meta: { admin: true } },
  { path: '/admin/prizes', name: 'AdminPrizes', component: () => import('../views/AdminPrizesView.vue'), meta: { admin: true } },
  { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
]

const router = createRouter({
  history: createWebHistory(),
  routes,
})

const DATA_ROUTES = new Set(['Dashboard', 'Records', 'RecordsAnalysis', 'Spending'])

router.beforeEach(async (to) => {
  const auth = useAuthStore()
  // 重新整理頁面後記憶體裡的 access token 不見了，先用 refresh cookie 換回來（順便取得 user，
  // 管理者路由才判斷得了 is_admin）
  if (!to.meta.public && !auth.isLoggedIn) await restoreSession()
  if (!to.meta.public && !auth.isLoggedIn) {
    localStorage.setItem('redirectAfterLogin', to.fullPath)
    return { name: 'Login' }
  }
  if (to.meta.admin && !auth.user?.is_admin) {
    return { name: 'Dashboard' }
  }
  if (auth.isLoggedIn && DATA_ROUTES.has(to.name)) {
    const { useDataStore } = await import('../stores/data')
    await useDataStore().check()
  }
})

export default router
