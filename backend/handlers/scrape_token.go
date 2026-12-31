package handlers

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"

	"fortune-tracker/db"
	"fortune-tracker/models"

	"github.com/gin-gonic/gin"
)

func GetScrapeToken(c *gin.Context) {
	userID := getUserID(c)
	var user models.User
	if err := db.DB.First(&user, userID).Error; err != nil {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"scrape_token": user.ScrapeToken})
}

// RegenerateScrapeToken 產生新的 scrape token，舊的立刻失效（外流時用）。
// 擴充功能裡存的還是舊的，前端產生完會馬上用 FORTUNE_SETUP 把新的送過去。
func RegenerateScrapeToken(c *gin.Context) {
	userID := getUserID(c)
	b := make([]byte, 24)
	if _, err := rand.Read(b); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to generate token"})
		return
	}
	token := hex.EncodeToString(b)
	res := db.DB.Model(&models.User{}).Where("id = ?", userID).Update("scrape_token", token)
	if res.Error != nil || res.RowsAffected == 0 {
		c.JSON(http.StatusNotFound, gin.H{"error": "user not found"})
		return
	}
	c.JSON(http.StatusOK, gin.H{"scrape_token": token})
}
