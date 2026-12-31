# Fortune Tracker — 專案說明

坂道系（乃木坂46 / 櫻坂46 / 日向坂46）抽選統計工具。使用者以 Google 帳號登入，透過瀏覽器擴充功能自動抓取 Fortune Music 的抽選記錄並統計。

## Tech Stack

| 層 | 技術 |
|---|---|
| 前端 | Vue 3 + Vite + Element Plus + Pinia |
| 後端 | Go + Gin |
| 資料庫 | PostgreSQL（Supabase） |
| 驗證 | Google OAuth 2.0 + JWT（15 分鐘）+ Refresh Token（30 天） |

## Git 操作規則

- 不要主動執行 `git commit` 或 `git push`，只有使用者明確下「commit」「push」「提交」「推上去」之類的指令時才執行。
- 一旦下達 commit/push 指令，請一路完成 add → commit → push，中途不要停下來逐步詢問。
- commit message 用繁體中文，格式參考現有 commit 風格（`git log` 可查）。
- 若這次改動有碰到 `extension/` 底下任何檔案，commit 前要重新打包 `FTExtension.zip`（直接壓縮 `extension/` 資料夾內容，檔案要在 zip 根目錄、不要多包一層 `extension` 資料夾——用 `Compress-Archive -Path extension\* -DestinationPath frontend\public\FTExtension.zip -Force`），否則使用者下載到的會是舊版擴充功能。**打包目的地是 `frontend/public/FTExtension.zip`**（見 #130，repo 改 private 後不能再放 repo 根目錄靠 GitHub raw 網址下載，改成跟著前端一起部署，網址是 `https://fortunemusic.vercel.app/FTExtension.zip`）。
- 版本號：commit 前若有異動，各自更新：
  - 有改 `extension/` 檔案 → 更新 `extension/manifest.json` 的 `"version"`，**同時**更新 `backend/middleware/extension_version.go` 的 `LatestExtensionVersion` 常數為同一個版本號，否則已安裝舊版的使用者不會被提醒更新（見「已修正的問題」#97/#130）；如果這次改動會讓後端拒絕舊版請求（例如修正資料正確性的 bug），也要一併把同檔案的 `MinExtensionVersion` 常數提高到同一個版本號，否則舊版擴充功能還是能正常同步（見 #98）
  - 有改 `frontend/` 檔案 → 更新 `frontend/src/components/NavBar.vue` 的 `APP_VERSION`
  - 三者互相獨立，不需強制同步（但 `manifest.json`／`LatestExtensionVersion`／`MinExtensionVersion` 這幾個一定要一起改成同一個數字）
  - **版本號進位陷阱**：版本比對是用 `parseFloat`/`strconv.ParseFloat` 把版本字串當數字比較，小數點後只能到 9——如果照 +0.1 的慣例從 1.9 bump 成 "1.10"，會被解析成 1.1（比 1.9 還小！）整個比較邏輯會壞掉。小數點後到 9 之後，下一版要跳整數（1.9 → 2.0），不能繼續 +0.1。

## 本機後端重啟規則

- 只要這次改動有碰到 `backend/` 底下任何檔案（handler、model、`db.go` 的遷移邏輯等），**改完就自己重啟本機後端，不用等使用者說「已經重啟了」**。前端 Vite dev server 有 HMR 不用管，只有後端 `go run .` 需要手動重啟才會吃到新程式碼。
- 重啟步驟：
  1. 找出目前佔用 8080 port 的 process：`netstat -ano | grep ":8080" | grep LISTENING`，記下最後一欄的 PID
  2. 用 PowerShell 的 `Stop-Process -Id <pid> -Force` 停掉——`go run .` 實際上是「`go.exe run .`」父行程再 fork 一個編譯後的暫存執行檔子行程，兩層都可能各自佔用 port，如果單殺一個沒生效，用 `Get-CimInstance Win32_Process -Filter "ProcessId=<pid>"` 查 `ParentProcessId` 把父行程也一起停掉
  3. 重啟：`cd backend && go run .`，**一定要用 Bash 工具的 `run_in_background: true` 直接跑這個指令本身**（讓工具原生管理這個背景行程），不要自己用 `(... &)` 這種手動 detach 的寫法另外背景化——那樣開出來的行程沒有被工具追蹤存活，這個 session 內親身踩過一次：手動 detach 的第一個行程在 3 秒內看似沒啟動成功（`netstat` 檢查太早、當下 go build 還沒編譯完），因此又重複執行了第二次，導致兩個行程搶 8080 port、其中一個直接因為 bind 失敗而結束
  4. 重啟後至少等 2-3 秒（`go run` 要重新編譯），再用 `netstat` 確認新 PID 有在 listen，讀 Bash 工具回傳的 output file 確認 log 裡沒有 `[ERROR] listen tcp :8080: bind:` 這種埠號衝突錯誤
  5. 如果這次改動包含 `db.go` 裡的遷移邏輯，重啟後直接查資料庫驗證遷移真的跑過（不要只看 log 打勾就假設成功），比照下方「用臨時 Go 腳本直接查資料庫」的做法直接對資料庫下 SELECT 確認

## 用臨時 Go 腳本直接查資料庫

專案沒有另外接 psql 或其他 DB client 工具，需要直接對 Supabase 資料庫下 SQL（唯讀驗證、或本來就打算讓使用者確認過內容再寫入的一次性資料操作）時，做法是在 `backend/cmd/<隨便取的名字>/main.go` 建一個小的 `package main`，複用 `backend` 這個 Go module 既有的 `github.com/joho/godotenv`（讀 `.env` 的 `DATABASE_URL`）、`gorm.io/driver/postgres`、`gorm.io/gorm` 這幾個現成依賴直接連線（範例骨架：`godotenv.Load()` → `gorm.Open(postgres.Open(os.Getenv("DATABASE_URL")), &gorm.Config{Logger: logger.Default.LogMode(logger.Silent)})` → 下 `db.Raw(...).Scan(&rows)` 或 `db.Exec(...)`），跑完用 `go run ./cmd/<名字>` 執行、看完結果後**整個資料夾刪掉**，不要留在 repo 裡（不是專案的一部分，純粹是這次操作用的暫時腳本）。

- 唯讀查詢：直接查完看結果就好
- 會寫入/刪除資料的操作：**先跑一個唯讀版本 dry-run**（例如只 `SELECT` 出「這個條件會影響幾筆、轉換前後長怎樣」，不要一開始就下 `UPDATE`/`DELETE`），確認影響範圍、轉換結果、有沒有意料外的撞鍵/衝突之後，才真的執行會改資料的版本——這個 session 修 `event_date` 補零遷移時就是這樣先 dry-run 三次（轉換結果對不對、`purchases.item_key` 會不會撞鍵、`venues` 的 unique index 會不會撞鍵）才動手寫 migration，抓到了本來會需要事後補救的邊界情況

## 專案結構

```
fortunemusic/
├── backend/
│   ├── main.go
│   ├── config/config.go          # 讀取 .env（含 ADMIN_EMAIL）
│   ├── db/db.go                  # Gorm + PostgreSQL + AutoMigrate + lottery_round migration
│   ├── models/
│   │   ├── user.go               # User{ID, GoogleID, Email, Name, ScrapeToken, RefreshToken, RefreshTokenExpiry}（無 is_admin 欄位，由 ADMIN_EMAIL 比對運算）
│   │   ├── record.go             # 個握抽選記錄（含 order_id index、lottery_round int、group）
│   │   ├── full_record.go        # 全握記錄（FullRecord，獨立資料表，含 group）
│   │   ├── sign_event.go         # 簽名會記錄（SignEvent，order_id 含 "_sign" 後綴區分，含 group）
│   │   ├── purchase.go           # 購入花費記錄（lottery_round int，applied_at，item_key 唯一索引，group）
│   │   ├── scrape_log.go         # 抓取記錄（type, new_count, skip_count, error, duration_sec）
│   │   ├── title.go              # 單曲名稱主表（Title model，對應 DB 表 titles，(group, single_number) 複合唯一鍵 → single_name，供自動套用）
│   │   ├── venue.go              # 場地對照表（Venue model，對應 DB 表 venues，(group, single_number, event_date) 複合唯一鍵 → venue_name，供自動套用）
│   │   └── ticket_holding.go     # TicketHolding（券面保有数快照）+ UnpaidApply（未付款応募番号快照），供付款模擬
│   ├── middleware/auth.go        # JWT 驗證（claims 含 userID + email）
│   ├── handlers/
│   │   ├── auth.go               # Google OAuth → opaque code → JWT + refresh token
│   │   ├── user.go               # GET /api/me（含 is_admin）
│   │   ├── scraper.go            # PushRecords（批次查重+批次寫入）、CheckOrders、UpdateTitles
│   │   ├── full_scraper.go       # PushFullRecords（全握+簽名會共用，批次查重+批次寫入）、GetFullRecords、GetSignEvents
│   │   ├── full_stats.go         # GetFullOverallStats、GetFullStatsByMember、GetFullStatsBySingle、GetFullDetailStats（venue 列入 GROUP BY）
│   │   ├── online_calc.go        # 付款模擬：GetOnlineCalcSingles（各團體最新單曲）、GetOnlineCalcSummary（券面保有数當已確定 + 未付款中選單格子明細）
│   │   ├── ticket_scraper.go     # PushTicketHoldings（券面保有数 + 未付款応募番号快照，整份覆蓋）
│   │   ├── admin.go              # GetTitleIssues、FixSingleTitle、BulkSetTitles、GetAdminUsers、Preview/Delete User{Records,FullRecords,Purchases,SignEvents}、GetAdminSignEvents
│   │   ├── purchase_scraper.go   # CheckEntries、PushPurchases（批次查重+批次寫入）、GetPurchases、GetPurchaseTree、購入統計
│   │   ├── scrape_log.go         # PushScrapeLog、GetAdminScrapeLogs
│   │   ├── scrape_token.go       # GET /api/scrape-token
│   │   └── stats.go              # 個握各種統計 endpoint（含 GetDetailStats、GetOrderSequenceStats）
│   ├── middleware/auth.go        # JWT 驗證（claims 含 userID + email）
│   ├── middleware/impersonate.go # 管理者代理：X-Impersonate-User header 可切換操作身份
│   ├── middleware/ratelimit.go   # /auth 依 IP、/scrape 依同步金鑰限流（見 #154）
│   ├── middleware/cache.go       # /api/global 全員統計回應快取（5 分鐘，任何成功寫入就作廢，見 #155）
│   └── router/router.go          # 路由 + CORS（localhost:5173、FRONTEND_URL、只放行自家擴充功能 ID）
├── frontend/
│   ├── src/
│   │   ├── api/index.js          # axios + interceptors（401 自動 refresh）
│   │   ├── stores/
│   │   │   ├── auth.js           # Pinia auth store（token + refreshToken 存 localStorage）
│   │   │   ├── data.js           # hasData 狀態，check() 呼叫 GetStats 判斷使用者是否已有資料（供路由判斷導向設定頁）
│   │   │   ├── impersonate.js    # 管理者「模擬畫面」狀態（start/stop），搭配 X-Impersonate-User header
│   │   │   └── theme.js          # 深色模式（isDark）+ currentMember 主題色
│   │   ├── router/index.js       # Vue Router（未登入保護 + 管理者路由保護 + DATA_ROUTES 資料檢查）
│   │   ├── utils/members.js      # MEMBERS 常數（87名、gen+active）+ sortMembersByGen
│   │   └── views/
│   │       ├── LoginView.vue
│   │       ├── AuthCallbackView.vue  # 用 code 換 JWT + refresh token，並靜默觸發擴充功能連結
│   │       ├── DashboardView.vue
│   │       ├── MemberView.vue
│   │       ├── RecordsView.vue       # 個握紀錄列表
│   │       ├── RecordsAnalysisView.vue # 個握分析（建設中，僅佔位）
│   │       ├── SpendingView.vue      # 個握花費統計（單曲→抽次→成員樹狀）
│   │       ├── OnlineCalcView.vue    # 付款模擬（券面保有数 + 勾選未付款中選單 → 每天×每部×每成員張數，券面頁配色）
│   │       ├── FullView.vue          # 全握紀錄列表（含 group/member/type/venue/single/round 篩選）
│   │       ├── FullAnalysisView.vue  # 全握分析（總覽卡 + 類型分析 + 成員統計 + 成員詳細分析三個摺疊面板）
│   │       ├── FullSpendingView.vue  # 全握花費（建設中，僅佔位）
│   │       ├── ScrapeView.vue        # 同步工具設定（一鍵連結擴充功能至帳號，失敗時顯示安裝步驟）
│   │       ├── MaintenanceView.vue   # 維護模式畫面（App.vue 偵測 GET /status 後條件渲染）
│   │       ├── AdminUsersView.vue       # 使用者管理（模擬畫面）（管理者限定）
│   │       ├── AdminMaintenanceView.vue # 刪除資料(含預覽) + 維護模式開關 + 抓取紀錄（管理者限定）
│   │       ├── AdminTitlesView.vue      # 單曲名稱：タイトル未定修正 + 批次登記 + 已知單曲名稱瀏覽（管理者限定）
│   │       ├── AdminVenuesView.vue      # 場地管理：缺少場地修正 + 批次登記 + 已知場地瀏覽（管理者限定）
│   │       └── AdminSignEventsView.vue  # 簽名會紀錄（管理者限定）
│   └── vite.config.js            # proxy: /auth/google → localhost:8080
└── extension/                    # Chrome 擴充功能
    ├── manifest.json             # Manifest V3（含 ticket.fortunemeets.app host_permissions）
    ├── background.js             # Service worker，監聽 onMessageExternal 的 FORTUNE_SETUP 訊息（一鍵連結帳號）
    ├── popup.html                # 個握 + 全握操作區塊（全握含 #fullGroup 分組下拉）
    ├── popup.js                  # 個握 group 由事件文字自動判斷；全握 group 由 #fullGroup 下拉手動選擇
    └── popup.css
```

## 路由一覽

### Backend

| 方法 | 路徑 | 驗證 | 說明 |
|---|---|---|---|
| GET | `/auth/google` | 無 | 導向 Google OAuth |
| GET | `/auth/google/callback` | 無 | Google 回調，產生 opaque code |
| POST | `/auth/token` | 無 | 用 opaque code 換 JWT + refresh token |
| POST | `/auth/refresh` | 無 | 用 refresh token cookie 換新 JWT（舊版 body 帶 `refresh_token` 仍接受一次並改發 cookie） |
| POST | `/auth/logout` | 無 | 清掉 refresh token（DB + cookie） |
| POST | `/scrape/push` | ScrapeToken | 接受擴充功能推送的已解析記錄 |
| POST | `/scrape/check-orders` | ScrapeToken | 回傳 order ID 清單中哪些是新訂單 |
| POST | `/scrape/update-titles` | ScrapeToken | 批次更新既有訂單的 single_name |
| GET | `/api/me` | JWT | 取得登入使用者資訊（含 is_admin） |
| GET | `/api/scrape-token` | JWT | 取得/生成 ScrapeToken |
| POST | `/api/scrape-token/regenerate` | JWT | 重新產生 ScrapeToken，舊的立刻失效 |
| GET | `/api/records` | JWT | 取得記錄（page_size 上限 100） |
| GET | `/api/stats` | JWT | 整體統計（同 overall，舊版相容端點） |
| GET | `/api/stats/overall` | JWT | 整體統計 |
| GET | `/api/stats/by-member` | JWT | 依成員統計 |
| GET | `/api/stats/by-date` | JWT | 依日期統計 |
| GET | `/api/stats/by-session` | JWT | 依場次統計 |
| GET | `/api/stats/detail` | JWT | 依 (member, single, date, session) 分組統計 |
| GET | `/api/stats/order-sequence` | JWT | 各張應募訂單序號中選率（SQL window function） |
| GET | `/api/admin/title-issues` | JWT + 管理者 | 列出 タイトル未定 問題與建議標題（依 group + single_number 分組，不同團體同號不互相混淆） |
| PUT | `/api/admin/title` | JWT + 管理者 | 修正指定 (group, single_number) 的所有 タイトル未定 紀錄 |
| POST | `/api/admin/titles/bulk` | JWT + 管理者 | 批次登記多筆已知單曲名稱（不需先出現問題），同時回填既有 タイトル未定 紀錄 |
| GET | `/api/admin/titles` | JWT + 管理者 | 列出 DB 裡所有已知單曲名稱（依 group 分組，合併 titles 主表 + records/purchases 推測，標示來源） |
| GET | `/api/admin/venue-issues` | JWT + 管理者 | 列出全握実体場次裡 venue 空白的 (group, single_number, event_date) 組合與建議場地 |
| PUT | `/api/admin/venue` | JWT + 管理者 | 登記指定 (group, single_number, event_date) 的場地，回填既有空白紀錄並寫入 venues 表供未來自動套用 |
| POST | `/api/admin/venues/bulk` | JWT + 管理者 | 批次登記多筆已知場地（不需先出現問題），同時回填既有空白紀錄 |
| GET | `/api/admin/venues` | JWT + 管理者 | 列出 DB 裡所有已知場地（合併 venues 表登記 + full_records 已有場地文字的實際資料，標示來源） |
| GET | `/api/admin/users` | JWT + 管理者 | 列出所有使用者 |
| GET | `/api/admin/users/:id/records/preview` | JWT + 管理者 | 刪除前預覽指定使用者個握記錄（分頁，支援 group/single_number/date_from/date_to 篩選） |
| GET | `/api/admin/users/:id/full-records/preview` | JWT + 管理者 | 刪除前預覽指定使用者全握記錄（同上篩選） |
| GET | `/api/admin/users/:id/purchases/preview` | JWT + 管理者 | 刪除前預覽指定使用者購入記錄（分頁，支援 single_number/date_from/date_to 篩選） |
| DELETE | `/api/admin/users/:id/records` | JWT + 管理者 | 刪除指定使用者個握記錄（支援 group / single_number / date_from / date_to 篩選） |
| DELETE | `/api/admin/users/:id/full-records` | JWT + 管理者 | 刪除指定使用者全握記錄（支援 group / single_number / date_from / date_to 篩選） |
| DELETE | `/api/admin/users/:id/purchases` | JWT + 管理者 | 刪除指定使用者購入記錄 |
| GET | `/api/admin/scrape-logs` | JWT + 管理者 | 最近 50 筆抓取記錄（含使用者、類型、新增/跳過數、錯誤訊息、耗時） |
| GET | `/api/admin/sign-events` | JWT + 管理者 | 所有使用者的簽名會紀錄（分頁，支援 user_id/member/single_number 篩選） |
| GET | `/api/admin/users/:id/sign-events/preview` | JWT + 管理者 | 刪除前預覽指定使用者簽名會記錄（分頁，支援 group/single_number/date_from/date_to 篩選） |
| DELETE | `/api/admin/users/:id/sign-events` | JWT + 管理者 | 刪除指定使用者簽名會記錄（支援 group/single_number/date_from/date_to 篩選） |
| GET | `/api/sign-events` | JWT | 取得個人簽名會記錄（分頁，支援 group/member/single_number 篩選） |
| POST | `/scrape/full/push` | ScrapeToken | 接受擴充功能推送的全握記錄與簽名會記錄（依 order_id 是否含 `_sign` 分流，批次查重） |
| POST | `/scrape/check-entries` | ScrapeToken | 回傳 entry ID 清單中哪些是新的（購入用） |
| POST | `/scrape/purchases/push` | ScrapeToken | 接受擴充功能推送的購入記錄（批次查重） |
| POST | `/scrape/tickets/push` | ScrapeToken | 接受擴充功能推送的券面保有数（每張單曲整份覆蓋）+ 未付款応募番号清單（`unpaid_apply_seqs`，null 表示沒讀到、不覆蓋） |
| POST | `/scrape/log` | ScrapeToken | 記錄一次抓取操作結果（type/new_count/skip_count/error/duration_sec） |
| POST | `/scrape/account/claim` | ScrapeToken | 開始抓取前確認目前登入的 Fortune 帳號可用（沒人綁定就綁給自己，已綁給別人回 409），見 #141 |
| GET | `/api/fortune-accounts` | JWT | 目前使用者綁定的 Fortune 帳號（遮罩 email），同步工具頁顯示 |
| DELETE | `/api/admin/fortune-accounts/:id` | JWT + 管理者 | 解除某個 Fortune 帳號的綁定（資料不動） |
| GET | `/api/purchases` | JWT | 購入記錄列表（分頁） |
| GET | `/api/purchases/tree` | JWT | 購入樹狀統計（團體→單曲→抽次→成員，各層都依 min applied_at DESC） |
| GET | `/api/purchases/stats/overall` | JWT | 購入整體統計 |
| GET | `/api/purchases/stats/by-single` | JWT | 購入依單曲統計 |
| GET | `/api/purchases/stats/by-member` | JWT | 購入依成員統計 |
| GET | `/api/full/records` | JWT | 取得全握記錄（分頁，支援 group/member/event_type/venue/single_number/event_key/lottery_round 篩選；前端單曲下拉一律用 group + event_key，見 #146） |
| GET | `/api/full/stats/overall` | JWT | 全握整體統計 + 依類型/場地分組（預設不含全握專輯，`?album=only` 只看專輯、`?album=all` 合計，見 #149；依成員、依地區、全員版同樣規則） |
| GET | `/api/full/stats/by-member` | JWT | 全握依成員統計 |
| GET | `/api/full/stats/by-single` | JWT | 全握依單曲統計 |
| GET | `/api/full/stats/detail` | JWT | 全握依 (single, venue, session, member, lottery_round) 詳細分析，供成員詳細分析表格使用（venue 列入 GROUP BY，同張單不同場地分開計）；`member` 或 `group`+`event_key`（舊參數 `single_number` 仍接受）至少要給一個（見 #134/#146） |
| GET | `/api/online-calc/singles` | JWT | 每個團體最新的單曲（有中選紀錄或券面快照），依最晚活動日排序 |
| GET | `/api/online-calc/summary` | JWT | 一張單曲的付款模擬素材：券面保有数（已確定）+ 未付款中選單的格子明細（加總由前端做，勾選才能即時） |

### Frontend

| 路徑 | 說明 | 路由保護 |
|---|---|---|
| `/` | 登入頁 | 公開 |
| `/auth/callback` | Google OAuth 回調頁 | 公開 |
| `/dashboard` | 主畫面（統計總覽） | 需登入，會觸發 data store check() |
| `/member/:name` | 個別成員統計 | 需登入 |
| `/records` | 個握紀錄列表 | 需登入，會觸發 data store check() |
| `/records/analysis` | 個握分析（建設中） | 需登入 |
| `/spending` | 個握花費統計 | 需登入，會觸發 data store check() |
| `/online-calc` | 付款模擬（券面已確定張數 + 勾選未付款中選單 → 每天每部每成員總張數）；尚未完成，暫時只開放管理者（#147） | 需登入 + 管理者 |
| `/full` | 全握紀錄列表 | 需登入 |
| `/full/spending` | 全握花費（建設中） | 需登入 |
| `/full/analysis` | 全握分析（總覽/類型/成員/成員詳細） | 需登入 |
| `/full/sign-events` | 個人簽名會紀錄 | 需登入 |
| `/scrape` | 同步工具設定（`?firstTime=1` 時主動展開安裝步驟，見 #124） | 需登入 |
| `/admin` | redirect → `/admin/users` | 需登入 + 管理者 |
| `/admin/users` | 使用者管理（模擬畫面） | 需登入 + 管理者 |
| `/admin/maintenance` | 刪除資料(預覽) + 抓取紀錄 | 需登入 + 管理者 |
| `/admin/titles` | 單曲名稱：タイトル未定修正 + 批次登記 + 已知名稱瀏覽 | 需登入 + 管理者 |
| `/admin/venues` | 場地管理：缺少場地修正 + 批次登記 + 已知場地瀏覽 | 需登入 + 管理者 |
| `/admin/sign-events` | 簽名會紀錄 | 需登入 + 管理者 |
| `/:pathMatch(.*)*` | redirect → `/dashboard` | 需登入 |

## 驗證流程

```
LoginView → GET http://localhost:8080/auth/google
  → Google OAuth
  → GET /auth/google/callback（後端）
  → 產生 opaque code（60秒效期，存 sync.Map）
  → redirect 前端 /auth/callback?code=...
  → AuthCallbackView POST /auth/token 換 JWT + refresh token
  → 存入 localStorage → redirect 到原始目標路由
```

**OAuth state 保護：** 每次登入產生隨機 nonce，以 HMAC-SHA256 簽名，callback 時驗證，防 CSRF。

**注意：** Vite proxy 只代理 `/auth/google`，不代理 `/auth/callback`（否則會 404）。

## Token 機制

### JWT（Access Token）
- 有效期 15 分鐘，**只存記憶體**（Pinia `auth.token`），不存 localStorage（見 #153）
- 過期時 axios 401 interceptor 自動呼叫 `/auth/refresh` 換新 JWT，使用者無感知；重新整理頁面後由 router guard 呼叫 `restoreSession()` 用 cookie 換回來
- Refresh 失敗才清除 token 並導回登入頁

