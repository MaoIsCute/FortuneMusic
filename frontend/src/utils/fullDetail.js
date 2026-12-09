// 全握「成員詳細分析」的共用邏輯，FullAnalysisView（個人）跟 DashboardView 全握總表（全員）共用。

const GROUP_ORDER = ['nogizaka46', 'sakurazaka46', 'hinatazaka46']

function titleScore(name) {
  if (!name || name.includes('タイトル未定')) return 0
  return /[『「]/.test(name) ? 2 : 1
}

// 依單曲統計的回傳（可能同一張單有多種 single_name）整理成單曲下拉選項：
// 依 團體:單曲號 去重，名稱優先取有書名號標題的版本，團體依固定順序、單曲號新的在前。
// 全握專輯（例：乃木坂 5thAL）的單曲號是 0，排在該團體最後；目前每個團體只有一張全握專輯，
// 同一團體之後若有第二張，會跟第一張併成同一個選項（後端也是用 single_number = 0 篩）
export function buildDetailSingleOptions(rows, formatSingle) {
  const map = new Map()
  for (const r of rows) {
    if (r.single_number == null) continue
    const key = `${r.group}:${r.single_number}`
    const prev = map.get(key)
    if (!prev || titleScore(r.single_name) > titleScore(prev.single_name)) {
      map.set(key, { key, group: r.group, single_number: r.single_number, single_name: r.single_name })
    }
  }
  return [...map.values()]
    .map(s => ({ ...s, label: formatSingle(s.single_name) || (s.single_number ? `${s.single_number}單` : '專輯') }))
    .sort((a, b) => {
      const ga = GROUP_ORDER.indexOf(a.group), gb = GROUP_ORDER.indexOf(b.group)
      if (ga !== gb) return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb)
      return b.single_number - a.single_number
    })
}

// 把 detail API 的 (單曲, 成員, 場地, 部, 抽次) 列彙整成表格列，cells 以 `${session}:${round}` 為鍵。
//   - bySingle=false（有選成員）：一列一張單曲＋場地，另外算出搭檔
//   - bySingle=true（只選單曲）：一列一個成員（多人合場維持「A・B」一列）＋場地，
//     單人列在前、多人列在後，各自依 團體→期別→五十音；activeOnly 時隱藏全員都已畢業的列
export function buildDetailRows(data, { member, bySingle, activeOnly, isActive, orderIndex }) {
  const map = {}
  for (const r of data) {
    const key = `${r.group}:${r.single_number}:${r.member_name}:${r.venue}`
    if (!map[key]) {
      const names = r.member_name.split('・').map(n => n.trim()).filter(Boolean)
      const partners = names.filter(n => n !== member)
      map[key] = {
        group:         r.group,
        single_number: r.single_number,
        single_name:   r.single_name,
        member_name:   r.member_name,
        names,
        venue:         r.venue || '',
        partner:       partners.length > 0 ? partners.join('・') : '',
        cells: {},
      }
    } else if (titleScore(r.single_name) > titleScore(map[key].single_name)) {
      // 同一張單舊資料可能只有「42ndシングル」，新資料才有『標題』，兩種會分成不同列回來，這裡合併並優先顯示有標題的
      map[key].single_name = r.single_name
    }
    const cell = map[key].cells[`${r.session}:${r.lottery_round}`] ??= { applied: 0, won: 0 }
    cell.applied += r.total_applied
    cell.won     += r.total_won
  }

  let rows = Object.values(map)
  if (!bySingle) {
    return rows.sort((a, b) =>
      a.single_number !== b.single_number
        ? a.single_number - b.single_number
        : a.venue.localeCompare(b.venue)
    )
  }

  if (activeOnly) rows = rows.filter(r => r.names.some(isActive))
  return rows.sort((a, b) => {
    const ma = a.names.length > 1, mb = b.names.length > 1
    if (ma !== mb) return ma ? 1 : -1
    for (let i = 0; i < Math.min(a.names.length, b.names.length); i++) {
      const oa = orderIndex(a.names[i]), ob = orderIndex(b.names[i])
      // 不在 MEMBERS 對照表裡的成員索引是 Infinity，兩個 Infinity 相減會是 NaN，改用名字比
      if (oa !== ob) return oa === Infinity ? 1 : ob === Infinity ? -1 : oa - ob
      if (a.names[i] !== b.names[i]) return a.names[i].localeCompare(b.names[i])
    }
    if (a.names.length !== b.names.length) return a.names.length - b.names.length
    return a.venue.localeCompare(b.venue)
  })
}
