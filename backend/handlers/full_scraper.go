package handlers

import (
	"fmt"
	"net/http"
	"strings"
	"time"

	"fortune-tracker/db"
	"fortune-tracker/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm/clause"
)

// GetFullReleaseDates 提供擴充功能全握抓取排序用的發售日期（來源是後台「單曲名稱」登記的 titles.release_date）：
// 擴充功能把單曲範圍跟該團體的全握專輯（例：乃木坂 5thAL）依發售日期由舊到新排序後依序抓取，沒有日期的放最後。
// 單曲以單曲號對應；專輯在 titles 裡 single_number = 0、以 org_album_name 為 key，回傳兩種名稱讓擴充功能自己比對。
func GetFullReleaseDates(c *gin.Context) {
	var req struct {
		ScrapeToken string `json:"scrape_token" binding:"required"`
		Group       string `json:"group" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 scrape_token 與 group"})
		return
	}
	var user models.User
	if err := db.DB.Where("scrape_token = ?", req.ScrapeToken).First(&user).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "無效的 scrape token"})
		return
	}

	type albumDate struct {
		Name        string `json:"name"`
		OrgName     string `json:"org_name"`
		ReleaseDate string `json:"release_date"`
	}
	var titles []models.Title
	db.DB.Where(`"group" = ? AND release_date IS NOT NULL`, req.Group).Find(&titles)
	singles := map[int]string{}
	albums := []albumDate{}
	for _, t := range titles {
		d := t.ReleaseDate.Format("2006-01-02")
		if t.SingleNumber > 0 {
			singles[t.SingleNumber] = d
		} else {
			albums = append(albums, albumDate{Name: t.SingleName, OrgName: t.OrgAlbumName, ReleaseDate: d})
		}
	}
	c.JSON(http.StatusOK, gin.H{"singles": singles, "albums": albums})
}

// isSignOrderID 判斷 order_id 是不是簽名會（單一成員 "_sign" 或全員參加 "_allsign"），
// 不是的話就當成一般全握（FullRecord）處理。
func isSignOrderID(orderID string) bool {
	return strings.Contains(orderID, "_sign") || strings.Contains(orderID, "_allsign")
}

// PrizePayload 是「商品抽選」類獎品（生寫/海報等）的上傳格式，見 models.Prize 的說明。
type PrizePayload struct {
	Group        string `json:"group"`
	SingleNumber int    `json:"single_number"`
	EventKey     string `json:"event_key"` // 活動代號（擴充功能 3.6 起才有），見 models.FullRecord.EventKey
	PrizeCode    string `json:"prize_code"`
	MemberName   string `json:"member_name"`
	AppliedCount int    `json:"applied_count"`
	// SerialsPerEntry 1 口要幾張（擴充功能 3.5 起才有，0 = 不知道），見 models.FullRecord.SerialsPerEntry
	SerialsPerEntry int `json:"serials_per_entry"`
}

// SerialPayload 是某個全握活動登錄過的序號數量（history2 的 used / unused 清單長度），見 models.FullSerialCount。
type SerialPayload struct {
	Group        string `json:"group"`
	SingleNumber int    `json:"single_number"`
	SingleName   string `json:"single_name"`
	EventKey     string `json:"event_key"`
	UsedCount    int    `json:"used_count"`
	UnusedCount  int    `json:"unused_count"`
}

func PushFullRecords(c *gin.Context) {
	type FullPayload struct {
		OrderID      string  `json:"order_id"`
		Group        string  `json:"group"`
		SingleNumber int     `json:"single_number"`
		SingleName   string  `json:"single_name"`
		EventKey     string  `json:"event_key"` // 活動代號（擴充功能 3.6 起才有），見 models.FullRecord.EventKey
		EventType    string  `json:"event_type"`
		Venue        string  `json:"venue"`
		EventDate    string  `json:"event_date"`
		Session      string  `json:"session"`
		MemberName   string  `json:"member_name"`
		AppliedCount int     `json:"applied_count"`
		WonCount     int     `json:"won_count"`
		Pending      bool    `json:"pending"`
		LotteryRound float64 `json:"lottery_round"`
		SourceURL    string  `json:"source_url"`
		// SerialsPerEntry 1 口要幾張（擴充功能 3.5 起才有，0 = 不知道），見 models.FullRecord.SerialsPerEntry
		SerialsPerEntry int `json:"serials_per_entry"`
	}
	var req struct {
		ScrapeToken string         `json:"scrape_token" binding:"required"`
		Records     []FullPayload  `json:"records"`
		Prizes      []PrizePayload  `json:"prizes"`
		Serials     []SerialPayload `json:"serials"`
		fortuneAccountInput
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 scrape_token 與 records"})
		return
	}
	if len(req.Records) == 0 && len(req.Prizes) == 0 && len(req.Serials) == 0 {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 records、prizes 或 serials"})
		return
	}

	var user models.User
	if err := db.DB.Where("scrape_token = ?", req.ScrapeToken).First(&user).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "無效的 scrape token"})
		return
	}
	accountKey, ok := bindFortuneAccount(c, user.ID, req.fortuneAccountInput)
	if !ok {
		return
	}

	// event_date 補零成 "YYYY/MM/DD"，讓字串排序/範圍比較等於真正的日期先後順序，見 CLAUDE.md #123
	for i := range req.Records {
		req.Records[i].EventDate = normalizeEventDate(req.Records[i].EventDate)
		req.Records[i].EventKey = resolveEventKey(req.Records[i].EventKey, req.Records[i].SingleNumber)
	}
	for i := range req.Prizes {
		req.Prizes[i].EventKey = resolveEventKey(req.Prizes[i].EventKey, req.Prizes[i].SingleNumber)
	}

	now := time.Now()
	venueMap := loadVenueMap()
	titleMaps := loadTitleMap()
	// 全握/簽名會的 single_name 原本只是擴充功能端拿「目前掃描到第幾張單曲頁」湊出的空白模板
	// （例："17thシングル"，不含書名號標題），從來沒有查過 titles 表——個握/花費（PushRecords/
	// PushPurchases）早就有這個查表邏輯，全握這邊漏掉了。只處理單曲（single_number > 0），
	// 專輯（single_number = 0）的名稱是擴充功能 GROUP_FULL_ALBUMS 寫好的完整名稱，不用查表
	resolveSingleName := func(group string, singleNumber int, fallback string) string {
		if singleNumber > 0 {
			if corrected, ok := titleMaps.Singles[titleKey{Group: group, SingleNumber: singleNumber}]; ok {
				return corrected
			}
		}
		return fallback
	}

	// 先依 order_id 分流，批次查出已存在的記錄，避免在迴圈中逐筆查詢。
	// order_id 本身不含帳號資訊，同一個使用者的兩個 Fortune 帳號抽到同一場同一成員同一抽時會一樣，
	// 所以只找「這個帳號的」或「還沒歸屬帳號的舊資料」；兩種都有時以這個帳號自己的為準。
	// 舊資料被比對到時順便認領（account_key 改成這個帳號），之後就不會再被其他帳號比對到
	var signIDs, fullIDs []string
	for _, r := range req.Records {
		if isSignOrderID(r.OrderID) {
			signIDs = append(signIDs, r.OrderID)
		} else {
			fullIDs = append(fullIDs, r.OrderID)
		}
	}

	signMap := make(map[string]*models.SignEvent, len(signIDs))
	if len(signIDs) > 0 {
		var existing []models.SignEvent
		accountRowFilter(db.DB.Where("user_id = ? AND order_id IN ?", user.ID, signIDs), accountKey).Find(&existing)
		for i := range existing {
			if prev, ok := signMap[existing[i].OrderID]; ok && prev.AccountKey == accountKey {
				continue
			}
			signMap[existing[i].OrderID] = &existing[i]
		}
	}

	fullMap := make(map[string]*models.FullRecord, len(fullIDs))
	if len(fullIDs) > 0 {
		var existing []models.FullRecord
		accountRowFilter(db.DB.Where("user_id = ? AND order_id IN ?", user.ID, fullIDs), accountKey).Find(&existing)
		for i := range existing {
			if prev, ok := fullMap[existing[i].OrderID]; ok && prev.AccountKey == accountKey {
				continue
			}
			fullMap[existing[i].OrderID] = &existing[i]
		}
	}

	updated, skipped := 0, 0
	newSigns := map[string]models.SignEvent{}
	newFulls := map[string]models.FullRecord{}

	for _, r := range req.Records {
		if isSignOrderID(r.OrderID) {
			if existing, ok := signMap[r.OrderID]; ok {
				changed := map[string]any{}
				if existing.AccountKey != accountKey {
					changed["account_key"] = accountKey
				}
				if existing.AppliedCount != r.AppliedCount {
					changed["applied_count"] = r.AppliedCount
				}
				if existing.WonCount != r.WonCount {
					changed["won_count"] = r.WonCount
				}
				if existing.Pending != r.Pending {
					changed["pending"] = r.Pending
				}
				if r.EventKey != "" && existing.EventKey != r.EventKey {
					changed["event_key"] = r.EventKey
				}
				// 只在這次有讀到每口張數時才更新：活動設定檔讀失敗會送 0，不能把已知的值洗掉
				if r.SerialsPerEntry > 0 && existing.SerialsPerEntry != r.SerialsPerEntry {
					changed["serials_per_entry"] = r.SerialsPerEntry
				}
				if correctedName := resolveSingleName(existing.Group, existing.SingleNumber, r.SingleName); existing.SingleName != correctedName {
					changed["single_name"] = correctedName
				}
				// 簽名會場地資訊是否存在看 prizeInfo.date 有沒有帶 @場地——新版有帶，parseFullApiResults
				// 解析出來的 r.Venue 直接可用；舊版沒帶，r.Venue 會是空字串，才需要退回跟全握同一套
				// venueMap（group+單曲號+日期）反推，兩種都要接住，優先順序要跟新建那邊一致；
				// 線上場次（event_type != 実体）本來就沒有場地，不進這個 if（見 #121）
				if existing.Venue == "" && existing.EventType == "実体" {
					candidate := r.Venue
					if candidate == "" {
						candidate = venueMap[venueKey{Group: existing.Group, SingleNumber: existing.SingleNumber, EventDate: existing.EventDate}]
					}
					if candidate != "" {
						changed["venue"] = candidate
					}
				}
				if len(changed) > 0 {
					db.DB.Model(existing).Updates(changed)
					updated++
				} else {
					skipped++
				}
				continue
			}
			venue := r.Venue
			if venue == "" && r.EventType == "実体" {
				venue = venueMap[venueKey{Group: r.Group, SingleNumber: r.SingleNumber, EventDate: r.EventDate}]
			}
			newSigns[r.OrderID] = models.SignEvent{
				UserID:       user.ID,
				OrderID:      r.OrderID,
				AccountKey:   accountKey,
				Group:        r.Group,
				SingleNumber: r.SingleNumber,
				SingleName:   resolveSingleName(r.Group, r.SingleNumber, r.SingleName),
				EventKey:     r.EventKey,
				EventType:    r.EventType,
				Venue:        venue,
				EventDate:    r.EventDate,
				MemberName:   normalizeMember(r.MemberName),
				AppliedCount: r.AppliedCount,
				WonCount:     r.WonCount,
				Pending:      r.Pending,
				LotteryRound: r.LotteryRound,
				ScrapedAt:    now,

				SerialsPerEntry: r.SerialsPerEntry,
			}
			continue
		}

		if existing, ok := fullMap[r.OrderID]; ok {
			changed := map[string]any{}
			if existing.AccountKey != accountKey {
				changed["account_key"] = accountKey
			}
			if existing.AppliedCount != r.AppliedCount {
				changed["applied_count"] = r.AppliedCount
			}
			if existing.WonCount != r.WonCount {
				changed["won_count"] = r.WonCount
			}
			if existing.Pending != r.Pending {
				changed["pending"] = r.Pending
			}
			if r.EventKey != "" && existing.EventKey != r.EventKey {
				changed["event_key"] = r.EventKey
			}
			if r.SerialsPerEntry > 0 && existing.SerialsPerEntry != r.SerialsPerEntry {
				changed["serials_per_entry"] = r.SerialsPerEntry
			}
			if correctedName := resolveSingleName(existing.Group, existing.SingleNumber, r.SingleName); existing.SingleName != correctedName {
				changed["single_name"] = correctedName
			}
			if existing.Venue == "" && existing.EventType == "実体" {
				candidate := r.Venue
				if candidate == "" {
					candidate = venueMap[venueKey{Group: existing.Group, SingleNumber: existing.SingleNumber, EventDate: existing.EventDate}]
				}
				if candidate != "" {
					changed["venue"] = candidate
				}
			}
			if len(changed) > 0 {
				db.DB.Model(existing).Updates(changed)
				updated++
			} else {
				skipped++
			}
			continue
		}
		venue := r.Venue
		if venue == "" && r.EventType == "実体" {
			venue = venueMap[venueKey{Group: r.Group, SingleNumber: r.SingleNumber, EventDate: r.EventDate}]
		}
		newFulls[r.OrderID] = models.FullRecord{
			UserID:       user.ID,
			OrderID:      r.OrderID,
			AccountKey:   accountKey,
			Group:        r.Group,
			SingleNumber: r.SingleNumber,
			SingleName:   r.SingleName,
			EventKey:     r.EventKey,
			EventType:    r.EventType,
			Venue:        venue,
			EventDate:    r.EventDate,
			Session:      r.Session,
			MemberName:   normalizeMember(r.MemberName),
			AppliedCount: r.AppliedCount,
			WonCount:     r.WonCount,
			Pending:      r.Pending,
			LotteryRound: r.LotteryRound,
			SourceURL:    r.SourceURL,
			ScrapedAt:    now,

			SerialsPerEntry: r.SerialsPerEntry,
		}
	}

	newRecords := 0
	if len(newSigns) > 0 {
		batch := make([]models.SignEvent, 0, len(newSigns))
		for _, v := range newSigns {
			batch = append(batch, v)
		}
		if err := db.DB.Create(&batch).Error; err == nil {
			newRecords += len(batch)
		}
	}
	if len(newFulls) > 0 {
		batch := make([]models.FullRecord, 0, len(newFulls))
		for _, v := range newFulls {
			batch = append(batch, v)
		}
		if err := db.DB.Create(&batch).Error; err == nil {
			newRecords += len(batch)
		}
	}

	prizeNew, prizeUpdated, prizeSkipped := pushPrizes(user.ID, accountKey, req.Prizes, now)
	newRecords += prizeNew
	updated += prizeUpdated
	skipped += prizeSkipped

	pushSerialCounts(user.ID, accountKey, req.Serials, now)

	c.JSON(http.StatusOK, gin.H{
		"new_records": newRecords,
		"updated":     updated,
		"skipped":     skipped,
		"message":     fmt.Sprintf("完成！新增 %d 筆，更新 %d 筆，跳過 %d 筆", newRecords, updated, skipped),
	})
}

// pushSerialCounts 覆蓋這個 Fortune 帳號在各全握活動的序號數量快照（見 models.FullSerialCount）。
// 只算「筆數」不存序號本身，序號是兌換憑證，存下來沒有用處、外洩反而有風險。
func pushSerialCounts(userID uint, accountKey string, payload []SerialPayload, now time.Time) {
	for _, s := range payload {
		if s.Group == "" || s.EventKey == "" {
			continue
		}
		db.DB.Clauses(clause.OnConflict{
			Columns:   []clause.Column{{Name: "user_id"}, {Name: "account_key"}, {Name: "group"}, {Name: "event_key"}},
			DoUpdates: clause.AssignmentColumns([]string{"single_number", "single_name", "used_count", "unused_count", "scraped_at"}),
		}).Create(&models.FullSerialCount{
			UserID:       userID,
			AccountKey:   accountKey,
			Group:        s.Group,
			EventKey:     s.EventKey,
			SingleNumber: s.SingleNumber,
			SingleName:   s.SingleName,
			UsedCount:    s.UsedCount,
			UnusedCount:  s.UnusedCount,
			ScrapedAt:    now,
		})
	}
}

// resolveEventKey 補上沒帶活動代號的單曲（理論上 3.6 以上的擴充功能都會帶，這只是保險）；
// 專輯的代號沒有規則可推，沒帶就維持空字串
func resolveEventKey(eventKey string, singleNumber int) string {
	if eventKey == "" && singleNumber > 0 {
		return models.SingleEventKey(singleNumber)
	}
	return eventKey
}

// prizeKey 含 EventKey：prize_code 是通用代碼，同一團體兩張專輯（single_number 都是 0）要靠活動代號分開（見 #146）
type prizeKey struct {
	Group        string
	SingleNumber int
	EventKey     string
	PrizeCode    string
	MemberName   string
}

// pushPrizes 處理「商品抽選」類獎品申請（生寫/海報等，見 models.Prize 說明）。這類資料跟
// 握手/簽名會形狀不同：沒有 event_date/venue/session，也沒有中選/落選結果，item.count 是
// 目前累計總口數（不是這次新增的量），所以是 upsert（口數變了才更新），不是累加。
func pushPrizes(userID uint, accountKey string, payload []PrizePayload, now time.Time) (newCount, updated, skipped int) {
	if len(payload) == 0 {
		return
	}

	singleNumbers := make(map[int]bool, len(payload))
	for _, p := range payload {
		singleNumbers[p.SingleNumber] = true
	}
	nums := make([]int, 0, len(singleNumbers))
	for n := range singleNumbers {
		nums = append(nums, n)
	}

	// 跟全握同一套：只比對這個 Fortune 帳號的、或還沒歸屬帳號的舊資料（比對到就認領），
	// 兩種都有時以這個帳號自己的為準
	var existing []models.Prize
	accountRowFilter(db.DB.Where("user_id = ? AND single_number IN ?", userID, nums), accountKey).Find(&existing)
	existingMap := make(map[prizeKey]*models.Prize, len(existing))
	for i := range existing {
		e := &existing[i]
		k := prizeKey{e.Group, e.SingleNumber, e.EventKey, e.PrizeCode, e.MemberName}
		if prev, ok := existingMap[k]; ok && prev.AccountKey == accountKey {
			continue
		}
		existingMap[k] = e
	}

	newPrizes := map[prizeKey]models.Prize{}
	for _, p := range payload {
		member := normalizeMember(p.MemberName)
		key := prizeKey{p.Group, p.SingleNumber, p.EventKey, p.PrizeCode, member}
		if e, ok := existingMap[key]; ok {
			changed := map[string]any{}
			if e.AccountKey != accountKey {
				changed["account_key"] = accountKey
			}
			if e.AppliedCount != p.AppliedCount {
				changed["applied_count"] = p.AppliedCount
			}
			if p.SerialsPerEntry > 0 && e.SerialsPerEntry != p.SerialsPerEntry {
				changed["serials_per_entry"] = p.SerialsPerEntry
			}
			if len(changed) > 0 {
				db.DB.Model(e).Updates(changed)
				updated++
			} else {
				skipped++
			}
			continue
		}
		if _, ok := newPrizes[key]; ok {
			continue
		}
		newPrizes[key] = models.Prize{
			UserID:       userID,
			AccountKey:   accountKey,
			Group:        p.Group,
			SingleNumber: p.SingleNumber,
			EventKey:     p.EventKey,
			PrizeCode:    p.PrizeCode,
			MemberName:   member,
			AppliedCount: p.AppliedCount,
			ScrapedAt:    now,

			SerialsPerEntry: p.SerialsPerEntry,
		}
	}
	if len(newPrizes) > 0 {
		batch := make([]models.Prize, 0, len(newPrizes))
		for _, v := range newPrizes {
			batch = append(batch, v)
		}
		if err := db.DB.Create(&batch).Error; err == nil {
			newCount = len(batch)
		}
	}
	return
}

// GetPrizes 列出目前使用者所有「商品抽選」申請紀錄，依 (group, single_number, prize_code,
// member_name) 去重後每種組合只有一列，資料量小，不分頁。
func GetPrizes(c *gin.Context) {
	userID := getUserID(c)

	query := db.DB.Model(&models.Prize{}).Where("user_id = ?", userID)
	if grp := c.Query("group"); grp != "" {
		query = query.Where("\"group\" = ?", grp)
	}

	var rows []models.Prize
	query.Order("single_number DESC, prize_code ASC, member_name ASC").Find(&rows)

	c.JSON(http.StatusOK, gin.H{"data": rows})
}

// UpdatePrizeResult 讓使用者手動標記某筆商品抽選的中選結果（來源網站讀不到，只能自己記錄）。
// 只能改自己的紀錄，用 user_id 一起當 WHERE 條件，不靠只查 ID 再假設是本人的。
func UpdatePrizeResult(c *gin.Context) {
	userID := getUserID(c)

	var req struct {
		WonStatus string `json:"won_status"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 won_status"})
		return
	}
	if req.WonStatus != "" && req.WonStatus != "won" && req.WonStatus != "lost" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "won_status 只能是空字串、won 或 lost"})
		return
	}

	result := db.DB.Model(&models.Prize{}).
		Where("id = ? AND user_id = ?", c.Param("id"), userID).
		Update("won_status", req.WonStatus)
	if result.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "找不到這筆紀錄"})
		return
	}

	c.JSON(http.StatusOK, gin.H{"won_status": req.WonStatus})
}

