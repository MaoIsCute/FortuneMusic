package middleware

import (
	"bytes"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/gin-gonic/gin"
)

// 全員統計（/api/global/*）的回應快取。這些端點跨所有使用者聚合、跟是誰在看無關，
// 每次都重新查一輪資料庫很浪費：資料庫本身執行只要幾 ms，但每個查詢都要一趟 ~80ms 的網路往返，
// 有些端點一次要查好幾個查詢（見 CLAUDE.md #155）。
//
// 失效方式：任何成功的寫入請求（同步上傳、管理者修正名稱／場地、刪除資料…）都會把世代號 +1，
// 舊世代的快取直接作廢；沒有寫入的話最多保留 globalCacheTTL。記憶體內、單一 instance。
const globalCacheTTL = 5 * time.Minute

var cacheGeneration atomic.Int64

type cacheEntry struct {
	gen         int64
	expires     time.Time
	contentType string
	body        []byte
}

var (
	cacheMu    sync.RWMutex
	cacheStore = map[string]cacheEntry{}
)

func init() {
	go func() {
		for range time.Tick(time.Minute) {
			now := time.Now()
			gen := cacheGeneration.Load()
			cacheMu.Lock()
			for k, e := range cacheStore {
				if now.After(e.expires) || e.gen != gen {
					delete(cacheStore, k)
				}
			}
			cacheMu.Unlock()
		}
	}()
}

// InvalidateGlobalCache 讓目前所有全員統計快取作廢
func InvalidateGlobalCache() { cacheGeneration.Add(1) }

type captureWriter struct {
	gin.ResponseWriter
	buf bytes.Buffer
}

func (w *captureWriter) Write(b []byte) (int, error) {
	w.buf.Write(b)
	return w.ResponseWriter.Write(b)
}

func (w *captureWriter) WriteString(s string) (int, error) {
	w.buf.WriteString(s)
	return w.ResponseWriter.WriteString(s)
}

// GlobalStatsCache 掛在 /api/global 路由上：同一個網址（含查詢參數）在快取有效期間直接回傳上次的結果
func GlobalStatsCache() gin.HandlerFunc {
	return func(c *gin.Context) {
		if c.Request.Method != http.MethodGet {
			c.Next()
			return
		}
		key := c.Request.URL.RequestURI()
		gen := cacheGeneration.Load()
		cacheMu.RLock()
		e, ok := cacheStore[key]
		cacheMu.RUnlock()
		if ok && e.gen == gen && time.Now().Before(e.expires) {
			c.Header("X-Cache", "HIT")
			c.Data(http.StatusOK, e.contentType, e.body)
			c.Abort()
			return
		}

		w := &captureWriter{ResponseWriter: c.Writer}
		c.Writer = w
		c.Header("X-Cache", "MISS")
		c.Next()
		// 查詢途中有寫入進來（世代號變了）就不存，免得把舊資料存成新世代
		if w.Status() == http.StatusOK && cacheGeneration.Load() == gen {
			cacheMu.Lock()
			cacheStore[key] = cacheEntry{gen: gen, expires: time.Now().Add(globalCacheTTL),
				contentType: w.Header().Get("Content-Type"), body: w.buf.Bytes()}
			cacheMu.Unlock()
		}
	}
}

// InvalidateCacheOnWrite 全域掛載：寫入類請求成功後讓全員統計快取作廢。
// /auth/*（登入、換 token）跟 /scrape/log（只記錄抓取結果）不會動到統計資料，排除掉
func InvalidateCacheOnWrite() gin.HandlerFunc {
	return func(c *gin.Context) {
		c.Next()
		switch c.Request.Method {
		case http.MethodGet, http.MethodHead, http.MethodOptions:
			return
		}
		p := c.Request.URL.Path
		if strings.HasPrefix(p, "/auth/") || p == "/scrape/log" {
			return
		}
		if c.Writer.Status() < 400 {
			InvalidateGlobalCache()
		}
	}
}
