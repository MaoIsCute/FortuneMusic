package handlers

import (
	"net/http"
	"sort"
	"strconv"
	"strings"

	"fortune-tracker/db"
	"fortune-tracker/models"

	"github.com/gin-gonic/gin"
)

// loadPriceTiersByGroup 讀出所有級距設定，依團體分組並依 FromSingleNumber 由小到大排序，
// 供 resolveUnitPrice 用二分邏輯（由後往前找第一個 <= 目標單曲號的級距）查詢。
func loadPriceTiersByGroup() map[string][]models.PriceTier {
	var tiers []models.PriceTier
	db.DB.Find(&tiers)
	byGroup := map[string][]models.PriceTier{}
	for _, t := range tiers {
		byGroup[t.Group] = append(byGroup[t.Group], t)
	}
	for g := range byGroup {
		sort.Slice(byGroup[g], func(i, j int) bool {
			return byGroup[g][i].FromSingleNumber < byGroup[g][j].FromSingleNumber
		})
	}
	return byGroup
}

// resolveUnitPrice 先找「指定這個活動」（event_key 相同）的單價，沒有的話單曲再找
// 「該團體裡 from_single_number <= singleNumber 且最接近」的級距單價。查不到時 ok 回傳 false。
//
// 全握專輯的 single_number 都是 0（見 CLAUDE.md #140），價格也跟單曲不同（乃木坂 5thAL 一張 3000 円），
// 所以專輯只認指定活動的單價、不套級距；級距也只看沒有指定活動的那些（見 #146，
// 原本是用 from = 0 當「專輯單價」，同一團體只能有一個專輯價）
func resolveUnitPrice(byGroup map[string][]models.PriceTier, group string, singleNumber int, eventKey string) (price int, ok bool) {
	tiers := byGroup[group]
	if eventKey != "" {
		for _, t := range tiers {
			if t.EventKey == eventKey {
				return t.UnitPrice, true
			}
		}
	}
	if singleNumber == 0 {
		return 0, false
	}
	for i := len(tiers) - 1; i >= 0; i-- {
		if tiers[i].EventKey != "" || tiers[i].FromSingleNumber == 0 {
			continue
		}
		if tiers[i].FromSingleNumber <= singleNumber {
			return tiers[i].UnitPrice, true
		}
	}
	return 0, false
}

// GetPriceTiers 列出目前所有已登記的級距設定，管理者限定。
func GetPriceTiers(c *gin.Context) {
	if !checkAdmin(c) {
		return
	}
	var tiers []models.PriceTier
	db.DB.Order(`"group", from_single_number, event_key`).Find(&tiers)
	c.JSON(http.StatusOK, tiers)
}

// GetUnpricedSingles 列出全站有全握資料（握手、簽名會、商品抽選、序號快照，所有使用者）但找不到對應單價的
// 單曲／專輯，管理者限定。後台「全握價格設定」用這份清單讓管理者直接填單價：單曲送 from_single_number = 單曲號
// 的級距、專輯送 from 0 + event_key（指定活動的單價，見 resolveUnitPrice）。users 是有這張資料的使用者數，方便判斷優先補哪張
func GetUnpricedSingles(c *gin.Context) {
	if !checkAdmin(c) {
		return
	}
	type row struct {
		Group        string `json:"group"`
		SingleNumber int    `json:"single_number"`
		SingleName   string `json:"single_name"`
		EventKey     string `json:"event_key"`
		Users        int    `json:"users"`
	}
	var rows []row
	db.DB.Raw(`
		SELECT "group", single_number, event_key, MAX(single_name) AS single_name, COUNT(DISTINCT user_id) AS users
		FROM (
			SELECT "group", single_number, event_key, single_name, user_id FROM full_records
			UNION ALL SELECT "group", single_number, event_key, single_name, user_id FROM sign_events
			UNION ALL SELECT "group", single_number, event_key, single_name, user_id FROM full_serial_counts
			UNION ALL SELECT "group", single_number, event_key, '' AS single_name, user_id FROM prizes
		) s
		WHERE "group" <> ''
		GROUP BY "group", single_number, event_key
		ORDER BY "group", single_number DESC, event_key DESC`).Scan(&rows)

	tiers := loadPriceTiersByGroup()
	unpriced := []row{}
	for _, r := range rows {
		if _, ok := resolveUnitPrice(tiers, r.Group, r.SingleNumber, r.EventKey); !ok {
			unpriced = append(unpriced, r)
		}
	}
	c.JSON(http.StatusOK, unpriced)
}

