package handlers

import (
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log"
	"net/http"
	"strings"
	"sync"
	"time"

	"fortune-tracker/config"
	"fortune-tracker/db"
	"fortune-tracker/middleware"
	"fortune-tracker/models"

	"github.com/gin-gonic/gin"
	"github.com/golang-jwt/jwt/v5"
	"golang.org/x/oauth2"
	"golang.org/x/oauth2/google"
)

func oauthConfig(cfg *config.Config) *oauth2.Config {
	return &oauth2.Config{
		ClientID:     cfg.GoogleClientID,
		ClientSecret: cfg.GoogleClientSecret,
		RedirectURL:  cfg.AppURL + "/auth/google/callback",
		Scopes:       []string{"openid", "email", "profile"},
		Endpoint:     google.Endpoint,
	}
}

// generateState builds a state string: <nonce>:<HMAC-SHA256(nonce, secret)>
func generateState(secret string) string {
	nonce := make([]byte, 16)
	rand.Read(nonce)
	nonceHex := hex.EncodeToString(nonce)
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(nonceHex))
	return nonceHex + ":" + hex.EncodeToString(mac.Sum(nil))
}

// verifyState checks that the state's HMAC is valid.
func verifyState(state, secret string) bool {
	parts := strings.SplitN(state, ":", 2)
	if len(parts) != 2 {
		return false
	}
	nonceHex, sig := parts[0], parts[1]
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(nonceHex))
	expected := hex.EncodeToString(mac.Sum(nil))
	return hmac.Equal([]byte(sig), []byte(expected))
}

// authCode holds a short-lived JWT for the code exchange flow.
type authCode struct {
	token     string
	userID    uint
	expiresAt time.Time
}

var authCodeStore sync.Map

func init() {
	go func() {
		for range time.Tick(time.Minute) {
			authCodeStore.Range(func(k, v any) bool {
				if time.Now().After(v.(authCode).expiresAt) {
					authCodeStore.Delete(k)
				}
				return true
			})
		}
	}()
}

func GoogleLogin(cfg *config.Config) gin.HandlerFunc {
	return func(c *gin.Context) {
		state := generateState(cfg.JWTSecret)
		url := oauthConfig(cfg).AuthCodeURL(state, oauth2.AccessTypeOnline)
		c.Redirect(http.StatusTemporaryRedirect, url)
	}
}

type googleUser struct {
	ID    string `json:"sub"`
	Email string `json:"email"`
	Name  string `json:"name"`
}

func GoogleCallback(cfg *config.Config) gin.HandlerFunc {
	return func(c *gin.Context) {
		frontendURL := cfg.FrontendURL
		if frontendURL == "" {
			frontendURL = "http://localhost:5173"
		}

		if c.Query("error") != "" {
			c.Redirect(http.StatusTemporaryRedirect, frontendURL+"/?error=cancelled")
			return
		}

		if !verifyState(c.Query("state"), cfg.JWTSecret) {
			c.Redirect(http.StatusTemporaryRedirect, frontendURL+"/?error=cancelled")
			return
		}

		// 這支是瀏覽器整頁導過來的，失敗時吐 JSON 使用者只會看到一串英文，改成導回登入頁顯示錯誤
		fail := func(reason string, err error) {
			log.Printf("[auth] google callback failed: %s: %v", reason, err)
			c.Redirect(http.StatusTemporaryRedirect, frontendURL+"/?error=login_failed")
		}

		oc := oauthConfig(cfg)
		token, err := oc.Exchange(context.Background(), c.Query("code"))
		if err != nil {
			fail("token exchange", err)
			return
		}

		resp, err := oc.Client(context.Background(), token).Get("https://www.googleapis.com/oauth2/v3/userinfo")
		if err != nil {
			fail("get user info", err)
			return
		}
		defer resp.Body.Close()

		var gu googleUser
		if err := json.NewDecoder(resp.Body).Decode(&gu); err != nil || gu.ID == "" || gu.Email == "" {
			fail("decode user info", err)
			return
		}

		var user models.User
		if err := db.DB.Where("google_id = ?", gu.ID).First(&user).Error; err != nil {
			// google_id 找不到，嘗試用 email 查（防止重複建立）
			if emailErr := db.DB.Where("email = ?", gu.Email).First(&user).Error; emailErr != nil {
				// 全新使用者，建立帳號
				b := make([]byte, 24)
				rand.Read(b)
				user = models.User{GoogleID: gu.ID, Email: gu.Email, Name: gu.Name, ScrapeToken: hex.EncodeToString(b)}
				if createErr := db.DB.Create(&user).Error; createErr != nil {
					fail("create user", createErr)
					return
				}
			} else if user.GoogleID == "" {
				// 舊帳號還沒記錄 google_id，第一次用 Google 登入時補上
				db.DB.Model(&user).Update("google_id", gu.ID)
			} else {
				// 同一個 email 已經綁定另一個 Google 帳號（google_id 是 Google 帳號的永久 ID，email 則可能被
				// 重新分配給別人），不能直接把帳號改綁過去，否則新的 Google 帳號就能接管舊帳號的資料
				fail("email bound to another google account", nil)
				return
			}
		}

		signed, err := issueAccessToken(cfg, user)
		if err != nil {
			fail("sign token", err)
			return
		}

		// Issue a short-lived opaque code instead of exposing JWT in the URL.
		codeBytes := make([]byte, 24)
		rand.Read(codeBytes)
		code := hex.EncodeToString(codeBytes)
		authCodeStore.Store(code, authCode{token: signed, userID: user.ID, expiresAt: time.Now().Add(60 * time.Second)})

		c.Redirect(http.StatusTemporaryRedirect, frontendURL+"/auth/callback?code="+code)
	}
}

