package router

import (
	"fortune-tracker/config"
	"fortune-tracker/handlers"
	"fortune-tracker/middleware"

	"github.com/gin-contrib/cors"
	"github.com/gin-gonic/gin"
)

// 擴充功能 ID 由 extension/manifest.json 的 "key" 決定，前端 AuthCallbackView/ScrapeView 也寫死同一個
const extensionOrigin = "chrome-extension://gdclpkfeiocedicokoenhconeoocigeh"

func Setup(cfg *config.Config) *gin.Engine {
	handlers.InitAdmin(cfg.AdminEmail)
	r := gin.Default()

	r.Use(cors.New(cors.Config{
		// 擴充功能只放行我們自己的 ID（manifest 有 key，開發版跟正式版 ID 一樣），
		// 不再接受任意 chrome-extension:// 來源
		AllowOriginFunc: func(origin string) bool {
			return origin == "http://localhost:5173" ||
				(cfg.FrontendURL != "" && origin == cfg.FrontendURL) ||
				origin == extensionOrigin
		},
		AllowMethods:     []string{"GET", "POST", "PUT", "DELETE", "OPTIONS"},
		AllowHeaders:     []string{"Origin", "Content-Type", "Authorization", "X-Impersonate-User", "X-Extension-Version"},
		ExposeHeaders:    []string{"X-Latest-Extension-Version"},
		AllowCredentials: true,
	}))

	// 任何成功的寫入（同步上傳、管理者修正／刪除）都讓全員統計快取作廢，見 middleware/cache.go
	r.Use(middleware.InvalidateCacheOnWrite())

	// Gin 不像 net/http 的 ServeMux 會自動把 HEAD 導到同路徑的 GET handler，兩個方法要分開註冊；
	// UptimeRobot 的 HTTP(s) monitor 預設是送 HEAD 請求，只註冊 GET 的話 HEAD 會直接 404（連
	// handler 都沒被呼叫到），導致監控其實沒有真的碰到後端、Render 免費方案還是會照樣休眠
	healthCheck := func(c *gin.Context) { c.JSON(200, gin.H{"status": "ok"}) }
	r.GET("/health", healthCheck)
	r.HEAD("/health", healthCheck)

	// 公開端點，取代原本前端讀 GitHub raw status.json 的做法（repo 改 private 後那個
	// 公開網址會失效）；維護模式開關、擴充功能最新版本號都從這裡取得
	r.GET("/status", handlers.GetStatus)

	authGroup := r.Group("/auth", middleware.AuthRateLimit())
	{
		authGroup.GET("/google", handlers.GoogleLogin(cfg))
		authGroup.GET("/google/callback", handlers.GoogleCallback(cfg))
		authGroup.POST("/token", handlers.ExchangeToken(cfg))
		authGroup.POST("/refresh", handlers.RefreshJWT(cfg))
		authGroup.POST("/logout", handlers.Logout(cfg))
	}

	// 供瀏覽器擴充功能使用（以 scrape_token 驗證，不需 JWT），額外要求 X-Extension-Version
	// header 達到最低版本才放行（見 middleware.ExtensionVersionRequired）
	scrape := r.Group("/scrape", middleware.ScrapeRateLimit(), middleware.ExtensionVersionRequired())
	{
		scrape.POST("/push", handlers.PushRecords)
		scrape.POST("/check-orders", handlers.CheckOrders)
		scrape.POST("/update-titles", handlers.UpdateTitles)
		scrape.POST("/full/push", handlers.PushFullRecords)
		scrape.POST("/full/release-dates", handlers.GetFullReleaseDates)
		scrape.POST("/check-entries", handlers.CheckEntries)
		scrape.POST("/purchases/push", handlers.PushPurchases)
		scrape.POST("/purchases/totals", handlers.GetPurchaseEntryTotals)
		scrape.POST("/tickets/push", handlers.PushTicketHoldings)
		scrape.POST("/log", handlers.PushScrapeLog)
		scrape.POST("/account/claim", handlers.ClaimFortuneAccount)
	}

	api := r.Group("/api", middleware.AuthRequired(cfg), middleware.ImpersonateMiddleware(cfg.AdminEmail))
	{
		api.GET("/me", handlers.GetMe)
		api.GET("/admin/users", handlers.GetAdminUsers)
		api.DELETE("/admin/fortune-accounts/:id", handlers.DeleteFortuneAccount)
		api.GET("/fortune-accounts", handlers.GetMyFortuneAccounts)
		api.GET("/admin/users/:id/records/preview", handlers.PreviewUserRecords)
		api.GET("/admin/users/:id/full-records/preview", handlers.PreviewUserFullRecords)
		api.GET("/admin/users/:id/purchases/preview", handlers.PreviewUserPurchases)
		api.GET("/admin/users/:id/sign-events/preview", handlers.PreviewUserSignEvents)
		api.GET("/admin/users/:id/prizes/preview", handlers.PreviewUserPrizes)
		api.DELETE("/admin/users/:id/records", handlers.DeleteUserRecords)
		api.DELETE("/admin/users/:id/full-records", handlers.DeleteUserFullRecords)
		api.DELETE("/admin/users/:id/purchases", handlers.DeleteUserPurchases)
		api.DELETE("/admin/users/:id/sign-events", handlers.DeleteUserSignEvents)
		api.DELETE("/admin/users/:id/prizes", handlers.DeleteUserPrizes)
		api.POST("/admin/normalize-member-names", handlers.NormalizeMemberNames)
		api.GET("/admin/title-issues", handlers.GetTitleIssues)
		api.GET("/admin/titles", handlers.GetKnownTitles)
		api.PUT("/admin/title", handlers.FixSingleTitle)
		api.POST("/admin/titles/bulk", handlers.BulkSetTitles)
		api.GET("/admin/venue-issues", handlers.GetVenueIssues)
		api.PUT("/admin/venue", handlers.FixVenue)
		api.POST("/admin/venues/bulk", handlers.BulkSetVenues)
		api.GET("/admin/venues", handlers.GetKnownVenues)
		api.GET("/admin/scrape-logs", handlers.GetAdminScrapeLogs)
		api.GET("/admin/purchase-audits", handlers.GetAdminPurchaseAudits)
		api.GET("/admin/sign-events", handlers.GetAdminSignEvents)
		api.GET("/admin/prizes", handlers.GetAdminPrizes)
		api.PUT("/admin/status", handlers.UpdateStatus)
		api.GET("/admin/price-tiers", handlers.GetPriceTiers)
		api.GET("/admin/price-tiers/unpriced", handlers.GetUnpricedSingles)
		api.POST("/admin/price-tiers/bulk", handlers.BulkSetPriceTiers)
		api.DELETE("/admin/price-tiers/:id", handlers.DeletePriceTier)
		api.GET("/scrape-token", handlers.GetScrapeToken)
		api.POST("/scrape-token/regenerate", handlers.RegenerateScrapeToken)
		api.GET("/records", handlers.GetRecords)
		api.GET("/stats", handlers.GetStats)
		api.GET("/stats/overall", handlers.GetOverallStats)
		api.GET("/stats/by-member", handlers.GetStatsByMember)
		api.GET("/stats/by-date", handlers.GetStatsByDate)
		api.GET("/stats/by-session", handlers.GetStatsBySession)
		api.GET("/stats/detail", handlers.GetDetailStats)
		api.GET("/stats/order-sequence", handlers.GetOrderSequenceStats)
		api.GET("/sign-events", handlers.GetSignEvents)
		api.GET("/prizes", handlers.GetPrizes)
		api.PUT("/prizes/:id/result", handlers.UpdatePrizeResult)
		api.GET("/full/records", handlers.GetFullRecords)
		api.GET("/full/stats/overall", handlers.GetFullOverallStats)
		api.GET("/full/stats/by-member", handlers.GetFullStatsByMember)
		api.GET("/full/stats/by-single", handlers.GetFullStatsBySingle)
		api.GET("/full/stats/detail", handlers.GetFullDetailStats)
		api.GET("/full/stats/by-region", handlers.GetFullStatsByRegion)
		api.GET("/full/spending", handlers.GetFullSpendingTree)
		api.GET("/online-calc/singles", handlers.GetOnlineCalcSingles)
		api.GET("/online-calc/summary", handlers.GetOnlineCalcSummary)
		api.GET("/purchases", handlers.GetPurchases)
		api.GET("/purchases/tree", handlers.GetPurchaseTree)
		api.GET("/purchases/stats/overall", handlers.GetPurchaseOverallStats)
		api.GET("/purchases/stats/by-single", handlers.GetPurchaseStatsBySingle)
		api.GET("/purchases/stats/by-member", handlers.GetPurchaseStatsByMember)
	}

	// 全員統計跟是誰在看無關，整站共用一份回應快取（5 分鐘，有寫入就作廢）
	global := api.Group("/global", middleware.GlobalStatsCache())
	{
		global.GET("/stats/overall", handlers.GetGlobalOverallStats)
		global.GET("/stats/detail", handlers.GetGlobalDetailStats)
		global.GET("/stats/order-sequence", handlers.GetGlobalOrderSequenceStats)
		global.GET("/stats/by-member", handlers.GetGlobalStatsByMember)
		global.GET("/stats/by-single", handlers.GetGlobalStatsBySingle)
		global.GET("/full/stats/overall", handlers.GetGlobalFullOverallStats)
		global.GET("/full/stats/by-member", handlers.GetGlobalFullStatsByMember)
		global.GET("/full/stats/by-region", handlers.GetGlobalFullStatsByRegion)
		global.GET("/full/stats/detail", handlers.GetGlobalFullDetailStats)
		global.GET("/full/stats/by-single", handlers.GetGlobalFullStatsBySingle)
	}

	return r
}