// BulkSetPriceTiers 批次登記/更新級距設定（依 group+from_single_number+event_key upsert），管理者限定。
// 專輯一定要帶 event_key（from 0 又沒指定活動的級距不會被任何查價用到，直接跳過）
func BulkSetPriceTiers(c *gin.Context) {
	if !checkAdmin(c) {
		return
	}
	type tierEntry struct {
		Group            string `json:"group" binding:"required"`
		FromSingleNumber int    `json:"from_single_number"`
		EventKey         string `json:"event_key"`
		UnitPrice        int    `json:"unit_price"`
	}
	var req struct {
		Tiers []tierEntry `json:"tiers" binding:"required"`
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 tiers 陣列"})
		return
	}

	applied := 0
	for _, t := range req.Tiers {
		t.EventKey = strings.TrimSpace(t.EventKey)
		if t.Group == "" || t.UnitPrice <= 0 || (t.FromSingleNumber <= 0 && t.EventKey == "") {
			continue
		}
		if t.EventKey != "" {
			t.FromSingleNumber = 0 // 指定活動的單價跟級距無關，固定存 0，避免同一個活動登記出兩筆
		}
		var existing models.PriceTier
		if db.DB.Where(`"group" = ? AND from_single_number = ? AND event_key = ?`, t.Group, t.FromSingleNumber, t.EventKey).First(&existing).Error != nil {
			db.DB.Create(&models.PriceTier{Group: t.Group, FromSingleNumber: t.FromSingleNumber, EventKey: t.EventKey, UnitPrice: t.UnitPrice})
		} else {
			db.DB.Model(&existing).Update("unit_price", t.UnitPrice)
		}
		applied++
	}

	c.JSON(http.StatusOK, gin.H{"applied": applied})
}

// DeletePriceTier 刪除一筆級距設定，管理者限定。
func DeletePriceTier(c *gin.Context) {
	if !checkAdmin(c) {
		return
	}
	db.DB.Delete(&models.PriceTier{}, c.Param("id"))
	c.JSON(http.StatusOK, gin.H{"deleted": true})
}

type fullSpendingMember struct {
	// Kind 是這一列的來源："full"（握手會）、"sign"（簽名會）、"prize"（商品抽選，PrizeCode 是獎品代碼）
	Kind          string `json:"kind"`
	PrizeCode     string `json:"prize_code,omitempty"`
	MemberName    string `json:"member_name"`
	EventDate     string `json:"event_date"`
	Session       string `json:"session"`
	EventType     string `json:"event_type"` // 実体 / 線上
	Venue         string `json:"venue"`
	AppliedCount  int    `json:"applied_count"` // 張數（history2 的 count），口數 = 張數 ÷ SerialsPerEntry
	// SerialsPerEntry 1 口要幾張，0 = 不知道（擴充功能 3.5 之前抓的），前端退回固定換算表
	SerialsPerEntry int `json:"serials_per_entry"`
	EstimatedCost   int `json:"estimated_cost"`
}
type fullSpendingRound struct {
	LotteryRound  float64              `json:"lottery_round"`
	AppliedCount  int                  `json:"applied_count"`
	EstimatedCost int                  `json:"estimated_cost"`
	Members       []fullSpendingMember `json:"members"`
}
type fullSpendingSingle struct {
	SingleNumber int    `json:"single_number"`
	SingleName   string `json:"single_name"`
	EventKey     string `json:"event_key"`
	UnitPrice    int    `json:"unit_price"`
	HasPrice     bool   `json:"has_price"`
	AppliedCount int    `json:"applied_count"`
	// SerialCount 是實際登錄的序號數（used + unused，見 models.FullSerialCount）；
	// CostBasis 是這張單的花費用什麼算的："serial"（序號數 × 單價）或 "applied"（還沒有序號資料，退回應募口數 × 單價）
	SerialCount   int                 `json:"serial_count"`
	UsedCount     int                 `json:"used_count"`
	UnusedCount   int                 `json:"unused_count"`
	CostBasis     string              `json:"cost_basis"`
	EstimatedCost int                 `json:"estimated_cost"`
	Rounds        []fullSpendingRound `json:"rounds"`
}
type fullSpendingGroup struct {
	Group         string               `json:"group"`
	AppliedCount  int                  `json:"applied_count"`
	SerialCount   int                  `json:"serial_count"`
	EstimatedCost int                  `json:"estimated_cost"`
	Singles       []fullSpendingSingle `json:"singles"`
}

