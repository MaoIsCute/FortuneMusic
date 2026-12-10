package models

import "time"

// FortuneAccount 記錄「哪個 Fortune 帳號（fortunemusic.jp / forTUNE meets，兩邊是同一組會員帳號）
// 綁定到哪個 Fortune Tracker 使用者」。
//
// 規則：一個 Fortune 帳號在整個系統裡只能綁定一個 Tracker 使用者——第一個用它同步的使用者取得綁定，
// 之後其他使用者再用同一個 Fortune 帳號同步會被擋下（見 handlers.bindFortuneAccount），避免同一份
// 抽選資料在全站被存兩次、全員統計重複計算。一個 Tracker 使用者可以綁定多個 Fortune 帳號，
// 畫面上一律以 Tracker 使用者為單位加總。
//
// AccountKey 是登入 email 轉小寫後的 SHA-256（hex），由擴充功能計算，不存 email 原文；
// Hint 是遮罩過的 email（例 "s***@gmail.com"），只給管理者／使用者辨認是哪個帳號用。
type FortuneAccount struct {
	ID         uint      `gorm:"primaryKey" json:"id"`
	AccountKey string    `gorm:"uniqueIndex;not null" json:"-"`
	UserID     uint      `gorm:"index;not null" json:"user_id"`
	Hint       string    `json:"hint"`
	CreatedAt  time.Time `json:"created_at"`
	LastSeenAt time.Time `json:"last_seen_at"`
}
