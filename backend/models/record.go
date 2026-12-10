package models

import "time"

type Record struct {
	ID            uint      `gorm:"primaryKey" json:"id"`
	UserID        uint      `gorm:"index;not null" json:"user_id"`
	User          User      `gorm:"foreignKey:UserID" json:"-"`
	OrderID       string    `gorm:"index" json:"order_id"`
	AccountKey    string    `gorm:"not null;default:''" json:"-"` // 哪個 Fortune 帳號抓的，見 FortuneAccount；舊資料是空字串
	Group         string    `json:"group"`
	SingleNumber  int       `json:"single_number"`
	SingleName    string    `json:"single_name"`
	LotteryRound  int       `json:"lottery_round"`
	MemberName    string    `gorm:"not null" json:"member_name"`
	EventDate     string    `gorm:"not null" json:"event_date"`
	Session       string    `gorm:"not null" json:"session"`
	AppliedCount  int       `gorm:"not null" json:"applied_count"`
	WonCount      int       `gorm:"not null" json:"won_count"`
	SourceURL     string    `gorm:"uniqueIndex:idx_records_source_url,where:source_url <> ''" json:"source_url"`
	ScrapedAt     time.Time `json:"scraped_at"`
}
