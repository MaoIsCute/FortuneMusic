package middleware

import (
	"net/http/httptest"
	"testing"

	"github.com/gin-gonic/gin"
)

func TestGlobalStatsCache(t *testing.T) {
	gin.SetMode(gin.TestMode)
	calls := 0
	r := gin.New()
	r.Use(InvalidateCacheOnWrite())
	g := r.Group("/api/global", GlobalStatsCache())
	g.GET("/x", func(c *gin.Context) { calls++; c.JSON(200, gin.H{"n": calls}) })
	g.GET("/fail", func(c *gin.Context) { calls++; c.JSON(500, gin.H{}) })
	r.POST("/scrape/push", func(c *gin.Context) { c.JSON(200, gin.H{}) })
	r.POST("/scrape/log", func(c *gin.Context) { c.JSON(200, gin.H{}) })
	r.POST("/scrape/bad", func(c *gin.Context) { c.JSON(400, gin.H{}) })
	r.POST("/auth/refresh", func(c *gin.Context) { c.JSON(200, gin.H{}) })

	do := func(method, path string) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		r.ServeHTTP(w, httptest.NewRequest(method, path, nil))
		return w
	}
	expect := func(step, path, cache, body string) {
		t.Helper()
		w := do("GET", path)
		if w.Header().Get("X-Cache") != cache || w.Body.String() != body {
			t.Fatalf("%s: got %s %q, want %s %q", step, w.Header().Get("X-Cache"), w.Body.String(), cache, body)
		}
	}

	expect("first", "/api/global/x", "MISS", `{"n":1}`)
	expect("cached", "/api/global/x", "HIT", `{"n":1}`)
	expect("other query is separate", "/api/global/x?group=a", "MISS", `{"n":2}`)

	do("POST", "/scrape/log")
	do("POST", "/scrape/bad")
	do("POST", "/auth/refresh")
	expect("log/failed write/auth keep cache", "/api/global/x", "HIT", `{"n":1}`)

	do("POST", "/scrape/push")
	expect("successful write invalidates", "/api/global/x", "MISS", `{"n":3}`)
	expect("re-cached", "/api/global/x", "HIT", `{"n":3}`)

	do("GET", "/api/global/fail")
	if w := do("GET", "/api/global/fail"); w.Header().Get("X-Cache") != "MISS" {
		t.Fatalf("errors must not be cached")
	}
}