// refresh token 放在 httpOnly cookie，前端 JS 讀不到（不再存 localStorage，XSS 偷不走）。
// 前端（Vercel）跟後端（Render）不同網域，跨站 cookie 會被 Safari 等瀏覽器擋掉，所以
// /auth/token、/auth/refresh、/auth/logout 由 Vercel rewrite（本機是 Vite proxy）轉發到後端，
// 對瀏覽器來說是同網域的第一方 cookie。Path 限定 /auth，其他請求不會帶到它。
const refreshCookieName = "ft_rt"
const refreshTokenTTL = 30 * 24 * time.Hour

func setRefreshCookie(c *gin.Context, cfg *config.Config, rt string, maxAge int) {
	secure := strings.HasPrefix(cfg.FrontendURL, "https://")
	c.SetSameSite(http.SameSiteStrictMode)
	c.SetCookie(refreshCookieName, rt, maxAge, "/auth", "", secure, true)
}

// ExchangeToken exchanges a one-time code for a JWT; the refresh token is set as an httpOnly cookie.
func ExchangeToken(cfg *config.Config) gin.HandlerFunc {
	return func(c *gin.Context) {
		exchangeToken(c, cfg)
	}
}

func exchangeToken(c *gin.Context, cfg *config.Config) {
	var req struct {
		Code string `json:"code"`
	}
	if err := c.ShouldBindJSON(&req); err != nil || req.Code == "" {
		c.JSON(http.StatusBadRequest, gin.H{"error": "missing code"})
		return
	}

	val, ok := authCodeStore.LoadAndDelete(req.Code)
	if !ok {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid or expired code"})
		return
	}

	ac := val.(authCode)
	if time.Now().After(ac.expiresAt) {
		c.JSON(http.StatusUnauthorized, gin.H{"error": "code expired"})
		return
	}

	rt := newRefreshToken()
	db.DB.Model(&models.User{}).Where("id = ?", ac.userID).Updates(map[string]interface{}{
		"refresh_token":             hashRefreshToken(rt),
		"refresh_token_expiry":      time.Now().Add(refreshTokenTTL),
		"prev_refresh_token":        "",
		"prev_refresh_token_until":  time.Time{},
	})

	setRefreshCookie(c, cfg, rt, int(refreshTokenTTL.Seconds()))
	c.JSON(http.StatusOK, gin.H{"token": ac.token})
}

