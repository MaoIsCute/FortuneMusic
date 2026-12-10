<template>
  <div class="page">
    <h1 class="page-title">💰 全握花費</h1>
    <p class="page-subtitle">依「實際登錄的序號數（已應募＋未應募）× 單曲單價」計算；還沒有序號資料的單曲暫以應募張數估算</p>

    <template v-if="loaded">
    <ErrorState v-if="loadFailed" />
    <EmptyState v-else-if="isEmpty" />
    <template v-else>
    <!-- 總覽 -->
    <div class="stats-row">
      <el-card class="stat-card">
        <div class="stat-num">¥{{ overall.totalCost.toLocaleString() }}</div>
        <div class="stat-label">總花費</div>
      </el-card>
      <el-card class="stat-card">
        <div class="stat-num">{{ overall.totalSerial.toLocaleString() }}</div>
        <div class="stat-label">登錄序號數</div>
      </el-card>
      <el-card class="stat-card">
        <div class="stat-num">{{ overall.totalApplied.toLocaleString() }}</div>
        <div class="stat-label">總應募張數</div>
      </el-card>
      <el-card class="stat-card" v-if="overall.appliedBasisCount > 0">
        <div class="stat-num warn">{{ overall.appliedBasisCount }}</div>
        <div class="stat-label">以張數估算的單曲</div>
      </el-card>
      <el-card class="stat-card" v-if="overall.unpricedCount > 0">
        <div class="stat-num warn">{{ overall.unpricedCount }}</div>
        <div class="stat-label">未登記價格的單曲</div>
      </el-card>
    </div>

    <div class="hint-text">
      💡 一組序號就是一張買了的 CD，還沒拿去應募的序號一樣算進花費。標示「張數估算」的單曲還沒有序號資料，用同步工具重新做一次全握同步就會改用序號計算。抽次的張數含簽名會、商品抽選（併在 1抽），細項顯示口數。<br>
      標示「未登記價格」的單曲不計入花費（避免顯示 ¥0 誤以為免費），可請管理者在後台補登該單曲的單價級距。
    </div>

    <!-- 依單曲（樹狀） -->
    <el-card class="section">
      <template #header><span>依單曲</span></template>

      <div v-if="tree.length === 0" class="empty">尚無資料</div>

      <el-collapse v-else accordion>
        <el-collapse-item v-for="g in tree" :key="g.group" :name="g.group">
          <template #title>
            <div class="tree-title group-title">
              <span class="tree-name" :style="{ color: GROUP_COLORS[g.group] }">{{ groupLabel(g.group) }}</span>
              <span class="tree-meta">¥{{ g.estimated_cost.toLocaleString() }} &nbsp;/&nbsp; 序號 {{ g.serial_count }} &nbsp;/&nbsp; {{ g.applied_count }}張</span>
            </div>
          </template>

          <!-- 單曲層 -->
          <el-collapse accordion class="inner-collapse">
            <el-collapse-item v-for="s in g.singles" :key="s.event_key" :name="s.event_key">
              <template #title>
                <div class="tree-title">
                  <span class="tree-name" :style="{ color: GROUP_COLORS[g.group] }">{{ formatSingle(s.single_name) || (s.single_number ? `第${s.single_number}單` : shortEventLabel(s)) }}</span>
                  <!-- 序號模式只顯示「¥花費 (單價/張) / 序號 N（已應募・未應募）」；還沒有序號資料時退回應募張數估算 -->
                  <span class="tree-meta">
                    <template v-if="s.cost_basis === 'serial'">
                      <span v-if="!s.has_price" class="unpriced-badge">未登記價格</span>
                      <template v-else>¥{{ s.estimated_cost.toLocaleString() }} ({{ s.unit_price.toLocaleString() }}/張) &nbsp;/&nbsp; </template>
                      序號 {{ s.serial_count }}（已應募 {{ s.used_count }}・未應募 {{ s.unused_count }}）
                    </template>
                    <template v-else>
                      <span class="unpriced-badge">張數估算</span>
                      <span v-if="!s.has_price" class="unpriced-badge">未登記價格</span>
                      <template v-else>¥{{ s.estimated_cost.toLocaleString() }} ({{ s.unit_price.toLocaleString() }}/張) &nbsp;/&nbsp; </template>
                      {{ s.applied_count }}張
                    </template>
                  </span>
                </div>
              </template>

              <!-- 抽次層 -->
              <el-collapse accordion class="inner-collapse">
                <el-collapse-item v-for="r in s.rounds" :key="r.lottery_round" :name="r.lottery_round">
                  <template #title>
                    <div class="tree-title round-title">
                      <span class="tree-name">{{ formatRound(r.lottery_round) }}</span>
                      <!-- 抽次層顯示用掉的張數（1抽含簽名會、商品抽選，後端已併入） -->
                      <span class="tree-meta">
                        <template v-if="s.has_price && s.cost_basis !== 'serial'">¥{{ r.estimated_cost.toLocaleString() }} &nbsp;/&nbsp; </template>
                        {{ r.applied_count }}張
                      </span>
                    </div>
                  </template>

                  <!-- 成員層：只顯示口數；用 display: contents 讓每一列的 成員／日期／部／場地 各自對齊成一欄 -->
                  <div class="member-grid">
                    <div v-for="(m, i) in r.members" :key="`${m.kind}:${m.member_name}:${i}`" class="member-row">
                      <span class="member-name" :style="{ color: GROUP_COLORS[g.group] }">{{ m.member_name }}</span>
                      <span class="member-col">{{ m.kind === 'prize' ? formatPrizeName(m.prize_code) : formatDate(m.event_date) }}</span>
                      <span class="member-col">{{ m.kind === 'full' ? m.session : '' }}<span v-if="m.kind !== 'full'" class="kind-tag">{{ KIND_LABELS[m.kind] }}</span></span>
                      <span class="member-col">{{ formatPlace(m) }}</span>
                      <span class="member-count">{{ entryCount(m) }}口</span>
                    </div>
                  </div>
                </el-collapse-item>
              </el-collapse>
            </el-collapse-item>
          </el-collapse>
        </el-collapse-item>
      </el-collapse>
    </el-card>
    </template>
    </template>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { getFullSpendingTree } from '../api/index'
