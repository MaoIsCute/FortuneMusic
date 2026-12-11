<template>
  <div class="page">
    <h1 class="page-title">🔧 資料維護</h1>

    <el-collapse v-model="openSections">

      <!-- 刪除資料 -->
      <el-collapse-item name="delete">
        <template #title><span class="collapse-title">刪除資料</span></template>

        <div class="delete-form">
          <el-select v-model="del.recordType" style="width:120px" @change="onRecordTypeChange">
            <el-option label="個握" value="records" />
            <el-option label="全握" value="full-records" />
            <el-option label="個握花費" value="purchases" />
            <el-option label="簽名會" value="sign-events" />
            <el-option label="商品抽選" value="prizes" />
          </el-select>
          <el-select v-model="del.userId" placeholder="選擇使用者" style="width:200px" clearable @change="clearPreview">
            <el-option v-for="u in users" :key="u.id" :label="`${u.name} (${u.email})`" :value="u.id" />
          </el-select>
          <el-select v-model="del.group" placeholder="團體（全部）" clearable style="width:120px" @change="clearPreview">
            <el-option label="乃木坂46" value="nogizaka46">
              <span style="color:#9333ea;font-weight:500">乃木坂46</span>
            </el-option>
            <el-option label="櫻坂46" value="sakurazaka46">
              <span style="color:#ec4899;font-weight:500">櫻坂46</span>
            </el-option>
            <el-option label="日向坂46" value="hinatazaka46">
              <span style="color:#0ea5e9;font-weight:500">日向坂46</span>
            </el-option>
          </el-select>
          <el-select v-model="del.mode" style="width:140px" @change="clearPreview">
            <el-option label="全部" value="all" />
            <el-option label="指定單曲" value="single" />
            <el-option v-if="del.recordType !== 'prizes'" label="指定日期範圍" value="date" />
          </el-select>
          <el-input v-if="del.mode === 'single'" v-model="del.singleNumber" :placeholder="isFullDelType ? '單曲號或活動代號' : '單曲號'"
            :style="{ width: isFullDelType ? '150px' : '100px' }" :type="isFullDelType ? 'text' : 'number'" @change="clearPreview" />
          <span v-if="del.mode === 'single' && isFullDelType" class="sub-text">專輯填活動代號（例：5thAL）</span>
          <el-date-picker
            v-if="del.mode === 'date'"
            v-model="del.dateRange"
            type="daterange"
            range-separator="～"
            start-placeholder="開始日期"
            end-placeholder="結束日期"
            format="YYYY/M/D"
            value-format="YYYY/M/D"
            style="width:260px"
            @change="clearPreview"
          />
          <el-button :disabled="!del.userId" :loading="previewLoading" @click="queryPreview">查詢</el-button>
        </div>

        <!-- 查詢結果 -->
        <template v-if="previewExecuted">
          <div v-if="previewTotal === 0" class="empty">查無符合資料</div>
          <template v-else>
            <div class="preview-header">共 <b>{{ previewTotal }}</b> 筆符合條件</div>

            <!-- 個握 -->
            <el-table table-layout="auto" v-if="del.recordType === 'records'" :data="previewData" stripe size="small" max-height="400">
              <el-table-column prop="member_name" label="成員" min-width="65" />
              <el-table-column label="單曲" min-width="320">
                <template #default="{ row }"><span style="white-space:nowrap">{{ formatSingle(row.single_name) }}</span></template>
              </el-table-column>
              <el-table-column prop="event_date" label="日期" min-width="90" />
              <el-table-column prop="session" label="部數" min-width="60" />
              <el-table-column label="抽次" min-width="55">
                <template #default="{ row }">{{ row.lottery_round > 0 ? row.lottery_round + '抽' : '—' }}</template>
              </el-table-column>
              <el-table-column prop="applied_count" label="應募" min-width="50" align="right" />
              <el-table-column prop="won_count" label="中選" min-width="50" align="right" />
            </el-table>

            <!-- 全握 -->
            <el-table table-layout="auto" v-else-if="del.recordType === 'full-records'" :data="previewData" stripe size="small" max-height="400">
              <el-table-column prop="member_name" label="成員" min-width="65" />
              <el-table-column prop="event_type" label="類型" min-width="55" />
              <el-table-column label="場地" min-width="180">
                <template #default="{ row }"><span style="white-space:nowrap">{{ row.venue || '—' }}</span></template>
              </el-table-column>
              <el-table-column prop="event_date" label="日期" min-width="90" />
              <el-table-column prop="session" label="部數" min-width="60" />
              <el-table-column label="單曲" min-width="280">
                <template #default="{ row }"><span style="white-space:nowrap">{{ formatSingle(row.single_name) }}</span></template>
              </el-table-column>
              <el-table-column prop="applied_count" label="應募" min-width="50" align="right" />
              <el-table-column prop="won_count" label="中選" min-width="50" align="right" />
            </el-table>

            <!-- 簽名會 -->
            <el-table table-layout="auto" v-else-if="del.recordType === 'sign-events'" :data="previewData" stripe size="small" max-height="400">
              <el-table-column prop="member_name" label="成員" min-width="65" />
              <el-table-column label="單曲" min-width="320">
                <template #default="{ row }"><span style="white-space:nowrap">{{ formatSingle(row.single_name) }}</span></template>
              </el-table-column>
              <el-table-column label="場地" min-width="160">
                <template #default="{ row }">{{ row.venue || '—' }}</template>
              </el-table-column>
              <el-table-column prop="event_date" label="日期" min-width="90" />
              <el-table-column label="抽次" min-width="55">
                <template #default="{ row }">{{ row.lottery_round > 0 ? row.lottery_round + '抽' : '—' }}</template>
              </el-table-column>
              <el-table-column label="應募" min-width="60" align="right">
                <template #default="{ row }">{{ Math.round(row.applied_count / 3) }} 口</template>
              </el-table-column>
              <el-table-column label="結果" min-width="55" align="center">
                <template #default="{ row }">
                  <span v-if="row.pending" class="tag-pending">抽選中</span>
                  <span v-else :class="row.won_count > 0 ? 'tag-won' : 'tag-lost'">{{ row.won_count > 0 ? '中選' : '落選' }}</span>
                </template>
              </el-table-column>
            </el-table>

            <!-- 個握花費 -->
            <el-table table-layout="auto" v-else-if="del.recordType === 'purchases'" :data="previewData" stripe size="small" max-height="400">
              <el-table-column prop="member_name" label="成員" min-width="65" />
              <el-table-column label="單曲" min-width="320">
                <template #default="{ row }"><span style="white-space:nowrap">{{ formatSingle(row.single_name) }}</span></template>
              </el-table-column>
              <el-table-column prop="event_date" label="日期" min-width="90" />
              <el-table-column prop="session" label="部數" min-width="60" />
              <el-table-column prop="unit_price" label="單價" min-width="60" align="right" />
              <el-table-column prop="quantity" label="數量" min-width="50" align="right" />
              <el-table-column prop="subtotal" label="小計" min-width="60" align="right" />
            </el-table>

            <!-- 商品抽選 -->
            <el-table table-layout="auto" v-else :data="previewData" stripe size="small" max-height="400">
              <el-table-column label="團體" min-width="80">
                <template #default="{ row }">{{ groupLabel(row.group) }}</template>
              </el-table-column>
              <el-table-column label="單曲" min-width="70">
                <template #default="{ row }">{{ shortEventLabel(row) }}</template>
              </el-table-column>
              <el-table-column label="獎品" min-width="140">
                <template #default="{ row }">{{ formatPrizeName(row.prize_code) }}</template>
              </el-table-column>
              <el-table-column prop="member_name" label="成員" min-width="100" />
              <el-table-column label="口數" min-width="70" align="right">
                <template #default="{ row }">{{ unitCount(row.prize_code, row.applied_count, row.serials_per_entry) }} 口</template>
              </el-table-column>
            </el-table>

            <el-pagination
              v-if="previewTotal > 50"
              v-model:current-page="previewPage"
              :page-size="50"
              :total="previewTotal"
              layout="prev, pager, next"
              style="margin-top:12px;display:flex;justify-content:flex-end"
              @current-change="loadPreviewPage"
            />

            <div class="delete-action">
              <el-button type="danger" @click="execDelete">刪除這 {{ previewTotal }} 筆</el-button>
            </div>
          </template>
        </template>

      </el-collapse-item>

      <!-- 資料修正 -->
      <el-collapse-item name="fix">
        <template #title><span class="collapse-title">資料修正</span></template>
        <div class="fix-row">
          <span class="fix-desc">成員名稱去除空格（半形 + 全形）：修正四張資料表中姓名含空格的舊資料</span>
          <el-button :loading="normLoading" @click="runNormalize">執行</el-button>
        </div>
        <div v-if="normResult" class="norm-result">
          個握 {{ normResult.records }} 筆・花費 {{ normResult.purchases }} 筆・全握 {{ normResult.full_records }} 筆・簽名會 {{ normResult.sign_events }} 筆
        </div>
      </el-collapse-item>

      <!-- 維護模式 -->
      <el-collapse-item name="maintenance">
        <template #title><span class="collapse-title">維護模式</span></template>
        <div class="maintenance-row">
          <el-switch v-model="statusForm.maintenance" active-text="維護中" inactive-text="正常" />
          <el-input v-model="statusForm.message" placeholder="維護提示訊息" style="max-width:360px" />
          <el-button type="primary" :loading="statusSaving" @click="saveStatus">儲存</el-button>
        </div>
        <div class="hint-text">開啟後，所有使用者（含你自己）進站都會立刻被導向維護畫面，直到關閉為止，不需要重新部署。</div>
      </el-collapse-item>

      <!-- 全握價格設定 -->
      <el-collapse-item name="prices">
        <template #title><span class="collapse-title">全握價格設定</span></template>
        <p class="sub-text">
          登記「從某張單曲開始，握手券單價變成多少」，不用每張單曲都登記——之後新單曲只要還沒漲價，
          會自動沿用最新的級距。一行一筆，格式：<code>團體代碼,起始單曲號,單價</code>。
          全握專輯每張各自登記，第二欄改填<strong>活動代號</strong>（例：<code>nogizaka46,5thAL,3000</code>），只套用在那張專輯，不影響單曲。
        </p>

        <!-- 尚未對應價格：全站有全握資料但查不到單價的單曲／專輯，直接填單價送出 -->
        <p class="sub-text" style="margin-top:12px">
          <strong>尚未對應價格</strong>（全站有全握資料、但查不到單價的單曲／專輯，花費頁會顯示「未登記價格」）：
          <el-button size="small" text @click="loadUnpriced">重新整理</el-button>
        </p>
        <div v-if="unpricedSingles.length === 0" class="empty">全部都有對應價格 ✓</div>
        <el-table v-else table-layout="auto" :data="unpricedSingles" stripe size="small" style="margin-bottom:16px">
          <el-table-column label="團體" min-width="100">
            <template #default="{ row }">{{ groupLabel(row.group) }}</template>
          </el-table-column>
          <el-table-column label="單曲" min-width="160">
            <template #default="{ row }">{{ unpricedLabel(row) }}</template>
          </el-table-column>
          <el-table-column prop="users" label="使用者數" min-width="80" />
          <el-table-column label="單價" min-width="220">
            <template #default="{ row }">
              <el-input-number v-model="row._price" :min="1" :step="100" :controls="false" size="small" placeholder="例：2000" style="width:110px" />
              <el-button type="primary" size="small" :loading="row._saving" style="margin-left:8px" @click="saveUnpriced(row)">設定</el-button>
            </template>
          </el-table-column>
          <el-table-column label="說明" min-width="200">
            <template #default="{ row }">
              <span class="sub-text">{{ row.single_number === 0 ? `設定這張專輯（${row.event_key}）的單價` : `登記「從 ${row.single_number} 單開始」的級距，之後的單曲沿用到下一個級距為止` }}</span>
            </template>
          </el-table-column>
        </el-table>
        <p class="sub-text">
          範例：
          <el-button size="small" text @click="copyExample(PRICE_TIER_EXAMPLE)">📋 複製範例</el-button>
        </p>
        <pre class="example-block">{{ PRICE_TIER_EXAMPLE }}</pre>
        <el-input
          v-model="bulkPriceText"
          type="textarea"
          :rows="4"
          placeholder="nogizaka46,1,1900&#10;nogizaka46,34,2000"
        />
        <el-button type="primary" :loading="bulkPriceLoading" style="margin-top:8px" @click="submitBulkPriceTiers">批次送出</el-button>

        <p class="sub-text" style="margin-top:20px">目前已登記的級距：</p>
        <div v-if="priceTiers.length === 0" class="empty">尚無登記</div>
        <el-table v-else table-layout="auto" :data="priceTiers" stripe size="small">
          <el-table-column label="團體" min-width="100">
            <template #default="{ row }">{{ groupLabel(row.group) }}</template>
          </el-table-column>
          <el-table-column label="起始單曲號" min-width="90">
            <template #default="{ row }">{{ tierTarget(row) }}</template>
          </el-table-column>
          <el-table-column prop="unit_price" label="單價" min-width="80" />
          <el-table-column label="" min-width="60">
            <template #default="{ row }">
              <el-button link type="danger" size="small" @click="removePriceTier(row)">刪除</el-button>
            </template>
          </el-table-column>
        </el-table>
      </el-collapse-item>

      <!-- 抓取紀錄 -->
      <el-collapse-item name="logs">
        <template #title>
          <span class="collapse-title">抓取紀錄</span>
          <el-button size="small" style="margin-left:12px" @click.stop="loadScrapeLogs">重新整理</el-button>
        </template>
        <div v-if="scrapeLogs.length === 0" class="empty">尚無紀錄</div>
        <el-table table-layout="auto" v-else :data="scrapeLogs" stripe>
          <el-table-column label="使用者" min-width="140">
            <template #default="{ row }">{{ row.user_name }}<br/><span class="sub-text">{{ row.user_email }}</span></template>
          </el-table-column>
          <el-table-column prop="type" label="類型" min-width="80" />
          <el-table-column label="時間" min-width="130">
            <template #default="{ row }">{{ row.created_at ? row.created_at.replace('T', ' ').slice(0, 16) : '—' }}</template>
          </el-table-column>
          <el-table-column label="新增" min-width="55" align="right" prop="new_count" />
          <el-table-column label="跳過" min-width="55" align="right" prop="skip_count" />
          <el-table-column label="時長" min-width="65" align="right">
            <template #default="{ row }">{{ row.duration_sec > 0 ? formatDuration(row.duration_sec) : '—' }}</template>
          </el-table-column>
          <el-table-column label="狀態" min-width="280">
            <template #default="{ row }">
              <span v-if="row.error" class="tag-error">❌ {{ row.error }}</span>
              <span v-else class="tag-ok">✅ 成功</span>
            </template>
          </el-table-column>
        </el-table>
      </el-collapse-item>

      <!-- 花費金額修正紀錄（擴充功能「檢查花費金額」實際替換過的訂單，金額正確的不會出現，見 CLAUDE.md #152） -->
      <el-collapse-item name="audits">
        <template #title>
          <span class="collapse-title">花費金額修正紀錄</span>
          <el-button size="small" style="margin-left:12px" @click.stop="loadPurchaseAudits">重新整理</el-button>
        </template>
        <div v-if="purchaseAudits.length === 0" class="empty">目前沒有任何訂單被修正過</div>
        <el-table table-layout="auto" v-else :data="purchaseAudits" stripe>
          <el-table-column label="使用者" min-width="140">
            <template #default="{ row }">{{ row.user_name }}<br/><span class="sub-text">{{ row.user_email }}</span></template>
          </el-table-column>
          <el-table-column prop="entry_id" label="訂單編號" min-width="160" />
          <el-table-column label="修正前" min-width="110" align="right">
            <template #default="{ row }">¥{{ row.before_total.toLocaleString() }}<br/><span class="sub-text">{{ row.before_items }} 筆明細</span></template>
          </el-table-column>
          <el-table-column label="修正後" min-width="110" align="right">
            <template #default="{ row }">¥{{ row.after_total.toLocaleString() }}<br/><span class="sub-text">{{ row.after_items }} 筆明細</span></template>
          </el-table-column>
          <el-table-column label="差額" min-width="90" align="right">
            <template #default="{ row }">
              <span :class="row.after_total >= row.before_total ? 'tag-error' : 'tag-ok'">
                {{ row.after_total >= row.before_total ? '+' : '−' }}¥{{ Math.abs(row.after_total - row.before_total).toLocaleString() }}
              </span>
            </template>
          </el-table-column>
          <el-table-column label="時間" min-width="130">
            <template #default="{ row }">{{ row.created_at ? row.created_at.replace('T', ' ').slice(0, 16) : '—' }}</template>
          </el-table-column>
        </el-table>
      </el-collapse-item>

    </el-collapse>
  </div>
