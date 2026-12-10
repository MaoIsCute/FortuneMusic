package models

import "fmt"

// SingleEventKey 組出單曲在 forTUNE meets 的活動代號（43 → "43rd"、11 → "11th"），
// 跟擴充功能 makeSingleTarget() 的組法一致。專輯的代號（"5thAL"）沒有規則可推，只能由擴充功能送來。
func SingleEventKey(n int) string {
	suffix := "th"
	if v := n % 100; v < 11 || v > 13 {
		switch n % 10 {
		case 1:
			suffix = "st"
		case 2:
			suffix = "nd"
		case 3:
			suffix = "rd"
		}
	}
	return fmt.Sprintf("%d%s", n, suffix)
}
