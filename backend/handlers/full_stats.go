package handlers

import (
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"fortune-tracker/db"
	"fortune-tracker/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
)

// 場地→地區對照表（関東/地方）。実体場地目前只出現過這幾種，新場地上線後需要在這裡補一筆。
var kantoVenues = []string{"幕張メッセ", "パシフィコ横浜", "東京", "東京ビッグサイト"}
var regionalVenues = []string{"京都パルスプラザ", "ポートメッセなごや", "地方", "インテックス大阪"}

func venueRegionCaseSQL() string {
	quote := func(vs []string) string {
		parts := make([]string, len(vs))
		for i, v := range vs {
			parts[i] = "'" + v + "'"
		}
		return strings.Join(parts, ",")
	}
	return fmt.Sprintf(`CASE WHEN venue IN (%s) THEN '関東' WHEN venue IN (%s) THEN '地方' ELSE 'その他' END`,
		quote(kantoVenues), quote(regionalVenues))
}

// albumScope 決定統計要不要包含全握專輯（single_number = 0，例：乃木坂 5thAL）：專輯全握的中選率跟一般
// 單曲全握完全不同，混在一起會讓總覽／類型／地區／成員統計失去參考價值，所以預設排除，另外用
// ?album=only 單獨查（前端「專輯全握」區塊），?album=all 才是兩者合計
func albumScope(q *gorm.DB, c *gin.Context) *gorm.DB {
	switch c.Query("album") {
	case "only":
		return q.Where("single_number = 0")
	case "all":
		return q
	default:
		return q.Where("single_number > 0")
	}
}

func GetFullOverallStats(c *gin.Context) {
	userID := getUserID(c)

	var overall struct {
		TotalApplied int `json:"total_applied"`
		TotalWon     int `json:"total_won"`
	}
	albumScope(db.DB.Model(&models.FullRecord{}), c).
		Where("user_id = ? AND pending = ?", userID, false).
		Select("COALESCE(SUM(applied_count),0) as total_applied, COALESCE(SUM(won_count),0) as total_won").
		Scan(&overall)

	type TypeVenueRow struct {
		EventType    string  `json:"event_type"`
		Venue        string  `json:"venue"`
		TotalApplied int     `json:"total_applied"`
		TotalWon     int     `json:"total_won"`
		WinRate      float64 `json:"win_rate"`
	}
	var byType []TypeVenueRow
	albumScope(db.DB.Model(&models.FullRecord{}), c).
		Where("user_id = ? AND pending = ?", userID, false).
		Select("event_type, venue, SUM(applied_count) as total_applied, SUM(won_count) as total_won, "+
			"ROUND(SUM(won_count)::numeric / NULLIF(SUM(applied_count),0) * 100, 1) as win_rate").
		Group("event_type, venue").
		Order("event_type, venue").
		Scan(&byType)

	c.JSON(http.StatusOK, gin.H{
		"overall": overall,
		"by_type": byType,
	})
}

func GetFullStatsByMember(c *gin.Context) {
	userID := getUserID(c)

	query := albumScope(db.DB.Model(&models.FullRecord{}).Where("user_id = ? AND pending = ?", userID, false), c)
	if grp := c.Query("group"); grp != "" {
		query = query.Where(`"group" = ?`, grp)
	}
	if et := c.Query("event_type"); et != "" {
		query = query.Where("event_type = ?", et)
	}
	if v := c.Query("venue"); v != "" {
		query = query.Where("venue = ?", v)
	}
	if region := c.Query("region"); region != "" {
		query = query.Where(venueRegionCaseSQL()+" = ?", region)
	}

	type Row struct {
		Group        string  `json:"group"`
		MemberName   string  `json:"member_name"`
		TotalApplied int     `json:"total_applied"`
		TotalWon     int     `json:"total_won"`
		WinRate      float64 `json:"win_rate"`
	}
	var rows []Row
	query.Select(`"group", member_name, SUM(applied_count) as total_applied, SUM(won_count) as total_won, ` +
		`ROUND(SUM(won_count)::numeric / NULLIF(SUM(applied_count),0) * 100, 1) as win_rate`).
		Group(`"group", member_name`).
		Order("total_applied DESC").
		Scan(&rows)

	c.JSON(http.StatusOK, rows)
}

func GetFullDetailStats(c *gin.Context) {
	userID := getUserID(c)
	writeFullDetailStats(c, db.DB.Model(&models.FullRecord{}).Where("user_id = ? AND pending = ?", userID, false))
}