</template>

<script setup>
import { ref, computed, onMounted } from 'vue'
import { ElMessage, ElMessageBox } from 'element-plus'
import { shortEventLabel } from '../utils/fullDetail'
import { getAdminUsers, deleteUserRecords, deleteUserFullRecords, deleteUserPurchases, deleteUserSignEvents, deleteUserPrizes, previewUserRecords, previewUserFullRecords, previewUserPurchases, previewUserSignEvents, previewUserPrizes, getAdminScrapeLogs, getAdminPurchaseAudits, normalizeMemberNames, getStatus, updateStatus, getPriceTiers, getUnpricedSingles, bulkSetPriceTiers, deletePriceTier } from '../api/index'

const GROUP_LABELS = { nogizaka46: '乃木坂46', sakurazaka46: '櫻坂46', hinatazaka46: '日向坂46' }
function groupLabel(g) { return GROUP_LABELS[g] || g || '—' }

// prize_code 是後端存的原始值，中文名稱只在這裡（顯示層）轉換，跟 FullPrizesView.vue 同一份對照表
const PRIZE_NAMES = {
  p_sign_photo:         '密藏生寫',
  p_sign_solo_poster:   '個人簽名海報',
  p_premium_sign_photo: '特別簽名生寫',
}
function formatPrizeName(code) {
  return PRIZE_NAMES[code] || code
}

