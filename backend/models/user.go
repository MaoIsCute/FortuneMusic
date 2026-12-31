package models

import "time"

type User struct {
	ID                 uint      `gorm:"primaryKey" json:"id"`
	GoogleID           string    `gorm:"uniqueIndex;not null" json:"google_id"`
	Email              string    `gorm:"uniqueIndex;not null" json:"email"`
	Name               string    `json:"name"`
	ScrapeToken        string    `gorm:"uniqueIndex" json:"-"`
	RefreshToken       string    `gorm:"index" json:"-"` // "h:" + SHA-256 hex，不存明文
	RefreshTokenExpiry time.Time `json:"-"`
	// 上一組 refresh token 的雜湊，輪替後只在 PrevRefreshTokenUntil 之前有效（多分頁同時 refresh 用）
	PrevRefreshToken      string    `gorm:"index" json:"-"`
	PrevRefreshTokenUntil time.Time `json:"-"`
	CreatedAt          time.Time `json:"created_at"`
}