### Refresh Token
- 有效期 30 天，存 DB（`users.refresh_token`，**只存雜湊** `"h:" + SHA-256 hex`，見 #154）+ httpOnly cookie `ft_rt`（`Path=/auth`、`SameSite=Strict`，前端 JS 讀不到）
- 每次 `/auth/refresh` 都輪替成新的一組（期限也重新算 30 天）；剛被換掉的舊組在 60 秒內（`prev_refresh_token`）仍可換 access token，給多分頁同時 refresh 用
- 一個使用者同時只有一組 refresh token：在另一台裝置登入會讓前一台下次 refresh 失敗、需要重新登入（改版前就是這樣）
- 前後端不同網域，`/auth/token`、`/auth/refresh`、`/auth/logout` 由**根目錄** `vercel.json` 的 `rewrites` 轉發到後端（本機是 `vite.config.js` proxy；Vercel 用的是根目錄的 `experimentalServices` 設定，寫在 `frontend/vercel.json` 的 rewrite 不會生效，見 #156），cookie 才是第一方的；**這三支前端一律用相對路徑打（`authApi`），不要改回打 `VITE_API_URL`**
- 30 天內不需重新登入；登出會清掉 DB 的 refresh token 跟 cookie

### ScrapeToken
- 長期有效，存 DB，由「連結同步工具」一鍵送進擴充功能
- 用於 `/scrape/*` 公開端點，不需 JWT
- 同步工具頁可「重新產生金鑰」（`POST /api/scrape-token/regenerate`），舊的立刻失效，新的自動送進這台電腦的擴充功能

## Chrome 擴充功能

下載：`https://fortunemusic.vercel.app/FTExtension.zip`（見 #130，原本放 repo 根目錄靠 GitHub raw 網址下載，repo 改 private 後改成跟著前端一起部署）

**重新打包 `FTExtension.zip`、版本號更新規則見上方「## Git 操作規則」。**

安裝方式：`chrome://extensions/` → 開發人員模式 → 載入未封裝項目 → 選解壓縮後的資料夾

首次設定（一鍵連結）：
1. 以 Google 帳號登入網站
2. 登入後自動嘗試連結擴充功能（`AuthCallbackView` 靜默發送 `FORTUNE_SETUP`）
3. 若擴充功能未安裝，進「個握分析」（`RecordsAnalysisView.vue`）時偵測不到會導向 `/scrape?firstTime=1`，主動展開安裝步驟（見 #124，原本是導去獨立的 `/setup` 頁面，已整併掉）
4. 安裝完成後點「連結同步工具」按鈕即完成，不需手動複製 ScrapeToken

使用方式 — 個握（兩步驟）：
1. 點「同步」→ 自動開啟 `fortunemusic.jp/mypage/apply_list/` 分頁
2. 確認已登入且看到申請記錄後，點「開始抓取」

使用方式 — 全握（兩步驟）：
1. 選擇分組（`#fullGroup` 下拉，預設乃木坂46），輸入起訖單曲號（如 41～41），點「全握同步」→ 開啟 `ticket.fortunemeets.app/{group}/Nst#/history`
2. 確認已登入且看到歷史記錄後，點「開始全握抓取」（自動依序掃描各單，連續 3 個空頁停止）

## 爬蟲邏輯（擴充功能）

### 個握三階段

目標網站：`https://fortunemusic.jp`（在使用者已登入的分頁內執行，無 403 問題）

```
每一頁 apply_list 執行：

階段一 scrapeListPage（注入分頁）
  - 掃描所有 <a href> 找 /mypage/apply_detail/{id}/
  - 從 span.hdg[応募日時] 讀取應募年月
  - 從 td.tdEvent 解析：單曲號、歌名（『』）、應募次數（第N次）、group（依文字含「乃木坂46/櫻坂46/日向坂46」判斷）
  - 回傳 { orders: [{id, info}], hasMore }

階段二 check-orders（POST /scrape/check-orders）
  - 送出所有 order ID，後端比對 order_id 欄位回傳新舊分類（批次查詢）

階段三a fetchOrderDetails（注入分頁，僅新訂單，4 個並行）
  - same-origin fetch /mypage/apply_detail/{id}/
  - 解析 tbody tr：成員名【M/D 第N部】活動名 + 応募数/当選数
  - 同訂單內相同 (member, date, session) 累加後上傳 POST /scrape/push

階段三b update-titles（POST /scrape/update-titles，既有訂單）
  - 從 scrapeListPage 取得的 info 組出正確 single_name
  - 批次更新 DB 中 single_name 有變動的記錄
```

### 資料格式

**single_name**：`"41stシングル「最後に階段を駆け上がったのはいつだ？」"`（不含次數）

**lottery_round**：整數 `3`（DB 欄位型別為 integer；舊版字串 "第3次" 已透過 migration 轉換）

**event_date**：`"YYYY/M/D"`（年份由應募日期推算：活動月 < 應募月 → 隔年）

**source_url**：`"https://fortunemusic.jp/mypage/apply_detail/{id}/#member|M/D|第N部"`（每筆記錄唯一，供去重）

**order_id**：從 source_url 提取的訂單 ID，有 DB index，供 CheckOrders 批次查詢

### 全握爬蟲（parseFullApiResults）

目標網站：`https://ticket.fortunemeets.app`（SPA）。早期是讀 `#/history` 頁面的 DOM，現在改成在該分頁內直接呼叫 `ticket-api.fortunemeets.app/user/history2` JSON API（`x-artist-event: {group}_{活動代號}`、`Authorization: Bearer {lscache-accessToken}`，見 #131），活動代號單曲是 `43rd`（正確處理 11th/12th/13th）、專輯是 `5thAL`（見 #140/#146）。回應的 `results` 是應募結果，`used`/`unused` 是登錄過的序號（全握花費用，見 #142）

**toHalf()** 轉換全形字元（U+FF01–U+FF5E → U+0021–U+007E），日期／活動名／部／成員解析前都會先套用（#101）

**order_id**（去重鍵）：`full:{group}_{活動代號}:{prizeId}:{成員}:{抽次}`，同一個 order_id 的多筆 results（同場同成員同抽次）會合併加總；不同抽次是不同 order_id，所以一抽、二抽的當選／落選不會混在一起。簽名會的 `prizeId` 含 `_sign`／`_allsign`，後端靠這個分流到 `sign_events`（見「簽名會」章節）

**event_type**：活動名稱（`prizeInfo.event`）含「リアル」→ `実体`；否則 → `線上`

**venue**：`prizeInfo.date` 裡 `@` 後的原始文字 `trim()`（例：「幕張メッセ」），**沒有**簡化成「東京/地方」，可能是任意長度的場地全名，UI 顯示場地的表格欄位要給足夠寬度。切之前會先對整段日期字串套用 `toHalf()`，所以全形 `＠` 也是先轉成半形 `@` 再切

### forTUNE meets 券面頁 / 抽選履歴 的頁面格式（實地確認過）

二抽付款模擬功能（`/online-calc`）的來源考據，2026-11-01 用 CDP 連上登入中的 Chrome 直接讀頁面確認：

**`/mypage/online_handshake_detail/{id}/`（forTUNE meets チケット詳細，一抽結果的券面）**
```
h3.hdg03                                   ← 【抽選応募】乃木坂46 43rdシングル『君ロス』発売記念 オンラインミート＆グリート（個別トーク会）
div.tgl02.js_eventSelect                   ← 每個日期一塊摺疊面板
  button.tglHook      2026年12月6日（日）    ← 日期（全形）
  table
    thead  時間帯 / メンバー / 保有数 / 使用数
    tbody  第2部 12:00～13:30 | 奥田いろは | 3枚 | 0枚
```
**自 #132 起個握同步會抓這一頁**（`scrapeTicketHoldings()`，存進 `ticket_holdings`）。早期以為 `records.won_count` 就能重現保有数，實測不對：保有数是**所有已付款抽次的總和**——43單每一格的保有数都剛好等於「一抽中選 + 已付款的二抽中選」（117 = 45 + 72），所以付款模擬直接拿它當「已確定」，不用自己猜付了哪幾抽。券面一張單曲只有一頁（列表頁 `/mypage/online_handshake_list/`），標題文字可解析出團體與單曲號。

**`/mypage/apply_list/`（抽選履歴）每一列的 td**，現有 `scrapeListPage()` 只用了 `応募日時`（取年月）跟 `td.tdEvent`（單曲/抽次/團體），**以下三個欄位讀得到但沒有存**：
- `応募番号`（例 `76-4105-3448305-00`）——使用者眼中真正的「單號」，中間那段 `3448305` 對應 `apply_detail` 的 id `13448305`（差一個前綴 `1`）
- `応募合計金額`（例 `14,400円`）= Σ(応募数 × 単価)
- `抽選状況` / `抽選結果`（`抽選済み` + `当選` / `一部当選` / `落選`）——目前只能靠 `won_count` 間接推斷

**`/mypage/apply_detail/{id}/` 的項目列還有一欄 `単価`**（例 `単価1,200円`，在商品名和 `td.tdQua` 之間），`fetchOrderDetails()` 只取了兩個 `td.tdQua`（応募数/当選数）沒取它。如果之後要讓付款模擬同時算出金額，抓這一欄比用 `price_tier` 回推準確得多——`price_tier` 是為全握的握手券單價設計的（group + 起始單號級距），拿來套個握線上 Talk 會算錯。

### 購入花費爬蟲（fetchEntryDetailItems）

目標網站：`https://fortunemusic.jp/mypage/entry_detail/{id}/`（購入訂單明細頁）

- `item_key` = `entry_id:member_name:event_date:session`，沒有列項序號，所以同一張訂單內若有多個 member+date+session 完全相同的 `<tr>`（例：分兩次加購同一場次同一成員，各 3 個，頁面小計 7,200円），早期版本會各自送出一筆，後端依 item_key 去重時把第二筆當成「已存在」整筆漏算
- **修正**：`fetchSingle()` 在擷取階段先依 member_name+date+session 把同 entry 內的列項加總（quantity/subtotal 相加）成一筆再送出，邏輯與個握 `fetchOrderDetails()` 的合併方式一致；同一 entry_id 之後若被重新抓取，加總結果的 item_key 不變，仍會被既有的存在性檢查正確跳過，不會重複計算
- **小計驗證**：解析時同步讀取頁面顯示的「小計」文字，跟加總後的 subtotal 比對；不一致代表**這次抓取本身漏抓了某些 `<tr>`**，會在 popup 操作記錄追加一筆 ⚠️ 警告（含 entry_id），不會擋住正常流程
- **已知限制**：小計驗證只在抓取當下比對，無法回頭驗證這次修正**之前**就已經存進 DB 的舊資料（那些 entry_id 已存在於 DB，正常同步與「補抓遺漏」都不會再重新抓取它們）。稽核舊資料改用擴充功能的「檢查花費金額」按鈕（見 #151），重抓所有已存在的 entry 跟 DB 比對，不一致就整張替換

### タイトル未定 問題說明

fortunemusic 的 list page 記錄的是**應募當時**的活動名稱，不會回溯更新。  
若應募時 title 尚未公布（`『タイトル未定』`），該筆訂單的 list page 資料永遠是 タイトル未定。

- `update-titles` 無法自動修正（因為 list page 來源也是 タイトル未定）
- 解決方式：透過 `/admin/titles` 頁面的 `PUT /api/admin/title` 手動修正，或 `POST /api/admin/titles/bulk` 批次登記
- `FixSingleTitle` 會同時更新所有使用者的個握（records）與購入（purchases）資料
- 修正結果同時寫入 `titles` 資料表（model: `Title`），供後續新抓取自動套用建議名稱

**`titles` 表的角色定位**：原本叫 `title_corrections`（被動的「タイトル未定修正對照表」），後來改名為 `titles`（model `models.Title`），改成主動維護的「單曲名稱主表」——使用者直接透過批次登記把已知的單曲名稱整批寫進去，不用等系統偵測到 タイトル未定 問題才被動修正。`/admin/titles` 的「已知單曲名稱」面板（`GetKnownTitles`）合併 `titles` 主表 + records/purchases 推測，但 `titles` 表只要維護得夠完整，理論上就是最可信的單一來源。

**Group 安全性**：`titles` 唯一鍵是 `(group, single_number)` 複合鍵，不是單純 `single_number`——三個團體都有自己的「第 N 張單曲」編號，若只用 single_number 當鍵，不同團體同號的單曲會互相覆蓋。對應地：
- `loadTitleMap()` 回傳 `map[titleKey]string`（`titleKey{Group, SingleNumber}`），所有寫入路徑（PushRecords、UpdateTitles、PushPurchases）查表時都要帶 group
- `FixSingleTitle`／`BulkSetTitles` 的 SQL 更新條件都加上 `"group" = ?`，避免修正一個團體時誤改到另一個團體同號的記錄
- **為了讓購入花費也能做到 group 安全**，`purchases` 表補上了 `group` 欄位（原本加 group 功能時遺漏，只有 records/full_records/sign_events 有）；擴充功能的 `scrapeEntryListPage`（購入列表頁）現在也會比照個握的方式從文字判斷 group
- 既有舊資料（改名/補 group 欄位之前建立的）group 一律是空字串，不會跟任何真實 group 撞鍵，等同失效，需要透過 `/admin/titles` 重新登記

**單曲 vs 專輯的識別方式不同**：專輯沒有可靠的編號可用，擴充功能解析到的 `single_number` 一律是 `0`（即使名稱裡有「3rdアルバム」這種序號，目前也沒有存進結構化欄位）。所以：
- 單曲（`single_number > 0`）：用 `(group, single_number)` 當鍵，`titles` 表正常運作
- 專輯（`single_number == 0`）：**不會**寫入 `titles`（`FixSingleTitle`/`BulkSetTitles` 都有 `if SingleNumber != 0` 的判斷），因為用 0 當鍵會讓同團體不同專輯的名稱互相覆蓋、甚至被誤套用到下一張未公布的專輯；專輯的 タイトル未定 只能透過問題列表逐筆手動修正（且修正只影響當下符合條件的紀錄，不會留存對照表）
- `GetKnownTitles`（已知單曲名稱瀏覽）對單曲用 `(group, single_number)` 分組，對專輯改用 `(group, single_name)` 分組——名稱本身就是專輯唯一可靠的識別方式，這樣同團體的多張專輯才會各自列出，不會互相覆蓋
- `FixSingleTitle`/`BulkSetTitles` 的更新 WHERE 條件也分兩種：單曲用 `single_name != 新名稱`（因為 single_number 對單曲是唯一的，任何不一致都該修，不限 タイトル未定/空白）；專輯維持只抓 `single_name LIKE 'タイトル未定' OR single_name = ''`（不能用 != 新名稱，否則會把同團體其他正確命名的專輯一起改掉）
- **仍存在的限制**：如果同一團體「同時」有兩張未公布標題的專輯（兩筆都顯示一樣的 タイトル未定 placeholder 文字），目前無法透過 DB 設計區分是哪一張——這是來源資料本身的歧義（網站當下顯示的文字就完全相同），不是 key 設計能解決的問題

## Group（分組）欄位

`records`、`full_records`、`sign_events` 三張表都有 `group` 欄位（`nogizaka46` / `sakurazaka46` / `hinatazaka46`），無 DB index、無唯一限制。

- **個握**：`popup.js` 依抓到的事件文字關鍵字自動判斷（含「乃木坂46」→ `nogizaka46`，含「櫻坂46」→ `sakurazaka46`，含「日向坂46」→ `hinatazaka46`）
- **全握**：無法從頁面文字自動判斷（URL 結構需要 group），改由 popup.html 的 `#fullGroup` 下拉手動選擇，預設 `nogizaka46`
- 後端各列表/統計/刪除 API 都支援 `?group=` 篩選（SQL 用 `"group" = ?`，因為 `group` 是保留字需加雙引號）
- 前端 FullView / RecordsView / AdminMaintenanceView（刪除資料）的 group 下拉會連動篩選成員與單曲清單
- **舊資料**：功能上線前已存在的舊記錄原本沒有 group 值（空字串），後端沒有 backfill migration；2026/12/11 查過 `records`/`purchases`/`full_records`/`sign_events` 已經沒有任何 group 空白的紀錄（舊資料都已經重抓或刪除），這個缺口目前不存在。程式裡 group 空白的 fallback（例如成員列表歸到「—」）仍保留當防護

## 簽名會（Sign Event）

`sign_events` 資料表記錄簽名會抽選結果，與全握共用 `POST /scrape/full/push` 上傳端點，後端以 `order_id` 是否包含 `_sign` 字串分流到 `SignEvent` 或 `FullRecord`（`handlers/full_scraper.go`）。

- 口數顯示：`applied_count` 以 3 為一組，前端顯示 `Math.round(applied_count / 3)` + 「口」
- 結果只顯示中選（綠）/ 落選（紅），不顯示中選率
- `/admin/sign-events`（AdminSignEventsView.vue）可查看所有使用者資料（`GET /api/admin/sign-events`）
- **資料來源（原本文件寫錯，已更正）**：`extension/popup.js` 沒有任何程式碼「特意」處理 `_sign`，但簽名會其實跟一般全握場次共用同一支 `ticket-api.fortunemeets.app/user/history2` JSON API，簽名會項目的 `item.prizeId` 本身就長得像 `"0801_sign"`（日期+`_sign`，不是純數字）——`parseFullApiResults()` 組 `order_id` 時把 `item.prizeId` 原封不動嵌進字串（`` `full:${group}_${singleNum}${suffix}:${item.prizeId}:${memberName}:${lotteryRound}` ``），意外讓最終的 `order_id` 剛好含有 `_sign`，後端 `strings.Contains(r.OrderID, "_sign")` 因此正確分流到 `SignEvent`。這代表**簽名會資料現在就是靠既有全握抓取流程「順便」正確處理掉的，不是沒有資料來源**，`event_date`/`member_name`/`applied_count`/`won_count`（`item.resultInfo.win`）/`lottery_round` 都跟全握走同一套解析邏輯，理論上都是對的
- `Venue`（場地）欄位：因為走同一套 `parseFullApiResults`，`prizeInfo.date`（例：`2026年8月1日（土）＠京都パルスプラザ`）本來就會被解析出 `venue`，新版簽名會資料的 `venue` 是有值的；但舊版（較早的資料）`prizeInfo.date` 不帶場地文字，解析出來是空字串。所以 `PushFullRecords` 建立/更新 `SignEvent` 時，`venue` 優先吃 client 端算好的 `r.Venue`，空字串才退回跟全握同一套 `venueMap`（`group`+`single_number`+`event_date`）反推（簽名會場次掛在同一張單曲同一天的活動上，理論上跟全握共用同一個場地）（見 #117/#118）

## Impersonate Middleware

管理者可透過 `X-Impersonate-User: <userID>` header，以指定使用者的身份呼叫任何需要 JWT 的 `/api/*` 端點，方便除錯。

- 驗證：JWT email 必須等於 `ADMIN_EMAIL`，否則 header 被忽略
- 作用：將 gin context 中的 `userID` 替換為指定值，後續 handler 無感知
- 實作：`middleware/impersonate.go`，掛載於 `/api` group

---

## 管理者機制

`handlers/admin.go` 中以 JWT claim 的 email 做判斷（`checkAdmin`）。  
管理者 email 從 `ADMIN_EMAIL` 環境變數讀取，不寫在程式碼中。

**管理頁面三層保護：**
1. NavBar `v-if="isAdmin"` — 「管理 ▾」下拉不顯示（`is_admin` 由 `/api/me` 回傳）
2. Router guard `meta: { admin: true }` — 直接打網址導回 Dashboard
3. 後端 `checkAdmin()` — API 永遠是最終防線，回 403

**管理頁面拆成 5 個獨立路由（NavBar「管理 ▾」下拉），不再是單一頁面裡的摺疊面板：**
1. **`/admin/users` 使用者管理**（AdminUsersView.vue） — 使用者列表（email、name、record_count、purchase_count、full_record_count、last_scraped）+「模擬畫面」按鈕（搭配 impersonate store + X-Impersonate-User header）
2. **`/admin/maintenance` 資料維護**（AdminMaintenanceView.vue，內部仍用 el-collapse 分兩塊） — 刪除資料：下拉選使用者/資料類型（個握/全握/購入）/ group / 模式（全部、特定單曲、特定日期範圍）→ 先呼叫對應 `*/preview` 端點顯示實際會刪除的記錄（分頁）→ 確認後才呼叫 `DELETE`；抓取紀錄：最近 50 筆 ScrapeLog（使用者、類型、新增/跳過數、耗時、錯誤訊息）
3. **`/admin/titles` 單曲名稱**（AdminTitlesView.vue，內部用 el-collapse 分三塊） — タイトル未定修正：問題列表（含團體欄位）+ 可編輯建議標題 + 提交（`FixSingleTitle` 同時更新 records + purchases；單曲才會寫入 `titles` 主表，專輯不會，見上方「單曲 vs 專輯」說明）；單曲名稱批次登記：貼上多行 `group,single_number,single_name` 一次送出（`BulkSetTitles`），前端排重時單曲用 group+single_number、專輯（single_number=0）改用 group+single_name，不需要先出現問題才能登記；已知單曲名稱：依 group 篩選瀏覽目前 DB 裡所有已知單曲名稱（`GetKnownTitles`，單曲依編號分組、專輯依名稱分組，合併 `titles` 主表 + records/purchases 推測並顯示來源），唯讀，不是官方完整發行紀錄
4. **`/admin/venues` 場地管理**（AdminVenuesView.vue，內部用 el-collapse 分三塊，架構完全比照單曲名稱頁） — 缺少場地：問題列表（`GetVenueIssues`，全握実体場次**+簽名會**（見 #119）venue 空白的 (group, single_number, event_date) 組合，兩邊同一個組合會合併成一列不會重複列出）+ 可編輯場地 + 提交（`FixVenue` 同時回填全握跟簽名會既有空白紀錄，並寫入 `venues` 表供未來自動套用）；場地批次登記：貼上多行 `group,single_number,event_date,venue` 一次送出（`BulkSetVenues`，同樣兩邊都回填），前端排重用 group+single_number+event_date；已知場地：依 group 篩選瀏覽（`GetKnownVenues`，合併 `venues` 表登記 + full_records + 簽名會（実体）已有場地文字的實際資料並顯示來源（見 #148）），可編輯
5. **`/admin/sign-events` 簽名會紀錄**（AdminSignEventsView.vue） — 所有使用者的 SignEvent 列表（成員、單曲、日期、抽次、口數、中選/落選），分頁

## NavBar 導覽結構

`NavBar.vue` 用自訂下拉（`openMenu` ref + `toggle()` + click-outside 監聽，不用 el-dropdown，理由見下方）：