// applied_count 是枚數不是口數，密藏生寫／個人簽名海報都是 2 枚湊 1 口，跟 FullPrizesView.vue
// 同一份換算表（見那邊的說明）
const PRIZE_SHEETS_PER_UNIT = {
  p_sign_photo:       2,
  p_sign_solo_poster: 2,
}
// serialsPerEntry 是抓取時記下的每口張數（3.5 起，見 CLAUDE.md #144），沒有才退回固定對照表
function unitCount(code, count, serialsPerEntry) {
  const perUnit = serialsPerEntry || PRIZE_SHEETS_PER_UNIT[code] || 1
  return Math.round(count / perUnit)
}

const openSections = ref(['delete', 'fix', 'maintenance', 'prices', 'logs', 'audits'])
const normLoading = ref(false)
const normResult  = ref(null)

const statusForm   = ref({ maintenance: false, message: '' })
const statusSaving = ref(false)

async function loadStatus() {
  try {
    const res = await getStatus()
    statusForm.value.maintenance = res.data.maintenance
    statusForm.value.message     = res.data.message || ''
  } catch {}
}

async function saveStatus() {
  statusSaving.value = true
  try {
    await updateStatus(statusForm.value.maintenance, statusForm.value.message)
    ElMessage.success('已更新')
  } catch {
    ElMessage.error('更新失敗')
  } finally {
    statusSaving.value = false
  }
}

