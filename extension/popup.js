const BACKEND_KEY = 'backendUrl'
const TOKEN_KEY   = 'scrapeToken'

const setupPage     = document.getElementById('setupPage')
const mainPage      = document.getElementById('mainPage')
const statusEl      = document.getElementById('status')
const syncBtn       = document.getElementById('syncBtn')
const scrapeBtn     = document.getElementById('scrapeBtn')
const fullSyncBtn      = document.getElementById('fullSyncBtn')
const fullScrapeBtn    = document.getElementById('fullScrapeBtn')
const fullStartEl      = document.getElementById('fullStart')
const fullEndEl        = document.getElementById('fullEnd')
const fullGroupEl      = document.getElementById('fullGroup')
const purchaseSyncBtn   = document.getElementById('purchaseSyncBtn')
const purchaseScrapeBtn = document.getElementById('purchaseScrapeBtn')
const stopBtn           = document.getElementById('stopBtn')
const verifyBtn             = document.getElementById('verifyBtn')
const refetchBtn            = document.getElementById('refetchBtn')
const verifyPurchaseBtn     = document.getElementById('verifyPurchaseBtn')
const auditPurchaseBtn      = document.getElementById('auditPurchaseBtn')
const refetchPurchaseBtn    = document.getElementById('refetchPurchaseBtn')

let isStopping = false
let verifyMissingEntries         = [] // [{id, info}] 個握驗證後缺漏的訂單
let verifyPurchaseMissingEntries = [] // [{id, urlId, info}] 花費驗證後缺漏的記錄

function showStopBtn(show) {
  stopBtn.style.display  = show ? 'inline-block' : 'none'
  stopBtn.textContent    = '停止'
  stopBtn.disabled       = false
}

stopBtn.addEventListener('click', () => {
  isStopping         = true
  stopBtn.textContent = '停止中...'
  stopBtn.disabled    = true
})

// 全形字元轉半形（U+FF01–U+FF5E → U+0021–U+007E），全握 API 資料（parseFullApiResults）
// 直接在這裡的 popup 作用域解析，不經過 chrome.scripting.executeScript 注入，可以共用這一份；
// 個握/花費那幾個會被注入頁面獨立執行的函式帶不到這裡，各自內建了自己的版本（見 CLAUDE.md #100）
function toHalf(s) {
  return (s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
}

// 「有新版本」提醒原本只做在網站 /scrape 頁，使用者連結過帳號後幾乎不會再進那個頁面，
// 提醒形同虛設。改成每次打 /scrape/* 時比對後端回傳的 X-Latest-Extension-Version header，
// 落後就在 popup 最上方顯示提醒橫幅，才會在使用者實際操作（按同步/驗證/補抓）的路徑上被看到
function checkExtensionVersion(res) {
  const latest = res.headers.get('X-Latest-Extension-Version')
  if (!latest) return
  const current = chrome.runtime.getManifest().version
  if (parseFloat(current) < parseFloat(latest)) {
    const banner = document.getElementById('updateBanner')
    const link = document.createElement('a')
    link.href = 'https://fortunemusic.vercel.app/FTExtension.zip'
    link.target = '_blank'
    link.textContent = '立即更新 →'
    banner.replaceChildren(`⚠️ 有新版本可用（目前 v${current}，最新 v${latest}），建議重新下載安裝。`, link)
    banner.style.display = 'block'
  }
}

// 所有打後端 /scrape/* 的請求都要經過這裡，統一帶上擴充功能版本號，
// 後端會比對最低版本、版本太舊直接擋下（HTTP 426），避免舊版持續送進已知有問題的資料
// 後端有限流（每把同步金鑰每分鐘上限，正常抓取遠遠用不到），真的碰到 429 就照 Retry-After 等一下自動重試
async function backendFetch(url, options = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...options,
      headers: {
        ...(options.headers || {}),
        'X-Extension-Version': chrome.runtime.getManifest().version,
      },
    })
    checkExtensionVersion(res)
    if (res.status !== 429 || attempt >= 3) return res
    const wait = Math.min(parseInt(res.headers.get('Retry-After'), 10) || 10, 60)
    await new Promise(r => setTimeout(r, wait * 1000))
  }
}

// 後端擋下版本過舊的請求時會回傳 { error: 'extension_outdated', message }，
// 這種情況要顯示比一般同步失敗更明確的提示，而不是套用呼叫端傳進來的通用錯誤訊息
function fetchErrorMessage(json, fallback) {
  if (json?.error === 'extension_outdated') {
    return json.message || '同步工具版本過舊，請重新下載安裝最新版後再試'
  }
  if (json?.error === 'rate_limited') {
    return json.message || '請求太頻繁，請稍等一分鐘後再試'
  }
  // 帳號綁定被擋（這個 Fortune 帳號已連結到別的 Tracker 帳號）或讀不到登入帳號，後端的訊息就是給使用者看的
  if ((json?.error === 'account_bound_other' || json?.error === 'account_missing') && json.message) {
    return json.message
  }
  return fallback
}

// ─── Fortune 帳號辨識 ──────────────────────────────────────────────────────────
// 一個 Fortune 帳號全站只能綁定一個 Fortune Tracker 帳號（後端 models.FortuneAccount），
// 所以每次上傳都要帶「目前登入的是哪個 Fortune 帳號」。fortunemusic.jp 跟 forTUNE meets 是同一組
// 會員帳號，兩邊都用登入 email 轉小寫後的 SHA-256 當識別，算出來的值會一樣；不送 email 原文，
// 只另外送一個遮罩過的 email 讓使用者／管理者辨認是哪個帳號

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('')
}

async function makeAccount(email) {
  const e = email.trim().toLowerCase()
  const [user, domain] = e.split('@')
  return { account_key: await sha256Hex(e), account_hint: `${user.slice(0, 1)}***@${domain}` }
}

const EMAIL_RE = /^[\w.+-]+@[\w-]+(\.[\w-]+)+$/

// fortunemusic.jp：mypage 本身不顯示 email，要讀會員資訊頁（main.fortunemusic.jp，同一個登入狀態）的
// 「メールアドレス」欄位。從 popup 直接 fetch（manifest 有 main.fortunemusic.jp 的 host 權限才會帶 cookie）
async function getFortuneMusicEmail() {
  let res
  try {
    res = await fetch('https://main.fortunemusic.jp/secure/cust/custShw.php?site=F', { credentials: 'include' })
  } catch (e) {
    return { error: '無法讀取 fortunemusic 會員資訊，請確認網路狀態後再試', tech: `custShw 連線失敗：${e.message}` }
  }
  if (!res.ok) return { error: '無法讀取 fortunemusic 會員資訊，請稍後再試', tech: `custShw HTTP ${res.status}` }
  const doc = new DOMParser().parseFromString(await res.text(), 'text/html')
  let email = ''
  // 欄位名稱（dt/th）是「メールアドレス」，值在下一個兄弟元素（dd/td）
  for (const label of doc.querySelectorAll('dt, th')) {
    if (!label.textContent.includes('メールアドレス')) continue
    const value = (label.nextElementSibling?.textContent || '').trim()
    if (EMAIL_RE.test(value)) { email = value; break }
  }
  if (!email) {
    // 版面改了的備援：找文字剛好是一個 email 的元素
    for (const el of doc.querySelectorAll('body dd, body td, body span, body p')) {
      const t = el.textContent.trim()
      if (el.children.length === 0 && EMAIL_RE.test(t)) { email = t; break }
    }
  }
  if (!email) {
    const loggedOut = !!doc.querySelector('input[type=password]')
    return {
      // 會員資訊頁（main.fortunemusic.jp）的登入跟抽選履歴／購入履歴（fortunemusic.jp）是分開計時的，
      // 常見情況是履歴頁還看得到、會員資訊頁已經過期，所以訊息要講清楚是哪一頁要重新登入
      error: loggedOut
        ? 'fortunemusic 會員資訊頁的登入已過期（跟抽選履歴頁是分開的）。請在 fortunemusic.jp 點右上「マイページ」，重新登入後再試一次'
        : '無法辨識目前登入的 fortunemusic 帳號，請稍後再試',
      tech:  `custShw 找不到 email（${loggedOut ? '登入頁' : '版面不符'}）`,
    }
  }
  return { email }
}

// 先跟後端確認這個帳號能用（沒人綁定就綁給自己），被擋的話在開始抓取前就停下，不用跑完整段才知道
async function claimAccount(backendUrl, scrapeToken, account) {
  let res, json
  try {
    res  = await backendFetch(`${backendUrl}/scrape/account/claim`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ scrape_token: scrapeToken, ...account }),
    })
    json = await res.json()
  } catch (e) {
    return { error: '無法連線到伺服器，請稍後再試', tech: `account/claim 失敗：${e.message}` }
  }
  if (!res.ok) {
    return { error: fetchErrorMessage(json, '確認 Fortune 帳號時發生錯誤，請稍後再試'), tech: `account/claim 失敗：HTTP ${res.status}，${json.error || ''}`.trim() }
  }
  return { account }
}

// 個握／花費／券面用：讀 fortunemusic.jp 目前登入的帳號並向後端確認，回傳 { account } 或 { error, tech }
async function prepareFortuneMusicAccount(backendUrl, scrapeToken) {
  const r = await getFortuneMusicEmail()
  if (r.error) return r
  return claimAccount(backendUrl, scrapeToken, await makeAccount(r.email))
}