// writeFullDetailStats 是成員詳細分析的共用查詢（個人版 GetFullDetailStats、全員版 GetGlobalFullDetailStats
// 只差在 base 有沒有篩 user_id）。可以用成員（member）或單曲（group + event_key）其中一個或兩個一起篩：
// 只篩單曲時，前端會把同一張單的每個成員各自列成一列。單曲用活動代號 event_key 篩（專輯的 single_number
// 都是 0，同一團體兩張專輯只能靠代號分開，見 #146）；single_number 參數保留給舊版前端相容
func writeFullDetailStats(c *gin.Context, query *gorm.DB) {
	type Row struct {
		Group        string  `json:"group"`
		SingleNumber int     `json:"single_number"`
		SingleName   string  `json:"single_name"`
		EventKey     string  `json:"event_key"`
		MemberName   string  `json:"member_name"`
		Venue        string  `json:"venue"`
		Session      string  `json:"session"`
		LotteryRound float64 `json:"lottery_round"`
		TotalApplied int     `json:"total_applied"`
		TotalWon     int     `json:"total_won"`
	}

	member := c.Query("member")
	// 專輯的 single_number 是 0（全握專輯，例：乃木坂 5thAL），所以要看「有沒有帶這個參數」，
	// 不能用 > 0 判斷，否則選專輯時會被當成沒選單曲
	snStr := c.Query("single_number")
	singleNumber, snErr := strconv.Atoi(snStr)
	hasSingle := snStr != "" && snErr == nil && singleNumber >= 0
	eventKey := c.Query("event_key")
	if member == "" && !hasSingle && eventKey == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 member 或 event_key"})
		return
	}
	if member != "" {
		query = query.Where("member_name LIKE ?", "%"+member+"%")
	}
	if grp := c.Query("group"); grp != "" {
		query = query.Where(`"group" = ?`, grp)
	}
	if hasSingle {
		query = query.Where("single_number = ?", singleNumber)
	}
	if eventKey != "" {
		query = query.Where("event_key = ?", eventKey)
	}
	if et := c.Query("event_type"); et != "" {
		query = query.Where("event_type = ?", et)
	}
	if v := c.Query("venue"); v != "" {
		query = query.Where("venue = ?", v)
	}
	if region := c.Query("region"); region != "" {
		query = query.Where(venueRegionCaseSQL()+" = ?", region)
	}

	var rows []Row
	query.Select(`"group", single_number, single_name, event_key, member_name, venue, session, lottery_round, SUM(applied_count) as total_applied, SUM(won_count) as total_won`).
		Group(`"group", single_number, single_name, event_key, member_name, venue, session, lottery_round`).
		Order("single_number ASC, member_name ASC, venue ASC, session ASC, lottery_round ASC").
		Scan(&rows)

	c.JSON(http.StatusOK, rows)
}

func GetFullStatsByRegion(c *gin.Context) {
	userID := getUserID(c)

	type Row struct {
		Region       string  `json:"region"`
		TotalApplied int     `json:"total_applied"`
		TotalWon     int     `json:"total_won"`
		WinRate      float64 `json:"win_rate"`
	}

	query := albumScope(db.DB.Model(&models.FullRecord{}).Where("user_id = ? AND event_type = '実体' AND pending = ?", userID, false), c)
	if grp := c.Query("group"); grp != "" {
		query = query.Where(`"group" = ?`, grp)
	}

	regionExpr := venueRegionCaseSQL()
	var rows []Row
	query.Select(regionExpr+` as region, SUM(applied_count) as total_applied, SUM(won_count) as total_won, `+
		"ROUND(SUM(won_count)::numeric / NULLIF(SUM(applied_count),0) * 100, 1) as win_rate").
		Group(regionExpr).
		Order("region").
		Scan(&rows)

	c.JSON(http.StatusOK, rows)
}

func GetFullStatsBySingle(c *gin.Context) {
	userID := getUserID(c)
	writeFullStatsBySingle(c, db.DB.Model(&models.FullRecord{}).Where("user_id = ? AND pending = ?", userID, false))
}

// writeFullStatsBySingle 是依單曲統計的共用查詢（個人版 GetFullStatsBySingle、全員版 GetGlobalFullStatsBySingle）。
func writeFullStatsBySingle(c *gin.Context, q *gorm.DB) {
	type Row struct {
		Group        string  `json:"group"`
		SingleNumber int     `json:"single_number"`
		SingleName   string  `json:"single_name"`
		EventKey     string  `json:"event_key"`
		ReleaseDate  string  `json:"release_date"`
		TotalApplied int     `json:"total_applied"`
		TotalWon     int     `json:"total_won"`
		WinRate      float64 `json:"win_rate"`
	}
	var rows []Row
	if grp := c.Query("group"); grp != "" {
		q = q.Where(`full_records."group" = ?`, grp)
	}
	q.Joins(`LEFT JOIN titles t ON t."group" = full_records."group" AND t.single_number = full_records.single_number AND t.org_album_name = ''`).
		Select(`full_records."group", full_records.single_number, full_records.single_name, full_records.event_key, ` +
			`COALESCE(TO_CHAR(t.release_date, 'YYYY-MM-DD'), '') as release_date, ` +
			`SUM(full_records.applied_count) as total_applied, SUM(full_records.won_count) as total_won, ` +
			`ROUND(SUM(full_records.won_count)::numeric / NULLIF(SUM(full_records.applied_count),0) * 100, 1) as win_rate`).
		Group(`full_records."group", full_records.single_number, full_records.single_name, full_records.event_key, t.release_date`).
		Order(`full_records."group", full_records.single_number DESC`).
		Scan(&rows)

	c.JSON(http.StatusOK, rows)
}