async function runNormalize() {
  normLoading.value = true
  normResult.value  = null
  try {
    const res = await normalizeMemberNames()
    normResult.value = res.data
    ElMessage.success('完成')
  } catch {
    ElMessage.error('執行失敗')
  } finally {
    normLoading.value = false
  }
}
const users      = ref([])
const scrapeLogs = ref([])

const del = ref({
  mode:         'all',
  recordType:   'records',
  userId:       null,
  group:        '',
  singleNumber: '',
  dateRange:    [],
})

const previewData     = ref([])
const previewTotal    = ref(0)
const previewPage     = ref(1)
const previewExecuted = ref(false)
const previewLoading  = ref(false)

// 全握／簽名會／商品抽選可以用活動代號（例：5thAL）指定：專輯的單曲號都是 0，
// 只填 0 會把同團體所有專輯一起刪掉（見 CLAUDE.md #146）。個握／花費沒有活動代號，維持只能填單曲號
const FULL_DEL_TYPES = ['full-records', 'sign-events', 'prizes']
const isFullDelType = computed(() => FULL_DEL_TYPES.includes(del.value.recordType))

function buildDelParams() {
  const params = {}
  if (del.value.group)        params.group         = del.value.group
  const single = String(del.value.singleNumber ?? '').trim()
  if (del.value.mode === 'single' && single) {
    if (/^\d+$/.test(single) || !isFullDelType.value) params.single_number = single
    else params.event_key = single
  }
  if (del.value.mode === 'date' && del.value.dateRange?.length === 2) {
    params.date_from = del.value.dateRange[0]
    params.date_to   = del.value.dateRange[1]
  }
  return params
}

