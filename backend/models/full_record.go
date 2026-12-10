package models

import "time"

type FullRecord struct {
	ID           uint   `gorm:"primaryKey" json:"id"`
	UserID       uint   `gorm:"index;not null" json:"user_id"`
	User         User   `gorm:"foreignKey:UserID" json:"-"`
	OrderID      string `gorm:"index" json:"order_id"`
	// AccountKey 是哪個 Fortune 帳號抓的（見 FortuneAccount）。order_id 本身不含帳號資訊，同一個 Tracker
	// 使用者的兩個 Fortune 帳號抽到同一場同一成員同一抽時 order_id 會一樣，要靠這欄分開；舊資料是空字串
	AccountKey string `gorm:"not null;default:''" json:"-"`
	Group        string `json:"group"`
	SingleNumber int    `json:"single_number"`
	SingleName   string `json:"single_name"`
	// EventKey 是 forTUNE meets 的活動代號（單曲 "43rd"、專輯 "5thAL"），全握活動真正的身分：
	// 專輯的 single_number 一律是 0，同一團體有第二張全握專輯時只能靠這欄區分（見 CLAUDE.md #146）
	EventKey     string `gorm:"not null;default:''" json:"event_key"`
	EventType    string `gorm:"not null" json:"event_type"` // 実体 / 線上
	Venue        string `json:"venue"`                      // 東京 / 地方 (実体 only)
	EventDate    string `gorm:"not null" json:"event_date"`
	Session      string `gorm:"not null" json:"session"`
	MemberName   string `gorm:"not null" json:"member_name"`
	// AppliedCount 是用掉的序號數（張數）：history2 的 item.count 是張數不是口數，握手會 1 口 = 1 張所以以前看不出差別
	AppliedCount int `gorm:"not null" json:"applied_count"`
	// SerialsPerEntry 是這個獎項 1 口要幾張（活動設定檔 awards[].serialCount），口數 = AppliedCount ÷ SerialsPerEntry；
	// 0 = 不知道（擴充功能 3.5 之前抓的），重新全握同步會補上
	SerialsPerEntry int `gorm:"not null;default:0" json:"serials_per_entry"`
	WonCount        int `gorm:"not null" json:"won_count"`
	// Pending 是這場抽選還沒開獎（來源網站 resultInfo 是 null）。true 時 WonCount 只是暫時的
	// 0，不代表真的落選，統計端點的中選率計算要排除 Pending 的記錄，不然會被當成確定落選拉低
	// 分母；等使用者之後重新同步、resultInfo 有值了才會轉回 false 並補上真正的 WonCount。
	Pending      bool      `gorm:"default:false" json:"pending"`
	LotteryRound float64   `json:"lottery_round"`
	SourceURL    string    `json:"source_url"`
	ScrapedAt    time.Time `json:"scraped_at"`
}
