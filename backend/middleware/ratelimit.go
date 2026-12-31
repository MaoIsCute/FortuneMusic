package middleware

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/gin-gonic/gin"
)

// 簡單的固定時間窗限流（記憶體內，單一 instance 就夠用；Render 只跑一個 instance）。
// 門檻設得遠高於正常使用量，目的是擋同步金鑰外流後被拿去狂打、或有人亂刷登入端點，
// 不是拿來限制一般使用者——正常抓取每秒打後端不到 1 次（見 CLAUDE.md #154）。
type rateLimiter struct {
	mu     sync.Mutex
	limit  int
	window time.Duration
	hits   map[string]*rateBucket
}

type rateBucket struct {
	start time.Time
	count int
}

func newRateLimiter(limit int, window time.Duration) *rateLimiter {
	l := &rateLimiter{limit: limit, window: window, hits: map[string]*rateBucket{}}
	go func() {
		for range time.Tick(window) {
			now := time.Now()
			l.mu.Lock()
			for k, b := range l.hits {
				if now.Sub(b.start) >= window {
					delete(l.hits, k)
				}
			}
			l.mu.Unlock()
		}
	}()
	return l
}

// allow 回傳是否放行，不放行時一併回傳還要等多久
func (l *rateLimiter) allow(key string) (bool, time.Duration) {
	now := time.Now()
	l.mu.Lock()
	defer l.mu.Unlock()
	b, ok := l.hits[key]
	if !ok || now.Sub(b.start) >= l.window {
		l.hits[key] = &rateBucket{start: now, count: 1}
		return true, 0
	}
	if b.count >= l.limit {
		return false, l.window - now.Sub(b.start)
	}
	b.count++
	return true, 0
}

func rateLimit(l *rateLimiter, keyFn func(*gin.Context) string) gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method == http.MethodOptions {
			c.Next()
			return
		}
		ok, wait := l.allow(keyFn(c))
		if !ok {
			secs := int(wait.Seconds()) + 1
			c.Header("Retry-After", strconv.Itoa(secs))
			c.AbortWithStatusJSON(http.StatusTooManyRequests, gin.H{
				"error":   "rate_limited",
				"message": "請求太頻繁，請稍等 " + strconv.Itoa(secs) + " 秒後再試",
			})
			return
		}
		c.Next()
	}
}

// AuthRateLimit：/auth/* 依來源 IP 限流。/auth/token、/auth/refresh、/auth/logout 經過 Vercel 轉發，
// 真實 IP 在 X-Forwarded-For 第一段（c.ClientIP() 會取這段）；門檻放寬一點，萬一轉發標頭沒帶到、
// 大家都被算成 Vercel 的 IP，也不至於馬上互相擋到
func AuthRateLimit() gin.HandlerFunc {
	l := newRateLimiter(60, time.Minute)
	return rateLimit(l, func(c *gin.Context) string { return "ip:" + c.ClientIP() })
}

// ScrapeRateLimit：/scrape/* 依同步金鑰限流（同一個地方多人同步不會互相卡到）；body 沒帶金鑰才退回用 IP
func ScrapeRateLimit() gin.HandlerFunc {
	l := newRateLimiter(300, time.Minute)
	return rateLimit(l, func(c *gin.Context) string {
		if token := peekScrapeToken(c); token != "" {
			sum := sha256.Sum256([]byte(token))
			return "token:" + hex.EncodeToString(sum[:8])
		}
		return "ip:" + c.ClientIP()
	})
}

// peekScrapeToken 讀出 JSON body 裡的 scrape_token，再把 body 放回去給後面的 handler 用
func peekScrapeToken(c *gin.Context) string {
	if c.Request.Body == nil {
		return ""
	}
	body, err := io.ReadAll(c.Request.Body)
	c.Request.Body = io.NopCloser(bytes.NewReader(body))
	if err != nil || len(body) == 0 {
		return ""
	}
	var req struct {
		ScrapeToken string `json:"scrape_token"`
	}
	_ = json.Unmarshal(body, &req)
	return req.ScrapeToken
}