function clearPreview() {
  previewData.value     = []
  previewTotal.value    = 0
  previewPage.value     = 1
  previewExecuted.value = false
}

// 商品抽選（prizes）沒有 event_date 欄位，不支援「指定日期範圍」模式；切過去時如果原本選的
// 是 date 模式要退回全部，避免送出後端不支援、prizes 表也沒有的 date_from/date_to 參數
function onRecordTypeChange() {
  if (del.value.recordType === 'prizes' && del.value.mode === 'date') {
    del.value.mode = 'all'
  }
  clearPreview()
}

async function queryPreview() {
  if (!del.value.userId) return
  previewLoading.value = true
  previewPage.value = 1
  try {
    await loadPreviewPage()
    previewExecuted.value = true
  } finally {
    previewLoading.value = false
  }
}

async function loadPreviewPage() {
  const params = { ...buildDelParams(), page: previewPage.value }
  const fnMap = {
    'records':      previewUserRecords,
    'full-records': previewUserFullRecords,
    'purchases':    previewUserPurchases,
    'sign-events':  previewUserSignEvents,
    'prizes':       previewUserPrizes,
  }
  const res = await fnMap[del.value.recordType](del.value.userId, params)
  previewData.value  = res.data.data  ?? []
  previewTotal.value = res.data.total ?? 0
}