// GetFullSpendingTree 全握花費。單曲層的花費 = 實際登錄的序號數（history2 的 used + unused）× 單曲單價：
// 一組序號就是一張買了的 CD，沒拿去應募的序號（unused）一樣花了錢，所以比「應募口數 × 單價」準。
// 還沒有序號資料的單曲（擴充功能 3.3 之前抓的、還沒重新同步）退回用應募口數估算，CostBasis 標示是哪一種。
// 抽次／成員層沒有序號的細分資料，只顯示應募口數（花費欄位維持口數估算，前端只在 applied 模式顯示）。
// 單曲沒有登記過價格時 HasPrice 為 false，EstimatedCost 維持 0，不計入上層加總（避免用 0 元誤導使用者以為真的免費）。
func GetFullSpendingTree(c *gin.Context) {
	userID := getUserID(c)

	var records []models.FullRecord
	// 同一抽次底下依 日期 → 部 → 成員 排，展開時看得出每一列是哪一場的第幾部
	// （event_date 已補零成 YYYY/MM/DD，字串排序就是日期先後；部數是「第N部」，10 部以上才會排錯，目前沒有）
	db.DB.Where("user_id = ?", userID).
		Order("single_number DESC, lottery_round ASC, event_date ASC, session ASC, member_name ASC").
		Find(&records)

	// 單曲／專輯一律用 (group, event_key) 當鍵：專輯的 single_number 都是 0，同一團體兩張專輯只能靠活動代號分開（見 #146）。
	// 序號數依這個鍵加總：同一個使用者可能綁定多個 Fortune 帳號，各帳號各有一份快照
	type serialAgg struct {
		used, unused int
		num          int
		name         string
	}
	type singleKey struct {
		group string
		event string
	}
	var serialRows []models.FullSerialCount
	db.DB.Where("user_id = ?", userID).Find(&serialRows)
	serials := map[singleKey]*serialAgg{}
	for _, s := range serialRows {
		k := singleKey{s.Group, s.EventKey}
		if serials[k] == nil {
			serials[k] = &serialAgg{num: s.SingleNumber, name: s.SingleName}
		}
		serials[k].used += s.UsedCount
		serials[k].unused += s.UnusedCount
	}

	priceTiers := loadPriceTiersByGroup()

	groupOrder := []string{}
	groupMap := map[string]*fullSpendingGroup{}
	singleOrder := map[string][]string{}
	singleMap := map[string]map[string]*fullSpendingSingle{}

	ensureSingle := func(g string, num int, eventKey, name string) *fullSpendingSingle {
		if _, ok := groupMap[g]; !ok {
			groupMap[g] = &fullSpendingGroup{Group: g}
			groupOrder = append(groupOrder, g)
			singleOrder[g] = []string{}
			singleMap[g] = map[string]*fullSpendingSingle{}
		}
		if _, ok := singleMap[g][eventKey]; !ok {
			price, hasPrice := resolveUnitPrice(priceTiers, g, num, eventKey)
			singleMap[g][eventKey] = &fullSpendingSingle{
				SingleNumber: num,
				SingleName:   name,
				EventKey:     eventKey,
				UnitPrice:    price,
				HasPrice:     hasPrice,
				Rounds:       []fullSpendingRound{},
			}
			singleOrder[g] = append(singleOrder[g], eventKey)
		}
		if singleMap[g][eventKey].SingleName == "" && name != "" {
			singleMap[g][eventKey].SingleName = name
		}
		return singleMap[g][eventKey]
	}

	for _, r := range records {
		g := r.Group
		single := ensureSingle(g, r.SingleNumber, r.EventKey, r.SingleName)
		grp := groupMap[g]

		cost := 0
		if single.HasPrice {
			cost = r.AppliedCount * single.UnitPrice
		}

		single.AppliedCount += r.AppliedCount
		single.EstimatedCost += cost
		grp.AppliedCount += r.AppliedCount

		var round *fullSpendingRound
		for i := range single.Rounds {
			if single.Rounds[i].LotteryRound == r.LotteryRound {
				round = &single.Rounds[i]
				break
			}
		}
		if round == nil {
			single.Rounds = append(single.Rounds, fullSpendingRound{LotteryRound: r.LotteryRound})
			round = &single.Rounds[len(single.Rounds)-1]
		}
		round.AppliedCount += r.AppliedCount
		round.EstimatedCost += cost
		round.Members = append(round.Members, fullSpendingMember{
			Kind:            "full",
			MemberName:      r.MemberName,
			EventDate:       r.EventDate,
			Session:         r.Session,
			EventType:       r.EventType,
			Venue:           r.Venue,
			AppliedCount:    r.AppliedCount,
			SerialsPerEntry: r.SerialsPerEntry,
			EstimatedCost:   cost,
		})
	}

	// 簽名會、商品抽選也是拿 CD 序號去應募的，張數一起算進「1抽」（使用者要求：抽次那列看的是真正用掉的張數）。
	// applied_count 本來就是張數（history2 的 count），不用再乘每口張數
	addToFirstRound := func(g string, num int, eventKey, name string, m fullSpendingMember) {
		single := ensureSingle(g, num, eventKey, name)
		cost := 0
		if single.HasPrice {
			cost = m.AppliedCount * single.UnitPrice
		}
		m.EstimatedCost = cost
		single.AppliedCount += m.AppliedCount
		single.EstimatedCost += cost
		groupMap[g].AppliedCount += m.AppliedCount

		idx := -1
		for i := range single.Rounds {
			if single.Rounds[i].LotteryRound == 1 {
				idx = i
				break
			}
		}
		if idx < 0 {
			// 1抽要排在最前面（其他抽次都是 1.5、2…）
			single.Rounds = append([]fullSpendingRound{{LotteryRound: 1}}, single.Rounds...)
			idx = 0
		}
		single.Rounds[idx].AppliedCount += m.AppliedCount
		single.Rounds[idx].EstimatedCost += cost
		single.Rounds[idx].Members = append(single.Rounds[idx].Members, m)
	}

	var signs []models.SignEvent
	db.DB.Where("user_id = ?", userID).
		Order("single_number DESC, event_date ASC, member_name ASC").
		Find(&signs)
	for _, s := range signs {
		addToFirstRound(s.Group, s.SingleNumber, s.EventKey, s.SingleName, fullSpendingMember{
			Kind:            "sign",
			MemberName:      s.MemberName,
			EventDate:       s.EventDate,
			EventType:       s.EventType,
			Venue:           s.Venue,
			AppliedCount:    s.AppliedCount,
			SerialsPerEntry: s.SerialsPerEntry,
		})
	}

	var prizes []models.Prize
	db.DB.Where("user_id = ?", userID).
		Order("single_number DESC, prize_code ASC, member_name ASC").
		Find(&prizes)
	for _, p := range prizes {
		addToFirstRound(p.Group, p.SingleNumber, p.EventKey, "", fullSpendingMember{
			Kind:            "prize",
			PrizeCode:       p.PrizeCode,
			MemberName:      p.MemberName,
			AppliedCount:    p.AppliedCount,
			SerialsPerEntry: p.SerialsPerEntry,
		})
	}

	// 有序號、但完全沒有應募紀錄的活動（序號都還沒拿去應募）也要列出來，它一樣花了錢
	for k, s := range serials {
		ensureSingle(k.group, s.num, k.event, s.name)
	}

	result := make([]fullSpendingGroup, 0, len(groupOrder))
	for _, g := range groupOrder {
		grp := groupMap[g]
		// 單曲號新的在前、專輯（0）最後，專輯之間依代號開頭的張數新的在前（5thAL 在 4thAL 前）；
		// 應募紀錄本來就是單曲號的順序，補進來的序號活動要重排
		sort.SliceStable(singleOrder[g], func(i, j int) bool {
			a, b := singleMap[g][singleOrder[g][i]], singleMap[g][singleOrder[g][j]]
			if (a.SingleNumber == 0) != (b.SingleNumber == 0) {
				return b.SingleNumber == 0
			}
			if a.SingleNumber != b.SingleNumber {
				return a.SingleNumber > b.SingleNumber
			}
			return leadingNumber(a.EventKey) > leadingNumber(b.EventKey)
		})
		for _, ek := range singleOrder[g] {
			single := singleMap[g][ek]
			if s, ok := serials[singleKey{g, ek}]; ok {
				single.UsedCount, single.UnusedCount = s.used, s.unused
				single.SerialCount = s.used + s.unused
				single.CostBasis = "serial"
				single.EstimatedCost = 0
				if single.HasPrice {
					single.EstimatedCost = single.SerialCount * single.UnitPrice
				}
			} else {
				single.CostBasis = "applied"
			}
			grp.SerialCount += single.SerialCount
			grp.EstimatedCost += single.EstimatedCost
			grp.Singles = append(grp.Singles, *single)
		}
		result = append(result, *grp)
	}

	c.JSON(http.StatusOK, result)
}

// leadingNumber 取出活動代號開頭的數字（"5thAL" → 5），專輯之間排序用；沒有數字回 0
func leadingNumber(s string) int {
	i := 0
	for i < len(s) && s[i] >= '0' && s[i] <= '9' {
		i++
	}
	n, _ := strconv.Atoi(s[:i])
	return n
}