// 資料庫只存 refresh token 的雜湊（"h:" + SHA-256 hex），資料庫外洩也拿不到能用的 token。
// "h:" 前綴是為了跟改版前存的明文 token（同樣是 64 字 hex）區分，db.go 的遷移會把舊的明文一次轉成雜湊。
func hashRefreshToken(rt string) string {
	sum := sha256.Sum256([]byte(rt))
	return "h:" + hex.EncodeToString(sum[:])
}

func newRefreshToken() string {
	b := make([]byte, 32)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// 每次 refresh 都換一組新的 refresh token（輪替），舊的只再接受這麼久：
// 同一個瀏覽器開了好幾個分頁，可能同時拿同一個舊 cookie 來 refresh，第一個換掉之後其他的還要能過
const refreshTokenGrace = 60 * time.Second

func issueAccessToken(cfg *config.Config, user models.User) (string, error) {
	claims := &middleware.Claims{
		UserID: user.ID,
		Email:  user.Email,
		RegisteredClaims: jwt.RegisteredClaims{
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(15 * time.Minute)),
		},
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, claims).SignedString([]byte(cfg.JWTSecret))
}

// Logout 清掉資料庫的 refresh token 跟 cookie
func Logout(cfg *config.Config) gin.HandlerFunc {
	return func(c *gin.Context) {
		if rt, err := c.Cookie(refreshCookieName); err == nil && rt != "" {
			h := hashRefreshToken(rt)
			db.DB.Model(&models.User{}).Where("refresh_token = ? OR prev_refresh_token = ?", h, h).
				Updates(map[string]interface{}{"refresh_token": "", "prev_refresh_token": ""})
		}
		setRefreshCookie(c, cfg, "", -1)
		c.JSON(http.StatusOK, gin.H{"ok": true})
	}
}

// RefreshJWT issues a new JWT given a valid refresh token.
func RefreshJWT(cfg *config.Config) gin.HandlerFunc {
	return func(c *gin.Context) {
		rt, _ := c.Cookie(refreshCookieName)
		if rt == "" {
			// 舊版前端把 refresh token 存在 localStorage，第一次載入新版時會從 body 送上來一次，
			// 驗證成功就改發 cookie，之後前端會把 localStorage 那份刪掉
			var req struct {
				RefreshToken string `json:"refresh_token"`
			}
			_ = c.ShouldBindJSON(&req)
			rt = req.RefreshToken
		}
		if rt == "" {
			c.JSON(http.StatusUnauthorized, gin.H{"error": "missing refresh token"})
			return
		}

		h := hashRefreshToken(rt)
		now := time.Now()
		var user models.User
		if err := db.DB.Where("refresh_token = ? OR (prev_refresh_token = ? AND prev_refresh_token_until > ?)", h, h, now).
			First(&user).Error; err != nil {
			setRefreshCookie(c, cfg, "", -1)
			c.JSON(http.StatusUnauthorized, gin.H{"error": "invalid refresh token"})
			return
		}
		if now.After(user.RefreshTokenExpiry) {
			setRefreshCookie(c, cfg, "", -1)
			c.JSON(http.StatusUnauthorized, gin.H{"error": "refresh token expired"})
			return
		}

		signed, err := issueAccessToken(cfg, user)
		if err != nil {
			c.JSON(http.StatusInternalServerError, gin.H{"error": "failed to sign token"})
			return
		}

		// 用的是目前這組 → 輪替成新的；條件更新（WHERE refresh_token = 舊雜湊）確保同時兩個請求只有一個換成功。
		// 用的是剛被換掉、還在寬限期內的舊組（另一個分頁搶先換了）→ 只發 access token，cookie 交給搶先那個請求更新
		if user.RefreshToken == h {
			newRT := newRefreshToken()
			res := db.DB.Model(&models.User{}).Where("id = ? AND refresh_token = ?", user.ID, h).Updates(map[string]interface{}{
				"refresh_token":            hashRefreshToken(newRT),
				"refresh_token_expiry":     now.Add(refreshTokenTTL),
				"prev_refresh_token":       h,
				"prev_refresh_token_until": now.Add(refreshTokenGrace),
			})
			if res.Error == nil && res.RowsAffected == 1 {
				setRefreshCookie(c, cfg, newRT, int(refreshTokenTTL.Seconds()))
			}
		}

		c.JSON(http.StatusOK, gin.H{"token": signed})
	}
}