async function loadUsers() {
  try {
    const res = await getAdminUsers()
    users.value = res.data ?? []
  } catch {}
}

async function execDelete() {
  const user = users.value.find(u => u.id === del.value.userId)
  if (!user) return
  const typeLabel = { records: '個握', 'full-records': '全握', purchases: '個握花費', 'sign-events': '簽名會', prizes: '商品抽選' }[del.value.recordType] ?? '個握'
  try {
    await ElMessageBox.confirm(
      `確定要刪除 ${user.name}（${user.email}）的 ${typeLabel} 共 ${previewTotal.value} 筆資料？此操作無法復原。`,
      '刪除確認',
      { confirmButtonText: '確定刪除', cancelButtonText: '取消', type: 'warning' }
    )
  } catch { return }
  try {
    const fnMap = { records: deleteUserRecords, 'full-records': deleteUserFullRecords, purchases: deleteUserPurchases, 'sign-events': deleteUserSignEvents, prizes: deleteUserPrizes }
    const res = await fnMap[del.value.recordType](del.value.userId, buildDelParams())
    ElMessage.success(`已刪除 ${res.data.deleted} 筆`)
    clearPreview()
    await loadUsers()
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '刪除失敗')
  }
}

function formatSingle(name) {
  if (!name) return ''
  return name
    .replace(/(\d+)(?:st|nd|rd|th)シングル/, (_, n) => `${n}單`)
    .replace(/(\d+)(?:st|nd|rd|th)アルバム/, (_, n) => `${n}專`)
}

