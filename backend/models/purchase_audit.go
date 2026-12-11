package models

import "time"

// PurchaseAudit 記錄擴充功能「檢查花費金額」實際替換過的訂單（見 CLAUDE.md #152），
// 給管理者在 /admin/maintenance 查看哪些人的哪張訂單被舊版少算／多算、修正前後各多少。
// 只在金額或明細筆數真的有變動時才會寫入。
type PurchaseAudit struct {
	ID          uint      `gorm:"primaryKey" json:"id"`
	UserID      uint      `gorm:"index;not null" json:"user_id"`
	EntryID     string    `gorm:"not null" json:"entry_id"`
	AccountKey  string    `gorm:"not null;default:''" json:"-"`
	BeforeTotal int       `json:"before_total"`
	AfterTotal  int       `json:"after_total"`
	BeforeItems int       `json:"before_items"`
	AfterItems  int       `json:"after_items"`
	CreatedAt   time.Time `json:"created_at"`
}
