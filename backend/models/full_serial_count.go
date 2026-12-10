package models

import "time"

// FullSerialCount 是某個 Fortune 帳號在某個全握活動（單曲或專輯）登錄過的序號數量快照，
// 來源是 forTUNE meets `user/history2` 回應裡的 used（已應募）跟 unused（已登錄、還沒應募）兩個清單。
// 一組序號對應一張實際買的 CD，所以 used + unused 就是這個活動實際買了幾張，
// 全握花費用它乘上單價算花費（比應募口數準：沒拿去應募的序號一樣是花了錢的）。
//
// 每次全握同步都整份覆蓋（upsert），是快照不是歷史。EventKey 是活動代號（"43rd"、"5thAL"），
// 用它而不是 single_number 當鍵，因為專輯的 single_number 都是 0。
type FullSerialCount struct {
	ID           uint      `gorm:"primaryKey" json:"id"`
	UserID       uint      `gorm:"uniqueIndex:idx_full_serial_event;not null" json:"user_id"`
	AccountKey   string    `gorm:"uniqueIndex:idx_full_serial_event;not null;default:''" json:"-"` // 見 FortuneAccount
	Group        string    `gorm:"uniqueIndex:idx_full_serial_event" json:"group"`
	EventKey     string    `gorm:"uniqueIndex:idx_full_serial_event" json:"event_key"`
	SingleNumber int       `json:"single_number"`
	SingleName   string    `json:"single_name"`
	UsedCount    int       `json:"used_count"`
	UnusedCount  int       `json:"unused_count"`
	ScrapedAt    time.Time `json:"scraped_at"`
}