// forTUNE meets 的 localStorage 值是 lscache 格式（JSON 字串，例 "\"abc@gmail.com\""）
function parseLscacheString(raw) {
  if (!raw) return ''
  try { const v = JSON.parse(raw); if (typeof v === 'string') return v } catch {}
  return String(raw).replace(/"/g, '')
}

// ─── 階段一：掃描申請列表，不進 detail page ──────────────────────────────────
// 回傳 { orders: [{id, info}], hasMore } 或 { error }
async function scrapeListPage(pageNum) {
  // 這個函式會透過 chrome.scripting.executeScript 整包序列化注入頁面獨立執行，
  // 帶不到外層作用域，所以在這裡內建一份自己的 toHalf()（跟 fetchOrderDetails/
  // fetchEntryDetailItems 同樣的理由，見 CLAUDE.md #100）
  function toHalf(s) {
    return (s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  }
  let doc
  if (pageNum === 1) {
    doc = document
    if (doc.querySelector('[name="login_form"], input[type="password"]'))
      return { error: '頁面顯示登入表單，請先登入後再點「開始抓取」' }
  } else {
    let res
    try { res = await fetch(`/mypage/apply_list/?page=${pageNum - 1}`) } catch (e) {
      return { error: `第 ${pageNum} 頁讀取失敗：${e.message}` }
    }
    // 403 跟「アクセスが集中」流量限制頁面標記 rateLimited，讓呼叫端知道這種錯誤值得自動重試，
    // 不是訂單本身有問題（見 CLAUDE.md #105）
    if (res.status === 403) return { error: `第 ${pageNum} 頁：網站流量限制（403），將自動重試`, rateLimited: true }
    if (!res.ok) return { error: `第 ${pageNum} 頁回應錯誤：${res.status}` }
    const html = await res.text()
    if (html.includes('アクセスが集中')) return { error: `第 ${pageNum} 頁：網站流量限制，將自動重試`, rateLimited: true }
    doc = new DOMParser().parseFromString(html, 'text/html')
  }

  const orders = []
  const seen   = {}

  doc.querySelectorAll('a[href]').forEach(a => {
    const m = (a.getAttribute('href') || '').match(/\/mypage\/apply_detail\/(\d+)\/?/)
    if (!m || seen[m[1]]) return
    seen[m[1]] = true
    const id  = m[1]
    const info = {}

    const container = a.closest('tr, li, article, section') || a.parentElement
    if (!container) { orders.push({ id, info: null }); return }

    container.querySelectorAll('span.hdg').forEach(span => {
      if (span.textContent.trim() !== '応募日時') return
      const tdText  = span.parentElement.textContent.trim()
      const dateStr = tdText.replace(span.textContent.trim(), '').trim()
      const dm = dateStr.match(/(\d{4})-(\d{1,2})-/)
      if (dm) { info.year = parseInt(dm[1]); info.month = parseInt(dm[2]) }
    })

    const tdEvent = container.querySelector('td.tdEvent')
    if (tdEvent) {
      const eventText = toHalf(tdEvent.textContent.trim())
      const sm    = eventText.match(/(\d+)(st|nd|rd|th)(?:シングル|SG)/)
      // 網站對專輯的顯示方式不一致，有時寫「2ndアルバム」（片假名），有時寫「2nd Album」（羅馬字），
      // 兩種都要能辨識，否則沒對到的那種會 fallback 回傳整段原始文字（見 CLAUDE.md #103）
      const am    = eventText.match(/(\d+)(st|nd|rd|th)\s*(?:アルバム|Album)/i)
      const titleM = eventText.match(/[『「](.+?)[』」]/)
      const rm    = eventText.match(/第(\d+)次/)
      if (rm) info.lotteryRound = parseInt(rm[1])
      if (sm) {
        info.singleNum    = sm[1]
        info.singleSuffix = sm[2]
        info.singleTitle  = titleM ? titleM[1] : null
      } else if (am) {
        info.albumNum    = am[1]
        info.albumSuffix = am[2]
        info.albumTitle  = titleM ? titleM[1] : null
      } else if (/アルバム|Album/i.test(eventText)) {
        info.isAlbum   = true
        info.albumTitle = titleM ? titleM[1] : null
      }
      if (/乃木坂46/.test(eventText))      info.group = 'nogizaka46'
      else if (/櫻坂46/.test(eventText))   info.group = 'sakurazaka46'
      else if (/日向坂46/.test(eventText)) info.group = 'hinatazaka46'
    }

    orders.push({ id, info: Object.keys(info).length ? info : null })
  })

  if (orders.length === 0) return { orders: [], hasMore: false }
  return { orders, hasMore: true }
}

// ─── 階段二：只抓新訂單的 detail page（4 個並行一批）──────────────────────────
// entries = [{id, info}]（只傳新訂單進來）
async function fetchOrderDetails(entries) {
  const CONCURRENCY = 1
  const itemRe = /^(.+?)【(\d{1,2}\/\d{1,2})[^】]*(第?\d+部)】(.+)$/
  function toHalf(s) {
    return (s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  }
  // normalizeSession 是 popup.js 外層函式，但這個函式會透過 chrome.scripting.executeScript
  // 整包序列化注入頁面獨立執行，帶不到外層作用域，所以在這裡內建一份自己的版本
  function normalizeSession(s) {
    if (!s) return s
    return s.startsWith('第') ? s : '第' + s
  }

  function parseProductName(text) {
    const m = toHalf(text.trim()).match(itemRe)
    if (!m) return null
    return { member_name: m[1].trim().replace(/[\s　]+/g, ''), raw_date: m[2], session: normalizeSession(m[3]), event_name: m[4].trim() }
  }

  function buildEventLabel(applyInfo, fallback) {
    if (applyInfo?.singleNum) {
      let s = `${applyInfo.singleNum}${applyInfo.singleSuffix}シングル`
      if (applyInfo.singleTitle)  s += `『${applyInfo.singleTitle}』`
      return s
    }
    if (applyInfo?.albumNum) {
      let s = `${applyInfo.albumNum}${applyInfo.albumSuffix}アルバム`
      if (applyInfo.albumTitle)   s += `『${applyInfo.albumTitle}』`
      return s
    }
    if (applyInfo?.isAlbum) {
      let s = 'アルバム'
      if (applyInfo.albumTitle)   s += `『${applyInfo.albumTitle}』`
      return s
    }
    return fallback
  }

  const parser = new DOMParser()

  async function fetchSingleOrder({ id, info: applyInfo }) {
    async function tryFetch() {
      let res
      try { res = await fetch(`/mypage/apply_detail/${id}/`) } catch { return null }
      if (!res.ok) return null
      const html = await res.text()
      if (html.includes('アクセスが集中')) return null
      return html
    }

    let html = await tryFetch()
    // 流量限制通常是短暫的，拉長間隔多重試幾次，減少訂單被靜默跳過、
    // 使用者要重複點好幾次「開始抓取」才能抓齊的情況
    if (html === null) {
      await new Promise(r => setTimeout(r, 4000))
      html = await tryFetch()
    }
    if (html === null) {
      await new Promise(r => setTimeout(r, 8000))
      html = await tryFetch()
    }
    if (html === null) return { id, records: [], failed: true }

    const detailDoc  = parser.parseFromString(html, 'text/html')
    const sourceBase = `https://fortunemusic.jp/mypage/apply_detail/${id}/`
    const aggregated = {}

    detailDoc.querySelectorAll('tbody tr:not(.tblCatLast)').forEach(row => {
      const nameTd = row.querySelector('td:first-child')
      if (!nameTd) return
      const parsed = parseProductName(nameTd.textContent)
      if (!parsed) return

      const quaCells = row.querySelectorAll('td.tdQua')
      const applied  = parseInt((quaCells[0]?.textContent || '').match(/\d+/)?.[0] || '0')
      const won      = parseInt((quaCells[1]?.textContent || '').match(/\d+/)?.[0] || '0')
      const key      = parsed.member_name + parsed.raw_date + parsed.session

      if (aggregated[key]) {
        aggregated[key].applied_count += applied
        aggregated[key].won_count     += won
      } else {
        const eventMonth = parseInt(parsed.raw_date.split('/')[0])
        const eventYear  = applyInfo
          ? (eventMonth < applyInfo.month ? applyInfo.year + 1 : applyInfo.year)
          : new Date().getFullYear()

        const sourceURL    = `${sourceBase}#${encodeURIComponent(parsed.member_name)}|${parsed.raw_date}|${parsed.session}`
        const singleName   = buildEventLabel(applyInfo, parsed.event_name)
        const lotteryRound = applyInfo?.lotteryRound || 0
        const singleNumber = applyInfo?.singleNum ? parseInt(applyInfo.singleNum) : 0

        aggregated[key] = {
          group:         applyInfo?.group || '',
          member_name:   parsed.member_name,
          event_date:    `${eventYear}/${parsed.raw_date}`,
          session:       parsed.session,
          single_number: singleNumber,
          single_name:   singleName,
          lottery_round: lotteryRound,
          applied_count: applied,
          won_count:     won,
          source_url:    sourceURL,
        }
      }
    })

    return { id, records: Object.values(aggregated), failed: false }
  }

  const records = []
  const failedIds = []
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const batch = entries.slice(i, i + CONCURRENCY)
    const batchResults = await Promise.all(batch.map(fetchSingleOrder))
    batchResults.forEach(r => {
      records.push(...r.records)
      if (r.failed) failedIds.push(r.id)
    })
    if (i + CONCURRENCY < entries.length) await new Promise(r => setTimeout(r, 500))
  }

  return { records, failedIds }
}
// ────────────────────────────────────────────────────────────────────────────

// 從 applyInfo 組出 single_name（不需要 detail page）
function buildSingleName(info) {
  if (!info) return null
  if (info.singleNum) {
    let s = `${info.singleNum}${info.singleSuffix}シングル`
    if (info.singleTitle) s += `『${info.singleTitle}』`
    return s
  }
  if (info.albumNum) {
    let s = `${info.albumNum}${info.albumSuffix}アルバム`
    if (info.albumTitle) s += `『${info.albumTitle}』`
    return s
  }
  if (info.isAlbum) {
    let s = 'アルバム'
    if (info.albumTitle) s += `『${info.albumTitle}』`
    return s
  }
  return null
}

async function init() {
  const { version } = chrome.runtime.getManifest()
  document.getElementById('versionBadge').textContent = `v${version}`
  applyGroupConstraints()
  const data = await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])
  if (data[BACKEND_KEY] && data[TOKEN_KEY]) showMain(data[BACKEND_KEY])
  else showSetup()
}

function showSetup() {
  setupPage.style.display = 'block'
  mainPage.style.display  = 'none'
}

function showMain(backendUrl) {
  setupPage.style.display = 'none'
  mainPage.style.display  = 'block'
  statusEl.textContent    = '已連接：' + backendUrl
  statusEl.className      = 'status connected'
}

const progressSection = document.getElementById('progressSection')
const progressLabel   = document.getElementById('progressLabel')
const progressBarFill = document.getElementById('progressBarFill')
const progressPct     = document.getElementById('progressPct')
const progressDetail  = document.getElementById('progressDetail')
const progressTimer   = document.getElementById('progressTimer')
const logList         = document.getElementById('logList')

let timerInterval = null
let timerStart    = null

function formatElapsed(seconds) {
  const m = String(Math.floor(seconds / 60)).padStart(2, '0')
  const s = String(seconds % 60).padStart(2, '0')
  return `${m}:${s}`
}

function startTimer() {
  timerStart = Date.now()
  progressTimer.style.display = 'block'
  progressTimer.textContent = '已執行 00:00'
  timerInterval = setInterval(() => {
    const elapsed = Math.floor((Date.now() - timerStart) / 1000)
    progressTimer.textContent = `已執行 ${formatElapsed(elapsed)}`
  }, 1000)
}

function stopTimer() {
  if (timerInterval) { clearInterval(timerInterval); timerInterval = null }
  progressTimer.style.display = 'none'
  return timerStart ? Math.floor((Date.now() - timerStart) / 1000) : 0
}

function updateProgress(label, current, total, detail) {
  progressSection.style.display = 'flex'
  progressLabel.textContent = '⏳ ' + label
  progressDetail.textContent = detail || ''
  if (total > 0) {
    const pct = Math.min(100, Math.round(current / total * 100))
    progressBarFill.classList.remove('indeterminate')
    progressBarFill.style.width = pct + '%'
    progressPct.textContent = pct + '%'
  } else {
    progressBarFill.classList.add('indeterminate')
    progressBarFill.style.width = ''
    progressPct.textContent = '-'
  }
}

function hideProgress() {
  progressSection.style.display = 'none'
  progressBarFill.classList.remove('indeterminate')
  progressBarFill.style.width = '0%'
}

// 流量限制重試前的等待，一邊倒數一邊更新進度提示，讓使用者看得到「正在自動重試」而不是卡住；
// 每秒檢查一次 isStopping，使用者按「停止」時可以立刻中斷等待
async function waitWithRetryProgress(label, seconds, attempt, maxAttempts, reasonMsg) {
  for (let s = seconds; s > 0; s--) {
    if (isStopping) return
    updateProgress(label, 0, 0, `${reasonMsg}，${s} 秒後自動重試（第 ${attempt}/${maxAttempts} 次）...`)
    await new Promise(r => setTimeout(r, 1000))
  }
}

function buildMismatchWarning(mismatches) {
  if (!mismatches || mismatches.length === 0) return null
  const ids = mismatches.slice(0, 5).map(m => m.id).join(', ') + (mismatches.length > 5 ? ' 等' : '')
  return `${mismatches.length} 筆訂單小計不符，可能漏抓（entry_id: ${ids}）`
}

// 訂單詳情頁多次重試後仍抓不到（通常是流量限制）時的提示，這些訂單尚未存入資料庫，
// 需要靠「補抓遺漏」按鈕（或再次「開始抓取」）才能補齊，不能讓使用者誤以為已經抓完；
// idLabel 讓個握（apply_id）跟花費（entry_id）共用同一套訊息格式
function buildOrderFetchWarning(failedEntries, idLabel = 'apply_id') {
  if (!failedEntries || failedEntries.length === 0) return null
  const ids = failedEntries.slice(0, 5).map(e => e.id).join(', ') + (failedEntries.length > 5 ? ' 等' : '')
  return `${failedEntries.length} 筆訂單因網站流量限制未能抓取成功，尚未存入資料庫，請點下方「補抓遺漏」按鈕重試（${idLabel}: ${ids}）`
}

// addLogEntry 只吃單一 warningMsg，把小計不符 + 抓取失敗兩種警告合併成一則
function combineWarnings(...msgs) {
  const parts = msgs.filter(Boolean)
  return parts.length > 0 ? parts.join('；') : null
}

// summary：不適用「新增 N 筆 · 跳過 M」格式的操作（例：檢查花費金額）自己提供的成功訊息
function addLogEntry(type, newCount, skipCount, errorMsg, stopped = false, elapsed = null, warningMsg = null, summary = null) {
  const empty = logList.querySelector('.log-empty')
  if (empty) empty.remove()

  const now = new Date()
  const t = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0')
  const isError   = !!errorMsg
  const isStopped = stopped && !isError
  const isEmpty   = !errorMsg && !stopped && newCount === 0 && skipCount === 0
  const hasWarning = !isError && !!warningMsg
  const cls  = isError ? 'error' : (isStopped || isEmpty || hasWarning) ? 'warning' : 'success'
  const icon = isError ? '❌' : (isStopped || isEmpty || hasWarning) ? '⚠️' : '✅'
  const timeStr = elapsed !== null ? ` · 耗時 ${formatElapsed(elapsed)}` : ''
  let body = isError   ? errorMsg
    : summary   ? summary
    : isStopped ?`已停止 · 新增 ${newCount} 筆${skipCount > 0 ? ' · 跳過 ' + skipCount : ''}${timeStr}`
    : isEmpty   ? `無新資料${timeStr}`
    : `新增 ${newCount} 筆${skipCount > 0 ? ' · 跳過 ' + skipCount : ''}${timeStr}`
  if (hasWarning) body += `\n⚠️ ${warningMsg}`

  // 訊息裡會夾帶後端或網站回傳的文字，一律用 textContent 放進去，不用 innerHTML（換行靠 CSS pre-line）
  const el = document.createElement('div')
  el.className = 'log-entry ' + cls
  const header = document.createElement('div')
  header.className = 'log-entry-header'
  const left  = document.createElement('span')
  const right = document.createElement('span')
  left.textContent  = icon + ' ' + type
  right.textContent = t
  header.append(left, right)
  const bodyEl = document.createElement('div')
  bodyEl.className = 'log-entry-body'
  bodyEl.textContent = body
  el.append(header, bodyEl)
  logList.insertBefore(el, logList.firstChild)
}

async function pushScrapeLog(backendUrl, scrapeToken, type, newCount, skipCount, error, durationSec = 0) {
  if (!backendUrl || !scrapeToken) return
  try {
    await backendFetch(backendUrl + '/scrape/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scrape_token: scrapeToken, type, new_count: newCount, skip_count: skipCount, error: error || '', duration_sec: durationSec }),
    })
  } catch {}
}

function showResult(type, message) {
  progressSection.style.display = 'flex'
  progressBarFill.classList.remove('indeterminate')
  progressPct.textContent = ''
  progressDetail.textContent = message
  const cfg = {
    error:   { width: '100%', bg: '#dc2626', label: '❌ 錯誤' },
    warning: { width: '100%', bg: '#d97706', label: '⚠️ 發現缺漏' },
    success: { width: '100%', bg: '#059669', label: '✅ 完成' },
    info:    { width: '0%',   bg: '#7c3aed', label: 'ℹ️ 提示' },
  }[type] || { width: '0%', bg: '#7c3aed', label: 'ℹ️ 提示' }
  progressBarFill.style.width = cfg.width
  progressBarFill.style.background = cfg.bg
  progressLabel.textContent = cfg.label
}