func GetSignEvents(c *gin.Context) {
	userID := getUserID(c)

	page, pageSize := 1, 50
	fmt.Sscan(c.DefaultQuery("page", "1"), &page)
	fmt.Sscan(c.DefaultQuery("page_size", "50"), &pageSize)
	if pageSize > 100 {
		pageSize = 100
	}
	offset := (page - 1) * pageSize

	query := db.DB.Model(&models.SignEvent{}).Where("user_id = ?", userID)
	if grp := c.Query("group"); grp != "" {
		query = query.Where("\"group\" = ?", grp)
	}
	if m := c.Query("member"); m != "" {
		query = query.Where("member_name = ?", m)
	}
	if sn := c.Query("single_number"); sn != "" {
		query = query.Where("single_number = ?", sn)
	}
	if ek := c.Query("event_key"); ek != "" {
		query = query.Where("event_key = ?", ek)
	}

	var total int64
	query.Count(&total)

	var rows []models.SignEvent
	query.Order("event_date DESC, member_name ASC").
		Offset(offset).Limit(pageSize).Find(&rows)

	c.JSON(http.StatusOK, gin.H{"data": rows, "total": total})
}

func GetFullRecords(c *gin.Context) {
	userID := getUserID(c)

	page, pageSize := 1, 20
	fmt.Sscan(c.DefaultQuery("page", "1"), &page)
	fmt.Sscan(c.DefaultQuery("page_size", "20"), &pageSize)
	if pageSize > 100 {
		pageSize = 100
	}
	offset := (page - 1) * pageSize

	query := db.DB.Model(&models.FullRecord{}).Where("user_id = ?", userID)
	if grp := c.Query("group"); grp != "" {
		query = query.Where("\"group\" = ?", grp)
	}
	if m := c.Query("member"); m != "" {
		query = query.Where("member_name LIKE ?", "%"+m+"%")
	}
	if et := c.Query("event_type"); et != "" {
		query = query.Where("event_type = ?", et)
	}
	if v := c.Query("venue"); v != "" {
		query = query.Where("venue = ?", v)
	}
	if sn := c.Query("single_number"); sn != "" {
		query = query.Where("single_number = ?", sn)
	}
	if ek := c.Query("event_key"); ek != "" {
		query = query.Where("event_key = ?", ek)
	}
	if lr := c.Query("lottery_round"); lr != "" {
		query = query.Where("lottery_round = ?", lr)
	}

	var total int64
	query.Count(&total)

	var records []models.FullRecord
	query.Order("event_date DESC, session ASC, member_name ASC").
		Offset(offset).Limit(pageSize).Find(&records)

	c.JSON(http.StatusOK, gin.H{"data": records, "total": total})
}
