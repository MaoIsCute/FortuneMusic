package models

// PriceTier 記錄「從某張單曲開始，握手券單價變成多少」的級距設定（例：乃木坂46 從 34 單開始
// 是 2000 日圓、之前是 1900），不是每張單曲各自登記一筆——這樣之後新單曲上線只要還沒漲價，
// 不用每次都手動登記，自動沿用最新的級距。查詢時找「該團體裡 from_single_number 小於等於
// 目前單曲號、且最接近」的那一筆。
//
// EventKey 不是空字串時，這筆是「指定活動」的單價（例：乃木坂 5thAL 一張 3000），只套用在那個活動，
// 優先於級距；全握專輯的 single_number 都是 0、沒辦法用級距表示，一律用這種方式登記（from 存 0）。
type PriceTier struct {
	ID               uint   `gorm:"primaryKey" json:"id"`
	Group            string `gorm:"uniqueIndex:idx_price_tier_group_from_event;not null" json:"group"`
	FromSingleNumber int    `gorm:"uniqueIndex:idx_price_tier_group_from_event;not null" json:"from_single_number"`
	EventKey         string `gorm:"uniqueIndex:idx_price_tier_group_from_event;not null;default:''" json:"event_key"`
	UnitPrice        int    `gorm:"not null" json:"unit_price"`
}
