<template>
  <div class="page">
    <h1 class="page-title">💰 全握花費</h1>
    <p class="page-subtitle">依「實際登錄的序號數（已應募＋未應募）× 單曲單價」計算；還沒有序號資料的單曲暫以應募口數估算</p>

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
        <div class="stat-label">總應募口數</div>
      </el-card>
      <el-card class="stat-card" v-if="overall.appliedBasisCount > 0">
        <div class="stat-num warn">{{ overall.appliedBasisCount }}</div>
        <div class="stat-label">以口數估算的單曲</div>
      </el-card>
      <el-card class="stat-card" v-if="overall.unpricedCount > 0">
        <div class="stat-num warn">{{ overall.unpricedCount }}</div>
        <div class="stat-label">未登記價格的單曲</div>
      </el-card>
    </div>

    <div class="hint-text">
      💡 一組序號就是一張買了的 CD，還沒拿去應募的序號一樣算進花費。標示「口數估算」的單曲還沒有序號資料，用同步工具重新做一次全握同步就會改用序號計算。<br>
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
              <span class="tree-meta">¥{{ g.estimated_cost.toLocaleString() }} &nbsp;/&nbsp; 序號 {{ g.serial_count }} &nbsp;/&nbsp; {{ g.applied_count }}口</span>
            </div>
          </template>

          <!-- 單曲層 -->
          <el-collapse accordion class="inner-collapse">
            <el-collapse-item v-for="s in g.singles" :key="s.single_number" :name="s.single_number">
              <template #title>
                <div class="tree-title">
                  <span class="tree-name" :style="{ color: GROUP_COLORS[g.group] }">{{ formatSingle(s.single_name) || (s.single_number ? `第${s.single_number}單` : '專輯') }}</span>
                  <span class="tree-meta">
                    <span v-if="!s.has_price" class="unpriced-badge">未登記價格</span>
                    <template v-else-if="s.cost_basis === 'serial'">¥{{ s.estimated_cost.toLocaleString() }} ({{ s.unit_price.toLocaleString() }}/張) &nbsp;/&nbsp; </template>
                    <template v-else><span class="unpriced-badge">口數估算</span>¥{{ s.estimated_cost.toLocaleString() }} ({{ s.unit_price.toLocaleString() }}/口) &nbsp;/&nbsp; </template>
                    <template v-if="s.cost_basis === 'serial'">
                      序號 {{ s.serial_count }}（已應募 {{ s.used_count }}・未應募 {{ s.unused_count }}） &nbsp;/&nbsp;
                    </template>
                    {{ s.applied_count }}口
                  </span>
                </div>
              </template>

              <!-- 抽次層 -->
              <el-collapse accordion class="inner-collapse">
                <el-collapse-item v-for="r in s.rounds" :key="r.lottery_round" :name="r.lottery_round">
                  <template #title>
                    <div class="tree-title round-title">
                      <span class="tree-name">{{ formatRound(r.lottery_round) }}</span>
                      <span class="tree-meta">
                        <template v-if="s.has_price && s.cost_basis !== 'serial'">¥{{ r.estimated_cost.toLocaleString() }} &nbsp;/&nbsp; </template>
                        {{ r.applied_count }}口
                      </span>
                    </div>
                  </template>

                  <!-- 成員層 -->
                  <div v-for="(m, i) in r.members" :key="`${m.member_name}:${i}`" class="member-row">
                    <span class="member-left">
                      <span class="member-name" :style="{ color: GROUP_COLORS[g.group], fontWeight: 500 }">{{ m.member_name }}</span>
                      <span class="member-slot">{{ formatSlot(m) }}</span>
                    </span>
                    <span class="member-meta">
                      <template v-if="s.has_price && s.cost_basis !== 'serial'">¥{{ m.estimated_cost.toLocaleString() }} &nbsp;/&nbsp; </template>
                      {{ m.applied_count }}口
                    </span>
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

// 「2026/12/19（土） 第2部 @幕張メッセ」；線上場次沒有場地，標「線上」
const WEEKDAYS = ['日', '月', '火', '水', '木', '金', '土']
function formatSlot(m) {
  const parts = []
  if (m.event_date) {
    const d = new Date(m.event_date.replace(/\//g, '-') + 'T00:00:00')
    parts.push(isNaN(d) ? m.event_date : `${m.event_date}（${WEEKDAYS[d.getDay()]}）`)
  }
  if (m.session) parts.push(m.session)
  if (m.event_type === '線上') parts.push('線上')
  else if (m.venue) parts.push(`@${m.venue}`)
  return parts.join(' ')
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

.member-row {
  display: flex;
  justify-content: space-between;
  padding: 6px 16px;
  font-size: 13px;
  border-bottom: 1px solid var(--el-border-color-lighter);
}
.member-row:last-child { border-bottom: none; }
.member-name { color: #333; }
.member-left { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.member-slot { color: #888; font-size: 12px; }
html.dark .member-slot { color: #9aa3b5; }
.member-meta { color: #888; }
</style>