function formatDuration(sec) {
  const m = Math.floor(sec / 60)
  const s = sec % 60
  return m > 0 ? `${m}m${s}s` : `${s}s`
}

const purchaseAudits = ref([])
async function loadPurchaseAudits() {
  try {
    const res = await getAdminPurchaseAudits()
    purchaseAudits.value = res.data ?? []
  } catch {}
}

async function loadScrapeLogs() {
  try {
    const res = await getAdminScrapeLogs()
    scrapeLogs.value = res.data ?? []
  } catch {}
}

async function copyExample(text) {
  try {
    await navigator.clipboard.writeText(text)
    ElMessage.success('已複製到剪貼簿')
  } catch {
    ElMessage.error('複製失敗，請手動選取複製')
  }
}

const PRICE_TIER_EXAMPLE = 'nogizaka46,1,1900\nnogizaka46,34,2000\nnogizaka46,5thAL,3000'
const priceTiers        = ref([])
const bulkPriceText     = ref('')
const bulkPriceLoading  = ref(false)

async function loadPriceTiers() {
  try {
    const res = await getPriceTiers()
    priceTiers.value = res.data ?? []
  } catch {}
  await loadUnpriced()
}

// 全站有全握資料、但找不到對應單價的單曲／專輯，可以直接在列表上填單價：
// 單曲送「從這張單開始」的級距（之後的單曲在下一個級距之前都會沿用），專輯送 0（專輯單價）
const unpricedSingles = ref([])
async function loadUnpriced() {
  try {
    const res = await getUnpricedSingles()
    unpricedSingles.value = (res.data ?? []).map(r => ({ ...r, _price: null, _saving: false }))
  } catch {}
}
function unpricedLabel(row) {
  return formatSingle(row.single_name) || shortEventLabel(row)
}
// 級距表的「起始單曲號」欄：指定活動的單價（專輯）顯示「專輯 5thAL」
function tierTarget(row) {
  if (row.event_key) return `專輯 ${row.event_key}`
  return row.from_single_number
}
async function saveUnpriced(row) {
  const price = parseInt(row._price)
  if (!price || price <= 0) {
    ElMessage.warning('請輸入單價')
    return
  }
  row._saving = true
  try {
    // 專輯用活動代號登記（每張各自一個單價），單曲登記「從這張單開始」的級距
    const tier = row.single_number === 0
      ? { group: row.group, from_single_number: 0, event_key: row.event_key, unit_price: price }
      : { group: row.group, from_single_number: row.single_number, unit_price: price }
    await bulkSetPriceTiers([tier])
    ElMessage.success(`已設定 ${groupLabel(row.group)} ${unpricedLabel(row)} ${price} 元`)
    await loadPriceTiers()
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '設定失敗')
  } finally {
    row._saving = false
  }
}