- **個握 ▾**：個握紀錄 (`/records`)、個握花費 (`/spending`)、個握分析 (`/records/analysis`)、付款模擬（開發中）(`/online-calc`，只有管理者看得到，見 #147)
- **全握 ▾**：全握紀錄 (`/full`)、全握花費 (`/full/spending`，建設中)、全握分析 (`/full/analysis`)、簽名會紀錄 (`/full/sign-events`)
- **管理 ▾**（僅 `is_admin` 顯示）：使用者管理 (`/admin/users`)、資料維護 (`/admin/maintenance`)、單曲名稱 (`/admin/titles`)、場地管理 (`/admin/venues`)、簽名會紀錄 (`/admin/sign-events`)
- 其他：總覽 (`/dashboard`)、同步 (`/scrape`)

## Pinia Stores（src/stores/）

| Store | 狀態 | 用途 |
|---|---|---|
| `auth.js` | token、refreshToken、user | JWT/refresh token 存 localStorage，401 自動續期 |
| `data.js` | `hasData` | `check()` 呼叫統計 API 判斷使用者是否已有資料，由 router guard 在 `DATA_ROUTES`（Dashboard/Records/Spending）進入時觸發 |
| `impersonate.js` | `user` | 管理者「模擬畫面」開關，`start(user)`/`stop()`，搭配 `X-Impersonate-User` header |
| `theme.js` | `isDark`、`currentMember` | 深色模式切換 + 依成員的主題色 |

## 維護模式（Maintenance Mode）

`App.vue` 啟動時打公開端點 `GET /status`（見 #130，原本 dev/prod 分別讀本地檔／GitHub raw 的 `status.json`，改成統一打後端），若 `maintenance === true` 則條件渲染 `MaintenanceView.vue` 顯示 `message`，取代整個畫面。不是 router guard，是在 App.vue 模板層擋下。管理者在 `/admin/maintenance`「維護模式」區塊開關即可即時生效，不需重新部署。

## 成員資料（src/utils/members.js）

`MEMBERS` 靜態對照表：約 87 名成員（1期–6期），每筆含 `{ gen, active }`。

- **排序**：`sortMembersByGen(names)` 依期別（gen）→ 五十音（`localeCompare('ja')`）
- **在籍過濾**：`showActiveOnly` toggle，`active: false` 為已畢業
- **不在 map 中的成員**：`gen: 99`（排最後）、`active: true`（不被過濾）
- **所有下拉選單**（DashboardView、RecordsView）統一從此 import，不各自維護

## DashboardView — 成員手風琴

- **單曲排序**：以 `minEventDate`（最早握手會日期）為 key，讓專輯與單曲按時間軸交錯排列
- **專輯 key**：使用 `"album::<single_name>"`，避免與 `single_number: 0` 的 key 衝突

## SpendingView — 花費頁面

- **樹狀結構**：團體 → 單曲/專輯 → 抽次 → 成員，四層 el-collapse 展開（`GetPurchaseTree` 回傳 `[]treeGroup`，每個 group 底下才是原本的 single→round→member）
- **排序**：團體跟單曲/專輯都用各自最早 `applied_at`（購入申請時間）DESC 排列，新的在前；同一團體內專輯與單曲自然依時間交錯
- **抽次排序**：`lottery_round`（整數）ASC，確保 1抽、2抽、12抽 等正確數字順序
- **formatRound**：直接用整數值顯示，如 `3` → `"3抽"`
- **依單曲佔比圓餅圖**：用 `tree.flatMap(g => g.singles)` 把所有團體的單曲攤平後再統計，圖本身不分團體

## .env 設定（backend）

```
DATABASE_URL=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
JWT_SECRET=...
APP_URL=http://localhost:8080
FRONTEND_URL=http://localhost:5173
ADMIN_EMAIL=...
```

`FRONTEND_URL` 同時用於 CORS 白名單，部署正式環境時改此值即可。擴充功能只放行固定 ID `gdclpkfeiocedicokoenhconeoocigeh`（`router.go` 的 `extensionOrigin`，由 manifest 的 `key` 決定，改 key 要一起改）。

## 已修正的問題

1. Vite proxy `/auth` 太寬，改成 `/auth/google`（否則 `/auth/callback` 會被導到後端 → 404）
2. JWT 過期無聲失敗 → 加 401 interceptor，自動 refresh；refresh 失敗才提示重登入
3. `page_size: 500` 超過後端上限 100 被靜默忽略 → 改成 100
4. 登入後未保留原始目標路由 → 用 localStorage 暫存，登入後跳回
5. 同一訂單多商品只存第一筆 → 改用 per-order aggregated map 累加
6. 部分中選率顯示 100% → 同上，每張票各自一行需累加後再計算
7. event_date 缺少年份 → 改為 YYYY/M/D，年份由應募日期推算
8. 專輯 key 衝突 → 全部 single_number=0 的專輯合併到同一 key，改用 `"album::<name>"`
9. RecordsView 單曲/次數下拉為空 → 原本讀已移除的 `event_name` 欄位，改為讀 `single_name` / `lottery_round`
10. update-titles 對 タイトル未定 無效 → list page 歷史資料不更新，屬已知限制，透過 admin 介面手動修正
11. OAuth state 固定值無 CSRF 保護 → 改為 HMAC-SHA256 簽名的隨機 nonce
12. JWT 透過 URL 傳遞 → 改用 opaque code exchange，JWT 不出現在 URL
13. 無 refresh token → 加入 30 天 refresh token，15 分鐘 JWT 到期自動續期
14. Admin email 硬寫在程式碼 → 改從 ADMIN_EMAIL 環境變數讀取
15. CheckOrders N+1 查詢 → 改成單次批次查詢
16. source_url LIKE 全表掃描 → 加 order_id 欄位 + index，改用 = 查詢
17. GetOrderSequenceStats 全量撈入記憶體 → 改用 SQL window function（CTE）
18. CORS 只有 localhost → 加入 cfg.FrontendURL，部署正式環境改 .env 即可
19. Extension 串行抓取 detail page → 改為 4 個並行一批，速度提升約 4 倍
20. 全握功能上線 → 新增 FullRecord 資料表、全握 API、FullView 統計頁、Extension 全握爬蟲
21. Admin 刪除功能細化 → 從「刪除某人全部資料」改為支援按單曲號/日期範圍精確刪除，同時支援個握/全握
22. 全握爬蟲 dedup key 加入 status → 避免同成員同場次的当選/落選記錄被錯誤合併
23. lottery_round 改為整數型別 → 修正字串排序造成 "第12次" 排在 "第2次" 前的 bug；DB migration 冪等轉換；Extension、前端、後端全面同步
24. SpendingView 單曲排序改為 min(applied_at) DESC → 專輯（single_number=0）與單曲依最早購買時間交錯排列，新的在前
25. 新增後端抓取紀錄（ScrapeLog） → 新增 scrape_logs 資料表、POST /scrape/log 端點、GET /api/admin/scrape-logs；共用帳號出問題時管理者可從 AdminView 查閱各使用者的抓取結果、新增/跳過數與錯誤訊息
26. Extension 抓取進度條與操作記錄 → 取代舊版單行 showResult；抓取中顯示進度列（個握/購入為不確定式、全握有終止頁時為確定式）；每次操作結束後在 popup 內追加一筆記錄（成功/錯誤/警告），關閉 popup 後清除
27. ScrapeView 改為一鍵連結 → 不再顯示 ScrapeToken 讓使用者手動複製，改為點按鈕直接透過 chrome.runtime.sendMessage 自動完成設定；擴充功能未安裝時顯示安裝步驟引導
28. 新增 Impersonate Middleware → 管理者可透過 X-Impersonate-User header 以任意使用者身份呼叫 API，便於除錯
29. 新增 title_corrections 對照表 → FixSingleTitle 修正後寫入 DB，GetTitleIssues 可優先顯示已知建議名稱；同時修正個握與購入兩張表
30. /full 路由改為 redirect 至 /dashboard → FullView.vue 保留但不再獨立路由
31. 擴充功能下載改為 GitHub URL → 從 Google Drive 改為 https://github.com/MaoIsCute/FortuneMusic/raw/main/FTExtension.zip
32. Extension 抓取流量限制修正 → fortunemusic.jp 同時只允許 1 個請求；CONCURRENCY 改為 1，批次間 500ms；偵測「アクセスが集中」頁面自動等 4 秒重試；列表頁也加入限流偵測
33. Extension 新增驗證完整性功能 → 個握與花費各新增「驗證完整性」按鈕：掃全部列表頁收集所有訂單/購入 ID，一次送 check-orders/check-entries 比對 DB，顯示缺漏數；缺漏時出現「補抓遺漏」按鈕補抓
34. Extension 新增抓取計時器 → 抓取中 progressSection 即時顯示「已執行 MM:SS」；操作記錄顯示「耗時 MM:SS」
35. ScrapeLog 新增 duration_sec 欄位 → 後端 model/handler 同步新增；AdminView 抓取記錄表格加「時長」欄位
36. 修正 JWT 並發 401 race condition → 多個請求同時收到 401 時，只有第一個執行 refresh，其餘排隊等待（pendingRequests）；refresh 成功後全部重試，失敗才統一登出
37. AdminView 名稱統一 → 刪除功能下拉「購入」改為「花費記錄」，與前端其他頁面用詞一致
38. 全握同步 URL 改為起始單頁面 → fullSyncBtn 改為開啟 ticket.fortunemeets.app/{group}/{N}{suffix}#/history，優先用起始單、次選結束單、預設 1；解決 lscache-id 在首頁讀不到的問題
39. 全握抓取改用 executeScript → fullScrapeBtn 改為在 ticket.fortunemeets.app tab 內執行 fetch，使用瀏覽器 session cookie；InternalFailureException 500 視為無資料繼續，不中止
40. 全握成員多人支援 → parseFullApiResults 改為 members 陣列全部 join「・」；GetFullRecords 篩選改為 LIKE '%name%'；FullView memberList 拆「・」去重
41. FullView 新增場地/單曲下拉篩選 → 場地從 byType 動態提取，單曲呼叫 getFullStatsBySingle；選「線上」時場地自動清空並 disabled
42. FullView 詳細紀錄改版 → 結果欄改為中選數+中選率並存，中選率套用 rateClass 三段顏色
43. AdminView 與 FullView 改為折疊式面板 → 使用 el-collapse，各區塊可展開/收合；背景灰色（#f5f7fa），卡片白色圓角陰影
44. 全站「花費」改為「個握花費」→ NavBar、SpendingView、AdminView、popup.html、popup.js 共 11 處統一更名
45. 全握新增成員詳細分析 → 後端 GET /api/full/stats/detail（group by member/venue/single/session/round）；前端選成員+場地，勾選抽次，表格動態生成欄位（部數×抽次），格內顯示中選率與中/應數
46. Supabase 連線字串更新 → 舊格式 db.xxx.supabase.co 已失效，改為新 pooler 格式 aws-1-ap-northeast-1.pooler.supabase.com:5432
47. PushRecords / PushFullRecords / PushPurchases 的 N+1 查詢 → 三者都改成先用 `IN` 批次查出已存在的 source_url/order_id/item_key 建 set，迴圈內只比對記憶體 map，最後用 GORM 批次 `Create(&slice)` 一次寫入；同批重複 key 用 map 去重避免觸發唯一索引衝突
48. 購入花費同訂單內重複列項漏算 → `fetchEntryDetailItems` 的 `fetchSingle()` 改為比照個握的合併邏輯，同 entry 內 member+date+session 相同的列項先加總再送出；另外新增小計比對驗證，抓取當下若解析總額跟頁面顯示的小計不符會在操作記錄顯示警告（僅對之後的抓取有效，不會回頭修正已存的舊資料）
49. title_corrections 跨團體撞鍵風險 → 唯一鍵改成 `(group, single_number)` 複合鍵（原本只用 single_number，三個團體號數重疊時會互相覆蓋）；`purchases` 表補上原本遺漏的 `group` 欄位；新增 `POST /api/admin/titles/bulk` 可一次登記多筆已知單曲名稱、不需等系統偵測到問題；AdminView タイトル未定修正面板加上批次貼上區塊與團體欄位顯示
50. 管理頁面從單一 AdminView.vue（5 個摺疊面板）拆成 4 個獨立路由，NavBar 改為「管理 ▾」下拉（跟個握/全握下拉同一套樣式）→ `/admin/users`（使用者管理）、`/admin/maintenance`（刪除資料 + 抓取紀錄，原因：兩者都是診斷/清理使用者資料異常時會一起用到的維運工具）、`/admin/titles`（タイトル未定修正 + 批次登記，原因：同一份 title_corrections 資料的被動修正/主動登記兩個入口）、`/admin/sign-events`（簽名會紀錄）；舊的 `/admin` 路徑 redirect 到 `/admin/users`；批次登記前端同時補上依 group+single_number 排重（取最後一筆）
51. `/admin/titles` 改名為「單曲名稱」（NavBar 顯示文字 + 頁面標題），原因：範圍已不只是 タイトル未定 修正；新增 `GET /api/admin/titles`（`GetKnownTitles`）+ 頁面內「已知單曲名稱」面板，依 group 篩選瀏覽目前 DB 裡所有已知單曲名稱與來源（已登記修正 / 個握推測 / 購入推測），唯讀
52. 專輯（single_number=0）跟單曲共用編號會互相覆蓋 → `GetKnownTitles` 改為單曲依 (group, single_number) 分組、專輯改依 (group, single_name) 分組；`FixSingleTitle`/`BulkSetTitles` 都加上 `single_number != 0` 才寫入 title_corrections 的判斷（專輯沒有可靠編號，寫入會讓不同專輯互相覆蓋、甚至誤套用到下一張未公布的專輯）；前端批次貼上的排重邏輯同步區分單曲/專輯
53. `title_corrections` 改名為 `titles`（model `TitleCorrection`→`Title`，檔名 `title_correction.go`→`title.go`，型別 `titleCorrectionKey`→`titleKey`，函式 `loadCorrectionMap`→`loadTitleMap`），定位從「被動修正對照表」改成「主動維護的單曲名稱主表」；`db.go` 新增一次性 migration 把舊表/舊索引 rename 過去（保留既有資料，不是建新空表）；AdminMaintenanceView/AdminTitlesView/AdminUsersView/AdminSignEventsView 的表格欄位寬度全部從固定 `width` 改成 `min-width`，並在 `<el-table>` 加上 `table-layout="auto"`，讓欄位依內容寬度撐開、只有真的放不下時才換行，不再強制橫向捲動
54. 表格欄位寬度即使用 `min-width` 仍可能換行 → 原因是 Element Plus 的 `min-width` 是「無設 width 欄位之間按比例分配剩餘空間的權重」，不是真正的最小寬度下限；短內容欄位（團體、單曲號）數值設太大、長文字欄位（單曲名稱、目前標題、狀態）沒設等於分到最少空間，導致比例失衡。修正：短欄位縮小到接近實際需要、長文字欄位給足夠大的 min-width；另外加 `:deep(.el-table .cell) { white-space: nowrap; }`，因為中日文字沒有空格、瀏覽器預設會優先犧牲它來換行省空間
55. 個握花費「依單曲」樹狀圖最外層加上團體分組（團體→單曲/專輯→抽次→成員）→ `GetPurchaseTree` 回傳結構改成 `[]treeGroup`，每層排序都沿用「依最早 applied_at DESC」邏輯；SpendingView 的依單曲佔比圓餅圖改用 `tree.flatMap(g => g.singles)` 把各團體攤平後再統計
56. FullAnalysisView 類型分析的「場地」欄位換行 → 原因是文件對 venue 的描述是錯的（並非簡化成東京/地方，而是原始場地全名，見上方 venue 說明修正），全名可能很長；改成 `table-layout="auto"` + 場地欄位 min-width 拉大到 200 + `:deep(.el-table .cell) { white-space: nowrap; }`，跟 admin 系列頁面同一套做法
57. 個握花費出現空白 single_name，admin 頁面無法修正 → 原因是 `GetTitleIssues`/`FixSingleTitle`/`BulkSetTitles` 的 SQL 條件都只匹配 `single_name LIKE '%タイトル未定%'`，空字串不算「含有」這個字串，所以完全不會被偵測成問題、也不會被批次/單筆修正動到；三處都改成 `single_name LIKE '%タイトル未定%' OR single_name = ''`；`PushRecords`/`UpdateTitles`/`PushPurchases` 的自動套用判斷也從「只比對 タイトル未定」改成「空字串或 タイトル未定都觸發」；AdminTitlesView 問題列表的「目前標題」欄位空白時顯示「（空白）」避免看起來像沒有問題。
58. 購入花費空白 single_name 的根本原因 → `fetchEntryDetailItems` 的 `buildSingleName()` 解析失敗（商品名稱不含「シングル」或「アルバム」字眼，如 DVD/Blu-ray、寫真集發售紀念個握）時直接 `return ''`，沒有 fallback；個握那邊的對應函式 `fetchOrderDetails` 的 `buildEventLabel()` 早就有 fallback（回傳 `parsed.event_name` 原始文字），購入這邊少做了同一件事。修正：`buildSingleName()` 解析失敗時 fallback 回傳 `info.description`（`scrapeEntryListPage` 已經抓好的原始商品名稱文字），不再是空字串
59. 問題列表只抓 タイトル未定/空白，沒有跟 `titles` 主表比對 → `GetTitleIssues` 改成：單曲（single_number > 0）如果已經登記在 `titles` 裡，任何跟登記值不一樣的名稱（含打錯字、舊版未同步等，不只 タイトル未定/空白）都算問題；還沒登記過的單曲（跟所有專輯）才退回舊版邏輯，只抓 タイトル未定/空白。同步擴大 `FixSingleTitle`/`BulkSetTitles` 的更新條件：單曲改成「跟新名稱不一樣就更新」（因為 single_number 對單曲是唯一的，任何不一致都該修），專輯維持原本只抓 タイトル未定/空白（因為同團體多張專輯共用 single_number=0，不能用「!= 新名稱」否則會誤改到別的專輯）
60. 新增簽名會個人頁面與管理者刪除功能 → 新增 `GET /api/sign-events`（個人簽名會列表）、`GET /api/admin/users/:id/sign-events/preview`、`DELETE /api/admin/users/:id/sign-events`；前端新增 `FullSignEventsView.vue`（`/full/sign-events`），NavBar「全握 ▾」加入「簽名會紀錄」；AdminMaintenanceView 加入「簽名會」刪除類型，複用 `applyDeleteFilters`
61. 擴充功能全握乃木坂46 最小起始單固定 25、預設結束 42 → 新增 `GROUP_MIN_SINGLE`/`GROUP_DEFAULT_END` 常數；`applyGroupConstraints()` 選乃木坂時自動填入限制並顯示提示訊息；起始/結束欄驗證（結束 < 起始時阻擋並提示）
62. 擴充功能錯誤訊息分層 → 使用者看到友善中文提示，後端 scrape_log 記錄技術細節（`techError || errorMsg` 雙變數模式，各 handler 分別 split 五種錯誤情境）
63. 全握成員詳細分析表格改版 → session/round 改為兩層巢狀 header（上：部數、下：抽次）；`venue` 加入 `GetFullDetailStats` GROUP BY，同張單不同場地各自一列顯示；新增「場地」欄位；預設只勾「1抽」、預設類型「実体」；`table-layout="auto"` 防止場地名被截斷
64. 全握 PushFullRecords UPDATE path 補齊 single_name → 既有記錄 `single_name` 為空字串時，重新抓取會自動補值；前端成員詳細分析「單曲」欄加 `|| n + '單'` fallback，避免舊資料空白
65. 擴充功能全握新增日向坂46 最小起始單限制 → `GROUP_MIN_SINGLE`/`GROUP_DEFAULT_END` 加入 `hinatazaka46: 4`（最小起始單 4、預設結束 17），跟乃木坂46（25/42）同一套機制；原本 `fullGroupHint` 提示文字寫死乃木坂46字樣，順便改成依目前選取團體動態產生（團體名稱 + 最小值），`popup.html` 對應改成空白容器
66. 擴充功能全握新增櫻坂46 最小起始單限制 → `GROUP_MIN_SINGLE`/`GROUP_DEFAULT_END` 加入 `sakurazaka46: 4`（最小起始單 4、預設結束 15），三團體（乃木坂/日向坂/櫻坂）目前都各自套用同一套 `applyGroupConstraints()` 機制
67. 修正 `applyGroupConstraints()` 切換團體時起始/結束單數字沒有跟著換 → 原本邏輯是「只在目前值為空或小於新團體最小值時才覆蓋」，導致從限制較高的團體（如乃木坂46 min=25）切到限制較低的團體（如日向坂46 min=4）時，因為 25 不小於 4，數字框完全沒被重設，只有下方提示文字換了；改成呼叫這個函式時（僅 popup 初始化與團體下拉切換兩處會呼叫，不會誤蓋使用者手動輸入）直接強制覆蓋成新團體的最小值/預設結束值
68. FullAnalysisView 成員統計加上團體下拉篩選 → 跟 FullView 的團體下拉同一套樣式（`GROUP_COLORS` 上色選項），`getFullStatsByMember` 後端本來就支援 `?group=` 篩選（只是前端沒傳），改為切換團體時連同類型/場地一起帶入查詢；成員欄改用 `row.group` 上對應顏色（原本沒有 `group` 欄位顯示上色，只有純文字）
69. 全握新增「地區分析」（關東場 vs 地方場） → 実体場地雖然文字各不相同（幕張メッセ／パシフィコ横浜／京都パルスプラザ／ポートメッセなごや...），但同屬關東的場地彼此中選率相近、地方場又整體跟關東不同，原本「類型分析」表格每個場地各自一列看不出這種區域級的差異。新增後端 `GET /api/full/stats/by-region`（`handlers/full_stats.go` 的 `GetFullStatsByRegion`），用 SQL `CASE WHEN venue IN (...)` 把場地即時分類成 関東/地方/その他（不動 DB schema、不需要 migration，舊資料也直接套用），只統計 `event_type = '実体'`；分類清單目前寫死在 `kantoVenues`/`regionalVenues`（`幕張メッセ`/`パシフィコ横浜`/`東京` → 関東，`京都パルスプラザ`/`ポートメッセなごや`/`地方` → 地方，涵蓋目前 DB 裡出現過的全部場地），**之後有新場地上線要手動補進這兩個清單，不會自動判斷**，沒登記到的場地會顯示「その他」；前端 `FullAnalysisView.vue` 新增「地區分析」摺疊區塊（`REGION_COLORS` 上色：関東藍／地方橘／その他灰），有自己的團體下拉篩選，跟成員統計同一套模式
70. 實測發現「その他」的 184 筆並非分類邏輯漏掉場地，而是 `event_type = '実体'` 的紀錄裡 `venue` 本身就是空字串（比任一個有名字的場地都多）——早期抓取版本還沒解析場地欄位留下的舊資料缺口，無法回頭反推屬於哪個場地/地區，只能維持在「その他」
71. 成員詳細分析（`detailType`/`detailVenue`）新增「地區」二段篩選 → 選実体後先選関東/地方（`detailRegion`），場地下拉（`detailVenueOptions`）改為只列出該地區底下的場地，選線上時地區/場地一併清空停用；後端 `GetFullDetailStats` 新增 `?region=` 參數，用同一個 `venueRegionCaseSQL()` 在 WHERE 直接比對；前端新增 `REGION_VENUES` 常數（`幕張メッセ`/`パシフィコ横浜`/`東京` → 関東、`京都パルスプラザ`/`ポートメッセなごや`/`地方` → 地方），純粹是場地下拉篩選用，內容需跟後端 `kantoVenues`/`regionalVenues` 保持一致，兩處新場地都要同步補
72. 成員統計新增「單人列/多人列」勾選（`memberRowModes`，預設兩個都勾） → 全握 `member_name` 欄位多人合場時用「・」連接多個成員名，單人跟多人合場的中選率性質不同，混在同一張表看不出差異；純前端 `filteredMemberStats` computed 依 `member_name.includes('・')` 過濾，不需要改後端（跟「抽次」篩選同一套 `el-checkbox-group` 模式，可自由組合而非單選）
73. 成員詳細分析新增「只顯示現役成員」勾選（`detailActiveOnly`） → 跟 DashboardView 既有的「在籍成員」按鈕同一套邏輯，透過 `utils/members.js` 的 `getMemberInfo(name).active ?? true` 過濾 `detailMemberOptions`（不在 MEMBERS 對照表裡的成員視為在籍，不被過濾）；勾選時若目前選取的成員被篩掉會自動清空選擇並重新查詢
74. 成員詳細分析「選擇成員」下拉排序維持團體→期別→五十音（`sortMembersByGroupAndGen`）→ 中途一度改成純期別＋五十音（忽略團體），使用者確認後還是要先分團體，改回原本寫法
75. 全握実体場次新增「場地」人工登記機制（補早期抓取版本沒有解析場地欄位的舊資料缺口，來源網站也無法回溯） → 比照既有 `titles` 單曲名稱主表的做法，新增對稱的 `models.Venue`（表 `venues`，`(group, single_number, event_date)` 複合唯一鍵 → `venue_name`；用日期而非只用單曲號當 key，因為同一張單可能跨多個日期在不同場地舉辦，如乃木坂35th單就有 5/6 與 5/26 兩個不同場次）；後端新增 `loadVenueMap()`、`GET /api/admin/venue-issues`（列出 venue 空白的組合+建議場地）、`PUT /api/admin/venue`（登記+立即回填既有空白紀錄）；`PushFullRecords`（`handlers/full_scraper.go`）在新增與更新兩個路徑都會查這張表，実体記錄 venue 空白時自動套用已登記的場地，之後同一張單同一天不管是補抓還是重新同步都會自動補上，不用每次手動修；場地功能一開始暫時放在 `/admin/titles` 頁面裡的摺疊區塊，後續（見 76）搬到獨立頁面
76. 場地管理獨立成 `/admin/venues` 頁面（AdminVenuesView.vue），不再擠在 `/admin/titles` 裡 → 架構完全比照單曲名稱頁三段式（問題列表 + 批次登記 + 已知瀏覽）：新增 `POST /api/admin/venues/bulk`（`BulkSetVenues`，批次貼上 `group,single_number,event_date,venue`，前端排重用 group+single_number+event_date 取最後一筆，同時回填既有空白紀錄）、`GET /api/admin/venues`（`GetKnownVenues`，合併 `venues` 表登記 + full_records 裡已有場地文字的實際資料，標示來源 correction/records，可編輯）；NavBar「管理 ▾」新增「場地管理」項目、router 新增 `/admin/venues`
77. 修正 `FixVenue`/`BulkSetVenues` 回填條件只認空白、無法修正已經登記錯誤的場地 → 原本 `full_records` 的 UPDATE 條件是 `venue IS NULL OR venue = ''`，同一個 (group, single_number, event_date) 第一次登記後這些紀錄就不再是空白，第二次想改成別的場地時 `venues` 對照表本身會更新成功，但 `full_records` 完全不會被 UPDATE 命中（RowsAffected=0），造成對照表跟實際紀錄不一致；改成 `venue IS NULL OR venue != ?`（跟登記值不同就更新），空白/打錯字都能修正，跟 `titles` 表對單曲的修正條件（`single_name != ?`）同一套邏輯
78. 修正「已知場地」（`GetKnownVenues`）裡來源為 `correction`（手動登記）的列單曲名稱永遠空白 → 原因是 `models.Venue`（`venues` 表）本身沒有存 `single_name` 欄位，組 `KnownVenue` 時完全沒有帶入這個值；改成額外查一次 `full_records` 裡同 (group, single_number) 的 `single_name`（不需要日期完全一致，同張單名稱都一樣）補上，只有來源 `records` 的列才會正常顯示的問題就此修正
79. `GetTitleIssues`（タイトル未定修正問題列表）新增偵測「同一單曲號出現多種互相衝突的正常名稱」→ 原本邏輯：單曲還沒登記進 `titles` 時，只有 `single_name` 是空白或含 タイトル未定 才算問題，如果 `records`/`purchases` 裡同一個 (group, single_number) 剛好有兩種都「看起來正常」（都不是空白/タイトル未定，例如打字不一致）的不同名稱，兩個都不會被判定成問題，SQL `MAX(single_name)` 在「已知單曲名稱」畫面還會悄悄吃掉其中一個，完全看不出資料兜不起來；改成先依 (group, single_number) 彙總每個不同 `single_name` 的出現次數，單曲（single_number > 0）若同時有 2 種以上非空白/非タイトル未定的名稱，全部列成獨立的問題列讓管理者比對挑出正確版本（`FixSingleTitle` 的更新條件本來就是 `single_name != 新名稱`，修其中一列會連帶把其他衝突變體一起改掉，不用逐列修）；專輯（single_number = 0）不適用這個檢查，因為同團體多張專輯本來就共用 0 這個編號，多種名稱是正常現象不是衝突
80. 單曲名稱批次登記、場地批次登記都加上「複製範例」按鈕 → 原本場地那邊的範例是純 `<pre>` + `user-select: all`（點一下自動全選再手動 Ctrl+C），單曲名稱那邊甚至只有 placeholder（無法選取複製）；兩邊統一改成 `<pre class="example-block">` 顯示範例文字 + 按鈕呼叫 `navigator.clipboard.writeText()` 直接複製到剪貼簿，成功/失敗都有 ElMessage 提示（複製失敗時提示改用手動選取，仍保留 `user-select: all` 當備援）
81. `GetVenueIssues`（缺少場地問題列表）新增偵測「場地衝突」，跟 #79 單曲名稱衝突偵測同一套邏輯 → 原本只抓 `venue IS NULL OR venue = ''`（純空白），完全偵測不到同一 (group, single_number, event_date) 底下已有非空白場地文字、但彼此不一致的情況（`PushFullRecords` 只在既有場地為空白時才會套用 `venues` 登記值，見 `full_scraper.go`，非空白但跟登記值不同的文字永遠不會被自動覆蓋）；改成分兩種情況：(1) 該 key 已登記在 `venues` 主表時，任何跟登記值不同的非空白場地文字都算問題（`FixVenue` 的更新條件本來就是 `venue != 登記值`，修正時會一併覆蓋）；(2) 該 key 還沒登記過時，只有同時出現 2 種以上不同的非空白場地文字才算問題（無法判斷哪個正確，全部列出讓管理者比對，避免把「同團體不同單曲/日期本來就该有不同場地」誤判成問題）；`VenueIssue` 新增 `current_venue` 欄位顯示目前衝突/空白的場地文字，前端「缺少場地」面板改名「缺少/衝突場地」並新增「目前場地」欄位（空白時顯示「（空白）」）
82. AdminTitlesView/AdminVenuesView 的「問題列表」「已知單曲名稱」「缺少/衝突場地」「已知場地」四個表格改成整列文字套用團體色（原本只有部分欄位單獨上色）→ 各自的 `<el-table>` 加上 `:row-style="rowStyle"`，`rowStyle({ row })` 回傳 `{ color: GROUP_COLORS[row.group] }`；因為 Element Plus 沒有在 `.el-table__cell`/`.cell` 上寫死文字顏色（只在 `.el-table` 最外層設一次），`<tr>` 上的 `color` 會正常繼承給整列文字，「（空白）」「發售日」等本來就有明確灰色樣式的次要文字不受影響，仍維持灰色好辨識
83. `kantoVenues`/`regionalVenues`（`backend/handlers/full_stats.go`）新增場地 → 関東加入 `東京ビッグサイト`，地方加入 `インテックス大阪`；前端 `FullAnalysisView.vue` 的 `REGION_VENUES` 常數（成員詳細分析場地下拉篩選用）同步補上，維持跟後端一致（見 #69/#71 的維護規則：新場地上線要手動補進這兩處，不會自動判斷）
84. 成員統計新增「地區（関東/地方）」下拉篩選，跟「成員詳細分析」的 detailRegion 同一套模式 → 後端 `GetFullStatsByMember` 新增 `?region=` 參數（`venueRegionCaseSQL() = ?`，跟 `GetFullDetailStats`/`GetFullStatsByRegion` 共用同一個 SQL CASE 判斷式）；前端新增 `memberFilterRegion`，場地下拉改用 `memberVenueOptions`（依所選地區從 `venueList` 篩出對應場地，跟 `detailVenueOptions` 同一套邏輯），切到「線上」類型或切換地區時会自動清空不相容的地區/場地選擇再重新查詢
85. 成員詳細分析新增「團體」下拉篩選（純前端，跟成員統計/地區分析同一套 GROUP_COLORS 三團體下拉樣式）→ 新增 `detailFilterGroup`，`detailMemberOptions` 改成同時比對 group + 現役兩個條件（原本只檢查 `detailActiveOnly`）；不需要改後端，因為這裡只是縮小「選擇成員」下拉的選項範圍，實際查詢仍是靠 `GetFullDetailStats` 的 `member` LIKE 參數比對選到的單一成員名稱；切換團體時若目前選取的成員不在新篩選結果內，比照現役成員 checkbox 的既有邏輯（`onDetailActiveOnlyChange`）自動清空選擇並重新查詢
86. 「總覽」的統計內容（全體統計卡、各次應募中選率折線圖、各部中選率長條圖、各筆應募中選率長條圖、成員手風琴列表）整個搬到「個握分析」（`/records/analysis`，原本只是「建設中」佔位頁）→ `RecordsAnalysisView.vue` 取代 `DashboardView.vue` 原本的完整內容（含 script/style），只把標題從「總覽」改成「個握分析」；`router/index.js` 的 `DATA_ROUTES` 加入 `RecordsAnalysis`，讓它比照 Records/Spending 在進站前先做資料檢查。（這條後續被 #87 取代：`/dashboard` 不再是純空殼，改造成「全員統計」頁面，原本這條加的 onboarding 提示卡邏輯已被移除，改由 LockedState 元件的「前往同步工具」按鈕引導新使用者，`/setup` 的自動偵測導向目前只保留在 `RecordsAnalysisView.vue`）
87. 新增「全員統計」（`/dashboard`，NavBar「總覽」改名「全員統計」）→ 跨使用者聚合的個握／全握中選率分析，分兩個各自獨立解鎖的區塊：
    - **後端**新增 `backend/handlers/global_stats.go`：個握聚合端點（`GetGlobalOverallStats`/`GetGlobalDetailStats`/`GetGlobalOrderSequenceStats`）跟個人版 `stats.go` 同一套查詢，差別只在拿掉 `user_id = ?` 篩選；`GetGlobalOrderSequenceStats` 的 `position` 因此變成「該場次全員送出順序」而不是單一使用者自己的順序，樣本數更大更有參考價值。另外新增兩個個人版沒有對應端點的「排行榜」——`GetGlobalStatsByMember`（依成員）、`GetGlobalStatsBySingle`（依單曲，join `titles` 補發售日），因為單一使用者抽的成員/單曲數太少，這種排行只有聚合後才有意義。全握比照新增 `GetGlobalFullOverallStats`/`GetGlobalFullStatsByMember`/`GetGlobalFullStatsByRegion`/`GetGlobalFullDetailStats`，同樣是拿掉 `user_id` 篩選版本的 `full_stats.go`。兩個 overall 端點都加了 `contributor_count`（`SELECT DISTINCT user_id` 計數），供頁面顯示「貢獻人數」。刻意決定：**顆粒度跟個人版完全一致（含日期/場次/場地），不做人數門檻限制**，因為這個工具的目的是「用最少資源拿最高中選率」，日期/場次級的歷史中選率正是最實用的資訊，砍掉細節反而喪失功能價值；**簽名會（SignEvent）完全不在聚合範圍內**，因為牽涉見面資格較敏感。解鎖判斷純前端邏輯，後端不額外加「有沒有貢獻」的檢查（這是鼓勵貢獻的軟性誘因，不是安全邊界）。路由掛在 `/api/global/...`，一樣走 JWT 驗證。
    - **前端** `DashboardView.vue` 整個重寫：`recordsUnlocked` 沿用既有 `dataStore.hasData`（router 進站前已經 `check()` 過，等於「該帳號個握 total_applied > 0」，剛好就是個握總表的解鎖條件）；`fullUnlocked` 另外呼叫個人版 `getFullOverallStats()` 檢查 `total_applied > 0`（沒有現成 store，直接呼叫既有個人端點）。未解鎖時顯示新元件 `components/LockedState.vue`（圖示＋標題＋說明＋「前往同步工具」按鈕導去 `/scrape`，外觀比照既有 `EmptyState.vue` 但多一個 CTA，個握/全握兩處共用同一個元件、傳不同文字）。個握總表的圖表/手風琴邏輯整段從舊版 `DashboardView.vue`（見 #86）搬回來，改接全員端點，並新增「排行榜」區塊（依成員/依單曲，共用一個團體篩選）；全握總表整段比照 `FullAnalysisView.vue` 的類型分析/地區分析/成員統計/成員詳細分析四個摺疊區塊，改接全員端點。因為兩塊邏輯合併在同一個檔案裡，所有 state 變數依區塊加上 `r`/`f` 字首前綴（`rOverall`/`fOverall`、`rRows`/`fMemberStats` 等）避免同名衝突，純工具函式（`rateClass`/`formatSingle`/`groupLabel`）跟兩塊都會用到的就只定義一份不重複。
    - **連帶修正**：`ScrapeView.vue` 「抓取完成後，點左上角「總覽」就能看到你的統計資料了」這句提示改成「個握 ▾ → 個握分析」（因為 #86 已經把個人統計搬到個握分析，總覽現在顯示的是全員聚合，不是自己的資料）。
88. 「全員統計」的個握總表/全握總表從 `el-collapse` 兩個摺疊區塊改成 `el-tabs` 兩個頁簽（`activeTab`，預設停在「個握總表」），區塊內部結構完全不變，只是外層容器從 collapse-item 換成 tab-pane。頁面最上方新增一個可收合的「🚀 新手上路：快速上手指南」區塊（`quickStartOpen`，四步驟：連結同步工具 → 開始同步資料 → 查看自己的統計 → 解鎖全員統計，第一步附「前往同步工具」連結），右下角有「不再顯示」，點了寫 localStorage（`dashboardQuickStartDismissed`）記住，下次進站預設收合；沒點過的話預設展開。因為 `/dashboard` 是登入後預設頁，這個指南放在使用者第一眼會看到的位置，比另外做一個獨立首頁路由更直接。
89. 「各次應募中選率比較」折線圖（`RecordsAnalysisView.vue` 個握分析 + `DashboardView.vue` 個握總表，兩處實作一致）新增「團體」「成員」兩個下拉篩選 → 原本只能點圖表下方 echarts 內建 legend 逐一切換成員顯示/隱藏，成員一多（最多 87 人）很難在密密麻麻的 legend 裡找到特定人；新增 `chartFilterGroup`（多選，narrow「成員」下拉的選項範圍）+ `chartFilterMembers`（多選、可搜尋，實際決定折線圖顯示誰），成員下拉不選任何人時維持原本「全部顯示」的預設行為，選了才只顯示被選中的成員；`legendSelected` 沿用原本機制不變，下拉只是批次改寫它，使用者選完後仍可以直接點 legend 做微調（不是取代原本的點擊互動，是疊加一層更快速的篩選入口）；`watch(memberMap, ...)` 初始化 legend 時也改成尊重目前的篩選狀態，不會每次資料變動就重置回全選。DashboardView 版本沿用既有的 `r` 字首命名慣例（`rChartFilterGroup`/`rChartFilterMembers`/`rChartMemberOptions`/`rOnChartGroupChange`/`rApplyChartFilter`）。
90. 修正個握場次「第1部」跟「1部」被當成兩個不同場次分開統計（各部中選率、成員手風琴部數分層都會拆開） → 根因是 `extension/popup.js` 解析場次的正規表達式 `(第?\d+部)` 把「第」設成可有可無，直接照原始網頁文字存進 `session` 欄位，而 fortunemusic 網站在不同頁面（申請確認頁 vs 訂單明細頁）顯示場次的方式本身就不一致；修正：新增 `normalizeSession()` 統一補上「第」前綴，套用在 `fetchOrderDetails`（個握）跟 `fetchEntryDetailItems`（花費）兩處捕捉 session 的地方，全握的 session 來自網站自己的 JSON API 欄位（`prizeInfo.part`），不是這個正規表達式，不受影響；後端 `db/db.go` 新增一次性冪等 migration，把 `records`/`purchases` 兩張表裡符合 `^[0-9]+部$`（沒有「第」）的既有 session 值統一補上「第」，讓歷史資料也合併回同一場次；`extension/manifest.json` 版本號 1.7 → 1.8，`FTExtension.zip` 已重新打包。
91. 「全員統計」個握總表底下的內容（折線圖、各部中選率、各筆應募中選率、排行榜、成員手風琴列表）改成用 `el-collapse` 包起來，各自可以點標頭展開/收合，跟全握總表既有的類型分析/地區分析/成員統計/成員詳細分析四個摺疊區塊統一風格（`rOpenSections`，預設全部展開）；原本包裹每張圖的 `.chart-card` 白色卡片樣式拿掉，改吃 `el-collapse-item` 本身的卡片外觀（同一份樣式已經在用），避免卡片疊卡片；連帶清掉變成無用的 `.chart-card`/`.chart-header`/`.chart-title` CSS（含深色模式覆寫），標題文字統一改放進 `<template #title>` 用共用的 `.collapse-title`。全體統計卡（貢獻人數/總應募/總中選/總中選率）維持攤開不收合。
92. 「個握分析」（`RecordsAnalysisView.vue`）比照 #91 全員統計/個握總表的做法，把折線圖、各部中選率、各筆應募中選率、成員手風琴列表四塊也改成 `el-collapse` 包起來可各自收合（`openContentSections`，預設全部展開），這個頁面原本沒有排行榜所以只有四塊不是五塊；因為這個頁面之前完全沒用過 `el-collapse`，額外把 `:deep(.el-collapse-item)` 等卡片樣式跟 `.collapse-title` 從 DashboardView/FullAnalysisView 那套搬過來，同樣清掉不再使用的 `.chart-card`/`.chart-header`/`.chart-title`。順便確認了目前成員排序邏輯（`sortedMembers`）：先依期別（`gen`，來自 `utils/members.js` 的 `MEMBERS` 對照表，不在表裡的排最後）、期別相同再依五十音（`localeCompare('ja')`），不分團體——同期別的不同團體成員會依五十音混在一起，不會先按團體分堆。
93. 個握分析 + 全員統計/個握總表的「成員列表」手風琴最上面加一層「團體」，變成 團體 → 成員 → 單曲 → 抽次 四層（原本三層）；團體固定順序乃木坂46→櫻坂46→日向坂46，可點標頭展開/收合，標頭一併顯示該團體加總的應募/中選/中選率，跟其他層級呈現方式一致。團體內成員排序維持原本「期別→五十音」不變——`sortedMembers`/`rSortedMembers` 已經排好的順序直接按 group 分桶，桶內相對順序自然保留，不用重新排序。技術細節：`utils/members.js` 的 `MEMBERS` 靜態對照表原本沒有存團體欄位，補上 `group` 欄位（依照檔案內本來就有的團體分區塊機械式加入，共 202 筆：乃木坂46 98、櫻坂46 58、日向坂46 46）；`memberMap`/`rMemberMap` 建立成員資料時，group 優先吃 `getMemberInfo(name).group`（穩定、不受舊資料缺 group 影響），沒登記在對照表裡的成員才 fallback 用 `row.group`（可能是空字串，因為早期記錄沒有 group 欄位，這種情況會被歸類到「—」桶，見已知缺口）。
94. 修正五十音排序：`localeCompare('ja')` 對漢字排出來的不是真正的日文姓名讀音順（是 Unicode/筆畫序），例如「吉田」（よしだ）跟「与田」（よだ）都是よ開頭，實際排序卻被拆得很遠。修正分兩部分：
    - **`utils/members.js` 的 `MEMBERS` 資料本身**：203→202 筆全部人工比對真實讀音、依團體（乃木坂46→櫻坂46→日向坂46）、期別、五十音手動重新排列宣告順序（過程中一併修正了幾個期別分類錯誤：山崎怜奈 3期→2期、井上小百合/斎藤ちはる/中田花奈 2期→1期）。順便把櫻坂46／日向坂46原本「N期」跟「畢業N期」分開兩個區塊的結構，仿照乃木坂46的做法合併成同一個「N期」區塊（現役+畢業混排，只靠 `active` 欄位分辨，不靠檔案裡的區塊位置），因為排序/篩選邏輯本來就只吃 `gen`/`active` 欄位值，跟區塊沒關係，合併後才能在同一個 gen 底下正確依五十音排序。
    - **排序函式本身**：`sortMembersByGen`/`sortMembersByGroupAndGen`（`utils/members.js`）以及兩個頁面（`DashboardView.vue`/`RecordsAnalysisView.vue`）各自複製的 `rSortedMembers`/`sortedMembers` inline 排序、還有「各次應募中選率比較」折線圖 legend 的成員排序，全部把 `localeCompare('ja')` 換成新增的 `memberOrderIndex(name)`（`utils/members.js` 新增匯出，讀 `MEMBERS` 物件宣告順序建的 `name → 索引` 對照表）。因為現在 `MEMBERS` 宣告順序本身就是校對過的正確五十音順，排序時直接比索引數字，比字串比較快，也不會再排錯。
    - `sortMembersByGen`（純期別→五十音，不分團體）確認整個專案沒有任何地方呼叫，是死函式，順手刪除。
95. 移除「成員詳細分析」（`DashboardView.vue`/`FullAnalysisView.vue` 的 `fDetailRows`/`detailRows`）排序條件裡多餘的 `a.partner.localeCompare(b.partner)` tie-break → 分組用的 `key` 本身就是 `` `${single_number}:${member_name}:${venue}` ``，已經包含 `member_name`，代表同一列（同單曲+同場地）本來就只會對應到固定的一組搭檔，不會有「同一格裡搭檔不同、需要再排序決定顯示順序」的情況，所以拿掉這個沒有意義的排序條件，只保留 `single_number` 主排序 + `venue` 次排序。這也代表 #94 提到「搭檔欄位沒排序」的已知缺口其實不需要修，原本就不需要排序。
96. 「全員統計」個握總表的排行榜（`rByMember`/`rBySingle`）「成員」「單曲」欄位文字改成套用團體顏色（`GROUP_COLORS[row.group]`），跟「團體」欄位、其他頁面的成員/單曲文字上色慣例一致；「成員」欄位原本用 `prop="member_name"` 直接綁定，改成 `<template #default>` 自訂渲染才能包色，排序改用 `sort-by="member_name"` 維持可排序。
97. 新增擴充功能版本過舊提醒 → 原本使用者裝了舊版擴充功能完全不會被通知，`popup.js` 雖然會在 popup 內顯示版本號但沒有比對基準。做法：`extension/background.js` 的 `PING` 訊息回應加上 `version: chrome.runtime.getManifest().version`；`status.json`（repo 根目錄 + `frontend/public/status.json` 開發環境鏡像，App.vue 維護模式本來就會 fetch 這個檔案）新增 `latest_extension_version` 欄位；`utils/extension.js` 新增 `getExtensionVersion()`（沿用 `detectExtension()` 同一套 PING 機制取得已安裝版本）；`ScrapeView.vue`（同步工具頁）進站時比對已安裝版本跟 `status.json` 的最新版本，落後就在頁面最上方顯示提醒橫幅＋更新連結。一開始只做在同步工具頁；之後改成擴充功能每次打 `/scrape/*` 都比對後端回傳的 `X-Latest-Extension-Version`，落後就在 popup 最上方顯示更新橫幅（`checkExtensionVersion()`），版本號來源也從 `status.json` 改成後端常數 `LatestExtensionVersion`（見 #130）。之後每次 bump `extension/manifest.json` 版本號時，也要記得同步更新 `status.json` 的 `latest_extension_version`，否則這個提醒機制不會生效。擴充功能升級至 v1.9。
98. #97 的軟性提醒升級成硬擋 → 原因是舊版擴充功能會持續送進已知有問題的資料（例如 session「第1部」/「1部」不一致那個問題），光提醒不夠，發現問題後還是要花力氣寫 migration 補救。做法：
    - **擴充功能**：`popup.js` 原本有 9 處各自呼叫 `fetch(backendUrl + '/scrape/...')`，沒有共用封裝，新增 `backendFetch(url, options)` 統一在 header 加上 `X-Extension-Version: chrome.runtime.getManifest().version`，取代這 9 個呼叫點；另外新增 `fetchErrorMessage(json, fallback)`，後端擋下請求時會回傳 `{error: 'extension_outdated', message}`，這個情況要顯示比一般同步失敗更明確的訊息，而不是套用呼叫端原本寫死的通用錯誤文字（如「上傳紀錄時發生錯誤，請稍後再試」）。
    - **後端**：新增 `backend/middleware/extension_version.go`，`MinExtensionVersion` 常數寫死在程式碼裡（不是環境變數——因為這個值本來就要跟 `manifest.json`/`status.json` 的版本號綁在同一個 commit 一起改，寫死比較不會漏改其中一個，也比較符合現有的 commit 流程），`ExtensionVersionRequired()` middleware 檢查 `X-Extension-Version` header，版本不足（含完全沒帶這個 header，代表是這個機制上線前的舊版）就回 HTTP 426 直接擋下。掛在 `router.go` 的 `/scrape` 路由群組上（這組路由原本是各自獨立註冊，改成 `r.Group("/scrape", middleware.ExtensionVersionRequired())` 才能統一掛 middleware）。
    - **版本號選 2.0 而不是 1.10 的原因**：版本比對用 `strconv.ParseFloat`/`parseFloat` 直接把版本字串當數字比較，如果照原本 +0.1 的慣例從 1.9 bump 到 "1.10"，會被解析成 1.1（小於 1.9！），比較邏輯直接壞掉。所以只要版本號小數點後到達 9，下一版一定要跳整數（1.9 → 2.0），不能繼續 +0.1，這點之後 bump 版本號時要記得。
    - 擴充功能升級至 v2.0（`background.js`/`popup.js` 都有改，一起 bump）。
99. #98 上線後 `X-Extension-Version` header 讓所有 `/scrape/*` 請求變成 CORS non-simple request（自訂 header 會觸發瀏覽器 preflight），但 `router.go` 的 CORS `AllowHeaders` 清單忘了加這個新 header，導致 preflight 被瀏覽器判定不允許、真正的請求完全送不出去（Network 面板只看得到 OPTIONS 的 204，容易誤以為是正式請求本身回 204）。修正：`AllowHeaders` 加入 `X-Extension-Version`。
100. #99 修好後，花費/個握新記錄抓取仍然完全沒有效果（送出的請求正常但最終 0 筆新增、無錯誤訊息）→ 根因是 `fetchOrderDetails`（個握）/`fetchEntryDetailItems`（花費）都是透過 `chrome.scripting.executeScript({ func: ... })` 整包序列化後單獨注入到 fortunemusic.jp 分頁執行，注入時只帶走該函式自己的原始碼，不會連同 `popup.js` 外層作用域的其他函式一起帶進去；但這兩個函式內部都會呼叫外層獨立函式 `normalizeSession()`（#90 引入），在被注入的頁面環境裡等於參照不存在的函式，導致解析靜默失敗——Chrome 對這種注入函式內部拋出的錯誤沒有回傳明確的 error 訊息，直接讓 `chrome.scripting.executeScript` 的結果變成 `result: null`，不會在任何 console 留下痕跡，只能從「送出請求正常但完全沒資料」這個現象往回推。修正：在 `fetchOrderDetails`/`fetchEntryDetailItems` 內部各自內建一份 `normalizeSession()`，不再依賴外層函式；外層那份因此變成死程式碼，一併刪除。**這是個握花費功能自 #90（v1.8）上線以來就存在的 bug，個握本身的新記錄抓取理論上也一直受影響，只是因為多數帳號個握資料已經同步過、剩下的新訂單不多才沒被注意到**。教訓：任何要被 `chrome.scripting.executeScript`／`chrome.tabs.executeScript` 的 `func` 注入執行的函式，都必須是完全自我包含的（不能依賴 `popup.js` 頂層作用域的其他函式），需要共用邏輯時要嘛內建一份，要嘛透過 `args` 傳進去。擴充功能升級至 v2.1，`MinExtensionVersion` 同步提高到 2.1（資料正確性 bug，需要擋掉舊版）。
101. 同一首單曲的 `single_name` 因為抓取來源不同，驚嘆號等符號全形/半形不一致（例：個握抓到「お願いバッハ！」全形，花費抓到「お願いバッハ!」半形）→ 排查後發現 `scrapeEntryListPage`/`fetchEntryDetailItems`（花費）本來就有 `toHalf()` 正規化，但 `scrapeListPage`（個握列表頁，line ~61）的 `eventText` 漏了這一步，直接用原始文字比對 `titleM`，全形符號原封不動存進 `single_name`；`parseFullApiResults`（全握，資料來自 JSON API 不是 DOM 爬取，之前完全沒有 toHalf 處理）也有同樣問題。修正：`scrapeListPage` 內建一份自己的 `toHalf()`（原因同 #100，這個函式也是被注入執行的）套用在 `eventText`；`parseFullApiResults` 沒有注入問題（直接在 popup 作用域執行），改成呼叫 popup.js 新增的共用頂層 `toHalf()`，套用在 `dateStr`/`eventName`/`session`/`memberName`——**要注意 `dateStr` 原本用全形 `＠` 切場地，toHalf 轉換範圍涵蓋 `＠`，所以要先對整段 `dateStr` 套用 toHalf 再切，切割字元也要跟著改成半形 `@`，順序反了會切不到**。現在個握/花費/全握三條抓取路徑對全形符號的正規化行為一致，都會轉半形。
102. `PushRecords`/`PushPurchases`/`UpdateTitles` 原本只在 `single_name` 是空白或含「タイトル未定」時才查 `titles` 表補值，但實務上還有第三種情況：網站當下就只顯示「9thシングル」這種**有編號、沒有書名號『』標題文字**的字串（不是空白、也不是タイトル未定 placeholder，字面上看起來「有內容」），這種一樣沒有可用的標題，之前完全不會觸發修正、直接原封不動存進 DB。修正：`admin.go` 新增共用判斷式 `needsTitleCorrection(singleName, singleNumber)`，除了空白/タイトル未定，也把「單曲有編號但不含『／「」判定成需要補值，`scraper.go`（`PushRecords`/`UpdateTitles`）、`purchase_scraper.go`（`PushPurchases`）三處都改呼叫這個共用函式取代原本內聯的 `if` 判斷（`strings` import 因此在這兩個檔案都變成沒用到，一併移除）。
103. 花費裡同一張專輯出現兩種 `single_name` 型態，一種是乾淨的「2ndアルバム」，另一種是整段原始文字「【抽選応募/第4次】櫻坂46 2nd Album発売記念オンラインミート＆グリート」→ 根因是 `scrapeListPage`（個握）/`scrapeEntryListPage`（花費）判斷專輯的正規表達式 `/(\d+)(st|nd|rd|th)アルバム/` 跟 `/アルバム/.test(...)` 都只認片假名「アルバム」，但網站對同一張專輯的顯示方式不一致，有時寫羅馬字「2nd Album」——沒對到 `isAlbum`/`albumNum` 的那些直接落入 `buildSingleName()`/`buildEventLabel()` 的 fallback（回傳整段原始 `description`/`event_name`），導致同一張專輯在 DB 裡出現兩種完全不同格式的 `single_name`，也連帶讓 `single_number`（albums 一律是 0）底下的分組/比對失真。修正：兩處偵測都改成 `/(\d+)(st|nd|rd|th)\s*(?:アルバム|Album)/i` 與 `/アルバム|Album/i.test(...)`，katakana 跟羅馬字都能辨識，統一輸出成乾淨的「Nthアルバム」格式（輸出端本來就固定用片假名組字串，不用改）。跟 #101 全半形問題一樣，只影響之後新抓的資料，DB 裡已經用原始文字存進去的舊記錄要重新抓取或到 `/admin/titles` 手動修正才會變乾淨。
104. 多個列表頁「成員」欄位過寬、「單曲」欄位被壓縮甚至換行，全站排查一輪：`RecordsView.vue`（個握抽選紀錄）完全沒設 `table-layout`/欄寬，成員跟單曲兩個「唯二沒設寬度」的欄位對半分空間；`FullView.vue`（全握紀錄）用固定 `width`（單曲被鎖死在 70px）；`AdminSignEventsView.vue`/`FullSignEventsView.vue`（簽名會）雖然已經是 `table-layout="auto"`，但成員 `min-width` 反而比單曲還大。統一修正成同一套比例：成員 `min-width: 65~70`，單曲 `min-width: 220~260`（依頁面欄位數微調），其餘窄欄位（日期/部數/抽次/應募/中選）都收斂到剛好夠用的寬度；`RecordsView.vue`/`FullView.vue` 補上 `table-layout="auto"` 與 `:deep(.el-table .cell) { white-space: nowrap; }`（跟 admin 系列頁面同一套做法，見 #54）。`SpendingView.vue`/`DashboardView.vue`/`FullAnalysisView.vue` 裡的「依成員」排行榜/統計表沒有動——那些成員欄旁邊沒有單曲欄競爭空間，本來就該讓成員欄吃滿版面。
105. 個握抽選資料量大的帳號常在掃描列表頁中途被 fortunemusic.jp 擋 403（`scrape_logs` 常見「第 N 頁回應錯誤：403」），整個抓取直接中止，使用者要手動重新點「開始抓取」；重掃前面頁數雖然不會重複寫入（`check-orders`/`push` 本來就是逐頁進行、403 之前的頁面資料已經安全存進 DB），但體驗上很粗糙。根因：`fetchOrderDetails`/`fetchEntryDetailItems`（明細頁抓取）本來就有失敗重試（等 4~15 秒重試 2 次），但 `scrapeListPage`（列表頁掃描，個握申請列表 `apply_list` 分頁）完全沒有重試邏輯，`fetch` 一旦回應非 2xx（含 403）或偵測到「アクセスが集中」流量限制頁面，直接回傳 error 讓外層迴圈整個中止。修正：
    - `scrapeListPage` 遇到 403 或「アクセスが集中」時，回傳值多帶一個 `rateLimited: true` 標記，跟其他真正的錯誤（如登入表單、其他 HTTP 錯誤）區分開來
    - 新增共用函式 `waitWithRetryProgress(label, seconds, attempt, maxAttempts, reasonMsg)`，倒數等待期間持續呼叫 `updateProgress()` 更新進度提示文字（顯示「N 秒後自動重試（第 X/3 次）...」），讓使用者看得到系統正在自動重試、不是卡住；每秒檢查一次 `isStopping`，使用者按「停止」可以立刻中斷等待
    - 兩處呼叫 `scrapeListPage` 的迴圈（`scrapeBtn` 個握抽選、`verifyBtn` 驗證完整性）都改成：`listData.rateLimited` 為真且還沒超過 3 次重試時，呼叫 `waitWithRetryProgress` 等 12 秒後 `continue`（不遞增 `page`，重試同一頁）；超過重試次數才真的中止並顯示錯誤。重試計數 `rateLimitRetries` 在成功掃到一頁後歸零，避免不同頁面的重試次數互相累加
    - **花費（`scrapeEntryListPage`）的列表頁翻頁不是這個模式**：它讀的是目前分頁的 `document`（頁面本身），翻頁靠呼叫端點擊「次へ」連結 + `waitForTabLoad`，不是自己發 `fetch()`，403 時瀏覽器分頁會直接顯示網站的錯誤頁面，`scrapeEntryListPage` 掃不到任何 `entry_detail` 連結會回傳 `hasMore:false` 靜默結束（被誤判成「沒有更多資料」而不是「被擋」），跟這次修的個握流程是不同的失敗模式，當時還沒有對應的重試機制，已在 #106 補上
106. #105 提到的花費缺口補上：`scrapeEntryListPage` 拿不到 HTTP status（翻頁是點連結不是自己 fetch），改成直接檢查 `document.body.innerText` 有沒有含「アクセスが集中」，有的話回傳 `{ error, rateLimited: true }`，不再落入「entries 是空的所以判定沒有更多資料」的舊邏輯。呼叫端（`purchaseScrapeBtn`「開始抓取」、`verifyPurchaseBtn`「驗證完整性」兩處迴圈）比照個握的做法，用同一個 `waitWithRetryProgress()` 倒數 12 秒、最多重試 3 次——**但重試方式不一樣**：個握重試是重新發一次 `fetch()`，單純等待就能拿到新的回應；花費的頁面內容已經載入在分頁裡，光等待不會讓被擋的內容變新鮮，重試前要多一步 `chrome.tabs.reload(tabs[0].id)` 重新整理分頁、`waitForTabLoad()` 等載入完再重新呼叫 `scrapeEntryListPage()` 檢查。
107. #105/#106 修的是「列表頁」層級的 403（整個掃描中止），但「明細頁」層級（`fetchOrderDetails` 逐筆抓 `apply_detail/{id}/`）的失敗處理其實一直有洞：`fetchSingleOrder` 重試一次（等 4 秒）後如果還是 403，直接 `return []`，那筆訂單的資料就這樣消失，呼叫端完全不知道有訂單失敗、不會顯示任何警告，`totalNew`/`totalSkipped` 看起來一切正常——使用者只能透過「該訂單下次同步時 `check-orders` 仍會判定是新訂單」這個副作用碰運氣抓到，不知道要重抓、更不知道要抓幾次才會齊，資料量大或流量限制持續較久時特別明顯。修正：
    - `fetchSingleOrder` 改成兩次重試（4 秒 + 8 秒），仍失敗則回傳 `{ id, records: [], failed: true }`（原本只回傳陣列，現在連同 `id`/`failed` 旗標一起回傳）；`fetchOrderDetails` 彙總時把 `failed` 的 id 收進新增的 `failedIds` 陣列，回傳值變成 `{ records, failedIds }`
    - `scrapeBtn`（開始抓取）跟 `refetchBtn`（補抓遺漏）兩個呼叫端都改成讀 `failedIds`，把失敗的訂單物件併入既有的 `verifyMissingEntries`（「驗證完整性」機制本來就有的缺漏佇列）並顯示/更新「補抓遺漏」按鈕，不用使用者自己想到要手動點「驗證完整性」重新掃一次；`refetchBtn` 補抓完後也不再無條件把 `verifyMissingEntries` 清空——這次還是失敗的訂單會留在佇列裡，按鈕維持顯示，避免使用者誤以為已經補齊
    - 新增 `buildOrderFetchWarning()`（沿用 `buildMismatchWarning` 同一套 `addLogEntry` warning 顯示機制），失敗筆數 > 0 時在抓取紀錄的 log 直接顯示「N 筆訂單因網站流量限制未能抓取成功…請點下方「補抓遺漏」按鈕重試」，不會讓使用者誤判這次抓取完全成功
    - 擴充功能升級至 v2.2（沒有動到資料格式/正確性，`MinExtensionVersion` 維持 2.1 不用一起提高，舊版擴充功能仍可正常同步，只是沒有這次的失敗提示與自動排隊補抓）
108. #107 提到的花費缺口補上：`fetchSingle`（花費明細頁 `entry_detail/{id}/`）本來就有兩次重試（15 秒×2），但重試耗盡後一樣 `return { items: [], mismatch: null }`，沒有 `failed` 旗標，跟原本的個握是同一種靜默丟棄。修法完全比照 #107：
    - `fetchSingle` 失敗回傳改成 `{ id, items: [], mismatch: null, failed: true }`，成功回傳多帶 `id`/`failed: false`；`fetchEntryDetailItems` 彙總時多回傳 `failedIds`
    - `purchaseScrapeBtn`（開始抓取）跟 `refetchPurchaseBtn`（補抓遺漏）兩個呼叫端都改成讀 `failedIds`，把失敗的 entry 併入 `verifyPurchaseMissingEntries`（花費版的缺漏佇列）並顯示/更新 `refetchPurchaseBtn`；`refetchPurchaseBtn` 補抓完後同樣不再無條件清空，這次還失敗的 entry 留在佇列裡
    - `buildOrderFetchWarning()` 加上 `idLabel` 參數（預設 `apply_id`），花費呼叫時傳 `'entry_id'`，共用同一份函式不用重複寫訊息文字；花費原本已經有「小計不符」（`buildMismatchWarning`）跟這次新增的「抓取失敗」兩種警告，`addLogEntry` 只吃一個 `warningMsg`，新增 `combineWarnings(...msgs)` 用「；」合併兩則訊息一起顯示
    - 擴充功能升級至 v2.3（同樣不影響資料格式/正確性，`MinExtensionVersion` 維持 2.1）
109. 專輯用 `/admin/titles`「已知單曲名稱」編輯（或タイトル未定修正）改好標題（例如把「アルバム『My respect』」改成「5thアルバム『My respect』」）之後，過一陣子（下次點「開始抓取」同步）又被打回原本沒有編號的名稱，前端下拉選單（`RecordsView.vue` 的 `formatSingle()`）因此把它顯示成「專輯『My respect』」而不是「5專『My respect』」——`formatSingle()` 只認得帶編號的 `Nthアルバム` 格式，沒編號的 `アルバム` 開頭一律顯示成「專輯」，這只是症狀，真正的根因在後端。
    - 根因：`PushRecords`/`PushPurchases`/`UpdateTitles`（`backend/handlers/scraper.go`、`purchase_scraper.go`）三處在套用 `titles` 表的專輯修正前，都先用 `needsTitleCorrection(singleName, singleNumber)`（#102 引入）檔了一層——但這個函式是為「單曲」設計的，判斷邏輯是「非空、非タイトル未定、且不含『「」就需要修正」；專輯的 `single_number` 永遠是 0（擴充功能偵測不到編號時不會存進結構化欄位，見上方「單曲 vs 專輯的識別方式不同」），這時只要名稱非空非タイトル未定（例如擴充功能抓到的「アルバム『My respect』」），`needsTitleCorrection` 就判定「不需要修正」直接放行，導致後面「查 `titleMaps.Albums` 有沒有登記過修正」這段程式碼**根本沒被執行到**——即使管理者已經在 `titles` 表登記了 `(group, org_album_name="アルバム『My respect』") → "5thアルバム『My respect』"` 的對照，這個對照永遠不會被套用。`UpdateTitles` 每次「開始抓取」都會對所有既有訂單重新送一次現在（未修正）的原始名稱，`single_name != ?` 條件符合就直接覆蓋，等於每次同步都把管理者的手動修正洗掉。
    - 修正：三處都改成專輯（`singleNumber == 0`）分支**不再經過 `needsTitleCorrection` 檔**，直接查 `titleMaps.Albums[albumCorrKey{Group, OrgAlbumName: 原始名稱}]`，沒登記過就是查表落空、維持原名稱（no-op，沒有副作用）；單曲分支不受影響，仍然維持原本的 `needsTitleCorrection` 判斷。
    - **不需要額外操作**：因為 `titles` 表裡的登記本來就沒被洗掉（只是沒被套用），這次修正部署後，使用者下次點「開始抓取」（`UpdateTitles` 會對所有既有訂單重新跑一次）就會自動把資料庫裡卡住的舊名稱套用回登記過的正確名稱，不用管理者再手動修正一次；純後端修正，不影響擴充功能，不用 bump 版本號。
110. 排查 #109 時發現 `titles` 表裡專輯的登記（乃木坂/櫻坂/日向坂三個團體都是）存的是**畫面顯示格式**（例如「5專『My respect』」），不是原始日文名稱（「5thアルバム『My respect』」）——單曲存的是日文原文（`formatSingle()` 前端顯示時才轉換成「35單」），專輯卻反過來把轉換後的中文直接存進資料庫，兩者存法不一致；`AdminTitlesView.vue`「已知單曲名稱」面板也因此日文中文混雜顯示（該面板直接顯示 `single_name`，沒有經過 `formatSingle()`）。跟使用者確認後決定統一成跟單曲一致的做法（存日文原文，中文轉換只在畫面顯示層做），但**既有資料由使用者自行刪除重抓驗證，不寫遷移腳本**——這次只處理「擋住未來錯誤格式再進來」：
    - `admin.go` 新增 `looksLikeDisplayFormat(name string) bool`，偵測 `single_name` 是不是含有繁體中文「專」（U+5C08，跟日文「専」U+5C02 是不同字，不會誤判合法日文名稱）
    - `FixSingleTitle`（單筆修正／已知單曲名稱編輯共用這個 endpoint）在 タイトル未定 檢查之後，多一道檢查：命中 `looksLikeDisplayFormat` 直接回 400，錯誤訊息提示改填日文原文格式；前端 `AdminTitlesView.vue` 的 `fix()`/`saveKnown()` 已經有 `ElMessage.error(e.response?.data?.error ...)`，不用另外改前端就會顯示這則錯誤
    - `BulkSetTitles`（批次登記）在既有的「跳過空白/タイトル未定」條件裡一併加上 `looksLikeDisplayFormat`，命中就跳過該行（維持這個 API 原本「不合格的行靜默跳過、不中斷整批」的慣例，不是回錯誤）
    - 純後端驗證邏輯修正，不影響擴充功能、不用 bump 版本號
111. 用乃木坂46單曲比對 wiki 資料時發現 #29「Actually…」有兩種原始文字混在資料庫裡：多數是正確的刪節號字元 `…`（U+2026），少數是三個句點湊成的 `...`（U+002E×3）——這不是全形半形問題（#101 修的 `toHalf()` 轉換範圍不含刪節號），是網站本身在不同頁面/不同時間點對同一首歌吐出的原始文字就不一致。追查後發現這其實是跟 #109 同一種 bug，只是這次發生在**單曲**分支：`needsTitleCorrection` 判斷「29thシングル『Actually...』」非空、不含タイトル未定、也有書名號『』，三個條件都不觸發，於是判定「不需要修正」直接跳過查 `titleMaps.Singles`——即使管理者已經把「Actually…」登記進 `titles` 表，只要網站之後又吐出「Actually...」這個變體，`PushRecords`/`UpdateTitles` 都會跳過查表，新訂單直接存錯的版本、既有訂單則被錯的版本蓋回去，導致同一個編號在「タイトル未定修正」問題列表裡沒完沒了地重複跳出來要人工選一次。
    - 修正：比照 #109，`PushRecords`/`PushPurchases`/`UpdateTitles`（`scraper.go`、`purchase_scraper.go`）三處的單曲分支（`singleNumber > 0`）也**不再經過 `needsTitleCorrection` 檔**，只要 `titleMaps.Singles[titleKey{Group, SingleNumber}]` 有登記就套用，沒登記過就是查表落空、維持原名稱（no-op）；單曲、專輯兩個分支現在做法完全對稱
    - `needsTitleCorrection` 因此變成零呼叫的死程式碼，直接整個函式刪除（`admin.go`），沒有保留 no-op 版本
    - 效果：管理者對任何單曲號登記過一次正確標題後，之後不管網站吐出哪種原始文字變體，都會自動校正回登記值，不會再重複跳出來要人選；不需要額外做任何文字正規化（例如刪節號 vs 三個句點），用查表取代逐一寫死的正規化規則，更通用
    - 純後端修正，不影響擴充功能、不用 bump 版本號；跟 #109 一樣，既有卡在資料庫裡的「Actually...」變體會在下次「開始抓取」（`UpdateTitles` 重跑）時自動校正，不用手動處理
112. 花了一輪把三個團體的單曲/專輯發售日透過 wiki 補進 `titles.release_date` 之後（見 #109–#111 相關對話），順勢把「個握花費統計」（`SpendingView.vue`「依單曲」樹狀區塊，後端 `GetPurchaseTree`）單曲層的排序從「該單曲最早購買時間 DESC」改成「官方發售日 DESC」，新的在前，比較符合直覺（購買時間可能因為補抓舊資料、分批抓取而跟實際發售順序不一致，發售日才是真正的時間軸）。
    - `purchase_scraper.go` 新增 `loadReleaseDateMaps()`：從 `titles` 表（只抓 `release_date IS NOT NULL` 的列）建兩個查詢 map——`singleReleaseKey{Group, SingleNumber}` 給單曲（`single_number > 0`），`albumReleaseKey{Group, SingleName}` 給專輯；專輯沒有可靠編號沒辦法用數字查，但 `purchases.single_name` 寫入時已經套用過 `titles` 表修正（#109/#111），剛好等於 `titles.single_name`，直接拿現成的名稱當 key 查
    - `GetPurchaseTree` 迴圈裡建 `singleMap[g][sk]` 的同時，一併查表記錄該單曲/專輯的 `singleReleaseTime[g][sk]`
    - 排序邏輯改成 `bySingleOrderDesc`：**有登記發售日的一律排在沒有登記的前面**，兩邊都有發售日時比發售日 DESC；發售日缺一邊或兩邊都沒有時，退回原本的「最早購買時間 DESC」排法——這是刻意設計成漸進式的，不是所有單曲都補了發售日（目前只有三個團體各自一部分），沒補的不會消失或錯亂，只是排序基準退回舊的
    - 只改了「個握花費統計」單一個地方（使用者這次明確只提到這裡），`DashboardView.vue`/`FullAnalysisView.vue` 等其他地方原本用 `minEventDate` 排序單曲的邏輯沒有動，之後如果要比照做可以用同一套 `singleReleaseKey`/`albumReleaseKey` 查表邏輯
113. `RecordsView.vue`「抽選紀錄」的單曲下拉排查出兩個獨立問題：
    - **下拉選單漏歌**：`reloadFilterLists()` 建立單曲下拉的 `singleMap` 原本只用 `single_number`（純數字）當 key，沒有帶團體。日向坂46（#6–17）跟櫻坂46（#6–15）的單曲編號範圍大幅重疊，兩團資料混在一起處理時，同號碼後處理的團體會直接覆蓋掉先處理的，導致櫻坂46 #6–15 幾乎整個消失在下拉選單裡（只剩沒撞號的 #1），乃木坂46（23–41，沒跟其他兩團撞號）沒受影響所以之前沒被發現。修正：key 改成 `` `${group}:${single_number}` ``，專輯 key 也一併加上團體（`a:${group}:${single_name}`），防止同名撞 key。用瀏覽器實際點開驗證過，三個團體的單曲現在都完整列出。
    - **專輯發售日排不進時間軸**：`GetDetailStats`（`stats.go`，供這個下拉的排序依據）原本的 `LEFT JOIN titles` 條件是 `t.org_album_name = ''`，這個條件**只有單曲的 titles 列會滿足**（單曲固定存空字串），專輯的 `org_album_name` 永遠是抓取時的原始文字（非空字串），永遠 join 不到，害專輯的 `release_date` 一直是空的，被前端排序的 fallback 規則固定推到該團體單曲清單最後面，不會照真正時間軸插入正確位置。修正：join 條件拆成兩種情況——單曲照舊用編號比對；專輯（`single_number = 0`）改比對 `t.org_album_name = records.single_name`（還沒被套用修正、仍是原始文字的情況）**或** `t.single_name = records.single_name`（已經套用過修正、變成 titles 表登記值的情況），兩種都要接受才能涵蓋修正前後兩種狀態；`release_date` 包進 `MAX()`、`GROUP BY` 拿掉 `t.release_date`，避免 OR 條件理論上造成一列多筆的 join 結果撐開分組。用同一段 SQL 直接查資料庫驗證過，三個團體的專輯現在都能正確帶出 release_date。
    - 同樣的 `t.org_album_name = ''` 限制在 `full_stats.go`（全握）、`global_stats.go`（全員統計，兩處）也有，這次沒有動，範圍只在使用者這次問的「抽選紀錄」，之後這幾個地方如果也要讓專輯排進時間軸，可以比照同一種 join 寫法修
114. #112 幫「個握花費統計」依單曲排序加的 `loadReleaseDateMaps()`，專輯查表用 `albumReleaseKey{Group, SingleName: t.SingleName}`（`titles` 表登記的修正後名稱）當 key，但這個假設是錯的——`purchases.single_name` 到底是原始文字還是修正後的名稱，取決於這筆資料最後寫入/更新的時間點在 #109/#111 那個 bug 修好之前還是之後：櫻坂46「Addiction」湊巧已經是修正後的值（能查到），但乃木坂「My respect」（存的還是原始的 `アルバム『My respect』`）、日向坂「脈打つ感情」（存的還是原始的 `2ndアルバム`）都還沒被套用修正，查表用修正後的名稱當 key 完全對不上，導致這兩個團體的專輯查不到 release_date、退回舊的購買時間排序，這正是 #113 在 `GetDetailStats` 那個 SQL join 修的同一種問題，只是這裡是 Go map 版本，需要另外修一次。
    - 修正：`loadReleaseDateMaps()` 對每筆專輯的 `titles` 列，同時用 `t.OrgAlbumName`（原始文字）**和** `t.SingleName`（修正後名稱）兩個當 key 都塞進 `albums` map、指向同一個 release_date，不管 `purchases.single_name` 當下是哪一種狀態都查得到
    - 直接寫小腳本模擬查表邏輯驗證過，三個團體的專輯現在都能正確查到 release_date（乃木坂 2026-01-14、日向坂 2023-11-08、櫻坂 2025-04-30）
115. `/admin/users` 使用者管理列表新增「花費筆數」（`purchases`）、「全握筆數」（`full_records`），原本只有「個握筆數」（`records`）。`GetAdminUsers`（`admin.go`）原本用 `LEFT JOIN records` 算 `record_count`，如果直接比照多 `LEFT JOIN purchases`/`LEFT JOIN full_records` 進同一個 SELECT，三張一對多的表互相 JOIN 會撐開成笛卡兒積，`COUNT()` 出來的筆數全部不準（不是各自的真實筆數，會被其他表的列數相乘放大）；改成三個獨立的相關子查詢（`(SELECT COUNT(*) FROM purchases WHERE purchases.user_id = users.id)`），互不影響，各自準確。寫小腳本直接驗證過查詢結果正確。`AdminUsersView.vue` 表格新增兩欄對應顯示；`APP_VERSION` 1.4 → 1.5。
116. 「各次應募中選率比較」折線圖（`RecordsAnalysisView.vue`「個握分析」+ `DashboardView.vue`「全員統計」個握總表，#89 引入的同一套邏輯，兩處各自實作一份）只選「團體」下拉、不選「成員」時，圖表還是把三個團體所有成員的曲線都畫出來，沒有照選的團體篩選。根因：`applyChartFilter()`/`rApplyChartFilter()`（決定 legend 要選取誰）跟 `memberMap`/`rMemberMap` 初始化那段，判斷「要不要篩選」只看 `chartFilterMembers`/`rChartFilterMembers`（成員下拉）是否有值，`chartFilterGroup`/`rChartFilterGroup`（團體下拉）原本的設計只用來縮小「成員」下拉本身的選項範圍，不會直接影響圖表——只選團體時 `hasFilter` 判斷是 false，等於沒篩，圖表照樣畫全部團體。
    - 修正：新增 `chartAllowedNames()`/`rChartAllowedNames()`：成員有選就用成員選的（最精確）；沒選成員但有選團體，退回用「該團體全部成員」當範圍（`chartMemberOptions`/`rChartMemberOptions` 本來就是團體篩過的選項，直接拿來用）；兩個都沒選才是真的全部顯示
    - 純前端邏輯調整，Vite dev server HMR 直接生效，用瀏覽器實際點選「乃木坂46」驗證過，legend 只會選取乃木坂46的成員
117. 簽名會紀錄新增「場地」欄位。`SignEvent` model 原本沒有 `Venue` 欄位，即使共用的 `FullPayload`（`POST /scrape/full/push`）payload 早就有 `venue`，`full_scraper.go` 建立 `SignEvent` 時完全沒接住，單純是漏接。
    - `models/sign_event.go` 加 `Venue` 欄位（`AutoMigrate` 既有清單已經包含 `SignEvent`，重啟後端會自動補欄位，不用手動 migration）
    - `PushFullRecords` 建立新的 `SignEvent`／更新既有 `SignEvent`（`applied_count`/`won_count` 有變動時）都優先吃 client 端算好的 `r.Venue`，空字串才退回查 `venueMap`（`group`+`single_number`+`event_date`）反推——見下方 #118，簽名會其實有自己的場地來源（新版資料才有，舊版沒有）
    - `GetAdminSignEvents`（`admin.go`）的 `SignEventRow` 手動 select 列表加 `Venue` 欄位（`Select("sign_events.*, ...")` 本來就會帶到新欄位，只是輸出用的 struct 沒宣告會被 GORM Scan 忽略）；`GetSignEvents`/`PreviewUserSignEvents` 直接吃整個 `models.SignEvent`，不用另外改
    - `AdminSignEventsView.vue`、`FullSignEventsView.vue`、`AdminMaintenanceView.vue`（刪除資料預覽的簽名會分頁）三個前端表格都加上「場地」欄（`min-width:160`，比照 `FullView.vue` 場地欄的慣例）
    - 用瀏覽器實際點開 `/admin/sign-events` 驗證過欄位正常顯示；當下資料庫裡的 7 筆簽名會紀錄一開始誤判成「外部手動寫入的測試資料」，後來查 `order_id`/`scraped_at` 並跟使用者確認過，其實是正常全握同步時 `ticket-api.fortunemeets.app` 回傳的真實資料，見上方「簽名會」章節、#118
118. #117 上線後追查「這批簽名會資料到底怎麼進來的」，發現一開始的判斷是錯的（見上方「簽名會」章節開頭已更正的說明）：`extension/popup.js` 沒有專門處理 `_sign` 的程式碼，但簽名會項目的 `item.prizeId` 本身就是 `"日期_sign"` 格式（例：`"0801_sign"`），`parseFullApiResults()` 組 `order_id` 時把 `prizeId` 原封不動嵌進去，意外讓 `order_id` 含有 `_sign`，後端的字串比對因此「順便」正確分流——簽名會其實一直都跟全握共用同一套抓取跟解析邏輯，只是沒人設計成這樣，是巧合。
    - 因為走同一套 `parseFullApiResults`，`event_date`/`member_name`/`applied_count`/`won_count`（`item.resultInfo.win`）/`lottery_round`，以及**場地**（`prizeInfo.date` 裡 `＠` 後面的文字）理論上都已經正確解析——但使用者確認：只有**新版**簽名會資料的 `prizeInfo.date` 有帶場地文字，**舊版**沒有帶，這種情況下 `r.Venue` 會是空字串
    - 修正 #117 遺留的一個不一致：`PushFullRecords` 新建 `SignEvent` 時本來就有做「`r.Venue` 優先、`venueMap` 反推當備援」，但**既有列的更新路徑**只查了 `venueMap`，沒有優先看 `r.Venue`，兩處優先順序不一致；改成兩處都是同一套邏輯，這樣新版資料重新同步時會直接吃到自己的場地文字，舊版資料才會退回用全握 `venueMap` 反推
    - 提醒：`parseFullApiResults(results, singleNum, group)` 的 `singleNum` 是外層目前掃描到第幾張單曲頁面帶進來的參數，不是從 `prizeInfo.event` 文字（例：「...17thシングル「Kind of love」...」）解析出來的；已知的這幾筆資料剛好對得上，但如果簽名會項目有可能在掃描「別的單曲頁面」時被回傳，現在的邏輯會存錯 `single_number`，這點還沒有處理，是已知風險，之後如果發現簽名會單曲號對不上再回來修
119. #118 提到簽名會（`SignEvent`）舊版資料沒有場地文字、要靠 `venueMap` 反推，但反推能不能成功取決於同一個 (group, single_number, event_date) 有沒有登記過場地——原本「有哪些場次缺場地」這件事只有 `GetVenueIssues` 掃 `full_records`（実体場次）看得到，簽名會缺場地完全不會被列出來，管理者無從得知、也無從登記。
    - `GetVenueIssues` 新增掃 `sign_events` 場地空白的 (group, single_number, event_date) 組合（簽名會沒有 `event_type` 欄位，本身一定是実体活動，不用像全握那樣篩 `event_type = '実体'`）；如果全握那邊已經列過同一個組合，直接把簽名會的筆數併進同一列的 `Count`，不會讓管理者看到同一個場次重複出現兩列
    - `FixVenue`（單筆修正）／`BulkSetVenues`（批次登記）登記場地時，除了原本回填 `full_records`，一併回填 `sign_events` 裡符合 (group, single_number, event_date) 且場地為空或跟登記值不同的紀錄——場地本來就是掛在同一個場次上，兩張表理論上該是同一個值
    - 直接查資料庫驗證過：目前 `full_records` 場地空白 0 組，`sign_events` 場地空白 6 組（乃木坂 34/35/36/38/39th 各一筆、日向坂 9th 一筆），這 6 組原本完全不會出現在問題列表，這次修完會正確列出來
    - `GetKnownVenues`（已知場地瀏覽）當時只有 `venues` 表登記 + `full_records` 實際資料兩種來源，簽名會的場地文字已在 #148 補進來
120. 排查簽名會單曲名稱時發現全握（`FullRecord`）跟簽名會（`SignEvent`）共用的 `PushFullRecords`（`full_scraper.go`）**整支程式從來沒有查過 `titles` 表**——`single_name` 是擴充功能端 `parseFullApiResults()` 只用「目前掃描到第幾張單曲頁」湊出的空白模板（例："17thシングル"），跟每一筆 `item.prizeInfo.event` 裡實際寫的活動描述文字完全無關，那段文字目前只拿來判斷 `event_type`（含不含「リアル」）。個握/花費（`PushRecords`/`PushPurchases`）在 #109/#111 修過的「一律查表套用」邏輯，從來沒有套用到全握這邊，就算 `titles` 表已經登記了正確標題也不會生效。
    - 修正：`PushFullRecords` 新增 `resolveSingleName(group, singleNumber, fallback)`，比照 #109/#111 的做法（不透過任何「看起來像不像正確」的啟發式判斷，只要 `titleMaps.Singles[titleKey{Group, SingleNumber}]` 有登記就套用，沒登記過就用原本的 fallback），套用在全握跟簽名會的新建/既有列更新兩條路徑，總共四處
    - 既有列的 `single_name` 回填條件原本是 `existing.SingleName == "" && r.SingleName != ""`（只補空白），改成 `existing.SingleName != correctedName`（只要跟查表結果不一樣就更新）——原本的條件永遠不會把「17thシングル」這種非空但沒有標題的舊格式換成有標題的版本，因為它不是空字串
    - 只處理單曲（`single_number > 0`）：全握目前的抓取方式是照單曲編號逐頁掃描（`/nogizaka46/{N}th#/history`），不會有專輯（`single_number = 0`）的情況，不用另外處理 `titleMaps.Albums`
    - 直接查資料庫驗證過：現有 7 筆簽名會全部都能在 `titles` 表查到登記值（例：`34thシングル` → `34thシングル『Monopoly』`），確認查表邏輯會生效
    - 前端配合：`FullView.vue`「全握紀錄」欄寬有限，`formatSingle()` 正則加上 `.*` 把標題整段吃掉、只留短格式「N單」，維持原本的簡短顯示；`FullAnalysisView.vue`（成員詳細分析）、`AdminSignEventsView.vue`、`FullSignEventsView.vue` 原本就是不截斷的標準版 `formatSingle()`，不用改，資料補上標題後會自動顯示完整名稱（跟個握紀錄一致）
121. 使用者提到「以前的簽名會有線上形式」，問要不要把舊資料的 `venue` 手動改寫成「線上」文字——不建議，`venue` 欄位若混用「真實地點」跟「代表沒有地點的標記文字」會造成語意混亂（跟 #110 中文格式混進 `single_name` 欄位是同一類問題）。查證後確認 `prizeInfo.event`（例：「...発売記念**リアル**サイン会」）本來就含有「リアル」關鍵字，`parseFullApiResults()` 對每一筆資料都會用同一套判斷式算出 `event_type`（`実体`/`線上`，跟全握判斷邏輯共用），這個欄位也已經包含在送到後端的 payload 裡——只是 `SignEvent` model 沒有對應欄位接住，資料本來就有，純粹是後端漏接，**擴充功能不用改**。
    - `models/sign_event.go` 加 `EventType` 欄位
    - `PushFullRecords` 新建 `SignEvent` 時存 `r.EventType`；場地相關的 fallback 邏輯（`r.Venue` 優先、`venueMap` 反推備援，見 #117/#118）改成只在 `event_type = '実体'` 時才進行，線上場次維持場地空白（正確表示「沒有場地」，不是資料缺漏）；比照 `FullRecord`，`EventType` 只在新建時寫入，既有列更新不回填（活動類型理論上不會事後改變）
    - `GetVenueIssues`（#119 新增的簽名會空場地掃描）、`FixVenue`、`BulkSetVenues` 三處的 `sign_events` 查詢/更新條件都加上 `event_type = '実体'`，比照全握的做法，線上場次不會被誤判成「缺場地」，也不會被意外塞進場地文字
    - **注意**：既有的 7 筆簽名會資料目前 `event_type` 都是空字串（新欄位預設值），要等下次同一批資料被重新 push 過一次，才會被分類成実体/線上並套用上面這些條件——這之前，「缺少場地」問題列表暫時看不到這幾筆（因為 `event_type = '実体'` 對空字串不成立），不是走 regression，是資料還沒補齊分類前的正常過渡狀態
122. 請 Claude 以使用者角度通讀前端找易用性問題，挑其中兩項動手修：
    - **深色模式大範圍是壞的**：一開始以為只有 `FullView`/`FullAnalysisView`/`FullSignEventsView`/`MemberView`/五個管理頁面沒做深色模式，但實際切換測試後發現連原本以為「有做好」的 `DashboardView`/`RecordsAnalysisView` 也是壞的——根因是**每個頁面元件各自寫死 `.page { background: #f5f7fa }`**（淺色），從來沒有對應的 `html.dark` 覆寫；`.page-title`（`App.vue` 全域定義，沒設 `color`）繼承 `body` 的深色模式字色（淺色字），疊在沒被覆寫、依然是淺色的 `.page` 背景上，變成淺字疊淺底，標題幾乎看不見。這是全站通用的問題，不是個別頁面各自漏做。
    - 修法：`App.vue` 全域加一行 `html.dark .page { background: #1a1a2e; }`，一次修掉所有頁面的標題可視性問題，不用每個頁面各自複製貼上；另外 `FullView.vue`/`FullSignEventsView.vue`/`AdminUsersView.vue`/`AdminSignEventsView.vue` 四個檔案的 `.card` 卡片背景本身也是寫死白色、沒有深色覆寫，個別補上；額外發現 `NavBar.vue` 的自訂下拉選單（`.nav-menu`，「個握 ▾」「全握 ▾」「管理 ▾」共用，不是 el-dropdown，見已修正問題較早的說明）完全沒做深色模式，選單彈出來是刺眼白底，原本不在盤點範圍內但太顯眼一併修了。用瀏覽器實際切換深色模式逐頁驗證過（Dashboard、全握紀錄、使用者管理、簽名會紀錄、導覽列下拉選單）。
    - **「全握花費」空白頁面**：`FullSpendingView.vue` 原本只有一行「建設中」，改成跟 `EmptyState.vue` 同款卡片式版面；使用者確認後精簡成只留標題「全握花費功能尚未開放」，不需要額外說明原因。（之後已實作成完整的全握花費頁，見 #142～#146）
123. 使用者問「抽選紀錄」排序為什麼看起來是亂的（例：日期 7/5、7/19、6/7、6/28 這樣跳），追查後確認是**個握**（`/records`，`RecordsView.vue`／`GetRecords`）而非全握——根因：`event_date` 在 `records`/`full_records`/`purchases`/`sign_events`/`venues` 五張表都存成**純字串**、月日不補零（例：`"2026/7/5"`），`ORDER BY event_date DESC` 是逐字元字串比較，不是真的日期先後比較——`"2026/7/5"` 因為第 8 個字元 `5` 比 `"2026/7/19"` 的第 8 個字元 `1` 大，字串排序會排在前面，造成同一個月裡個位數日跟兩位數日的順序整個錯亂。全握（`GetFullRecords`）用同一種 `event_date DESC` 排序、同一種未補零字串格式，理論上有一模一樣的問題。
    - 討論了要不要乾脆把 `event_date` 換成真正的 Postgres `DATE` 型別（比照 `titles.release_date` 已經是這樣做），但評估後放棄：換型別要動五個 model、所有用 `event_date` 精確比對的地方（場地/標題查表的 group+單曲號+日期 key）、後端回傳給前端的 JSON 序列化格式（`time.Time` 預設格式不是前端現在期待的 `"2026/7/5"` 文字），影響面太大。改採**補零字串**（"YYYY/M/D" → "YYYY/MM/DD"）：型別不變、比對方式不變、前端顯示不用改，補零後字串排序恰好等於日期先後順序（跟 ISO 8601 同樣道理），範圍篩選（`>=`/`<=`）也會一併修正，不用額外用 `TO_DATE()` 轉換。
    - `admin.go` 新增 `normalizeEventDate(s string) string`：分割成三段、驗證都是數字、用 `%04d/%02d/%02d` 重組；格式不符合預期就原樣傳回，不強行處理成 `0000/00/00` 這種壞資料。
    - `PushRecords`/`PushFullRecords`/`PushPurchases` 三個寫入端點都在收到 payload 後、開始處理前，先整批把 `EventDate` 正規化（`for i := range req.Records { req.Records[i].EventDate = normalizeEventDate(...) }`），而不是在個別使用的地方各自呼叫——`PushFullRecords` 同一筆資料的 `EventDate` 會被用在好幾個地方（`venueMap` 查表 key、`FullRecord`/`SignEvent` 欄位賦值），統一在迴圈最前面做一次最不容易漏掉某個使用點。
    - **`purchases.item_key` 是特別要注意的地方**：這個欄位是 `entry_id:member_name:event_date:session` 組出來的去重鍵，本身就存進資料庫、不是即時算的——如果只改 `PushPurchases` 寫入新資料時的補零邏輯，新算出來的 `item_key` 會跟資料庫裡舊的（未補零）`item_key` 對不上，同一筆資料會被誤判成從沒出現過、重複寫入一次。修正時要連資料庫既有的 `item_key` 一起回填重算，不能只改 `event_date` 欄位本身。
    - `db.go` 新增一次性冪等遷移：`records`/`full_records`/`sign_events`/`venues` 四張表用 `TO_CHAR(TO_DATE(event_date,'YYYY/MM/DD'),'YYYY/MM/DD')` 回填補零（`TO_DATE` 對沒補零的月日輸入本來就容錯，可以直接餵原始字串）；`purchases` 額外在同一個 `UPDATE` 裡把 `item_key` 用回填後的日期重新組一次，兩個欄位在同一個 SQL 敘述裡從同一個舊值算出來，不會有中間態不一致的問題；`WHERE` 條件用正規表達式限定「看起來像日期格式、但還沒補零」，冪等、不會重複處理已經補過的資料，格式完全不像日期的異常值也會被排除、不會讓 `TO_DATE` 噴錯中斷整個遷移。
    - 執行遷移前寫了三個唯讀 dry-run 腳本直接對資料庫驗證過：(1) 確認補零轉換結果正確（例如 `"2019/8/10"` → `"2019/08/10"`，五張表共 667+127+408+6+17 筆會被改動）、(2) 確認 `purchases` 補零後不會有 `item_key` 撞鍵、(3) 確認 `venues` 補零後 (group, single_number, event_date) 這組 unique index 不會撞鍵——都沒問題，migration 在下次後端重啟時執行是安全的。
    - 這次順便把「使用者要求時要自己重啟後端」這條規則寫進 CLAUDE.md（見「本機後端重啟規則」章節），重啟後直接查資料庫（五張表都是 0 筆還沒補零）+ 瀏覽器實際看「抽選紀錄」（日期變成 `2026/08/09` → `2026/08/08` → `2026/07/19` 這種正確排序）雙重驗證過。
124. 使用者 review 提到「建立/連結擴充功能有兩套幾乎重複的流程」（`/setup` 跟 `/scrape`），討論後決定整併掉，只保留一個頁面：
    - 根因：`/setup`（`SetupView.vue`）**唯一的入口**是 `RecordsAnalysisView.vue`（個握分析）偵測到瀏覽器沒裝擴充功能時自動 `router.replace('/setup')`，畫面是「歡迎使用 Fortune Tracker」的全新使用者引導卡，主動列出 3 步驟；`/scrape`（`ScrapeView.vue`，NavBar「同步工具」永久連結）內容幾乎一樣（下載連結、安裝步驟、連結帳號），但是被動的——先讓使用者點「連結同步工具」試一次，失敗了才顯示安裝步驟。兩邊沒有互相連結，如果使用者手動打 `/setup` 這個網址（舊書籤等），會看到一個「歡迎」畫面，即使早就設定過同步工具也看不出來，容易誤以為要重新設定
    - 修正：`RecordsAnalysisView.vue` 兩處導向改成 `router.replace('/scrape?firstTime=1')`；`ScrapeView.vue` 新增 `firstTime`（`computed(() => route.query.firstTime === '1')`），為 true 時把原本只在 `statusType === 'error'` 才顯示的安裝步驟區塊改成主動展開（`v-if="statusType === 'error' || firstTime"`），並把上方說明文字換成「目前還沒有任何抽選資料，請先安裝同步工具...」這種首次引導語氣，不用先讓使用者點過一次失敗才看得到步驟
    - 整個刪除 `SetupView.vue`、`router/index.js` 的 `/setup` 路由；先 grep 全專案確認沒有其他地方連到 `/setup`（唯一的兩個入口都已經改掉）；舊書籤/直接打 `/setup` 網址會落到既有的 `/:pathMatch(.*)*` catch-all，導去 `/dashboard`，不會變成 404
    - 用瀏覽器實際驗證過三種情境：`/scrape` 無參數維持原本反應式流程、`/scrape?firstTime=1` 主動展開安裝步驟、`/setup` 正確導向 `/dashboard`
125. `FullView.vue`（全握紀錄）的單曲下拉跟 `RecordsView.vue` 在 #113 修過的是同一種 bug，只是沒跟著改：`<el-option>` 的 `:value` 是純數字 `s.single_number`，不是團體+編號的組合，`fetchPage()` 送出的 `single_number` 參數也是純數字。後端 `GetFullRecords` 的 `group`／`single_number` 是各自獨立的 `WHERE` 條件，只送單曲號、沒選團體時，會跨團體撈到同編號的其他團體資料。
    - 修正：`:value` 改成 `` `${s.group}:${s.single_number}` `` 組合字串（`:key` 本來就已經是這個格式，只有 `:value` 沒跟著改），`fetchPage()` 收到後 `split(':')` 拆開，`group`／`single_number` 兩個參數都送給後端，不管使用者有沒有另外選團體下拉都會正確帶團體
    - 用瀏覽器實際測試過：不選團體、只選「34單」（乃木坂46），結果全部都是乃木坂46的資料；只選「7單」（日向坂46），結果只有 1 筆、正確是日向坂46的資料，沒有跨團體混資料
126. 排查 #125 附帶發現「選擇成員」下拉也是同一類風險（`RecordsView.vue`／`FullView.vue` 的成員篩選 `WHERE member_name = ?` 跟 `group` 各自獨立），順便一起處理：
    - 先查證影響範圍：`utils/members.js` 目前三個團體共 202 名成員，寫小腳本比對過，**沒有任何漢字名字重複**，現在不會真的發生混資料，是防未來新人撞名的預防性修正，不是修一個已知會發生的 bug
    - `RecordsView.vue`、`FullView.vue` 的成員下拉 `:value` 一樣從純名字 `m.name` 改成 `` `${m.group}:${m.name}` `` 組合字串，`fetchPage()` 拆開後 `group`／`member` 兩個參數一起送給後端，做法跟 #125 完全一致
    - **`RecordsAnalysisView.vue`／`DashboardView.vue` 的成員手風琴/圖表評估後決定先不做**：這兩處是用 `memberMap`/`rMemberMap`（純 `member_name` 字串當 JS 物件 key）在**前端**彙總資料，不是查詢層級的問題，如果真的撞名，兩人的應募/中選數字會被加總合併成一筆、另一個人從畫面上完全消失，且沒有任何提示看得出來——比查詢層級的問題更隱蔽，但修正代價高很多：`memberMap` 的 key 被圖表 legend 顯示名稱、`el-collapse` 手風琴迭代、排序等一大串下游邏輯直接當成人名字串使用，要改的話這些地方要全部跟著調整，而且這套邏輯在 `DashboardView.vue` 還有一份幾乎一樣的複製（`rMemberMap`，見 #89），這個 session 也才剛動過 #116 改過同一段。因為目前 100% 不會撞名，先不做這塊，之後真的撞名了再改——**這個修正是純前端計算邏輯，不涉及資料庫寫入，屆時只要改 `computed()` 裡的 key 邏輯、重新整理頁面立刻生效，不需要任何資料遷移或重抓**
127. `FullView.vue` 補上 `EmptyState`/`ErrorState`，原本完全沒有——資料是空的或 API 掛掉都只會看到一個空表格，沒有任何提示，跟 `RecordsView.vue`/`SpendingView.vue` 這些已經有處理的頁面不一致。
    - 沒有沿用 `stores/data.js` 的 `dataStore.hasData`：那個是靠 `GET /api/stats`（個握整體統計）判斷的，跟全握是完全不同的資料來源，`FullView` 的路由（`Full`）本來就不在 `router/index.js` 的 `DATA_ROUTES` 集合裡，不會被自動觸發；空/錯誤狀態改成用這個頁面自己抓到的 `total`/例外狀況判斷，新增 `loaded`/`loadFailed` 兩個 ref + `isEmpty` computed（`total === 0` 且所有篩選器都沒選），`onMounted` 包 try/catch/finally，套用既有的 `EmptyState.vue`/`ErrorState.vue` 元件——整套模式直接照抄 `RecordsView.vue` 已經在用的做法
    - 瀏覽器 session 這時候剛好斷線，沒能實際點畫面驗證 `ErrorState` 觸發時的顯示，只用程式碼比對 `RecordsView.vue` 的既有模式跟樹狀結構確認語法正確
    - `EmptyState.vue` 是共用元件，原本文字寫死「...再點「同步」開始抓取你的抽選紀錄」，是偏個握的措辭（`RecordsView.vue`/`SpendingView.vue`/`RecordsAnalysisView.vue` 原本就在用）；`FullView.vue` 套用同一顆元件後文不對題（全握頁面卻叫使用者去看「抽選紀錄」），改成通用文字「點 Chrome 右上角的同步工具圖示，開始同步你的資料。」不特別講是哪種同步、哪個按鈕，四個共用這顆元件的頁面都適用，不用另外加 props 客製化
128. 個人視角 vs 全員彙整的頁面容易搞混（例如「個握分析」跟「全員統計→個握總表」畫面幾乎一樣，使用者分不出這頁看到的是自己的資料還是所有人的），討論後決定不改 NavBar 選單命名（選單結構＋既有頁名已經有一定程度的語境提示，硬改字反而增加既有使用者的重新適應成本），改成在頁面標題下方加一行灰色小字說明資料範圍：
    - `.page-title{margin-bottom:4px}`、`.page-subtitle{color:#888;font-size:13px;margin:0 0 20px}`、`html.dark .page-subtitle{color:#9aa3b5}` 的小樣式套用到 `RecordsAnalysisView.vue`（「顯示你自己同步過的抽選成績」）、`DashboardView.vue`（「彙整所有使用者的成績——只看自己的資料請到「個握分析」／「全握分析」」）、`FullAnalysisView.vue`（「顯示你自己同步過的全握成績」）、`FullSignEventsView.vue`（「顯示你自己同步過的簽名會紀錄」）
    - `AdminSignEventsView.vue`（管理者「簽名會紀錄」頁）本來也加了一樣的小字，使用者確認後決定刪掉不留，這頁不需要
129. `DashboardView.vue`（全員統計）是全站資料量最大、初次進頁面等最久的一頁，做了兩處效能修正：
    - `fLoadStats()`（全握總表）原本 `getGlobalFullOverallStats()` → `fLoadRegionStats()` → `fLoadMemberStats()` 三支 API 依序 `await`，彼此互不依賴（各自用自己的篩選條件 ref），卻疊加成三倍延遲；改成 `Promise.all` 平行打，`fMemberList` 的組裝挪到三支都回來後才做（因為要讀 `fMemberStats.value`，是 `fLoadMemberStats()` 的副作用）
    - `onMounted` 原本不管使用者要看哪個分頁，「個握總表」「全握總表」兩份統計一次抓完才放行（`pageLoaded`），改成只先抓「目前作用中的分頁」（預設個握總表），另一分頁的資料延後到使用者真的點過去該分頁標籤（`watch(activeTab, ...)`）才觸發抓取；新增 `rLoaded`/`fLoaded`（該分頁資料是否已抓完）+ `rLoading`/`fLoading`（該分頁是否正在抓取中）兩組旗標，前者擋「已經抓過的分頁再切回去不會重抓」，後者擋「還在抓的時候使用者快速切換分頁又切回來，觸發同一分頁重複打 API」的邊界情況
    - Template 對應改成兩個分頁內容各自用 `v-loading="!rLoaded"`／`v-loading="!fLoaded"` 蓋自己的統計區塊，而不是共用一個全站等待的 `pageLoaded`——分頁標籤、上方「新手上路」等不依賴統計 API 的靜態內容不再被拖著一起等
    - 用瀏覽器 Network 面板驗證過：一進頁面只有個握總表相關的 API 被呼叫（`/api/global/stats/*`），全握總表的 `/api/global/full/stats/*` 完全沒發；點過去全握總表分頁才觸發那三支且幾乎同時發出（平行生效）；切回個握總表沒有任何 API 重打（`rLoaded` 生效）
131. forTUNE meets（`ticket.fortunemeets.app`）2026/10 改版成 JWT 驗證，全握同步按下去顯示「無法取得使用者 ID」→ 原本靠 localStorage 的 `lscache-id` 當 `x-user-id` header 呼叫 `ticket-api.fortunemeets.app/user/history2`，改版後 `lscache-id` 消失，改存 `lscache-accessToken`（JWT）＋`lscache-userId`（email），網站自己的 `bundle.js` 全部改成送 `Authorization: Bearer <accessToken>`（整份 bundle 已經沒有 `x-user-id`），照舊方式打 API 會回 401 `認証情報がありません`。修正：「全握同步」改成只確認 `lscache-accessToken` 存在；「開始全握抓取」注入的 fetch 每次在分頁內現讀 `JSON.parse(localStorage.getItem(lscache-accessToken))`（token 會過期，不能存舊值），改送 `Authorization: Bearer`、不再送 `x-user-id`。舊版擴充功能全握同步完全不能用，擴充功能升級至 v2.8，`MinExtensionVersion` 一併提高到 2.8 強制更新。
132. 「二抽付款模擬」改成通用的「付款模擬」（不限二抽：剛開完第 N 抽時，模擬「前面已付款的 + 第 N 抽中選的」），並改成接近 forTUNE meets 券面頁的樣式：
    - **已確定 = 券面保有数**：個握同步（`scrapeBtn`）最後多一步注入 `scrapeTicketHoldings()`（自我包含，見 #100），抓 `online_handshake_list` → 每張單曲的 `online_handshake_detail`（日期、部、時刻、成員、保有数、使用数），推到新端點 `POST /scrape/tickets/push`，存進新表 `ticket_holdings`（每張單曲整份覆蓋，是快照不是歷史）。這一步失敗只在操作記錄顯示警告，不算整次同步失敗
    - **可勾的單 = 還沒付款的中選單**：付過款的單已經算進保有数，不能再勾（第一版只取「最新一抽的中選單」，實測 43單二抽已全部付款，算成 117+72=189 重複計算，正確是 117）。付款紀錄（`entry_list`，就是個握花費抓的那頁）會把多張單合併成一筆付清（86,400円 = 5 張二抽單），無法反推哪張單付了，所以改讀「お支払い方法の未登録一覧」（`/mypage/payment_request_list/`），用正規表達式掃整頁文字的応募番号（`76-4105-3448305-00`），中間那段存進新表 `unpaid_applies`，後端用 `order_id` 結尾比對（`13448305` 結尾是 `3448305`）判斷未付款；讀取失敗時送 `null`（後端不覆蓋），讀到空清單送 `[]`（清空）。**已知未實測**：有未付款單時該頁的實際版面還沒看過（實測當下清單是空的），靠的是応募番号格式掃描不依賴版面
    - 沒有券面快照時（舊版擴充功能/還沒同步過）退回用「最新一抽之前的当選数」推估已確定、最新一抽全部中選單可勾，頁面顯示警告
    - 單曲不放下拉，每個團體只看最新單曲（`GetOnlineCalcSingles`），多團體才顯示切換；單張明細載入失敗只在結果區塊顯示錯誤，不會整頁換成 ErrorState 讓人無法切換
    - 券面樣式：日期摺疊面板收合灰底（#ebebeb）、展開薄荷綠（#55e3cb，字 #005947，框 #1ddab6），表格標頭薄荷綠、置中、「N枚」，欄位 時間帯／メンバー／已確定／本次／合計；時刻只有券面有，本次新增的格子用同一天同一部的時刻補
    - 擴充功能升級至 v2.8（同 #131），前端 `APP_VERSION` 1.9 → 2.0，NavBar 改名「付款模擬」
    - 驗證方式：用獨立 profile 開 Chrome（`--remote-debugging-port=9222 --user-data-dir=C:Userssam66.fortune-chrome-debug --enable-unsafe-extension-debugging`，Chrome 137+ 不支援 `--load-extension`，改用 CDP `Extensions.loadUnpacked` 載入，ID 因為 manifest 有 `key` 所以跟正式一致），使用者手動登入後由 CDP 操作 popup 實際跑個握同步、讀頁面驗證
133. 全握有中選的場次被當成「抽選中」沒有寫進中選數（例：42單 森平麗心 第2部/第3部明明有中）→ `parseFullApiResults()` 判斷 `isPending` 原本是看 `item.resultInfo` 是不是 null，但 `history2` API 裡**落選的項目 `resultInfo` 也是 null**，跟抽選中分不出來；而且同一個 dedup 組合下只要有一筆被判成抽選中，整組都會標成 pending。修正：改看 `item.result` 文字（`当選`／`落選`／`抽選中`），有 `result` 時只有含「抽選中」才算 pending，沒有 `result` 欄位才退回舊判斷。既有資料用 dry-run 確認後直接改 DB：活動日期已過（`event_date < '2026/11/23'`）卻還是 pending 的 `full_records` 47 筆（其中 9 筆有中選）、`sign_events` 7 筆改成 `pending=false`；活動日期在未來的 3 筆簽名會（user4 日向坂18、user4 櫻坂16、user97 櫻坂16）沒動，等重新同步。資料正確性 bug，擴充功能升級至 v2.9，`MinExtensionVersion` 一併提高到 2.9 強制更新。
134. 全握「成員詳細分析」（`FullAnalysisView.vue` 個人版 + `DashboardView.vue` 全握總表全員版）新增「選擇單曲」下拉，可以只用單曲查：
    - 不另做模式切換，表格依選了什麼自動決定每一列是什麼：只選成員 → 一列一張單曲＋場地（原本行為，含搭檔欄）；只選單曲 → 一列一個成員＋場地（第一欄改成團體色的成員名，多人合場維持「A・B」一列，不顯示搭檔欄）；兩個都選 → 該成員在這張單的那幾列
    - 單曲下拉值是 `` `${group}:${single_number}` ``（避免 #113/#125 那種跨團體同號撞在一起），會跟著「團體」下拉縮小範圍，切換團體時不相容的選擇會自動清空；個人版選項來自 `GET /api/full/stats/by-single`，全員版新增 `GET /api/global/full/stats/by-single`（`GetGlobalFullStatsBySingle`）
    - 後端：`GetFullDetailStats`/`GetGlobalFullDetailStats` 原本是兩份幾乎一樣的程式，抽成共用的 `writeFullDetailStats(c, baseQuery)`，新增 `group`、`single_number` 篩選，回傳多帶 `group`；`member` 跟 `single_number` 都沒給回 400。`GetFullStatsBySingle` 同樣抽成 `writeFullStatsBySingle`
    - 前端：兩個頁面原本各自複製的 `detailRows`/`fDetailRows` 彙整邏輯，抽到 `utils/fullDetail.js` 的 `buildDetailRows()`/`buildDetailSingleOptions()` 共用。單曲模式排序：單人列在前、多人列在後，各自依 `memberOrderIndex`（團體→期別→五十音），同成員不同場地再依場地；「只顯示現役成員」勾選時隱藏全員都已畢業的列。同一張單在資料裡可能同時有「42ndシングル」跟「42ndシングル『是非に及ばず』」兩種名稱（後端 GROUP BY 會拆成兩列回來），彙整時合併 cells 並優先顯示有『標題』的名稱（原本的寫法是直接覆蓋 cell，同一格兩種名稱各有數字時會漏算其中一邊）
    - 成員、單曲兩個下拉都加上 `filterable` 可打字搜尋；前端 `APP_VERSION` 2.0 → 2.1
135. 成員下拉出現兩個「奥田いろは」→ 有一筆全握資料的成員名是「佐藤璃果・奥⽥いろは」，裡面的「⽥」是康熙部首 U+2F65，不是一般的「田」U+7530，畫面上長得一模一樣，但字串比對當成兩個人。來源是 forTUNE meets 回傳的原始文字。修正：
    - `normalizeMember()`（`handlers/admin.go`，個握/全握/簽名會/花費/券面所有寫入路徑都會經過）把 U+2E80–U+2FDF（CJK 部首補充 + 康熙部首）區塊的字元逐字套 NFKC 轉回一般漢字（用 `golang.org/x/text/unicode/norm`，go.mod 改成直接依賴）；刻意只對這個區塊轉、不對整串套 NFKC，避免「﨑」「髙」、全形符號這類該保留的字被一起改掉
    - 既有資料：dry-run 掃過 records/full_records/sign_events/purchases/ticket_holdings 五張表，只有 full_records id=3083 一筆（39單 2025/09/15 第1部，確認不是其他列的重複），只改 `member_name`；`order_id` 刻意不動，因為擴充功能重新同步時送來的 order_id 仍含原始字元，要對得上同一筆才不會重複寫入
136. 試過把全握「成員詳細分析」的成員下拉改成「團體 → 五十音（不分期別）」，使用者確認後改回原本的「團體 → 期別 → 五十音」（`sortMembersByGroupAndGen`），排序函式 `sortMembersByGroupAndKana` 已刪掉。但 `utils/members.js` 的 `MEMBERS` 每筆補上的 `kana`（平假名讀音，202 筆）保留下來，目前沒有程式在用，之後要依讀音排序可以直接用；新增成員時記得一起補。讀音裡比較沒把握的是 6 期幾位（小津玲奈 おづれいな、川端晃菜 かわばたひな、鈴木佑捺 すずきゆうな）。另外比對讀音時發現 `MEMBERS` 宣告順序（期別內五十音，見 #94）有一處不對：乃木坂 6 期「愛宕心響」（おたぎ）排在「大越ひなの」（おおこし）前面，照五十音應該是大越在前（#146 已修正）
137. 擴充功能全握同步的預設結束單（`popup.js` 的 `GROUP_DEFAULT_END`）更新成各團體最新單曲：乃木坂46 42→43、日向坂46 17→18、櫻坂46 15→16（最小起始單 `GROUP_MIN_SINGLE` 不變）。之後有新單曲要記得一起改這裡。擴充功能升級至 v3.0（2.9 的下一版要跳整數，見「版本號進位陷阱」），不影響資料正確性，`MinExtensionVersion` 維持 2.9 不強制更新
138. 全握同步錯誤提示補強（擴充功能 v3.1）：①「全握同步」讀取 ticket.fortunemeets.app 分頁時 `executeScript` 包 try/catch，分頁還沒載入完不會再按了沒反應；② 依 `lscache-accessToken-cacheexpiration`（單位是分鐘）先判斷登入是否過期——過期的 token 仍會留在 localStorage，同步時與每次抓取前在分頁內現讀時都檢查；③ ticket-api 回 403 也視為登入過期，並把按鈕切回「全握同步」。只是提示改善，`MinExtensionVersion` 維持 2.9
139. 後台登記單曲曲名後，全握分析的單曲下拉仍顯示沒有曲名的「43單」→ `PushFullRecords` 只在寫入當下查 `titles`，但後台的 `FixSingleTitle`（單曲名稱編輯）/`BulkSetTitles`（單曲名稱批次登記）只回填 `records`/`purchases`，漏了 `full_records`/`sign_events`，曲名事後才登記的話既有全握/簽名會記錄會一直停在「43rdシングル」模板名稱，要等每個使用者各自重新同步才會修正。新增共用的 `updateFullSingleNames`，兩個端點都一併回填 `full_records`/`sign_events`（只處理單曲，全握/簽名會沒有 single_number = 0）。純後端修正，不用 bump 版本號
140. 全握抓取加入專輯，抓取順序改成依發售日期（擴充功能 v3.2、前端 2.2）：
    - forTUNE meets 活動設定檔在 `https://ticket.fortunemeets.app/data/{group}/{event}/config.json`，存在回 200、不存在回 403，可用來探測活動是否存在。2026/12 試過三團（+欅坂/吉本坂）1～8 張的 `AL`/`ALBUM`/`BEST` 等命名，只有乃木坂 `5thAL`（『My respect』）、櫻坂 `2ndAL`（『Addiction』）存在，寫在 `popup.js` 的 `GROUP_FULL_ALBUMS`；**之後有新的全握專輯要手動加進去**（跟 `GROUP_DEFAULT_END` 一樣）
    - 每次全握抓取都會一起抓所選團體的專輯（不受起訖單曲範圍限制）。專輯記錄 `single_number = 0`、`single_name` 用跟個握一致的「5thアルバム『My respect』」；`order_id` 改用活動代號組（`full:nogizaka46_5thAL:...`），單曲的格式跟改版前完全相同，既有記錄不會被重複寫入
    - 抓取順序：新端點 `POST /scrape/full/release-dates`（scrape_token 驗證）回傳該團體在 `titles` 登記的發售日期，單曲＋專輯依發售日由舊到新排序，沒有日期的放最後（同為無日期時維持單曲號由小到大、專輯在後）；取不到日期就退回原本順序。專輯日期用「5thアルバム」前綴比對 titles 專輯的 `single_name`/`org_album_name`。結束單留空（範圍未知）時不排序，單曲照舊抓到連續 3 張沒資料後再抓專輯
    - 成員詳細分析（`writeFullDetailStats`）原本用 `single_number > 0` 判斷有沒有選單曲，選專輯（0）會報錯或篩選失效，改成看有沒有帶參數；`buildDetailSingleOptions` 原本跳過 `single_number = 0`，改成專輯也列入（排在該團體最後）。同一團體有第二張專輯時會跟第一張併在一起的問題，已在 #146 改用活動代號 `event_key` 區分
    - 新端點不影響舊版擴充功能，`MinExtensionVersion` 維持 2.9
141. 支援一個 Tracker 帳號同步多個 Fortune 帳號，並禁止同一個 Fortune 帳號被多個 Tracker 帳號同步（擴充功能 v3.3、`MinExtensionVersion` 3.3、前端 2.3）：
    - 原本的問題：全握／簽名會的 `order_id`（`full:{group}_{單曲}:{prizeId}:{成員}:{抽次}`）不含帳號資訊、商品抽選用 (group, 單曲, prize_code, 成員) 去重，同一個 Tracker 使用者換 Fortune 帳號同步時，兩個帳號抽到同一場同一成員同一抽會被當成同一筆、後同步的覆蓋前一個；券面保有数／未付款単是「整個使用者」整份覆蓋，只會留下最後同步的帳號。不同 Tracker 使用者之間不受影響（查詢都帶 user_id），但同一個 Fortune 帳號被兩個 Tracker 帳號同步時，全員統計會重複計算——上線前查到 user36/user97（同一人兩個 Google 帳號）的 43 筆全握、3 筆簽名會重複，已刪除 user36 那份
    - 規則：一個 Fortune 帳號全站只能綁定一個 Tracker 使用者，第一個同步的取得綁定，之後別人再用同一個 Fortune 帳號同步一律回 409 擋下；畫面完全以 Tracker 使用者為單位（加總它綁定的所有 Fortune 帳號），不另外做帳號篩選
    - 帳號識別：fortunemusic.jp 跟 forTUNE meets 是同一組會員帳號，兩邊都用「登入 email 轉小寫後的 SHA-256」當 `account_key`，不存 email 原文，另存遮罩 email（`s***@gmail.com`）當 `hint`。fortunemusic.jp 的 mypage 不顯示 email，要讀會員資訊頁 `https://main.fortunemusic.jp/secure/cust/custShw.php?site=F` 的「メールアドレス」欄位（manifest 新增 `main.fortunemusic.jp` host 權限，從 popup 直接 fetch 才會帶 cookie）；forTUNE meets 讀抓資料那個分頁的 `localStorage['lscache-userId']`（lscache 格式，JSON 字串）。全握每次呼叫 history2 時也回傳當下的 `lscache-userId`，抓到一半換了帳號登入就中止
    - 後端：新表 `fortune_accounts`（`account_key` 唯一 → `user_id`、`hint`、`last_seen_at`）；`records`/`purchases`/`full_records`/`sign_events`/`prizes`/`ticket_holdings`/`unpaid_applies` 都加 `account_key`（預設空字串）。共用的 `bindFortuneAccount()`（`handlers/fortune_account.go`）在 `/scrape/push`、`/scrape/purchases/push`、`/scrape/full/push`、`/scrape/tickets/push` 都會檢查，沒帶帳號回 400 `account_missing`、被別人綁走回 409 `account_bound_other`（在寫入任何資料之前）；另有 `POST /scrape/account/claim` 讓擴充功能在開始抓取前先確認，不用跑完整段才被擋
    - 全握／簽名會／商品抽選去重改成只比對「這個帳號的」或「`account_key` 是空字串的舊資料」，兩者都有時以這個帳號的為準；比對到舊資料就順便認領（`account_key` 改成這個帳號），所以只有一個帳號的使用者升級後完全無感、不會重複寫入。個握／花費的單號本身就是帳號專屬的，去重邏輯不變，只是新寫入時記上 `account_key`（舊資料不回填）
    - 券面／未付款単的整份覆蓋改成只刪「這個帳號的＋還沒歸屬帳號的舊快照」；付款模擬（`GetOnlineCalcSummary`）把多個帳號的券面依 (日期, 部, 成員) 加總成一格，快照時間取最舊的。**已知限制**：多帳號時「有券面」是看整個使用者有沒有任何券面，如果某個帳號有券面、另一個帳號沒有，沒有券面那個帳號已付款的單不會被算進已確定
    - 解除綁定：`/admin/users` 新增「Fortune 帳號」欄，可對每個綁定按「解除綁定」（頁內確認，不用 confirm 對話框），已抓進來的資料留在原使用者底下不動，之後誰先同步就綁給誰。`/scrape` 同步工具頁新增「已連結的 Fortune 帳號」區塊
    - 個握「各張應募訂單序號中選率」在多帳號時會把各帳號的應募順序混在一起計算，已在 #150 修正
142. 全握花費改成用「實際登錄的序號數」計算（同屬擴充功能 v3.3、前端 2.3）：
    - 原本是「應募口數 × 單曲單價」，但沒拿去應募的序號一樣是買了的 CD，會少算。forTUNE meets 的 `user/history2` 回應除了 `results`（應募結果）還有 `used`（已應募的序號）、`unused`（已登錄、還沒應募的序號）兩個清單，網站自己的「應募履歴」就是 `unused.concat(used)`；一組「応募シリアル」＝一張 CD，花費改成 `(used + unused 裡的応募シリアル數) × 單價`
    - 擴充功能全握抓取時每個活動多送 `serials: [{group, single_number, single_name, event_key, used_count, unused_count}]`（只送筆數，不送序號本身——序號是兌換憑證，沒必要存）；只有序號、還沒有任何應募結果的活動也會送，不算「空頁」
    - 後端新表 `full_serial_counts`（`(user_id, account_key, group, event_key)` 唯一，用 event_key 不用 single_number 是因為專輯都是 0），每次同步 upsert 覆蓋，是快照；多個 Fortune 帳號依 (group, single_number) 加總
    - `GetFullSpendingTree`：單曲層 `cost_basis = "serial"` 時花費 = 序號數 × 單價，並回傳 `serial_count`/`used_count`/`unused_count`；還沒有序號資料的單曲（這版之前同步的）`cost_basis = "applied"`，退回口數估算，重新做一次全握同步就會改用序號。有序號但完全沒應募紀錄的活動也會列出。抽次／成員層沒有序號的細分資料，前端在 serial 模式只顯示口數、不顯示金額
    - 管理者「刪除全握資料」不帶日期範圍時，會一併刪掉對應（團體／單曲）的序號快照；帶日期範圍時不動（快照沒有日期欄位）
    - 成員層每一列另外顯示是哪一場：`日期（星期） 第N部 @場地`，線上場次場地位置標「線上」；同一抽次底下依 日期 → 部 → 成員 排序
    - used/unused 的欄位名稱是從網站 bundle.js（`userHistoryRes.data.unused.concat(userHistoryRes.data.used)`）跟使用者貼的回應確認的；實作當下沒能用真實資料測，之後 #143／#144 已用正式資料實測過（各單 1抽張數都等於序號數）
    - **只算類型是「応募シリアル」的序號**（`toHalf(type).trim() === '応募シリアル'`）：「１次応募者優先応募シリアル」是一次抽選落選後網站另外給的再抽選機會，不是另外花錢買的，算進去會重複計算花費。第一版沒有過濾，user1 用那版同步的 15 列快照已整張清空，重新全握同步就會用新算法補上
143. 全握花費序號數漏算限定盤序號（擴充功能 v3.4，`MinExtensionVersion` 3.4 強制更新）：#142 只認類型完全等於「応募シリアル」的序號，但限定盤的序號類型是「初回仕様限定盤応募シリアル」（2026/12/10 用正式資料實測：乃木坂 38單 8 組全是這種，序號數變成 0、整張花費算成 0）。改成「類型以『応募シリアル』結尾、且不含『優先』」才算：「１次応募者優先応募シリアル」照樣排除。當下掃過三團所有活動（乃木坂 25～43+5thAL、日向坂 4～18、櫻坂 4～16+2ndAL）的 used/unused，只出現 応募シリアル（15 個活動）、１次応募者優先応募シリアル（12 個）、初回仕様限定盤応募シリアル（1 個，38單）三種。序號數是快照，舊版同步留下的錯誤快照（38單 = 0）要用 3.4 重新全握同步才會更正；資料正確性 bug，所以強制更新。同次實測確認：乃木坂 25～29 單在 forTUNE meets 沒有這個帳號的資料（25/29 回空、26～28 回 500 沒有活動），花費頁沒有這幾張是正常的；5thAL 有 16 組序號、16 口應募，專輯抓取正常
144. 全握花費頁改版＋記錄每口張數（擴充功能 v3.5、前端 2.4，`MinExtensionVersion` 維持 3.4）：
    - **history2 的 `item.count` 是張數（用掉的序號數），不是口數**：實測 43單全員簽名會 count=4、活動設定檔該獎項 `serialCount`=4，網站顯示「4枚(1口)」；每張單所有 results 的 count 加總剛好等於用掉的序號數（43單 64=64、39單 211=211）。所以 `full_records`/`sign_events`/`prizes` 的 `applied_count` 一直都是張數，握手會 1 口 = 1 張才看不出差別（既有的簽名會 ÷3、密藏生寫 ÷2 換算就是在處理這件事）
    - 每口張數來源：活動設定檔 `/data/{group}/{event}/config.json` 的 `applications[].awards[]`，`name` 跟 history2 的 `prizeInfo.event` 完全一致（實測乃木坂 30～43+5thAL 231/231 對得上），`serialCount` 就是每口張數（43單：全員簽名會 4、簽名會 3、握手會 1；39單 サイン入り秘蔵生写真 2）。擴充功能全握抓取時在分頁內一起讀設定檔，紀錄多送 `serials_per_entry`，三張表新增同名欄位（0 = 不知道，舊資料要重新全握同步才會補上；設定檔讀失敗送 0 時不覆蓋既有值）
    - 全握花費（`GetFullSpendingTree`）：簽名會、商品抽選的張數併進各單曲的「1抽」（成員列帶 `kind` = full/sign/prize），抽次／團體層顯示「N張」；單曲層序號模式只顯示「¥花費 (單價/張) / 序號 N（已應募・未應募）」，張數估算模式（還沒有序號快照）也把簽名會／商品抽選的張數算進花費
    - 成員層只顯示口數（張數 ÷ 每口張數；沒有 serials_per_entry 時退回固定換算：握手 1、簽名會 3、密藏生寫／個人簽名海報 2），排版改成 CSS grid 五欄（成員／日期或獎品名／部或類型標籤／場地／口數），每列 `display: contents` 讓同一抽次底下各欄對齊
    - 簽名會頁（`FullSignEventsView` 原本寫死 ÷3）、商品抽選頁（`FullPrizesView`）、後台 `AdminPrizesView`/`AdminMaintenanceView` 的口數換算也改成優先用 `serials_per_entry`，沒有才退回固定對照表
    - 曾考慮不改抓取、改用固定規則算（2026/12 掃過三團所有設定檔：握手/配信一律 1；簽名會 3 但專輯 2；全員簽名會 4；商品抽選大多 1、サイン入り大多 2 但有例外，如 5thAL サイン入り秘蔵生写真 1、38單 祐希直筆サイン入り生写真 1）。使用者決定用抓取讀設定檔，之後出新的獎品規則不用再改程式
    - 2026/12/11 用 3.5 重新同步乃木坂後實測：38單序號 0→8（¥16,000）、43單 1抽 48張（握手 41＋簽名會 7：五百城 3張÷3、全員 4張÷4）、39單 1抽 208張（含簽名會 183、商品抽選 9），各單 1抽張數都等於序號數；每口張數全部有值
145. 全握專輯單價＋後台「尚未對應價格」（前端 2.5）：
    - 單價級距 `from_single_number = 0` 改成「專輯單價」的特殊級距：`resolveUnitPrice` 對 single_number 0 只查 from = 0 那筆，單曲查價時跳過它（否則「從 0 開始」會讓所有比最早級距還舊的單曲都套用專輯價）。已登記乃木坂 5thAL 一張 3000 円（`nogizaka46,0,3000`，16 張 ¥48,000），當下乃木坂原有級距為 from1=1900、from34=2000，沒有既有的 0 級距
    - 新增 `GET /api/admin/price-tiers/unpriced`（管理者）：全站 `full_records`/`sign_events`/`full_serial_counts`/`prizes` 出現過、但 `resolveUnitPrice` 查不到單價的 (團體, 單曲號)，附使用者數。後台「全握價格設定」最上面列出這份清單，每列直接填單價按「設定」：單曲送 from = 該單曲號的級距（之後的單曲沿用到下一個級距），專輯送 0；後台級距表 from = 0 顯示「專輯」
146. 全握專輯改用活動代號 `event_key` 區分，同一團體可以有多張全握專輯（擴充功能 v3.6、`MinExtensionVersion` 3.6 強制更新、前端 2.6）：
    - 原本的問題：全握專輯的 `single_number` 一律是 0（#140），同一團體出第二張專輯時：①**商品抽選會掉資料**——`prizes` 的去重鍵是 (group, single_number, prize_code, member)，`prize_code` 是 `p_sign_photo` 這類通用代碼，第二張專輯同獎品同成員會覆蓋第一張的張數；②全握紀錄／簽名會／成員詳細分析的單曲下拉、全握花費樹、序號數加總、專輯單價（原本 from = 0 只能有一個專輯價）都會把兩張併在一起。全握／簽名會本身不會掉資料（`order_id` 本來就含活動代號），序號快照也早就用 `event_key` 當鍵
    - `event_key` 是 forTUNE meets 的活動代號（單曲 `43rd`、專輯 `5thAL`），`full_records`/`sign_events`/`prizes` 新增這欄，擴充功能每筆都送（`parseFullApiResults`/`parsePrizeResults` 從抓取目標 `target.eventKey` 帶入）；後端沒收到時單曲用 `models.SingleEventKey()` 由單曲號補（跟擴充功能 `makeSingleTarget()` 同規則），專輯沒有規則可推。`prizes` 去重鍵加上 `event_key`
    - 舊資料回填（`db.go` 的 `backfillFullEventKeys()`，冪等，只處理空字串）：單曲由單曲號直接組出代號；全握／簽名會的專輯從 `order_id`（`full:nogizaka46_5thAL:...`）取；商品抽選、單價的專輯沒有 order_id，加這欄位當下每團最多一張全握專輯，0 直接對到乃木坂 `5thAL`、櫻坂 `2ndAL`（日向坂沒有）。**這份對應只在加欄位當下成立，之後有第二張專輯時不能再用這種方式回填**
    - 單價：`price_tiers` 加 `event_key`，唯一鍵改成 (group, from_single_number, event_key)（舊索引 `idx_price_tier_group_from` 在 AutoMigrate 前 DROP）。`event_key` 非空的是「指定活動」的單價，優先於級距；專輯只認指定活動的單價、不套級距，原本 from = 0 的「專輯單價」回填成對應專輯的代號。後台「尚未對應價格」列表依 (團體, 單曲號, 代號) 列出，專輯按「設定」會送代號；批次登記第二欄填非數字（例：`nogizaka46,5thAL,3000`）就是專輯單價；from 0 又沒代號的級距會被跳過
    - 查詢：`/api/full/records`、`/api/sign-events`、`/api/full/stats/detail`（含全員版）、`/api/admin/sign-events`、管理者刪除／預覽（全握、簽名會、商品抽選、序號快照）都新增 `event_key` 篩選；依單曲統計與 detail 回傳多帶 `event_key`。全握花費樹（`GetFullSpendingTree`）改用 (group, event_key) 分組，專輯之間依代號開頭張數新的在前
    - 前端：單曲下拉的 value 從 `group:single_number` 改成 `group:event_key`（`utils/fullDetail.js` 的 `eventValue()`/`splitEventValue()`），套用在全握紀錄、簽名會、成員詳細分析（個人／全員）、後台簽名會；`FullView` 的單曲選項順便依代號去重（依單曲統計會依名稱拆成多列，原本同一張單可能出現兩個選項）。沒有名稱時用 `shortEventLabel()` 顯示「43單」／「5專」（商品抽選頁、後台商品抽選、刪除預覽）。後台刪除資料「指定單曲」在全握類型可以填代號（例：5thAL），個握／花費維持只能填數字
    - 成員順序：乃木坂 6 期「大越ひなの」（おおこし）移到「愛宕心響」（おたぎ）前面（#136 記下的問題）
    - 回填遷移實作當下那台電腦沒有 backend `.env`，沒有先 dry-run；2026/12/11 另一台電腦重啟後端後直接查資料庫驗證過：`full_records`（1135）／`sign_events`（36）／`prizes`（22）的 `event_key` 都沒有空白，單曲代號全部等於單曲號＋序數詞、全握／簽名會的代號跟 `order_id` 裡的活動代號一致，乃木坂 5thAL 16 筆專輯紀錄正確；`price_tiers` 的專輯單價（from 0）已回填成 `5thAL`，新唯一索引 `idx_price_tier_group_from_event` 已建立
147. 付款模擬（`/online-calc`）暫時關閉入口，等功能補齊再開放（前端 2.7）：還有幾個未解決的問題——有未付款單時「お支払い方法の未登録一覧」的實際版面沒實測過（#132）、多個 Fortune 帳號時只要有一個帳號有券面就整個用券面算（#141）。NavBar「個握 ▾」的「付款模擬」改成只有管理者看得到（標「開發中」），路由加 `meta: { admin: true }`，一般使用者直接打網址會被導回 `/dashboard`。後端 API（`/api/online-calc/*`）跟擴充功能抓券面／未付款清單的流程都沒動，資料照常同步累積。**要重新開放時**：拿掉 NavBar 的 `v-if="isAdmin"` 跟「（開發中）」、路由的 `meta: { admin: true }`，並更新上方路由表與 NavBar 導覽結構
148. 後台「已知場地」（`GetKnownVenues`）新增簽名會來源（前端 2.7）：除了 `venues` 登記、`full_records` 実体場次，也把 `sign_events` 裡 `event_type = '実体'` 且有場地文字的 (團體, 單曲, 日期) 列進來，來源標「簽名會紀錄推測」（`source = "sign_events"`）；已經被登記或全握資料涵蓋的同一組不重複列。實作當下查過資料庫，簽名會的場地日期全部都已經被登記或全握資料涵蓋，所以畫面上暫時不會多出新的列，是為之後只有簽名會、沒有握手會的日期準備的。同次清掉文件裡已經過時的描述：全握爬蟲章節改寫成目前的 history2 API 寫法（原本描述的是早期讀 DOM 的做法，「同場次當選／落選無法區分」的限制已不存在）；group 空白的舊資料查過已經是 0 筆
149. 全握專輯獨立統計（前端 2.8）：專輯全握的中選率跟單曲全握完全不同（實測 user1 乃木坂 5thAL 16 張全中、100%），混在一起會讓總覽、類型分析、地區分析、成員統計失去參考價值
    - 後端 `albumScope()`（`full_stats.go`）：`GetFullOverallStats`／`GetFullStatsByMember`／`GetFullStatsByRegion` 跟全員版三支預設加 `single_number > 0` 排除專輯；`?album=only` 只看專輯、`?album=all` 兩者合計。成員詳細分析（`writeFullDetailStats`）、依單曲統計不受影響（本來就是一列一個活動，專輯自己一列不會混進單曲）
    - 前端：全握分析（`FullAnalysisView`）跟全員統計全握總表（`DashboardView`）新增「專輯全握（獨立統計）」摺疊區塊：上面是各專輯的應募／中選／中選率（`utils/fullDetail.js` 的 `buildAlbumEvents()`，從依單曲統計挑 `single_number = 0` 依活動代號加總），下面是專輯的成員統計（`album=only`，可篩團體）；總覽卡片標示「（不含專輯）」
    - 只是拿來組下拉選單或判斷有沒有資料的地方改帶 `album: 'all'`，避免只有專輯資料的人被誤判：全握紀錄（`FullView`）的場地／成員下拉、全員統計判斷全握總表是否解鎖
    - 已知的小落差：全握分析的場地下拉、成員詳細分析的成員下拉是從「不含專輯」的統計組出來的，只出現在專輯的場地或成員不會出現在下拉裡（目前專輯場地幕張メッセ單曲也有，成員也都有參加單曲，實際上沒有影響）
150. 個握「各張應募訂單序號中選率」改成依 Fortune 帳號分開排序（擴充功能 v3.7，`MinExtensionVersion` 維持 3.6）：
    - 原本的問題：`GetOrderSequenceStats` 用 `PARTITION BY event_date, session ORDER BY order_id` 排出「這是同一場第幾張單」，同一個 Tracker 使用者綁了多個 Fortune 帳號時，各帳號的單會依單號混排（例：A 帳號 1 張、B 帳號 5 張，A 那張可能變成「第 3 張」），序號跟中選率的關係就失真
    - 舊個握紀錄的帳號歸屬：#141 之前抓的 `records.account_key` 都是空字串（2026/12/11 查過只有 user46 的紀錄有帳號）。`/scrape/check-orders` 多收 `account_key`（擴充功能「開始抓取」跟「驗證完整性」都會帶），後端 `claimLegacyRecords()`（`handlers/fortune_account.go`）把這次送來、已存在、`account_key` 還是空字串的單號標成這個帳號——個握單號是帳號專屬的，同步時列表頁出現的單號一定屬於當下登入的帳號，而個握同步每次都會掃完整份抽選履歴，所以每個帳號各自同步一次後舊紀錄就全部歸位。只認已綁定給這個使用者的帳號，不負責綁定；舊版擴充功能不帶帳號就什麼都不做
    - 個人版改成 `PARTITION BY account_key, event_date, session`；還沒認領的舊紀錄（空字串）暫時自成一組。只有一個帳號的使用者結果跟改版前完全一樣
    - 全員版（`GetGlobalOrderSequenceStats`）維持原本「該場次全員送出順序」的設計（見 #87），沒有動
    - 花費的舊紀錄沒有做同樣的認領（花費沒有依帳號計算的統計，目前不需要）
    - 擴充功能 popup 兩個「驗證完整性」按鈕下方加上說明文字：只比對單號找漏抓的訂單，不會重抓已存在的訂單
151. 擴充功能個握花費新增「檢查花費金額」按鈕（同屬 v3.7），補上 #48 的已知限制（修正前存進去的舊訂單金額無法稽核）：
    - 流程：掃完整份購入履歴（跟「驗證完整性」共用新抽出的 `scanAllPurchaseEntries()`）→ `POST /scrape/purchases/totals`（`GetPurchaseEntryTotals`，回傳這些訂單在資料庫的 `SUM(subtotal)`，只回已存在的）→ 逐張重新解析 `entry_detail`（`fetchEntryDetailItems`，間隔 1 秒）→ 金額跟資料庫不同就用 `POST /scrape/purchases/push` 帶 `replace: true` 整張替換
    - `PushPurchases` 的 `replace`：同一個交易裡先刪掉這個使用者在這批資料出現的 entry_id 的所有明細，再照常寫入；寫入失敗整個還原。刪完後如果還查得到同 `item_key`（`item_key` 是全表唯一，代表同一張訂單在別的使用者底下也有一份），回 409 並還原，擴充功能把這張算成「無法自動修正」繼續下一張（2026/12/11 查過沒有任何 entry_id 同時在兩個使用者底下）
    - 重新解析的結果跟頁面「小計」對不上（解析本身漏行）的訂單不替換，只列出來請使用者回報，避免用錯的資料蓋掉舊資料；抓不到的（流量限制）也只列出來，可以稍後再跑一次
    - 結果寫進 popup 操作記錄（檢查幾筆／金額正確幾筆／修正幾筆，前 5 筆修正顯示前後金額）跟 `scrape_logs`（`new_count` = 修正筆數、`skip_count` = 金額正確筆數，修正明細寫在 `error` 欄，管理者在 `/admin/maintenance` 抓取紀錄查得到）
    - 替換後的明細會套用目前 `titles` 表的名稱、記上目前的 Fortune 帳號（`account_key`）、`scraped_at` 改成當下
152. 花費金額修正紀錄（前端 2.9，擴充功能維持 3.7、不用改）：
    - 新表 `purchase_audits`（`models.PurchaseAudit`：user_id、entry_id、account_key、修正前後金額與明細筆數、created_at）。`PushPurchases` 在 `replace: true` 時，於同一個交易裡先記下各訂單替換前的 `SUM(subtotal)`／筆數，寫入後只要金額或筆數有變就寫一筆——金額正確的訂單不會記錄
    - 管理者端點 `GET /api/admin/purchase-audits`（最近 200 筆，join users），`/admin/maintenance` 新增「花費金額修正紀錄」摺疊區塊：使用者、訂單編號、修正前／後（金額＋明細筆數）、差額、時間
    - 「無法自動修正」（重新解析也跟頁面小計對不上、或訂單在別的使用者底下）的訂單不會進這張表，只會出現在擴充功能操作記錄跟「抓取紀錄」的錯誤欄（`scrape_logs.error`）
    - 2026/12/11 用臨時測試使用者實際打本機 API 驗證過：少算的訂單 ¥1,000（1 筆）替換成 ¥5,000（2 筆）留下一筆紀錄；同樣內容再替換一次沒有多記；測試資料已清除
153. 安全性修正三項（前端 3.1，擴充功能不用改）：
    - **token 移出 localStorage**：access token 只放記憶體，refresh token 改成後端設的 httpOnly cookie（細節見「Token 機制」）。舊版使用者 localStorage 裡的 refresh token 會在第一次載入新版時送一次給 `/auth/refresh`，後端驗證成功改發 cookie、前端刪掉 localStorage 那份，不用重新登入。重新整理頁面時 router guard 會先 `restoreSession()`（換 token + 取 `/api/me`），順便修好「管理者頁面直接重新整理會被導回 Dashboard」（原本 guard 跑的時候 `auth.user` 還沒載入）
    - **ScrapeToken 可重新產生**：同步工具頁新增「重新產生同步金鑰」區塊（頁內確認），其他電腦的擴充功能要各自重新點「連結同步工具」
    - **OAuth 回調失敗改導回登入頁**：原本 token 交換失敗等情況直接吐英文 JSON，改成導回 `/?error=login_failed`，登入頁顯示「Google 登入失敗」，錯誤細節寫在後端 log
    - 2026/12/30 用臨時測試使用者打本機 API 驗證過：舊版 body token → 200 + 發 cookie；只帶 cookie → 200；重新產生金鑰 → 新值；登出 → cookie 清除，舊 token 再用 → 401；Vite proxy `/auth/refresh` 正常轉發。正式環境 rewrite 一開始沒生效，見 #156
154. 安全性修正剩下的幾項（擴充功能 v3.8，`MinExtensionVersion` 維持 3.6；前端跟 #153 同批，3.1）：
    - **CORS 只放行自家擴充功能**：原本放行任何 `chrome-extension://` 來源，改成只放行 `chrome-extension://gdclpkfeiocedicokoenhconeoocigeh`
    - **refresh token 只存雜湊＋每次輪替**：DB 存 `"h:" + SHA-256 hex`，`db.go` 啟動時把舊的明文一次轉成雜湊（冪等，靠 `h:` 前綴分辨）。每次 refresh 換新的一組，用條件更新（`WHERE refresh_token = 舊雜湊`）確保同時兩個請求只有一個換成功，舊組 60 秒內仍可換 access token（`users.prev_refresh_token`/`prev_refresh_token_until`）
    - **限流**（`middleware/ratelimit.go`，記憶體內固定時間窗）：`/auth/*` 依來源 IP 每分鐘 60 次（經 Vercel 轉發的那三支取 X-Forwarded-For 第一段），`/scrape/*` 依同步金鑰每分鐘 300 次（大約是正常抓取量的 5 倍以上，正常同步碰不到），超過回 429 + `Retry-After`。擴充功能 `backendFetch()` 碰到 429 會照 `Retry-After` 等一下自動重試（最多 3 次），舊版擴充功能沒有自動重試但正常使用也碰不到。已知限制：直接打 Render 的 `/auth/google` 系列，X-Forwarded-For 第一段可以被偽造，限流只是減量不是硬防線；只有一個 instance，重啟計數歸零
    - **刪除舊版伺服器端爬蟲**：`POST /scrape`（`PublicScrape`）、`POST /api/scrape`（`TriggerScrape`）跟整個 `backend/scraper` 套件（會收使用者的 Fortune Cookie，擴充功能早就不用了），goquery 依賴一併移除
    - **Google 登入不再用 email 改綁帳號**：google_id 找不到但 email 對到既有帳號時，只有那個帳號還沒記錄 google_id 才補上；已經綁定別的 google_id 就拒絕登入（導回 `/?error=login_failed`），避免 email 被重新分配給別人時被接管
    - **擴充功能不用 innerHTML 放動態文字**：操作記錄、更新橫幅、全握團體提示改用 `textContent`／DOM 節點，換行改用 CSS `white-space: pre-line`
    - 2026/12/31 本機驗證：遷移後 34 個使用者全部是雜湊、0 筆明文，另外塞一筆明文測試 token 重啟後也被轉換；舊版明文從 body 送 → 200 並發新 cookie；新 cookie 再 refresh → 輪替成另一組；60 秒內用舊組 → 200 不發 cookie；輪替兩次前的 token → 401；登出後兩組都 401；CORS 自家 ID／localhost 有 ACAO、別的擴充功能 ID／其他網域沒有；`/scrape`、`/api/scrape` 404；同一把金鑰 300 次後 429（含 Retry-After），換一把金鑰不受影響；`/auth` 同 IP 第 61 次起 429；限流讀過 body 後 handler 仍正常寫入；走 Vite proxy 的整套流程（舊 token 換 cookie → 只帶 cookie 換 token → `/api/me` → 登出 → 401）通過。測試資料已清除。擴充功能 popup 的畫面改動只做了語法檢查，沒有實際載入擴充功能看畫面
155. 效能改善（前端跟 #153 同批，3.1；擴充功能不用改）：
    - **先量測**：資料量 records 9,341／full_records 1,200／purchases 3,780。EXPLAIN ANALYZE 最重的全員個握 detail 查詢 DB 執行 17ms、個人分頁查詢 <2ms，但本機到 Supabase 一趟往返就 ~80ms，一支端點常要查 2～3 次（例：全握 overall 780ms）。瓶頸是往返次數不是缺索引，所以**沒有加複合索引**（以這個資料量加了量不出差別，之後資料量大一個級距再重新量）
    - **全員統計快取**（`middleware/cache.go`）：`/api/global/*` 改成一個 route group 掛 `GlobalStatsCache()`，以完整網址（含查詢參數）當 key，只快取 200 回應，5 分鐘到期；這些端點不篩 user_id，所以全站共用同一份。`InvalidateCacheOnWrite()` 全域掛載：任何非 GET/HEAD/OPTIONS 且狀態碼 < 400 的請求結束後把世代號 +1，舊快取直接作廢（`/auth/*` 跟 `/scrape/log` 不算寫入）；查詢途中如果有寫入進來，那次結果不存。回應帶 `X-Cache: HIT/MISS` 方便除錯。記憶體內、單一 instance，重啟就清空。實測快取命中 0～15ms（原本 80～780ms），`cache_test.go` 測過：命中、不同參數分開、`/scrape/log`／失敗的寫入／`/auth` 不作廢、成功寫入作廢、錯誤不快取
    - **Element Plus 按需載入**：`main.js` 原本 `app.use(ElementPlus)` 整包載入，還把 `@element-plus/icons-vue` 全部圖示註冊成全域元件（整個前端一個圖示都沒用）；改用 `unplugin-vue-components` 的 `ElementPlusResolver({ importStyle: false })`（`vite.config.js`），元件依各頁實際用到的自動引入、跟著頁面拆 chunk，樣式仍由 `main.js` 引入整份 CSS。主 bundle 1,099KB（gzip 345KB）→ 117KB（gzip 44KB）。`@element-plus/icons-vue` 套件還在 package.json，之後要用圖示要在元件裡自己 import。**新增頁面直接寫 `<el-xxx>` 就好，不用 import，也不要再改回全域 `app.use(ElementPlus)`**；`ElMessage`／`ElMessageBox` 照舊從 `element-plus` import
    - **伺服器喚醒中提示**（`utils/serverWake.js`）：`api`／`authApi` 兩個 axios instance 都掛 `trackSlowRequests()`，有任何請求超過 4 秒還沒回來，`App.vue` 最上方顯示「伺服器喚醒中，第一次連線可能需要 30～60 秒，請稍候…」，全部請求結束就收起來。tracking 的 interceptor 要比 401 重試的 interceptor 先掛，重試時計數才不會多算
    - 2026/12/31 驗證：無頭 Chrome 用正式 build 逐頁載入 17 個頁面（含管理頁，用管理者帳號的 `prev_refresh_token` 備用欄位暫時發 10 分鐘測試 token，驗完已還原原值），全部沒有未解析的 `<el-*>` 標籤、沒有 JS 例外或 console 錯誤，截圖確認樣式正常；用 CDP 把 `/status` 延遲 8 秒模擬冷啟動，2 秒時沒有提示、6 秒時出現、請求回來後消失。另外確認正式環境 Render 前面的 Cloudflare 已經有 brotli 壓縮，不用另外加 gzip
156. #153 上線後正式環境 `/auth/token`、`/auth/refresh`、`/auth/logout` 回 405（拿到的是前端 index.html）→ Vercel 專案用的是 repo 根目錄 `vercel.json`（`experimentalServices`：frontend + backend 兩個 service），`frontend/vercel.json` 裡的 rewrite 完全不會被讀到；SPA 深層連結本來就由 services 的 vite 設定處理，所以之前沒發現。修正：三支 rewrite 搬到根目錄 `vercel.json` 頂層 `rewrites`。部署後實測：`POST /auth/refresh` 沒帶 cookie → 後端回 401 JSON、`POST /auth/logout` 回應的 `Set-Cookie: ft_rt=...; Path=/auth; HttpOnly; Secure; SameSite=Strict` 有經過 Vercel 帶回來、`/admin/users` 深層連結仍是 200。上線到修正之間約 10 分鐘，這段時間打開網站的人會被導回登入頁、且登入會失敗（舊版 localStorage 的 refresh token 也在那次失敗的 refresh 後被前端刪掉，這些人要重新登入一次）。`frontend/vercel.json` 現在沒有作用，之後改 Vercel 設定一律改根目錄那份