function setWaitingMode(on) {
  syncBtn.style.display   = on ? 'none'  : 'block'
  scrapeBtn.style.display = on ? 'block' : 'none'
}

document.getElementById('openAppBtn').addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://fortunemusic.vercel.app/scrape' })
})

document.getElementById('settingsBtn').addEventListener('click', showSetup)

async function waitForTabLoad(tabId, timeout = 8000) {
  return new Promise(resolve => {
    function onUpdated(id, info) {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(onUpdated)
        resolve()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdated); resolve() }, timeout)
  })
}

// fortunemusic.jp tab 復用：有就導航，沒有才開新分頁
async function getOrOpenFortuneMusicTab(path) {
  const tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/*' })
  if (tabs.length > 0) {
    await chrome.tabs.update(tabs[0].id, { url: `https://fortunemusic.jp${path}`, active: true })
    return tabs[0].id
  }
  const tab = await chrome.tabs.create({ url: `https://fortunemusic.jp${path}`, active: true })
  return tab.id
}

// ─── 券面頁（forTUNE meets チケット詳細）：保有数快照，供付款模擬當「已確定」張數 ─────────────
// 透過 executeScript 注入 fortunemusic.jp 分頁執行，必須完全自我包含（見 CLAUDE.md #100）。
// 一張單曲只有一頁券面（不是一張抽選單一頁），列表頁 online_handshake_list 目前只有一兩筆，
// 每次同步全抓一遍成本很低。只回傳單曲（專輯沒有可靠編號，見 CLAUDE.md「單曲 vs 專輯」）。
async function scrapeTicketHoldings() {
  function toHalf(s) {
    return (s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms))
  async function fetchDoc(path) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0) await sleep(4000 * attempt)
      let res
      try { res = await fetch(path) } catch { continue }
      if (res.status === 403) continue
      if (!res.ok) return { error: `${path} 回應 ${res.status}` }
      const html = await res.text()
      if (html.includes('アクセスが集中')) continue
      return { doc: new DOMParser().parseFromString(html, 'text/html') }
    }
    return { error: `${path} 多次重試仍被網站流量限制` }
  }

  // 還沒付款的中選單：「お支払い方法の未登録一覧」上列的応募番号（76-4105-3448305-00），
  // 中間那段是抽選單號 apply_detail id 的尾碼（13448305）。付過款的單已經算進券面保有数，
  // 付款模擬只能讓使用者勾這些還沒付的，否則會重複計算。不依賴版面，直接掃整頁文字比對格式。
  // 讀取失敗時回傳 null（不是空陣列），讓後端分得出「沒有未付款」跟「不知道」
  let unpaidApplySeqs = null
  const unpaid = await fetchDoc('/mypage/payment_request_list/')
  if (!unpaid.error) {
    const text = toHalf(unpaid.doc.body?.textContent || '')
    unpaidApplySeqs = [...new Set([...text.matchAll(/\d{2}-\d{4}-(\d{5,})-\d{2}/g)].map(m => m[1]))]
  }

  const list = await fetchDoc('/mypage/online_handshake_list/')
  if (list.error) return { error: list.error }

  const tickets = []
  const links = [...list.doc.querySelectorAll('a[href*="/mypage/online_handshake_detail/"]')]
  for (const a of links) {
    const title = toHalf(a.textContent.trim())
    const sm = title.match(/(\d+)(st|nd|rd|th)(?:シングル|SG)/)
    if (!sm) continue
    let group = ''
    if (/乃木坂46/.test(title))      group = 'nogizaka46'
    else if (/櫻坂46/.test(title))   group = 'sakurazaka46'
    else if (/日向坂46/.test(title)) group = 'hinatazaka46'
    if (!group) continue
    const titleM = title.match(/[『「](.+?)[』」]/)

    await sleep(500)
    const detail = await fetchDoc(a.getAttribute('href'))
    if (detail.error) return { error: detail.error, tickets, unpaidApplySeqs }

    const slots = []
    detail.doc.querySelectorAll('.js_eventSelect').forEach(block => {
      const dm = toHalf(block.querySelector('.tglHook')?.textContent || '').match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
      if (!dm) return
      const eventDate = `${dm[1]}/${dm[2]}/${dm[3]}`
      block.querySelectorAll('tbody tr').forEach(tr => {
        const cells = tr.querySelectorAll('th, td')
        if (cells.length < 4) return
        const spans = [...cells[0].querySelectorAll('span')].map(s => toHalf(s.textContent).trim())
        const parts = spans.length ? spans : [toHalf(cells[0].textContent).trim()]
        const pm = (parts[0] || '').match(/(\d+)部/)
        if (!pm) return
        slots.push({
          event_date:  eventDate,
          session:     `第${pm[1]}部`,
          time_range:  parts.slice(1).join('').replace(/\s+/g, ''),
          member_name: cells[1].textContent.trim(),
          held_count:  parseInt(toHalf(cells[2].textContent).replace(/[^\d]/g, '')) || 0,
          used_count:  parseInt(toHalf(cells[3].textContent).replace(/[^\d]/g, '')) || 0,
        })
      })
    })
    tickets.push({
      group,
      single_number: parseInt(sm[1]),
      single_name:   `${sm[1]}${sm[2]}シングル${titleM ? `『${titleM[1]}』` : ''}`,
      slots,
    })
  }
  return { tickets, unpaidApplySeqs }
}

// 步驟一：開啟申請列表分頁（復用已開啟的 fortunemusic 分頁）
syncBtn.addEventListener('click', async () => {
  await getOrOpenFortuneMusicTab('/mypage/apply_list/')
  setWaitingMode(true)
  showResult('info',
    '已開啟申請列表頁面。\n\n' +
    '① 如未登入，請在分頁中登入\n' +
    '② 確認看到申請記錄列表後\n' +
    '③ 點「開始抓取」'
  )
})

// 步驟二：逐頁掃描 → 新訂單抓詳情 → 舊訂單更新 title
scrapeBtn.addEventListener('click', async () => {
  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  scrapeBtn.disabled    = true
  scrapeBtn.textContent = '抓取中...'
  isStopping = false
  showStopBtn(true)
  startTimer()

  let totalNew     = 0
  let totalSkipped = 0
  let totalUpdated = 0
  let page         = 1
  let errorMsg     = ''
  let techError    = ''
  let rateLimitRetries = 0
  const MAX_RATE_LIMIT_RETRIES = 3
  const allFailedEntries = []
  let account = null

  try {
    // 分頁被關掉時自動重開（跟全握「開始全握抓取」同一套做法），不用使用者手動再點一次「同步」
    let tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/mypage/apply_list/*' })
    if (tabs.length === 0) {
      const tabId = await getOrOpenFortuneMusicTab('/mypage/apply_list/')
      await waitForTabLoad(tabId)
      tabs = [{ id: tabId }]
    }

    updateProgress('個握抽選', 0, 0, '確認 fortunemusic 登入帳號...')
    const acct = await prepareFortuneMusicAccount(backendUrl, scrapeToken)
    if (acct.error) { errorMsg = acct.error; techError = acct.tech || acct.error }
    else account = acct.account

    while (!errorMsg) {
      if (isStopping) break
      updateProgress('個握抽選', 0, 0, `掃描第 ${page} 頁...`)
      const listResult = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func:   scrapeListPage,
        args:   [page],
      })
      const listData = listResult[0]?.result
      if (!listData)        { errorMsg = '掃描失敗，請確認申請列表頁面是否正常顯示'; techError = '掃描失敗：executeScript 回傳 null'; break }
      if (listData.error) {
        if (listData.rateLimited && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
          rateLimitRetries++
          await waitWithRetryProgress('個握抽選', 12, rateLimitRetries, MAX_RATE_LIMIT_RETRIES, listData.error)
          if (isStopping) break
          continue
        }
        errorMsg = techError = listData.error
        break
      }
      rateLimitRetries = 0
      if (!listData.hasMore) break

      const { orders } = listData

      const checkRes = await backendFetch(`${backendUrl}/scrape/check-orders`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        // 帶上帳號：後端順便把這些單號底下還沒歸屬帳號的舊紀錄標成這個帳號（見 CLAUDE.md #150）
        body:    JSON.stringify({ scrape_token: scrapeToken, order_ids: orders.map(o => o.id), ...account }),
      })
      const checkJson = await checkRes.json()
      if (!checkRes.ok) { errorMsg = fetchErrorMessage(checkJson, '查詢訂單時發生錯誤，請稍後再試'); techError = `check-orders 失敗：HTTP ${checkRes.status}，${checkJson.error || ''}`.trim(); break }

      const newSet      = new Set(checkJson.new_order_ids)
      const existingSet = new Set(checkJson.existing_order_ids)

      const newEntries = orders.filter(o => newSet.has(o.id))
      if (newEntries.length > 0) {
        updateProgress('個握抽選', 0, 0, `第 ${page} 頁：${newEntries.length} 筆新訂單，抓取中...`)
        const detailResult = await chrome.scripting.executeScript({
          target: { tabId: tabs[0].id },
          func:   fetchOrderDetails,
          args:   [newEntries],
        })
        const detailData = detailResult[0]?.result
        if (detailData?.failedIds?.length > 0) {
          allFailedEntries.push(...newEntries.filter(o => detailData.failedIds.includes(o.id)))
        }
        if (detailData?.records?.length > 0) {
          const pushRes = await backendFetch(`${backendUrl}/scrape/push`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ scrape_token: scrapeToken, records: detailData.records, ...account }),
          })
          const pushJson = await pushRes.json()
          if (!pushRes.ok) { errorMsg = fetchErrorMessage(pushJson, '上傳紀錄時發生錯誤，請稍後再試'); techError = `push 失敗：HTTP ${pushRes.status}，${pushJson.error || ''}`.trim(); break }
          totalNew     += pushJson.new_records ?? 0
          totalSkipped += pushJson.skipped     ?? 0
        }
      }

      const titleUpdates = orders
        .filter(o => existingSet.has(o.id))
        .map(o => {
          const singleName = buildSingleName(o.info)
          if (!singleName) return null
          return {
            order_id:      o.id,
            group:         o.info?.group || '',
            single_name:   singleName,
            single_number: o.info?.singleNum ? parseInt(o.info.singleNum) : 0,
          }
        })
        .filter(Boolean)

      if (titleUpdates.length > 0) {
        const updateRes = await backendFetch(`${backendUrl}/scrape/update-titles`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ scrape_token: scrapeToken, updates: titleUpdates }),
        })
        const updateJson = await updateRes.json()
        if (updateRes.ok) totalUpdated += updateJson.updated ?? 0
      }

      page++
    }

    // 抽選紀錄同步完再順便抓券面保有数（付款模擬的「已確定」張數）。這一步失敗不影響抽選紀錄本身，
    // 只在操作記錄顯示警告，不算整次同步失敗
    let ticketWarning = null
    if (!errorMsg && !isStopping) {
      updateProgress('個握抽選', 0, 0, '讀取 forTUNE meets 券面（保有数）...')
      try {
        const ticketResult = await chrome.scripting.executeScript({
          target: { tabId: tabs[0].id },
          func:   scrapeTicketHoldings,
        })
        const ticketData = ticketResult[0]?.result
        if (!ticketData || ticketData.error) {
          ticketWarning = `券面保有数讀取失敗（${ticketData?.error || '未知錯誤'}），付款模擬的「已確定」張數可能不是最新`
        } else {
          const tRes = await backendFetch(`${backendUrl}/scrape/tickets/push`, {
            method:  'POST',
            headers: { 'Content-Type': 'application/json' },
            body:    JSON.stringify({ scrape_token: scrapeToken, tickets: ticketData.tickets, unpaid_apply_seqs: ticketData.unpaidApplySeqs, ...account }),
          })
          if (!tRes.ok) ticketWarning = `券面保有数上傳失敗（HTTP ${tRes.status}），付款模擬的「已確定」張數可能不是最新`
          else if (ticketData.unpaidApplySeqs === null) ticketWarning = "「お支払い方法の未登録一覧」讀取失敗，付款模擬的未付款單可能不是最新"
        }
      } catch (e) {
        ticketWarning = `券面保有数讀取失敗（${e.message}）`
      }
    }

    // 部分訂單多次重試後仍抓不到（通常是流量限制），不能悄悄放過——
    // 併入既有的「補抓遺漏」佇列並顯示按鈕，讓使用者一眼看到還有幾筆沒抓齊、可以直接點按鈕補
    if (allFailedEntries.length > 0) {
      const existingIds = new Set(verifyMissingEntries.map(e => e.id))
      allFailedEntries.forEach(e => { if (!existingIds.has(e.id)) { verifyMissingEntries.push(e); existingIds.add(e.id) } })
      refetchBtn.textContent  = `補抓遺漏 (${verifyMissingEntries.length} 筆)`
      refetchBtn.style.display = 'block'
    }

    const elapsed = stopTimer(); hideProgress()
    addLogEntry('個握抽選', totalNew, totalSkipped, errorMsg || null, isStopping, elapsed, combineWarnings(buildOrderFetchWarning(allFailedEntries), ticketWarning))
    await pushScrapeLog(backendUrl, scrapeToken, '個握抽選', totalNew, totalSkipped, techError || errorMsg, elapsed)
    if (!errorMsg && !isStopping) setWaitingMode(false)
  } catch (e) {
    const elapsed = stopTimer(); hideProgress()
    addLogEntry('個握抽選', totalNew, totalSkipped, '抓取過程發生未預期錯誤，請稍後再試', false, elapsed, buildOrderFetchWarning(allFailedEntries))
    await pushScrapeLog(backendUrl, scrapeToken, '個握抽選', totalNew, totalSkipped, e.message, elapsed)
  } finally {
    scrapeBtn.disabled    = false
    scrapeBtn.textContent = '開始抓取'
    showStopBtn(false)
  }
})

// ─── 全握：直接打 ticket-api.fortunemeets.app ───────────────────────────────

function ordinalSuffix(n) {
  const v = n % 100, d = n % 10
  if (v >= 11 && v <= 13) return 'th'
  return d === 1 ? 'st' : d === 2 ? 'nd' : d === 3 ? 'rd' : 'th'
}

function parseLotteryRound(times) {
  const m = (times || '').match(/(\d+)次/)
  if (!m) return 1.0
  const n = parseFloat(m[1])
  return times.includes('保障') ? n + 0.5 : n
}

// target 是 buildFullTargets() 產生的抓取目標：單曲 { singleNumber: 43, singleName: '43rdシングル', eventKey: '43rd' }、
// 專輯 { singleNumber: 0, singleName: '5thアルバム『My respect』', eventKey: '5thAL' }。
// order_id 用 eventKey 組，單曲的格式跟改版前完全一樣（full:nogizaka46_43rd:...），既有記錄才不會被當成新的重複寫入
// serialMap 是活動設定檔的「獎項名稱 → 1 口要幾張」（見抓取迴圈）。history2 的 item.count 是用掉的序號數（張數），
// 不是口數（實測 43單全員簽名會 count=4、設定檔 serialCount=4，網站顯示「4枚(1口)」；每張單 count 加總 = 用掉的序號數），
// 所以 applied_count 存的一直是張數；serials_per_entry 存每口張數，前端用 張數 ÷ 每口張數 顯示口數。0 = 不知道
function lookupSerialsPerEntry(serialMap, prizeInfo) {
  return serialMap?.[(prizeInfo?.event || '').trim()] || 0
}

function parseFullApiResults(results, target, group, serialMap) {
  const { singleNumber: singleNum, singleName, eventKey } = target
  const recordMap = {}

  for (const item of results) {
    const prizeInfo = item.prizeInfo || {}
    // toHalf() 要在切 ＠ 之前先套用整段字串，切完之後 dateStr 裡的 ＠ 已經變半形 @
    const dateStr = toHalf(prizeInfo.date || '')
    const eventName = toHalf(prizeInfo.event || '')
    const atIdx = dateStr.indexOf('@')
    const eventType = eventName.includes('リアル') ? '実体' : '線上'
    const venue = atIdx >= 0 ? dateStr.slice(atIdx + 1).trim() : ''

    const dm = dateStr.match(/(\d{4})年(\d{1,2})月(\d{1,2})日/)
    if (!dm) continue
    const eventDate = `${dm[1]}/${parseInt(dm[2])}/${parseInt(dm[3])}`

    const session = toHalf(prizeInfo.part || '')
    // 「全員參加」簽名會（prizeId 例："1004_allsign"）沒有 prizeInfo.members，成員固定寫死
    // 「全員」；其他情況維持原本邏輯，沒有 members 就當成異常/不完整資料整筆跳過
    const isAllSign = item.prizeId?.includes('_allsign')
    const memberName = isAllSign
      ? '全員'
      : (prizeInfo.members || [])
          .map(m => toHalf(m).replace(/[\s　]+/g, '').trim()).filter(Boolean).join('・')
    if (!memberName) continue

    const appliedCount = item.count || 0
    // 還沒開獎（result: "抽選中"）時 wonCount 只能先當 0，用 pending 標記起來讓後端統計排除。
    // 判斷要看 result 文字，不能看 resultInfo 是不是 null：落選的項目 resultInfo 也是 null
    // （實測 42單 森平麗心 10/4 第2部：一筆 result "当選" resultInfo {win:1}、一筆 result "落選"
    // resultInfo null），舊版把落選誤判成抽選中，合併後整筆被標 pending、中選的那口跟著從統計消失
    const isPending = item.result ? item.result.includes('抽選中') : !item.resultInfo
    const wonCount = parseInt(item.resultInfo?.win || '0')
    const lotteryRound = parseLotteryRound(prizeInfo.times || '')

    const orderId = `full:${group}_${eventKey}:${item.prizeId}:${memberName}:${lotteryRound}`

    if (recordMap[orderId]) {
      recordMap[orderId].applied_count += appliedCount
      recordMap[orderId].won_count     += wonCount
      if (isPending) recordMap[orderId].pending = true
    } else {
      recordMap[orderId] = {
        order_id:      orderId,
        group,
        single_number: singleNum,
        single_name:   singleName,
        event_key:     eventKey,
        event_type:    eventType,
        venue,
        event_date:    eventDate,
        session,
        member_name:   memberName,
        applied_count: appliedCount,
        won_count:     wonCount,
        pending:       isPending,
        lottery_round: lotteryRound,
        source_url:    '',
        serials_per_entry: lookupSerialsPerEntry(serialMap, prizeInfo),
      }
    }
  }
  return Object.values(recordMap)
}

// 「商品抽選」（生寫/海報等周邊獎品）跟握手/簽名會是不同性質的項目：prizeId 是固定字串
// （如 "p_sign_photo"，不含日期），prizeInfo 沒有 date/part，result 永遠是「抽選中」，讀不到
// 中選/落選，只有申請口數（item.count）有意義。用 prizeId 開頭是不是 "p_" 判斷（不寫死列舉
// 已知的三種，之後網站增加新獎品也能抓到，只是前端顯示名稱對不到會 fallback 顯示原始代碼）
// prizeId 不含活動，同一團體兩張專輯（single_number 都是 0）要靠 event_key（活動代號）分開
function parsePrizeResults(results, target, group, serialMap) {
  const { singleNumber: singleNum, eventKey } = target
  const prizeMap = {}
  for (const item of results) {
    const prizeId = item.prizeId || ''
    if (!prizeId.startsWith('p_')) continue
    const prizeInfo = item.prizeInfo || {}
    const memberName = (prizeInfo.members || [])
      .map(m => toHalf(m).replace(/[\s　]+/g, '').trim()).filter(Boolean).join('・')
    if (!memberName) continue

    const key = `${group}:${eventKey}:${prizeId}:${memberName}`
    const appliedCount = item.count || 0
    if (prizeMap[key]) {
      prizeMap[key].applied_count += appliedCount
    } else {
      prizeMap[key] = {
        group,
        single_number: singleNum,
        event_key:     eventKey,
        prize_code:    prizeId,
        member_name:   memberName,
        applied_count: appliedCount,
        serials_per_entry: lookupSerialsPerEntry(serialMap, prizeInfo),
      }
    }
  }
  return Object.values(prizeMap)
}
// ─────────────────────────────────────────────────────────────────────────────

const FORTUNE_USER_ID_KEY = 'fortuneUserId'

const GROUP_MIN_SINGLE  = { nogizaka46: 25, hinatazaka46: 4, sakurazaka46: 4 }
const GROUP_DEFAULT_END = { nogizaka46: 43, hinatazaka46: 18, sakurazaka46: 16 }

// forTUNE meets 上有全握的專輯（活動代號 = `${group}_${event}`，網址 ticket.fortunemeets.app/{group}/{event}）。
// 2026/12 逐一試過 /data/{group}/{N}{AL|ALBUM|BEST...}/config.json，只有這兩張存在；之後有新專輯要手動加進來。
// 同一團體可以有多張：每張專輯的資料都帶 event_key（活動代號），後端、前端都用它區分（single_number 都是 0）。
// 每次全握抓取都會一起抓所選團體的專輯（不受起訖單曲範圍限制），single_number 存 0，名稱格式跟個握專輯一致
const GROUP_FULL_ALBUMS = {
  nogizaka46:   [{ event: '5thAL', albumNum: 5, name: '5thアルバム『My respect』' }],
  sakurazaka46: [{ event: '2ndAL', albumNum: 2, name: '2ndアルバム『Addiction』' }],
  hinatazaka46: [],
}

// 組出這次要抓的目標（單曲範圍 + 所選團體的全握專輯），依發售日期由舊到新排序，沒有日期的放最後；
// 日期相同或都沒有日期時維持原本順序（單曲號由小到大，專輯在單曲之後）。
// dates 來自後端 /scrape/full/release-dates（後台「單曲名稱」登記的發售日），取不到時就是原本順序
function makeSingleTarget(n) {
  const suffix = ordinalSuffix(n)
  return { singleNumber: n, singleName: `${n}${suffix}シングル`, eventKey: `${n}${suffix}` }
}
function makeAlbumTargets(group) {
  return (GROUP_FULL_ALBUMS[group] ?? []).map(a => ({ singleNumber: 0, singleName: a.name, eventKey: a.event, albumNum: a.albumNum }))
}

// 結束單留空（endNum = 0）時範圍未知、沒辦法事先排序：單曲照舊一路往下抓到連續沒資料
// （state.singlesDone 由抓取迴圈設定），之後再抓專輯
function* openEndedFullTargets(group, startNum, state) {
  for (let n = startNum; !state.singlesDone; n++) yield makeSingleTarget(n)
  yield* makeAlbumTargets(group)
}

function buildFullTargets(group, startNum, endNum, dates) {
  const targets = []
  for (let n = startNum; n <= endNum; n++) targets.push(makeSingleTarget(n))
  targets.push(...makeAlbumTargets(group))

  const albumPrefix = (num) => `${num}${ordinalSuffix(num)}アルバム`
  const dateOf = (t) => {
    if (t.singleNumber > 0) return dates?.singles?.[t.singleNumber] || null
    const prefix = albumPrefix(t.albumNum)
    const hit = (dates?.albums ?? []).find(a => (a.name || '').startsWith(prefix) || (a.org_name || '').startsWith(prefix))
    return hit?.release_date || null
  }

  return targets
    .map((t, i) => ({ ...t, releaseDate: dateOf(t), order: i }))
    .sort((a, b) => {
      if (a.releaseDate && b.releaseDate && a.releaseDate !== b.releaseDate) return a.releaseDate < b.releaseDate ? -1 : 1
      if (!!a.releaseDate !== !!b.releaseDate) return a.releaseDate ? -1 : 1
      return a.order - b.order
    })
}
const fullGroupHintEl   = document.getElementById('fullGroupHint')

function applyGroupConstraints() {
  const group = fullGroupEl.value
  const min   = GROUP_MIN_SINGLE[group] ?? 1
  fullStartEl.min = min
  fullEndEl.min   = min
  if (min > 1) {
    fullStartEl.value = min
    fullEndEl.value    = GROUP_DEFAULT_END[group] ?? min
    const groupLabel = fullGroupEl.options[fullGroupEl.selectedIndex]?.text || group
    fullGroupHintEl.textContent = `ℹ️ ${groupLabel} 最早收錄於系統的資料為 ${min}單。\n起始單最小為 ${min}。`
    fullGroupHintEl.style.display = 'block'
  } else {
    fullGroupHintEl.style.display = 'none'
  }
}

fullGroupEl.addEventListener('change', applyGroupConstraints)

function setFullWaitingMode(on) {
  fullSyncBtn.style.display   = on ? 'none'  : 'block'
  fullScrapeBtn.style.display = on ? 'block' : 'none'
}

// 開啟（或重用既有）ticket.fortunemeets.app 分頁，回傳 tabId；新開分頁時等待載入完成
// （最多 8 秒，避免頁面異常時卡住）。全握同步、開始抓取（分頁被關掉時自動重開）都共用這支
async function openTicketTab(group, num, forceNavigate) {
  const openUrl = `https://ticket.fortunemeets.app/${group}/${num}${ordinalSuffix(num)}#/history`

  const tabs = await chrome.tabs.query({ url: 'https://ticket.fortunemeets.app/*' })
  if (tabs.length > 0) {
    const tabId = tabs[0].id
    if (forceNavigate) await chrome.tabs.update(tabId, { url: openUrl, active: true })
    return tabId
  }

  const tab = await chrome.tabs.create({ url: openUrl, active: true })
  const tabId = tab.id
  await new Promise(resolve => {
    function onUpdated(id, info) {
      if (id === tabId && info.status === 'complete') {
        chrome.tabs.onUpdated.removeListener(onUpdated)
        resolve()
      }
    }
    chrome.tabs.onUpdated.addListener(onUpdated)
    setTimeout(() => { chrome.tabs.onUpdated.removeListener(onUpdated); resolve() }, 8000)
  })
  return tabId
}

// 步驟一：開啟 ticket.fortunemeets.app，確認已登入（lscache-accessToken 存在）
fullSyncBtn.addEventListener('click', async () => {
  const group   = fullGroupEl.value || 'nogizaka46'
  const openNum = parseInt(fullStartEl.value) || parseInt(fullEndEl.value) || 1
  const tabId   = await openTicketTab(group, openNum, true)

  let result
  try {
    result = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const dump = (store) => {
          const out = {}
          for (let i = 0; i < store.length; i++) {
            const k = store.key(i)
            out[k] = store.getItem(k)
          }
          return out
        }
        return {
          local:   dump(localStorage),
          session: dump(sessionStorage),
          cookie:  document.cookie,
        }
      },
    })
  } catch (e) {
    // 分頁剛開還沒載入完（或停在錯誤頁）時 executeScript 會丟例外，沒接住的話按鈕會毫無反應
    showResult('error', `無法讀取 ticket.fortunemeets.app 分頁，請等頁面載入完再按一次「全握同步」\n\n${e.message}`)
    return
  }
  const { local, session, cookie } = result[0]?.result ?? {}

  // forTUNE meets 2026/10 起改成 JWT 驗證：登入後存 lscache-accessToken（呼叫 API 用 Bearer），
  // 舊版的 lscache-id 已不存在。這裡只確認已登入，實際 token 每次抓取時在分頁內現讀（會過期）
  const rawToken = local?.['lscache-accessToken'] ?? null
  const rawUser  = local?.['lscache-userId'] ?? local?.['lscache-id'] ?? session?.['lscache-id'] ?? null
  const userId = rawToken ? (rawUser ? rawUser.replace(/"/g, '') : 'token') : null

  // lscache 的到期欄位：十進位字串，單位是「分鐘」（epoch 起算），跟 JWT exp 一致。
  // 過期的 token 仍會留在 localStorage 裡，先在這裡擋掉，不要等到抓取時才吃 401
  const rawExpiry = local?.['lscache-accessToken-cacheexpiration']
  const expiryMs  = rawExpiry ? parseInt(rawExpiry, 10) * 60000 : null
  if (rawToken && expiryMs && expiryMs <= Date.now()) {
    showResult('error',
      'forTUNE meets 登入已過期。\n\n' +
      '請在剛開啟的 ticket.fortunemeets.app 分頁重新用帳號密碼登入，登入完成後再按一次「全握同步」。')
    return
  }

  if (!userId) {
    const fmt = (obj) => Object.entries(obj ?? {}).map(([k, v]) => `${k}: ${String(v).slice(0, 80)}`).join('\n') || '（空）'
    showResult('error',
      `無法取得登入資訊，請先在此分頁登入 forTUNE meets 後再點「全握同步」。\n\nlocalStorage:\n${fmt(local)}\n\nsessionStorage:\n${fmt(session)}\n\ncookie:\n${(cookie || '（空）').slice(0, 400)}`)
    return
  }

  await chrome.storage.local.set({ [FORTUNE_USER_ID_KEY]: userId })
  setFullWaitingMode(true)
  showResult('info',
    '已連線 ticket.fortunemeets.app。\n\n' +
    '① 選擇團體與單曲範圍\n' +
    '② 點「開始全握抓取」'
  )
})

// 步驟二：透過 ticket.fortunemeets.app tab 執行 fetch（使用瀏覽器 session）
fullScrapeBtn.addEventListener('click', async () => {
  const stored = await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY, FORTUNE_USER_ID_KEY])
  const backendUrl = stored[BACKEND_KEY]
  const scrapeToken = stored[TOKEN_KEY]
  const userId = stored[FORTUNE_USER_ID_KEY]

  if (!userId) {
    showResult('error', '尚未連線，請先點「全握同步」')
    return
  }

  const group    = fullGroupEl.value || 'nogizaka46'
  const startNum = parseInt(fullStartEl.value) || 1
  const endNum   = parseInt(fullEndEl.value)   || 0

  if (endNum > 0 && endNum < startNum) {
    showResult('error', `結束單（${endNum}）不能小於起始單（${startNum}）`)
    return
  }

  // 分頁被關掉（例如使用者關掉網頁、關掉瀏覽器再打開）時，之前存的 userId 還在、session cookie
  // 通常也還有效，只是缺一個活著的分頁讓 fetch 用瀏覽器 session 執行——自動重開，不用使用者
  // 手動再點一次「全握同步」重新走一次確認登入的流程
  const tabId = await openTicketTab(group, startNum)

  fullScrapeBtn.disabled    = true
  fullScrapeBtn.textContent = '抓取中...'
  isStopping = false
  showStopBtn(true)
  startTimer()

  let totalNew = 0, totalSkipped = 0, emptyStreak = 0
  const MAX_EMPTY    = 3
  let errorMsg = '', techError = ''

  // 目前 forTUNE meets 登入的帳號（lscache-userId 就是登入 email，跟 fortunemusic.jp 是同一組帳號）。
  // 在抓資料的同一個分頁現讀，保證跟抓到的資料是同一個帳號；全握 order_id 不含帳號資訊，
  // 後端要靠這個分開同一個使用者底下不同 Fortune 帳號的資料
  let account = null, meetsEmail = ''
  try {
    const r = await chrome.scripting.executeScript({ target: { tabId }, func: () => localStorage.getItem('lscache-userId') })
    meetsEmail = parseLscacheString(r[0]?.result).trim().toLowerCase()
  } catch {}
  if (!EMAIL_RE.test(meetsEmail)) {
    errorMsg  = '無法辨識目前登入的 forTUNE meets 帳號，請在 ticket.fortunemeets.app 重新登入後再點「全握同步」'
    techError = `lscache-userId 不是 email：${meetsEmail.slice(0, 40)}`
  } else {
    const claimed = await claimAccount(backendUrl, scrapeToken, await makeAccount(meetsEmail))
    if (claimed.error) { errorMsg = claimed.error; techError = claimed.tech || claimed.error }
    else account = claimed.account
  }

  // 抓取順序依發售日期（後台「單曲名稱」登記的 titles.release_date），沒有日期的放最後；
  // 取日期失敗不影響抓取，只是退回原本順序（單曲由小到大，專輯最後）
  let releaseDates = null
  if (endNum > 0 && !errorMsg) {
    try {
      const res = await backendFetch(`${backendUrl}/scrape/full/release-dates`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scrape_token: scrapeToken, group }),
      })
      if (res.ok) releaseDates = await res.json()
    } catch {}
  }
  const openEndedState = { singlesDone: false }
  const targets = endNum > 0
    ? buildFullTargets(group, startNum, endNum, releaseDates)
    : openEndedFullTargets(group, startNum, openEndedState)
  const totalTargets = endNum > 0 ? targets.length : 0
  let done = 0

  try {
    for (const target of targets) {
      if (isStopping || errorMsg) break

      const artistEvent = `${group}_${target.eventKey}`
      const isOpenEndedSingle = endNum === 0 && target.singleNumber > 0
      // 沒資料（InternalFailureException 或 results 空陣列）時：範圍未知的單曲累計連續空白數，到上限就停止往下抓單曲
      const markEmpty = () => {
        if (!isOpenEndedSingle) return
        emptyStreak++
        if (emptyStreak >= MAX_EMPTY) openEndedState.singlesDone = true
      }

      updateProgress('全握', done++, totalTargets,
        `正在抓取 ${artistEvent}... 新增 ${totalNew} · 跳過 ${totalSkipped}`)

      let apiResult
      try {
        const execResult = await chrome.scripting.executeScript({
          target: { tabId },
          func: async (event, configPath) => {
            try {
              // 自我包含（會被 executeScript 注入執行，見 #100）：每次現讀 token，避免用到過期的值
              let token = null
              try { token = JSON.parse(localStorage.getItem('lscache-accessToken')) } catch {}
              if (!token) return { status: 401, body: 'no lscache-accessToken' }
              const exp = parseInt(localStorage.getItem('lscache-accessToken-cacheexpiration'), 10)
              if (exp && exp * 60000 <= Date.now()) return { status: 401, body: 'lscache-accessToken expired' }
              const res = await fetch('https://ticket-api.fortunemeets.app/user/history2', {
                headers: { 'x-artist-event': event, 'Authorization': `Bearer ${token}` },
              })
              const body = await res.text()
              // 每個獎項「1 口要幾張」（awards[].serialCount）只在活動設定檔裡，history2 沒有；
              // 獎項 name 跟 history2 的 prizeInfo.event 完全一致（實測乃木坂 30～43+5thAL 231/231 對得上）。
              // 讀不到不影響抓取，只是這次的每口張數記成未知（0）
              let serialMap = null
              try {
                const cfg = await (await fetch(`/data/${configPath}/config.json`)).json()
                serialMap = {}
                for (const app of cfg?.applications || []) {
                  for (const a of app.awards || []) {
                    if (a.name && a.serialCount) serialMap[a.name.trim()] = Number(a.serialCount) || 0
                  }
                }
              } catch {}
              return { status: res.status, body, user: localStorage.getItem('lscache-userId'), serialMap }
            } catch (e) {
              return { status: 0, body: e.message }
            }
          },
          args: [artistEvent, `${group}/${target.eventKey}`],
        })
        apiResult = execResult[0]?.result
      } catch (e) {
        errorMsg = '全握腳本執行失敗，請重新整理頁面後再試'
        techError = `腳本執行錯誤：${e.message}`
        break
      }

      if (!apiResult || apiResult.status === 0) {
        errorMsg = '無法連線至全握服務，請確認網路狀態'
        techError = `網路錯誤：${apiResult?.body ?? '未知'}`
        break
      }
      // JWT 過期／無效時 ticket-api 可能回 401 或 403，兩者都當成要重新登入
      if (apiResult.status === 401 || apiResult.status === 403) {
        await chrome.storage.local.remove(FORTUNE_USER_ID_KEY)
        setFullWaitingMode(false)
        errorMsg = techError = 'forTUNE meets 登入已過期，請在 ticket.fortunemeets.app 重新登入後再點「全握同步」'
        break
      }
      if (apiResult.status === 500) {
        let parsed = null
        try { parsed = JSON.parse(apiResult.body) } catch {}
        if (parsed?.error === 'InternalFailureException') {
          markEmpty()
          continue
        }
        errorMsg = `全握服務暫時無法使用（${artistEvent}），請稍後再試`
        techError = `API 錯誤：500（${artistEvent}）\n${apiResult.body.slice(0, 200)}`
        break
      }
      // 抓到一半在分頁裡換了帳號登入：這筆資料已經不是開始時確認過的帳號，不能用舊的帳號身分上傳
      if (apiResult.user != null && parseLscacheString(apiResult.user).trim().toLowerCase() !== meetsEmail) {
        errorMsg = techError = 'forTUNE meets 登入帳號在抓取途中變更，已停止。請重新點「開始全握抓取」'
        break
      }
      if (apiResult.status !== 200) {
        errorMsg = `全握服務回應異常（${artistEvent}），請稍後再試`
        techError = `API 錯誤：${apiResult.status}（${artistEvent}）\n${apiResult.body.slice(0, 200)}`
        break
      }

      let data
      try { data = JSON.parse(apiResult.body) } catch { errorMsg = '全握資料格式異常，請稍後再試'; techError = 'JSON 解析失敗'; break }
      if (data.error) { errorMsg = '全握 API 回傳錯誤，請稍後再試'; techError = data.message || 'API 錯誤'; break }

      const results = data.results || []
      // 登錄過的序號：used = 已拿去應募、unused = 已登錄還沒應募，全握花費用 used + unused 的總數 × 單價計算。
      // 只算買 CD 拿到的序號（一組就是一張 CD）：類型以「応募シリアル」結尾、但不含「優先」。
      // 「１次応募者優先応募シリアル」是一次抽選落選後網站另外給的再抽選機會，不是另外花錢買的，不能算進花費；
      // 限定盤會有「初回仕様限定盤応募シリアル」這種前綴（實測乃木坂 38單 8 組全是這種），原本只認完全等於
      // 「応募シリアル」，38單序號數變成 0、花費整張算成 0（見 CLAUDE.md #143）。只送筆數，不送序號本身
      const isPaidSerial = s => {
        const type = toHalf(s?.type || '').trim()
        return type.endsWith('応募シリアル') && !type.includes('優先')
      }
      const usedCount    = (data.used   || []).filter(isPaidSerial).length
      const unusedCount  = (data.unused || []).filter(isPaidSerial).length
      if (results.length === 0 && usedCount + unusedCount === 0) {
        markEmpty()
        continue
      }
      if (isOpenEndedSingle) emptyStreak = 0

      const serialMap = apiResult.serialMap || {}
      const records = results.length > 0 ? parseFullApiResults(results, target, group, serialMap) : []
      const prizes  = results.length > 0 ? parsePrizeResults(results, target, group, serialMap) : []
      const serials = [{
        group,
        single_number: target.singleNumber,
        single_name:   target.singleName,
        event_key:     target.eventKey,
        used_count:    usedCount,
        unused_count:  unusedCount,
      }]
      {
        const pushRes = await backendFetch(`${backendUrl}/scrape/full/push`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ scrape_token: scrapeToken, records, prizes, serials, ...account }),
        })
        const pushJson = await pushRes.json()
        if (!pushRes.ok) { errorMsg = fetchErrorMessage(pushJson, '上傳紀錄時發生錯誤，請稍後再試'); techError = `full/push 失敗：HTTP ${pushRes.status}，${pushJson.error || ''}`.trim(); break }
        totalNew     += pushJson.new_records ?? 0
        totalSkipped += pushJson.skipped     ?? 0
      }
    }

    const elapsed = stopTimer(); hideProgress()
    addLogEntry('全握', totalNew, totalSkipped, errorMsg || null, isStopping, elapsed)
    await pushScrapeLog(backendUrl, scrapeToken, '全握', totalNew, totalSkipped, techError || errorMsg, elapsed)
    if (!errorMsg && !isStopping) setFullWaitingMode(false)
  } catch (e) {
    const elapsed = stopTimer(); hideProgress()
    addLogEntry('全握', totalNew, totalSkipped, '抓取過程發生未預期錯誤，請稍後再試', false, elapsed)
    await pushScrapeLog(backendUrl, scrapeToken, '全握', totalNew, totalSkipped, e.message, elapsed)
  } finally {
    fullScrapeBtn.disabled    = false
    fullScrapeBtn.textContent = '開始全握抓取'
    showStopBtn(false)
  }
})

// ─── 購入記錄：掃描 entry_list ───────────────────────────────────────────────
async function scrapeEntryListPage() {
  function toHalf(s) {
    return (s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  }

  const doc = document
  const _url   = window.location.href
  const _title = document.title
  const _body  = document.body?.innerText?.slice(0, 300) || ''

  if (doc.querySelector('[name="login_form"], input[type="password"]'))
    return { error: '頁面顯示登入表單，請先登入後再點「開始抓取」', _url, _title, _body }

  // 花費列表頁翻頁是點連結+等頁面載入（不是自己發 fetch），沒有 HTTP status 可以直接檢查，
  // 只能靠頁面內容判斷是不是被流量限制擋下——不檢查的話，被擋的頁面會被誤判成「沒有更多資料」
  // 而不是「被擋」而靜默結束（見 CLAUDE.md #106）
  if ((document.body?.innerText || '').includes('アクセスが集中'))
    return { error: '網站流量限制，將自動重試', rateLimited: true, _url, _title, _body }

  const entries = []
  const seen = {}

  doc.querySelectorAll('a[href]').forEach(a => {
    const m = (a.getAttribute('href') || '').match(/\/mypage\/entry_detail\/(\d+)\/?/)
    if (!m) return
    const urlId       = m[1]            // URL 數字 ID（用於 fetch detail page）
    const orderNumber = a.textContent.trim()  // 訂單號碼（唯一識別，dedup 用）
    if (!orderNumber || seen[orderNumber]) return
    seen[orderNumber] = true
    const row = a.closest('tr')
    if (!row) { entries.push({ id: orderNumber, urlId, info: { orderNumber } }); return }

    let appliedAt = '', description = ''
    row.querySelectorAll('td').forEach(td => {
      const hdg = td.querySelector('span.hdg')
      if (hdg?.textContent.trim() === '申込日時') {
        appliedAt = td.textContent.replace('申込日時', '').trim()
      }
      if (!td.querySelector('span.hdg') && !td.querySelector('a[href*="entry_detail"]')) {
        const t = td.textContent.trim()
        if (t) description = toHalf(t)
      }
    })

    // イベント名 td 有 span.hdg，直接用整行 textContent 做全部比對
    const rowText = toHalf(row.textContent || '')

    const info = { orderNumber, appliedAt, description }
    const sm = rowText.match(/(\d+)(st|nd|rd|th)(?:シングル|SG)/)
    // 網站對專輯的顯示方式不一致，有時寫「2ndアルバム」（片假名），有時寫「2nd Album」（羅馬字），
    // 兩種都要能辨識，否則沒對到的那種會 fallback 回傳整段原始文字（見 CLAUDE.md #103）
    const am = rowText.match(/(\d+)(st|nd|rd|th)\s*(?:アルバム|Album)/i)
    const titleM = rowText.match(/[『「](.+?)[』」]/)
    const rm = rowText.match(/第(\d+)次/)
    if (rm) info.lotteryRound = parseInt(rm[1])
    if (sm) {
      info.singleNum = sm[1]; info.singleSuffix = sm[2]
      if (titleM) info.singleTitle = titleM[1]
    } else if (am || /アルバム|Album/i.test(rowText)) {
      info.isAlbum = true
      if (am) { info.albumNum = am[1]; info.albumSuffix = am[2] }
      if (titleM) info.albumTitle = titleM[1]
    }
    if (/乃木坂46/.test(rowText))      info.group = 'nogizaka46'
    else if (/櫻坂46/.test(rowText))   info.group = 'sakurazaka46'
    else if (/日向坂46/.test(rowText)) info.group = 'hinatazaka46'

    entries.push({ id: orderNumber, urlId, info })
  })

  const nextLink = Array.from(doc.querySelectorAll('a[href*="/mypage/entry_list/?page="]'))
    .find(a => a.textContent.trim() === '次へ')
  const nextUrl  = nextLink ? nextLink.getAttribute('href') : null

  if (entries.length === 0) return { entries: [], hasMore: false, nextUrl, _url, _title, _body }
  return { entries, hasMore: true, nextUrl, _url, _title, _body }
}

// entry_detail から明細を取得（4 個並行）
async function fetchEntryDetailItems(entries) {
  const CONCURRENCY = 1
  const itemRe = /^(.+?)【(\d{1,2}\/\d{1,2})[^】]*(第?\d+部)】/
  const parser = new DOMParser()
  function toHalf(s) {
    return (s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
  }
  // normalizeSession 是 popup.js 外層函式，但這個函式會透過 chrome.scripting.executeScript
  // 整包序列化注入頁面獨立執行，帶不到外層作用域，所以在這裡內建一份自己的版本
  function normalizeSession(s) {
    if (!s) return s
    return s.startsWith('第') ? s : '第' + s
  }

  function buildSingleName(info) {
    if (!info) return ''
    if (info.singleNum) {
      let s = `${info.singleNum}${info.singleSuffix}シングル`
      if (info.singleTitle) s += `『${info.singleTitle}』`
      return s
    }
    if (info.isAlbum) {
      let s = info.albumNum ? `${info.albumNum}${info.albumSuffix}アルバム` : 'アルバム'
      if (info.albumTitle) s += `『${info.albumTitle}』`
      return s
    }
    // 不符合シングル/アルバム規則時（如 DVD/寫真集發售紀念等個握商品），
    // fallback 回傳 entry_list 抓到的原始商品名稱，避免變成空字串
    return info.description || ''
  }

  async function fetchSingle({ id, urlId, info }) {
    const url = `/mypage/entry_detail/${urlId || id}/`
    async function tryFetch() {
      let res
      try { res = await fetch(url) } catch { return null }
      if (res.status === 403 || res.status === 503) return null
      if (!res.ok) return null
      return await res.text()
    }
    let html = await tryFetch()
    if (html === null) {
      await new Promise(r => setTimeout(r, 15000))
      html = await tryFetch()
    }
    if (html === null) {
      await new Promise(r => setTimeout(r, 15000))
      html = await tryFetch()
    }
    if (html === null) return { id, items: [], mismatch: null, failed: true }
    const doc = parser.parseFromString(html, 'text/html')
    const aggregated = {}

    let appliedYear = new Date().getFullYear()
    let appliedMonth = new Date().getMonth() + 1
    if (info?.appliedAt) {
      const dm = info.appliedAt.match(/(\d{4})-(\d{1,2})-/)
      if (dm) { appliedYear = parseInt(dm[1]); appliedMonth = parseInt(dm[2]) }
    }

    doc.querySelectorAll('tbody tr').forEach(row => {
      const firstTd = row.querySelector('td:first-child')
      if (!firstTd) return
      const text = toHalf(firstTd.textContent.trim())
      const m = text.match(itemRe)
      if (!m) return

      const memberName = m[1].trim().replace(/[\s　]+/g, '')
      const rawDate    = m[2]
      const session    = normalizeSession(m[3])

      // 単価
      let unitPrice = 0
      row.querySelectorAll('td.tdAmo').forEach(td => {
        if (td.querySelector('span.hdg')) {
          const n = td.textContent.replace(/[^0-9]/g, '')
          if (n) unitPrice = parseInt(n)
        }
      })

      // 数量
      const quaTd  = row.querySelector('td.tdQua')
      const qtyStr = (quaTd?.textContent || '').replace(/[^0-9]/g, '')
      const quantity = parseInt(qtyStr) || 1
      const subtotal = unitPrice * quantity

      // 同張訂單內相同 member+date+session 視為同一筆，加總 quantity/subtotal 後只送一筆
      // （避免後端 item_key 去重時把第二筆當成「已存在」而漏算金額）
      const key = memberName + rawDate + session
      if (aggregated[key]) {
        aggregated[key].quantity += quantity
        aggregated[key].subtotal += subtotal
        return
      }

      const eventMonth = parseInt(rawDate.split('/')[0])
      const eventYear  = eventMonth < appliedMonth ? appliedYear + 1 : appliedYear

      aggregated[key] = {
        entry_id:      id,
        group:         info?.group || '',
        order_number:  info?.orderNumber || '',
        member_name:   memberName,
        event_date:    `${eventYear}/${rawDate}`,
        session,
        single_number: info?.singleNum ? parseInt(info.singleNum) : 0,
        single_name:   buildSingleName(info),
        lottery_round: info?.lotteryRound || 0,
        unit_price:    unitPrice,
        quantity,
        subtotal,
        applied_at:    info?.appliedAt || '',
      }
    })

    const items = Object.values(aggregated)

    // 用頁面上顯示的「小計」跟解析出的 items 加總比對，抓出漏抓/誤抓的訂單
    let declaredSubtotal = null
    doc.querySelectorAll('span.hdg').forEach(span => {
      if (span.textContent.trim() !== '小計') return
      const n = (span.parentElement?.textContent || '').replace(/[^0-9]/g, '')
      if (n) declaredSubtotal = parseInt(n)
    })
    const actualSubtotal = items.reduce((sum, it) => sum + it.subtotal, 0)
    const mismatch = (declaredSubtotal !== null && declaredSubtotal !== actualSubtotal)
      ? { id, declared: declaredSubtotal, actual: actualSubtotal }
      : null

    return { id, items, mismatch, failed: false }
  }

  const purchases = []
  const mismatches = []
  const failedIds = []
  for (let i = 0; i < entries.length; i += CONCURRENCY) {
    const batch = entries.slice(i, i + CONCURRENCY)
    const results = await Promise.all(batch.map(fetchSingle))
    results.forEach(r => {
      purchases.push(...r.items)
      if (r.mismatch) mismatches.push(r.mismatch)
      if (r.failed) failedIds.push(r.id)
    })
    if (i + CONCURRENCY < entries.length) await new Promise(r => setTimeout(r, 2000))
  }
  return { purchases, mismatches, failedIds }
}
// ─────────────────────────────────────────────────────────────────────────────

function setPurchaseWaitingMode(on) {
  purchaseSyncBtn.style.display   = on ? 'none'  : 'block'
  purchaseScrapeBtn.style.display = on ? 'block' : 'none'
}

// 步驟一：開啟購入記錄分頁（復用已開啟的 fortunemusic 分頁）
purchaseSyncBtn.addEventListener('click', async () => {
  await getOrOpenFortuneMusicTab('/mypage/entry_list/')
  setPurchaseWaitingMode(true)
  showResult('info',
    '已開啟購入記錄頁面。\n\n' +
    '① 如未登入，請先登入\n' +
    '② 確認可看到購入記錄後\n' +
    '③ 點「開始抓取」'
  )
})

// 步驟二：先掃完所有列表頁收集 entry，再集中抓 detail（避免 detail fetch 觸發 rate limit 導致列表翻頁 403）
purchaseScrapeBtn.addEventListener('click', async () => {
  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  purchaseScrapeBtn.disabled    = true
  purchaseScrapeBtn.textContent = '抓取中...'
  isStopping = false
  showStopBtn(true)
  startTimer()

  let totalNew = 0, totalSkipped = 0, page = 1, errorMsg = '', techError = ''
  const allMismatches = []
  const allFailedEntries = []
  let rateLimitRetries = 0
  const MAX_RATE_LIMIT_RETRIES = 3
  let account = null

  try {
    // 分頁被關掉時自動重開（跟全握「開始全握抓取」同一套做法），不用使用者手動再點一次「同步」
    let tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/mypage/entry_list/*' })
    if (tabs.length === 0) {
      const tabId = await getOrOpenFortuneMusicTab('/mypage/entry_list/')
      await waitForTabLoad(tabId)
      tabs = [{ id: tabId }]
    }

    updateProgress('個握花費', 0, 0, '確認 fortunemusic 登入帳號...')
    const acct = await prepareFortuneMusicAccount(backendUrl, scrapeToken)
    if (acct.error) { errorMsg = acct.error; techError = acct.tech || acct.error }
    else account = acct.account

    // 階段一：掃描所有列表頁（不做任何 detail fetch）
    const allEntries = []
    while (!errorMsg) {
      if (isStopping) break
      updateProgress('個握花費', 0, 0, `掃描列表第 ${page} 頁...（已收集 ${allEntries.length} 筆）`)
      const listResult = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func:   scrapeEntryListPage,
        args:   [],
      })
      const listData = listResult[0]?.result
      if (!listData)      { errorMsg = '掃描失敗，請確認購入記錄頁面是否正常顯示'; techError = '掃描失敗：executeScript 回傳 null'; break }
      if (listData.error) {
        if (listData.rateLimited && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
          rateLimitRetries++
          await waitWithRetryProgress('個握花費', 12, rateLimitRetries, MAX_RATE_LIMIT_RETRIES, listData.error)
          if (isStopping) break
          // 花費列表頁是點連結翻頁、頁面已經載入在分頁裡，不是每次重試都會發新的 fetch，
          // 純等待不會讓被擋的頁面內容變新鮮，要重新整理分頁才能真的重試
          await chrome.tabs.reload(tabs[0].id)
          await waitForTabLoad(tabs[0].id)
          continue
        }
        errorMsg = listData.error; techError = `${listData.error} | URL:${listData._url} | title:${listData._title} | body:${listData._body}`
        break
      }
      rateLimitRetries = 0
      if (!listData.hasMore) break

      allEntries.push(...listData.entries)
      if (!listData.nextUrl) break

      await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func: (href) => {
          const link = document.querySelector(`a[href="${href}"]`)
            || Array.from(document.querySelectorAll('a[href*="/mypage/entry_list/?page="]'))
               .find(a => a.textContent.trim() === '次へ')
          if (link) link.click()
        },
        args: [listData.nextUrl],
      })
      await waitForTabLoad(tabs[0].id)
      await new Promise(r => setTimeout(r, 1000))
      page++
    }

    // 階段二：查重
    if (!errorMsg && !isStopping && allEntries.length > 0) {
      updateProgress('個握花費', 0, 0, `比對 ${allEntries.length} 筆...`)
      const checkRes = await backendFetch(`${backendUrl}/scrape/check-entries`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scrape_token: scrapeToken, entry_ids: allEntries.map(e => e.id) }),
      })
      const checkJson = await checkRes.json()
      if (!checkRes.ok) {
        errorMsg = fetchErrorMessage(checkJson, '查詢花費記錄時發生錯誤，請稍後再試')
        techError = `check-entries 失敗：HTTP ${checkRes.status}，${checkJson.error || ''}`.trim()
      } else {
        const newSet     = new Set(checkJson.new_entry_ids)
        const newEntries = allEntries.filter(e => newSet.has(e.id))
        totalSkipped     = allEntries.length - newEntries.length

        // 階段三：抓取新訂單明細
        if (newEntries.length > 0) {
          updateProgress('個握花費', 0, 0, `抓取 ${newEntries.length} 筆新記錄明細...`)
          const detailResult = await chrome.scripting.executeScript({
            target: { tabId: tabs[0].id },
            func:   fetchEntryDetailItems,
            args:   [newEntries],
          })
          const detailData = detailResult[0]?.result
          if (detailData?.mismatches?.length > 0) allMismatches.push(...detailData.mismatches)
          if (detailData?.failedIds?.length > 0) {
            allFailedEntries.push(...newEntries.filter(e => detailData.failedIds.includes(e.id)))
          }
          if (detailData?.purchases?.length > 0) {
            const pushRes = await backendFetch(`${backendUrl}/scrape/purchases/push`, {
              method:  'POST',
              headers: { 'Content-Type': 'application/json' },
              body:    JSON.stringify({ scrape_token: scrapeToken, purchases: detailData.purchases, ...account }),
            })
            const pushJson = await pushRes.json()
            if (!pushRes.ok) {
              errorMsg = fetchErrorMessage(pushJson, '上傳花費記錄時發生錯誤，請稍後再試')
              techError = `purchases/push 失敗：HTTP ${pushRes.status}，${pushJson.error || ''}`.trim()
            } else {
              totalNew      = pushJson.new_purchases ?? 0
              totalSkipped += pushJson.skipped       ?? 0
            }
          }
        }
      }
    }

    // 部分訂單多次重試後仍抓不到（通常是流量限制），併入既有的「補抓遺漏」佇列並顯示按鈕，
    // 讓使用者一眼看到還有幾筆沒抓齊、可以直接點按鈕補（跟個握抽選同一套做法）
    if (allFailedEntries.length > 0) {
      const existingIds = new Set(verifyPurchaseMissingEntries.map(e => e.id))
      allFailedEntries.forEach(e => { if (!existingIds.has(e.id)) { verifyPurchaseMissingEntries.push(e); existingIds.add(e.id) } })
      refetchPurchaseBtn.textContent  = `補抓遺漏 (${verifyPurchaseMissingEntries.length} 筆)`
      refetchPurchaseBtn.style.display = 'block'
    }

    const elapsed = stopTimer(); hideProgress()
    const warningMsg = combineWarnings(buildMismatchWarning(allMismatches), buildOrderFetchWarning(allFailedEntries, 'entry_id'))
    addLogEntry('個握花費', totalNew, totalSkipped, errorMsg || null, isStopping, elapsed, warningMsg)
    await pushScrapeLog(backendUrl, scrapeToken, '個握花費', totalNew, totalSkipped, techError || errorMsg, elapsed)
    chrome.tabs.update(tabs[0].id, { url: 'https://fortunemusic.jp/mypage/entry_list/' })
    if (!errorMsg && !isStopping) setPurchaseWaitingMode(false)
  } catch (e) {
    const elapsed = stopTimer(); hideProgress()
    addLogEntry('個握花費', totalNew, totalSkipped, '抓取過程發生未預期錯誤，請稍後再試', false, elapsed, combineWarnings(buildMismatchWarning(allMismatches), buildOrderFetchWarning(allFailedEntries, 'entry_id')))
    await pushScrapeLog(backendUrl, scrapeToken, '個握花費', totalNew, totalSkipped, e.message, elapsed)
  } finally {
    purchaseScrapeBtn.disabled    = false
    purchaseScrapeBtn.textContent = '開始抓取'
    showStopBtn(false)
  }
})

// ─── 驗證完整性 ──────────────────────────────────────────────────────────────
verifyBtn.addEventListener('click', async () => {
  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  const tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/mypage/apply_list/*' })
  if (tabs.length === 0) {
    await getOrOpenFortuneMusicTab('/mypage/apply_list/')
    showResult('info', '已開啟申請列表頁面。\n確認已登入後，再點「驗證完整性」')
    return
  }

  verifyBtn.disabled = true
  refetchBtn.style.display = 'none'
  verifyMissingEntries = []
  isStopping = false
  showStopBtn(true)

  let page = 1
  const allOrders = []
  let errorMsg = ''
  let rateLimitRetries = 0
  const MAX_RATE_LIMIT_RETRIES = 3
  let account = null

  try {
    // 盡量帶上帳號讓後端順便認領舊紀錄（見 CLAUDE.md #150）；讀不到帳號不影響驗證本身
    updateProgress('驗證完整性', 0, 0, '確認 fortunemusic 登入帳號...')
    const acct = await prepareFortuneMusicAccount(backendUrl, scrapeToken)
    if (!acct.error) account = acct.account

    while (true) {
      if (isStopping) break
      updateProgress('驗證完整性', 0, 0, `掃描第 ${page} 頁...（已找到 ${allOrders.length} 筆）`)

      const listResult = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func:   scrapeListPage,
        args:   [page],
      })
      const listData = listResult[0]?.result
      if (!listData)       { errorMsg = '掃描失敗，無法取得結果'; break }
      if (listData.error) {
        if (listData.rateLimited && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
          rateLimitRetries++
          await waitWithRetryProgress('驗證完整性', 12, rateLimitRetries, MAX_RATE_LIMIT_RETRIES, listData.error)
          if (isStopping) break
          continue
        }
        errorMsg = listData.error
        break
      }
      rateLimitRetries = 0
      if (!listData.hasMore) break

      allOrders.push(...listData.orders)
      page++
    }

    if (!errorMsg && !isStopping) {
      updateProgress('驗證完整性', 0, 0, `比對 ${allOrders.length} 筆訂單...`)

      const checkRes = await backendFetch(`${backendUrl}/scrape/check-orders`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scrape_token: scrapeToken, order_ids: allOrders.map(o => o.id), ...account }),
      })
      const checkJson = await checkRes.json()

      if (!checkRes.ok) {
        errorMsg = fetchErrorMessage(checkJson, checkJson.error || '比對失敗')
      } else {
        const newSet = new Set(checkJson.new_order_ids || [])
        verifyMissingEntries = allOrders.filter(o => newSet.has(o.id))
        const missing = verifyMissingEntries.length
        const total   = allOrders.length

        hideProgress()
        if (missing === 0) {
          showResult('success', `網站共 ${total} 筆訂單，全數已在 DB 中 ✓`)
        } else {
          showResult('warning', `網站共 ${total} 筆 · DB 缺少 ${missing} 筆`)
          refetchBtn.textContent  = `補抓遺漏 (${missing} 筆)`
          refetchBtn.style.display = 'block'
        }
      }
    }

    if (isStopping) {
      hideProgress()
      showResult('info', `已停止，掃描到第 ${page} 頁（共 ${allOrders.length} 筆）`)
    }
    if (errorMsg) {
      hideProgress()
      showResult('error', errorMsg)
    }
  } catch (e) {
    hideProgress()
    showResult('error', e.message)
  } finally {
    verifyBtn.disabled = false
    showStopBtn(false)
  }
})

// ─── 補抓遺漏 ────────────────────────────────────────────────────────────────
refetchBtn.addEventListener('click', async () => {
  if (verifyMissingEntries.length === 0) return

  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  const tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/*' })
  if (tabs.length === 0) {
    showResult('error', '找不到 fortunemusic.jp 分頁，請先點「驗證完整性」開啟頁面')
    return
  }

  refetchBtn.disabled = true
  isStopping = false
  showStopBtn(true)
  startTimer()

  const entries    = [...verifyMissingEntries]
  const BATCH      = 4
  let totalNew = 0, totalSkipped = 0, errorMsg = '', techError = ''
  const allFailedEntries = []

  try {
    const acct = await prepareFortuneMusicAccount(backendUrl, scrapeToken)
    if (acct.error) { errorMsg = acct.error; techError = acct.tech || acct.error }
    const account = acct.account

    for (let i = 0; !errorMsg && i < entries.length; i += BATCH) {
      if (isStopping) break
      const batch = entries.slice(i, i + BATCH)

      updateProgress('補抓遺漏', i, entries.length,
        `${i + 1}～${Math.min(i + BATCH, entries.length)} / ${entries.length} 筆`)

      const detailResult = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func:   fetchOrderDetails,
        args:   [batch],
      })
      const detailData = detailResult[0]?.result
      if (detailData?.failedIds?.length > 0) {
        allFailedEntries.push(...batch.filter(o => detailData.failedIds.includes(o.id)))
      }
      if (detailData?.records?.length > 0) {
        const pushRes = await backendFetch(`${backendUrl}/scrape/push`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ scrape_token: scrapeToken, records: detailData.records, ...account }),
        })
        const pushJson = await pushRes.json()
        if (!pushRes.ok) { errorMsg = fetchErrorMessage(pushJson, '上傳紀錄時發生錯誤，請稍後再試'); techError = `push 失敗：HTTP ${pushRes.status}，${pushJson.error || ''}`.trim(); break }
        totalNew     += pushJson.new_records ?? 0
        totalSkipped += pushJson.skipped     ?? 0
      }
    }

    const elapsed = stopTimer(); hideProgress()
    addLogEntry('補抓遺漏', totalNew, totalSkipped, errorMsg || null, isStopping, elapsed, buildOrderFetchWarning(allFailedEntries))
    await pushScrapeLog(backendUrl, scrapeToken, '補抓遺漏', totalNew, totalSkipped, techError || errorMsg, elapsed)

    // 保留這輪仍然失敗的訂單在佇列裡，而不是不管有沒有抓齊都清空——
    // 否則使用者會誤以為已經補完，實際上那幾筆還是沒進資料庫
    if (!errorMsg && !isStopping) {
      verifyMissingEntries = allFailedEntries
      if (verifyMissingEntries.length === 0) refetchBtn.style.display = 'none'
    }
  } catch (e) {
    const elapsed = stopTimer(); hideProgress()
    addLogEntry('補抓遺漏', totalNew, totalSkipped, '補抓過程發生未預期錯誤，請稍後再試', false, elapsed, buildOrderFetchWarning(allFailedEntries))
    await pushScrapeLog(backendUrl, scrapeToken, '補抓遺漏', totalNew, totalSkipped, e.message, elapsed)
  } finally {
    refetchBtn.disabled     = false
    refetchBtn.textContent  = `補抓遺漏 (${verifyMissingEntries.length} 筆)`
    showStopBtn(false)
  }
})

// ─── 花費記錄：驗證完整性 ────────────────────────────────────────────────────
// 從目前的購入記錄分頁開始一路點「次へ」，收集全部購入記錄訂單（驗證完整性、檢查花費金額共用）。
// 回傳 { entries, errorMsg, page }；使用者按停止時 entries 是到目前為止掃到的部分
async function scanAllPurchaseEntries(tabId, label) {
  let page = 1
  const entries = []
  let errorMsg = ''
  let rateLimitRetries = 0
  const MAX_RATE_LIMIT_RETRIES = 3

  while (true) {
    if (isStopping) break
    updateProgress(label, 0, 0, `掃描第 ${page} 頁...（已找到 ${entries.length} 筆）`)

    const listResult = await chrome.scripting.executeScript({
      target: { tabId },
      func:   scrapeEntryListPage,
      args:   [],
    })
    const listData = listResult[0]?.result
    if (!listData)       { errorMsg = '掃描失敗，無法取得結果'; break }
    if (listData.error) {
      if (listData.rateLimited && rateLimitRetries < MAX_RATE_LIMIT_RETRIES) {
        rateLimitRetries++
        await waitWithRetryProgress(label, 12, rateLimitRetries, MAX_RATE_LIMIT_RETRIES, listData.error)
        if (isStopping) break
        await chrome.tabs.reload(tabId)
        await waitForTabLoad(tabId)
        continue
      }
      errorMsg = listData.error
      break
    }
    rateLimitRetries = 0
    if (!listData.hasMore) break

    entries.push(...listData.entries)

    if (!listData.nextUrl) break

    await chrome.scripting.executeScript({
      target: { tabId },
      func: (href) => {
        const link = document.querySelector(`a[href="${href}"]`)
          || Array.from(document.querySelectorAll('a[href*="/mypage/entry_list/?page="]'))
             .find(a => a.textContent.trim() === '次へ')
        if (link) link.click()
      },
      args: [listData.nextUrl],
    })
    await waitForTabLoad(tabId)
    await new Promise(r => setTimeout(r, 1000))

    page++
  }
  return { entries, errorMsg, page }
}

verifyPurchaseBtn.addEventListener('click', async () => {
  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  const tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/mypage/entry_list/*' })
  if (tabs.length === 0) {
    await getOrOpenFortuneMusicTab('/mypage/entry_list/')
    showResult('info', '已開啟購入記錄頁面。\n確認已登入後，再點「驗證完整性」')
    return
  }

  verifyPurchaseBtn.disabled = true
  refetchPurchaseBtn.style.display = 'none'
  verifyPurchaseMissingEntries = []
  isStopping = false
  showStopBtn(true)
  startTimer()

  try {
    const { entries: allEntries, errorMsg: scanError, page } = await scanAllPurchaseEntries(tabs[0].id, '驗證個握花費完整性')
    let errorMsg = scanError

    if (!errorMsg && !isStopping) {
      updateProgress('驗證個握花費完整性', 0, 0, `比對 ${allEntries.length} 筆記錄...`)

      const checkRes = await backendFetch(`${backendUrl}/scrape/check-entries`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scrape_token: scrapeToken, entry_ids: allEntries.map(e => e.id) }),
      })
      const checkJson = await checkRes.json()

      if (!checkRes.ok) {
        errorMsg = fetchErrorMessage(checkJson, checkJson.error || '比對失敗')
      } else {
        const newSet = new Set(checkJson.new_entry_ids || [])
        verifyPurchaseMissingEntries = allEntries.filter(e => newSet.has(e.id))
        const missing = verifyPurchaseMissingEntries.length
        const total   = allEntries.length

        stopTimer(); hideProgress()
        if (missing === 0) {
          showResult('success', `網站共 ${total} 筆購入記錄，全數已在 DB 中 ✓`)
        } else {
          showResult('warning', `網站共 ${total} 筆 · DB 缺少 ${missing} 筆`)
          refetchPurchaseBtn.textContent   = `補抓遺漏 (${missing} 筆)`
          refetchPurchaseBtn.style.display = 'block'
        }
        return
      }
    }

    if (isStopping) { stopTimer(); hideProgress(); showResult('info', `已停止，掃描到第 ${page} 頁（共 ${allEntries.length} 筆）`) }
    if (errorMsg)   { stopTimer(); hideProgress(); showResult('error', errorMsg) }
  } catch (e) {
    stopTimer(); hideProgress()
    showResult('error', e.message)
  } finally {
    verifyPurchaseBtn.disabled = false
    showStopBtn(false)
  }
})

// ─── 花費記錄：檢查花費金額 ──────────────────────────────────────────────────
// 舊版擴充功能（CLAUDE.md #48 修正前）同一張訂單裡同成員同日同部的多行商品只會存一行，金額少算；
// 這些訂單已經在資料庫裡，正常同步跟「補抓遺漏」都不會再重抓。這裡把每張已存在的訂單明細頁重新解析一次，
// 金額跟資料庫不一致就整張替換（見 CLAUDE.md #151）。
// 重新解析的結果本身如果跟頁面「小計」對不上（解析漏行），不拿它替換，只列出來，避免用錯的資料蓋掉舊資料。
auditPurchaseBtn.addEventListener('click', async () => {
  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  const tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/mypage/entry_list/*' })
  if (tabs.length === 0) {
    await getOrOpenFortuneMusicTab('/mypage/entry_list/')
    showResult('info', '已開啟購入記錄頁面。\n確認已登入後，再點「檢查花費金額」')
    return
  }

  const LABEL = '檢查花費金額'
  auditPurchaseBtn.disabled = true
  isStopping = false
  showStopBtn(true)
  startTimer()

  let errorMsg = '', techError = ''
  let checked = 0, okCount = 0
  const fixed = []        // [{id, before, after}]
  const unfixable = []    // 重新解析也跟頁面小計對不上的
  const failedEntries = []

  try {
    const acct = await prepareFortuneMusicAccount(backendUrl, scrapeToken)
    if (acct.error) { errorMsg = acct.error; techError = acct.tech || acct.error }
    const account = acct.account

    let entries = []
    if (!errorMsg) {
      const scan = await scanAllPurchaseEntries(tabs[0].id, LABEL)
      if (scan.errorMsg) errorMsg = techError = scan.errorMsg
      entries = scan.entries
    }

    let totals = {}
    if (!errorMsg && !isStopping) {
      updateProgress(LABEL, 0, 0, `查詢資料庫金額（${entries.length} 筆）...`)
      const res = await backendFetch(`${backendUrl}/scrape/purchases/totals`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scrape_token: scrapeToken, entry_ids: entries.map(e => e.id) }),
      })
      const json = await res.json()
      if (!res.ok) { errorMsg = fetchErrorMessage(json, '查詢花費金額時發生錯誤，請稍後再試'); techError = `purchases/totals 失敗：HTTP ${res.status}，${json.error || ''}`.trim() }
      else totals = json.totals || {}
    }

    // 只檢查資料庫裡已經有的訂單；還沒抓過的請用「驗證完整性」→「補抓遺漏」
    const targets = entries.filter(e => totals[e.id] !== undefined)
    for (let i = 0; !errorMsg && i < targets.length; i++) {
      if (isStopping) break
      const entry = targets[i]
      updateProgress(LABEL, i, targets.length, `${i + 1} / ${targets.length} 筆 · 已修正 ${fixed.length} 筆`)

      const detailResult = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func:   fetchEntryDetailItems,
        args:   [[entry]],
      })
      const detailData = detailResult[0]?.result
      if (!detailData || detailData.failedIds?.includes(entry.id)) { failedEntries.push(entry); continue }
      checked++
      if (detailData.mismatches?.length > 0) { unfixable.push(entry.id); continue }

      const purchases = detailData.purchases || []
      const actual = purchases.reduce((s, p) => s + p.subtotal, 0)
      if (purchases.length === 0 || actual === totals[entry.id]) { okCount++; continue }

      const pushRes = await backendFetch(`${backendUrl}/scrape/purchases/push`, {
        method:  'POST',
        headers: { 'Content-Type': 'application/json' },
        body:    JSON.stringify({ scrape_token: scrapeToken, purchases, replace: true, ...account }),
      })
      const pushJson = await pushRes.json()
      // 409 = 這張訂單在別的使用者底下也有一份（後端已還原），只算這張不能修，繼續檢查下一張
      if (pushRes.status === 409 && !pushJson.message) { unfixable.push(entry.id); continue }
      if (!pushRes.ok) { errorMsg = fetchErrorMessage(pushJson, '修正花費記錄時發生錯誤，請稍後再試'); techError = `purchases/push replace 失敗：HTTP ${pushRes.status}，${pushJson.error || ''}`.trim(); break }
      fixed.push({ id: entry.id, before: totals[entry.id], after: actual })

      if (i + 1 < targets.length) await new Promise(r => setTimeout(r, 1000))
    }

    const elapsed = stopTimer(); hideProgress()
    const fixedMsg = fixed.length > 0
      ? `已修正 ${fixed.length} 筆：` + fixed.slice(0, 5).map(f => `${f.id}（${f.before.toLocaleString()}→${f.after.toLocaleString()}円）`).join('、') + (fixed.length > 5 ? ' 等' : '')
      : null
    const unfixableMsg = unfixable.length > 0
      ? `${unfixable.length} 筆訂單無法自動修正（entry_id: ${unfixable.slice(0, 5).join(', ')}${unfixable.length > 5 ? ' 等' : ''}），請回報管理者`
      : null
    const failedMsg = failedEntries.length > 0
      ? `${failedEntries.length} 筆訂單因網站流量限制沒能檢查，可以稍後再點一次「檢查花費金額」`
      : null
    const summary = `${isStopping ? '已停止 · ' : ''}檢查 ${checked} 筆 · 金額正確 ${okCount} 筆 · 修正 ${fixed.length} 筆 · 耗時 ${formatElapsed(elapsed)}`
    addLogEntry(LABEL, fixed.length, okCount, errorMsg || null, isStopping, elapsed, combineWarnings(fixedMsg, unfixableMsg, failedMsg), summary)
    // scrape_log 的 new_count = 修正筆數、skip_count = 金額正確筆數；修正明細寫在 error 欄讓管理者查得到
    await pushScrapeLog(backendUrl, scrapeToken, LABEL, fixed.length, okCount,
      techError || errorMsg || combineWarnings(fixed.length ? `修正 ${fixed.map(f => `${f.id}:${f.before}->${f.after}`).join(',')}` : null, unfixableMsg),
      elapsed)
    if (!errorMsg && !isStopping) {
      showResult(fixed.length > 0 || unfixable.length > 0 || failedEntries.length > 0 ? 'warning' : 'success',
        fixed.length === 0 && unfixable.length === 0 && failedEntries.length === 0
          ? `${checked} 筆訂單金額全部正確 ✓`
          : combineWarnings(fixedMsg, unfixableMsg, failedMsg))
    }
  } catch (e) {
    const elapsed = stopTimer(); hideProgress()
    addLogEntry(LABEL, fixed.length, okCount, '檢查過程發生未預期錯誤，請稍後再試', false, elapsed)
    await pushScrapeLog(backendUrl, scrapeToken, LABEL, fixed.length, okCount, e.message)
  } finally {
    auditPurchaseBtn.disabled = false
    showStopBtn(false)
  }
})

// ─── 花費記錄：補抓遺漏 ──────────────────────────────────────────────────────
refetchPurchaseBtn.addEventListener('click', async () => {
  if (verifyPurchaseMissingEntries.length === 0) return

  const { [BACKEND_KEY]: backendUrl, [TOKEN_KEY]: scrapeToken } =
    await chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY])

  const tabs = await chrome.tabs.query({ url: 'https://fortunemusic.jp/*' })
  if (tabs.length === 0) {
    showResult('error', '找不到 fortunemusic.jp 分頁，請先點「驗證完整性」開啟頁面')
    return
  }

  refetchPurchaseBtn.disabled = true
  isStopping = false
  showStopBtn(true)
  startTimer()

  const entries = [...verifyPurchaseMissingEntries]
  let totalNew = 0, totalSkipped = 0, errorMsg = '', techError = ''
  const allMismatches = []
  const allFailedEntries = []

  try {
    const acct = await prepareFortuneMusicAccount(backendUrl, scrapeToken)
    if (acct.error) { errorMsg = acct.error; techError = acct.tech || acct.error }
    const account = acct.account

    for (let i = 0; !errorMsg && i < entries.length; i++) {
      if (isStopping) break

      updateProgress('補抓個握花費遺漏', i, entries.length,
        `${i + 1} / ${entries.length} 筆`)

      const detailResult = await chrome.scripting.executeScript({
        target: { tabId: tabs[0].id },
        func:   fetchEntryDetailItems,
        args:   [[entries[i]]],
      })
      const detailData = detailResult[0]?.result
      if (detailData?.mismatches?.length > 0) allMismatches.push(...detailData.mismatches)
      if (detailData?.failedIds?.includes(entries[i].id)) allFailedEntries.push(entries[i])
      if (detailData?.purchases?.length > 0) {
        const pushRes = await backendFetch(`${backendUrl}/scrape/purchases/push`, {
          method:  'POST',
          headers: { 'Content-Type': 'application/json' },
          body:    JSON.stringify({ scrape_token: scrapeToken, purchases: detailData.purchases, ...account }),
        })
        const pushJson = await pushRes.json()
        if (!pushRes.ok) { errorMsg = fetchErrorMessage(pushJson, '上傳花費記錄時發生錯誤，請稍後再試'); techError = `purchases/push 失敗：HTTP ${pushRes.status}，${pushJson.error || ''}`.trim(); break }
        totalNew     += pushJson.new_purchases ?? 0
        totalSkipped += pushJson.skipped       ?? 0
      }

      if (i + 1 < entries.length) await new Promise(r => setTimeout(r, 500))
    }

    const elapsed = stopTimer(); hideProgress()
    const warningMsg = combineWarnings(buildMismatchWarning(allMismatches), buildOrderFetchWarning(allFailedEntries, 'entry_id'))
    addLogEntry('補抓個握花費遺漏', totalNew, totalSkipped, errorMsg || null, isStopping, elapsed, warningMsg)
    await pushScrapeLog(backendUrl, scrapeToken, '補抓個握花費遺漏', totalNew, totalSkipped, techError || errorMsg)

    // 保留這輪仍然失敗的訂單在佇列裡，而不是不管有沒有抓齊都清空——
    // 否則使用者會誤以為已經補完，實際上那幾筆還是沒進資料庫（跟個握抽選同一套做法）
    if (!errorMsg && !isStopping) {
      verifyPurchaseMissingEntries = allFailedEntries
      if (verifyPurchaseMissingEntries.length === 0) refetchPurchaseBtn.style.display = 'none'
    }
  } catch (e) {
    const elapsed = stopTimer(); hideProgress()
    addLogEntry('補抓個握花費遺漏', totalNew, totalSkipped, '補抓過程發生未預期錯誤，請稍後再試', false, elapsed, combineWarnings(buildMismatchWarning(allMismatches), buildOrderFetchWarning(allFailedEntries, 'entry_id')))
    await pushScrapeLog(backendUrl, scrapeToken, '補抓個握花費遺漏', totalNew, totalSkipped, e.message)
  } finally {
    refetchPurchaseBtn.disabled    = false
    refetchPurchaseBtn.textContent = `補抓遺漏 (${verifyPurchaseMissingEntries.length} 筆)`
    showStopBtn(false)
  }
})

// 授權成功後自動切換到主頁面（不需要重新開啟 popup）
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return
  if (changes.scrapeToken || changes.backendUrl) {
    chrome.storage.local.get([BACKEND_KEY, TOKEN_KEY], (data) => {
      if (data[BACKEND_KEY] && data[TOKEN_KEY]) showMain(data[BACKEND_KEY])
    })
  }
})

init()
