package models

import "time"

type SignEvent struct {
	ID           uint   `gorm:"primaryKey" json:"id"`
	UserID       uint   `gorm:"index;not null" json:"user_id"`
	OrderID      string `gorm:"index" json:"order_id"`
	AccountKey   string `gorm:"not null;default:''" json:"-"` // 同 FullRecord.AccountKey
	Group        string `json:"group"`
	SingleNumber int    `json:"single_number"`
	SingleName   string `json:"single_name"`
	EventKey     string `gorm:"not null;default:''" json:"event_key"` // 同 FullRecord.EventKey
	EventType    string `json:"event_type"`
	Venue        string `json:"venue"`
	EventDate    string `json:"event_date"`
	MemberName   string `json:"member_name"`
	AppliedCount int    `json:"applied_count"` // 張數，見 FullRecord.AppliedCount
	// SerialsPerEntry 同 FullRecord.SerialsPerEntry（簽名會常見 1 口 3～4 張）
	SerialsPerEntry int `gorm:"not null;default:0" json:"serials_per_entry"`
	WonCount        int `json:"won_count"`
	// Pending 意義跟 FullRecord 一樣，見那邊的說明。
	Pending      bool      `gorm:"default:false" json:"pending"`
	LotteryRound float64   `json:"lottery_round"`
	ScrapedAt    time.Time `json:"scraped_at"`
}
