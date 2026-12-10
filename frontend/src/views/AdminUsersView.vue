<template>
  <div class="page">
    <h1 class="page-title">🔧 使用者管理</h1>

    <div class="card">
      <div class="card-header">
        <span class="card-title">使用者列表</span>
        <el-button size="small" @click="loadUsers">重新整理</el-button>
      </div>
      <el-table table-layout="auto" :data="users" stripe>
        <el-table-column prop="email" label="Email" min-width="220" />
        <el-table-column prop="name" label="名稱" min-width="90" />
        <el-table-column prop="record_count" label="個握筆數" min-width="80" />
        <el-table-column prop="purchase_count" label="花費筆數" min-width="80" />
        <el-table-column prop="full_record_count" label="全握筆數" min-width="80" />
        <el-table-column prop="sign_event_count" label="簽名會筆數" min-width="90" />
        <el-table-column prop="prize_count" label="商品抽選筆數" min-width="100" />
        <el-table-column label="Fortune 帳號" min-width="190">
          <template #default="{ row }">
            <div v-if="!row.fortune_accounts?.length" class="muted">—</div>
            <div v-for="a in row.fortune_accounts" :key="a.id" class="fa-row">
              <span>{{ a.hint || '（未知）' }}</span>
              <template v-if="confirmingId === a.id">
                <el-button size="small" type="danger" link @click="unbind(a)">確定解除</el-button>
                <el-button size="small" link @click="confirmingId = null">取消</el-button>
              </template>
              <el-button v-else size="small" type="danger" link @click="confirmingId = a.id">解除綁定</el-button>
            </div>
          </template>
        </el-table-column>
        <el-table-column label="最後同步" min-width="160">
          <template #default="{ row }">
            {{ row.last_scraped ? row.last_scraped.replace('T', ' ').slice(0, 16) : '—' }}
          </template>
        </el-table-column>
        <el-table-column label="" min-width="100">
          <template #default="{ row }">
            <el-button type="primary" size="small" plain @click="viewAs(row)">模擬畫面</el-button>
          </template>
        </el-table-column>
      </el-table>
    </div>
  </div>
</template>

<script setup>
import { ref, onMounted } from 'vue'
import { useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { getAdminUsers, deleteFortuneAccount } from '../api/index'
import { useImpersonateStore } from '../stores/impersonate'
import { useDataStore } from '../stores/data'

const router = useRouter()
const impersonateStore = useImpersonateStore()
const dataStore = useDataStore()
const users = ref([])
const confirmingId = ref(null)

// 解除某個 Fortune 帳號的綁定：已經抓進來的資料留在原使用者底下不動，之後誰先用這個 Fortune 帳號同步就綁給誰
async function unbind(account) {
  confirmingId.value = null
  try {
    await deleteFortuneAccount(account.id)
    ElMessage.success(`已解除 ${account.hint || '此帳號'} 的綁定`)
    await loadUsers()
  } catch (e) {
    ElMessage.error(e.response?.data?.error || '解除綁定失敗')
  }
}

function viewAs(user) {
  impersonateStore.start(user)
  dataStore.invalidate()
  router.push('/dashboard')
}

async function loadUsers() {
  try {
    const res = await getAdminUsers()
    users.value = res.data ?? []
  } catch (e) {
    if (e.response?.status === 403) {
      ElMessage.error('無權限')
      router.replace('/dashboard')
    }
  }
}

onMounted(loadUsers)
</script>

<style scoped>
.page { background: #f5f7fa; min-height: 100vh; }
:deep(.el-table .cell) { white-space: nowrap; }
.fa-row { display: flex; align-items: center; gap: 6px; }
.muted { color: #9ca3af; }
.card {
  border-radius: 10px;
  border: 1px solid #e5e7eb;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.07);
  background: white;
  padding: 16px 20px 20px;
}
.card-header { display: flex; align-items: center; justify-content: space-between; margin-bottom: 12px; }
.card-title { font-weight: 600; font-size: 14px; color: #111827; }
html.dark .card       { background: #1e2030; border-color: #2e3450; box-shadow: 0 2px 12px rgba(0,0,0,0.4); }
html.dark .card-title { color: #e8eaf0; }
</style>