async function submitBulkPriceTiers() {
  const lines = bulkPriceText.value.split('\n').map(l => l.trim()).filter(Boolean)
  if (lines.length === 0) {
    ElMessage.warning('請輸入至少一行')
    return
  }
  const tiers = []
  for (const line of lines) {
    const parts = line.split(',')
    if (parts.length < 3) {
      ElMessage.error(`格式錯誤：${line}`)
      return
    }
    const [group, fromSingle, price] = parts.map(p => p.trim())
    // 第二欄是數字 → 單曲級距；不是數字（例：5thAL）→ 那張專輯的單價
    if (/^\d+$/.test(fromSingle)) {
      tiers.push({ group, from_single_number: parseInt(fromSingle), unit_price: parseInt(price) || 0 })
    } else {
      tiers.push({ group, from_single_number: 0, event_key: fromSingle, unit_price: parseInt(price) || 0 })
    }
  }

  bulkPriceLoading.value = true
  try {
    const res = await bulkSetPriceTiers(tiers)
    ElMessage.success(`已登記 ${res.data.applied} 筆`)
    bulkPriceText.value = ''
    await loadPriceTiers()
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '登記失敗')
  } finally {
    bulkPriceLoading.value = false
  }
}

async function removePriceTier(row) {
  try {
    const what = row.event_key ? `專輯 ${row.event_key}` : `從 ${row.from_single_number} 單開始`
    await ElMessageBox.confirm(`確定要刪除「${groupLabel(row.group)} ${what} ${row.unit_price} 元」這筆級距？`, '刪除確認', { confirmButtonText: '確定刪除', cancelButtonText: '取消', type: 'warning' })
  } catch { return }
  try {
    await deletePriceTier(row.id)
    ElMessage.success('已刪除')
    await loadPriceTiers()
  } catch {
    ElMessage.error('刪除失敗')
  }
}

onMounted(() => {
  loadUsers()
  loadScrapeLogs()
  loadPurchaseAudits()
  loadStatus()
  loadPriceTiers()
})
</script>

<style scoped>
.page { background: #f5f7fa; min-height: 100vh; }

:deep(.el-table .cell) { white-space: nowrap; }
:deep(.el-collapse) { border: none; background: transparent; }
:deep(.el-collapse-item) {
  margin-bottom: 12px;
  border-radius: 10px;
  overflow: hidden;
  border: 1px solid #e5e7eb;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.07);
  background: white;
}
:deep(.el-collapse-item__header) {
  height: 52px;
  padding: 0 20px;
  font-size: 14px;
  font-weight: 600;
  color: #111827;
  background: white;
  border-bottom: 1px solid transparent;
}
:deep(.el-collapse-item.is-active .el-collapse-item__header) { border-bottom-color: #e5e7eb; }
:deep(.el-collapse-item__arrow) { color: #6b7280; }
:deep(.el-collapse-item__wrap) { background: white; border: none; }
:deep(.el-collapse-item__content) { padding: 16px 20px 20px; }

.collapse-title { font-weight: 600; font-size: 14px; }
.empty { color: #999; text-align: center; padding: 32px 0; }
.delete-form { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
.fix-row { display: flex; align-items: center; gap: 16px; }
.fix-desc { font-size: 13px; color: #555; flex: 1; }
.maintenance-row { display: flex; flex-wrap: wrap; align-items: center; gap: 14px; margin-bottom: 10px; }
.example-block {
  font-family: monospace;
  font-size: 12px;
  background: #f5f7fa;
  border: 1px solid #e5e7eb;
  border-radius: 6px;
  padding: 8px 12px;
  margin: 0 0 10px;
  white-space: pre;
  overflow-x: auto;
}
html.dark .example-block { background: #252840; border-color: #3a3f5c; }
.norm-result { margin-top: 10px; font-size: 13px; color: #059669; }
.sub-text { font-size: 11px; color: #999; }
.tag-ok    { color: #059669; font-size: 13px; }
.tag-error { color: #dc2626; font-size: 13px; }
.tag-won     { color: #52c41a; font-weight: bold; }
.tag-lost    { color: #ff4d4f; font-weight: bold; }
.tag-pending { color: #999; }
</style>