import { shortEventLabel } from '../utils/fullDetail'
import EmptyState from '../components/EmptyState.vue'
import ErrorState from '../components/ErrorState.vue'

const tree       = ref([])
const loaded     = ref(false)
const loadFailed = ref(false)

const GROUP_LABELS = { nogizaka46: '乃木坂46', sakurazaka46: '櫻坂46', hinatazaka46: '日向坂46' }
const GROUP_COLORS = { nogizaka46: '#9333ea', sakurazaka46: '#ec4899', hinatazaka46: '#0ea5e9' }
function groupLabel(g) {
  return GROUP_LABELS[g] || g || '—'
}

const isEmpty = computed(() => loaded.value && tree.value.length === 0)

const overall = computed(() => {
  let totalCost = 0, totalApplied = 0, totalSerial = 0, unpricedCount = 0, appliedBasisCount = 0
  for (const g of tree.value) {
    totalCost += g.estimated_cost
    totalApplied += g.applied_count
    totalSerial += g.serial_count ?? 0
    for (const s of g.singles) {
      if (!s.has_price) unpricedCount++
      if (s.cost_basis !== 'serial') appliedBasisCount++
    }
  }
  return { totalCost, totalApplied, totalSerial, unpricedCount, appliedBasisCount }
})

function formatSingle(name) {
  return (name ?? '')
    .replace(/(\d+)(?:st|nd|rd|th)シングル/, (_, n) => `${n}單`)
    .replace(/(\d+)(?:st|nd|rd|th)アルバム/, (_, n) => `${n}專`)
    .replace(/^アルバム/, '專輯')
}

