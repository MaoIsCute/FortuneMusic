package handlers

import (
	"net/http"
	"regexp"
	"strings"
	"time"

	"fortune-tracker/db"
	"fortune-tracker/models"

	"github.com/gin-gonic/gin"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"
)

// fortuneAccountInput 是擴充功能每次上傳資料時一起帶的「目前登入的 Fortune 帳號」，
// 嵌入各上傳端點的 request struct 使用。
type fortuneAccountInput struct {
	AccountKey  string `json:"account_key"`  // 登入 email 轉小寫後的 SHA-256（hex）
	AccountHint string `json:"account_hint"` // 遮罩過的 email，例 "s***@gmail.com"
}

var accountKeyRe = regexp.MustCompile(`^[0-9a-f]{64}$`)

// bindFortuneAccount 確認這個 Fortune 帳號可以給這個 Tracker 使用者用：
//   - 還沒被任何人綁定 → 綁定給這個使用者
//   - 已經綁定給這個使用者 → 通過
//   - 已經綁定給其他使用者 → 回 409 擋下（一個 Fortune 帳號全站只能有一份資料，見 models.FortuneAccount）
//
// 失敗時已經寫好錯誤回應，呼叫端拿到 ok=false 直接 return。
func bindFortuneAccount(c *gin.Context, userID uint, in fortuneAccountInput) (key string, ok bool) {
	key = strings.ToLower(strings.TrimSpace(in.AccountKey))
	if !accountKeyRe.MatchString(key) {
		c.JSON(http.StatusBadRequest, gin.H{
			"error":   "account_missing",
			"message": "無法辨識目前登入的 Fortune 帳號，請確認已登入 fortunemusic.jp 後再試",
		})
		return "", false
	}
	hint := strings.TrimSpace(in.AccountHint)
	if len(hint) > 100 {
		hint = hint[:100]
	}

	now := time.Now()
	// 先嘗試插入，撞到唯一鍵（已經有人綁定）就什麼都不做，再讀回目前的綁定——
	// 兩個請求同時搶同一個帳號時，資料庫的唯一索引保證只有一個會成功
	db.DB.Clauses(clause.OnConflict{DoNothing: true}).Create(&models.FortuneAccount{
		AccountKey: key, UserID: userID, Hint: hint, CreatedAt: now, LastSeenAt: now,
	})
	var acc models.FortuneAccount
	if err := db.DB.Where("account_key = ?", key).First(&acc).Error; err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "讀取 Fortune 帳號綁定失敗"})
		return "", false
	}
	if acc.UserID != userID {
		c.JSON(http.StatusConflict, gin.H{
			"error":   "account_bound_other",
			"message": "這個 Fortune 帳號已經連結到其他 Fortune Tracker 帳號，無法同步。如需轉移請聯絡管理者",
		})
		return "", false
	}
	updates := map[string]any{"last_seen_at": now}
	if hint != "" && hint != acc.Hint {
		updates["hint"] = hint
	}
	db.DB.Model(&acc).Updates(updates)
	return key, true
}

// accountRowFilter 是「這個 Fortune 帳號的資料，加上還沒歸屬任何帳號的舊資料」的查詢條件。
// 舊資料（帳號綁定功能上線前抓的）account_key 是空字串，第一次用新版同步時由當下的帳號認領，
// 見各上傳端點的 claim 邏輯
func accountRowFilter(q *gorm.DB, key string) *gorm.DB {
	return q.Where("account_key IN ?", []string{key, ""})
}

// claimLegacyRecords 把「這個 Fortune 帳號的抽選履歴上看得到的單號」底下、還沒歸屬帳號的舊個握紀錄
// 標成這個帳號（見 CLAUDE.md #150）。個握單號本身就是帳號專屬的，同步時列表頁出現的單號一定屬於當下登入的帳號，
// 所以每個帳號各自同步一次後，舊紀錄就會全部歸到正確的帳號。
// 沒帶帳號（舊版擴充功能）、或帳號沒有綁定給這個使用者時什麼都不做——這裡不負責綁定，綁定由 claim／push 端點處理。
func claimLegacyRecords(userID uint, accountKey string, orderIDs []string) {
	key := strings.ToLower(strings.TrimSpace(accountKey))
	if !accountKeyRe.MatchString(key) || len(orderIDs) == 0 {
		return
	}
	var n int64
	db.DB.Model(&models.FortuneAccount{}).Where("account_key = ? AND user_id = ?", key, userID).Count(&n)
	if n == 0 {
		return
	}
	db.DB.Model(&models.Record{}).
		Where("user_id = ? AND account_key = '' AND order_id IN ?", userID, orderIDs).
		Update("account_key", key)
}

// ClaimFortuneAccount 讓擴充功能在開始抓取前先確認帳號能不能用，被擋的話不用跑完整段抓取才知道。
// 上傳端點本身也都會再檢查一次（這裡只是提早告知，不是唯一防線）。
func ClaimFortuneAccount(c *gin.Context) {
	var req struct {
		ScrapeToken string `json:"scrape_token" binding:"required"`
		fortuneAccountInput
	}
	if err := c.ShouldBindJSON(&req); err != nil {
		c.JSON(http.StatusBadRequest, gin.H{"error": "請提供 scrape_token"})
		return
	}
	var user models.User
	if err := db.DB.Where("scrape_token = ?", req.ScrapeToken).First(&user).Error; err != nil {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "無效的 scrape token"})
		return
	}
	if _, ok := bindFortuneAccount(c, user.ID, req.fortuneAccountInput); !ok {
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}

// GetMyFortuneAccounts 列出目前使用者綁定的 Fortune 帳號（遮罩過的 email），給同步工具頁顯示。
func GetMyFortuneAccounts(c *gin.Context) {
	var accs []models.FortuneAccount
	db.DB.Where("user_id = ?", getUserID(c)).Order("created_at").Find(&accs)
	c.JSON(http.StatusOK, accs)
}

// DeleteFortuneAccount（管理者）解除某個 Fortune 帳號的綁定。已經抓進來的資料留在原使用者底下不動，
// 之後誰先用這個 Fortune 帳號同步就綁給誰。
func DeleteFortuneAccount(c *gin.Context) {
	if !checkAdmin(c) {
		return
	}
	res := db.DB.Where("id = ?", c.Param("id")).Delete(&models.FortuneAccount{})
	if res.Error != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "解除綁定失敗"})
		return
	}
	if res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "找不到這個綁定"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"ok": true})
}