// 成員層分成 成員／日期／部／場地 四欄對齊（見 .member-grid）
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
function formatDate(date) {
  if (!date) return ''
  const d = new Date(date.replace(/\//g, '-') + 'T00:00:00')
  return isNaN(d) ? date : `${date}（${WEEKDAYS[d.getDay()]}）`
}
// 線上場次沒有場地，標「線上」；商品抽選沒有場次
function formatPlace(m) {
  if (m.kind === 'prize') return ''
  if (m.event_type === '線上') return '線上'
  return m.venue ? `@${m.venue}` : ''
}

const KIND_LABELS = { sign: '簽名會', prize: '商品抽選' }

// 商品抽選的獎品代碼 → 中文名稱，跟 FullPrizesView.vue 同一份；對不到就顯示原始代碼
const PRIZE_NAMES = {
  p_sign_photo:         '密藏生寫',
  p_sign_solo_poster:   '個人簽名海報',
  p_premium_sign_photo: '特別簽名生寫',
}
function formatPrizeName(code) {
  return PRIZE_NAMES[code] || code
}

// applied_count 是張數（history2 的 count），口數 = 張數 ÷ 每口張數。每口張數優先用抓取時從活動設定檔
// 記下的 serials_per_entry（擴充功能 3.5 起）；舊資料沒有時退回原本的固定換算：握手會 1、簽名會 3、
// 密藏生寫／個人簽名海報 2（跟 FullPrizesView.vue、FullSignEventsView 的換算一致）
const PRIZE_SHEETS_PER_UNIT = { p_sign_photo: 2, p_sign_solo_poster: 2 }
function entryCount(m) {
  let per = m.serials_per_entry
  if (!per) {
    if (m.kind === 'sign') per = 3
    else if (m.kind === 'prize') per = PRIZE_SHEETS_PER_UNIT[m.prize_code] || 1
    else per = 1
  }
  return Math.round(m.applied_count / per)
}

function formatRound(round) {
  return round ? `${round}抽` : '—'
}

async function load() {
  try {
    const res = await getFullSpendingTree()
    tree.value = res.data ?? []
  } catch {
    loadFailed.value = true
  } finally {
    loaded.value = true
  }
}

onMounted(load)
</script>

<style scoped>
.page-subtitle { color: #888; font-size: 13px; margin: 0 0 20px; }
html.dark .page-subtitle { color: #9aa3b5; }

.stats-row  { display: flex; gap: 16px; margin-bottom: 16px; flex-wrap: wrap; }
.stat-card { flex: 1; min-width: 140px; text-align: center; }
.stat-num  { font-size: 26px; font-weight: bold; color: var(--el-color-primary); }
.stat-num.warn { color: #f97316; }
.stat-label { font-size: 13px; color: #888; margin-top: 4px; }
.hint-text { font-size: 12px; color: #999; margin-bottom: 20px; line-height: 1.5; }
.section { margin-bottom: 24px; }
.empty { color: #999; text-align: center; padding: 32px 0; }

.tree-title {
  display: flex;
  justify-content: space-between;
  align-items: center;
  width: 100%;
  padding-right: 12px;
}
.tree-name { font-weight: 500; }
.tree-meta { color: #888; font-size: 13px; white-space: nowrap; }
.unpriced-badge {
  display: inline-block;
  background: #fef3c7;
  color: #b45309;
  border-radius: 4px;
  padding: 1px 6px;
  font-size: 11px;
  margin-right: 8px;
}
html.dark .unpriced-badge { background: #78350f; color: #fde68a; }

.group-title .tree-name { font-weight: 700; font-size: 15px; }
.round-title .tree-name { font-weight: normal; color: #555; }

.inner-collapse { margin: 0; }

/* 成員層：五欄（成員／日期或獎品／部或類型／場地／口數），每一列 display: contents，
   所以同一個抽次底下所有列的同一欄會對齊；欄寬取該抽次裡最寬的內容 */
.member-grid {
  display: grid;
  grid-template-columns: max-content max-content max-content 1fr max-content;
  column-gap: 16px;
  font-size: 13px;
  padding: 0 16px;
}
.member-row { display: contents; }
.member-row > span {
  padding: 6px 0;
  border-bottom: 1px solid var(--el-border-color-lighter);
  white-space: nowrap;
}
.member-row:last-child > span { border-bottom: none; }
.member-name { font-weight: 500; }
.member-col { color: #888; font-size: 12px; }
html.dark .member-col { color: #9aa3b5; }
.member-count { color: #888; text-align: right; }
.kind-tag {
  display: inline-block;
  background: #ede9fe;
  color: #6d28d9;
  border-radius: 4px;
  padding: 0 6px;
  font-size: 11px;
}
html.dark .kind-tag { background: #4c1d95; color: #ddd6fe; }
</style>
