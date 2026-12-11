// 全握「成員詳細分析」的共用邏輯，FullAnalysisView（個人）跟 DashboardView 全握總表（全員）共用。

const GROUP_ORDER = ['nogizaka46', 'sakurazaka46', 'hinatazaka46']

export function titleScore(name) {
  if (!name || name.includes('タイトル未定')) return 0
  return /[『「]/.test(name) ? 2 : 1
}

// 全握活動（單曲／專輯）的識別鍵：`${group}:${event_key}`。event_key 是 forTUNE meets 的活動代號
// （"43rd"、"5thAL"），專輯的 single_number 都是 0，同一團體有兩張專輯時只能靠代號分開（見 CLAUDE.md #146）。
// 下拉選項的 value 用這個，查詢時用 splitEventValue 拆回 group / event_key 送給後端
export function eventValue(r) {
  return `${r.group}:${r.event_key}`
}
export function splitEventValue(v) {
  const i = v.indexOf(':')
  return { group: v.slice(0, i), event_key: v.slice(i + 1) }
}

// 活動代號開頭的數字（"5thAL" → 5），專輯之間排序用
export function eventNumber(eventKey) {
  return parseInt(eventKey, 10) || 0
}

// 沒有單曲名稱可用時的簡短標示：單曲「43單」、專輯「5專」（跟 formatSingle 的專輯簡稱一致）
export function shortEventLabel(r) {
  if (r.single_number) return `${r.single_number}單`
  const n = eventNumber(r.event_key)
  return n ? `${n}專` : '專輯'
}

// 同一團體內的活動排序：單曲號新的在前、專輯排最後，專輯之間張數新的在前
export function compareEventsDesc(a, b) {
  if ((a.single_number === 0) !== (b.single_number === 0)) return a.single_number === 0 ? 1 : -1
  if (a.single_number !== b.single_number) return b.single_number - a.single_number
  return eventNumber(b.event_key) - eventNumber(a.event_key)
}

// 依單曲統計的回傳（可能同一張單有多種 single_name）整理成單曲下拉選項：
// 依 團體:活動代號 去重，名稱優先取有書名號標題的版本，團體依固定順序、單曲號新的在前、專輯在該團體最後
export function buildDetailSingleOptions(rows, formatSingle) {
  const map = new Map()
  for (const r of rows) {
    if (!r.event_key) continue
    const key = eventValue(r)
    const prev = map.get(key)
    if (!prev || titleScore(r.single_name) > titleScore(prev.single_name)) {
      map.set(key, { key, group: r.group, single_number: r.single_number, event_key: r.event_key, single_name: r.single_name })
    }
  }
  return [...map.values()]
    .map(s => ({ ...s, label: formatSingle(s.single_name) || shortEventLabel(s) }))
    .sort((a, b) => {
      const ga = GROUP_ORDER.indexOf(a.group), gb = GROUP_ORDER.indexOf(b.group)
      if (ga !== gb) return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb)
      return compareEventsDesc(a, b)
    })
}

// 「專輯全握（獨立統計）」區塊用：從依單曲統計的回傳挑出專輯（single_number = 0），依 團體:活動代號 加總
// （同一張專輯可能因新舊名稱不同分成多列回來），團體依固定順序、專輯張數新的在前
export function buildAlbumEvents(rows) {
  const map = new Map()
  for (const r of rows) {
    if (r.single_number !== 0 || !r.event_key) continue
    const key = eventValue(r)
    const e = map.get(key) ?? { group: r.group, event_key: r.event_key, single_name: r.single_name, total_applied: 0, total_won: 0 }
    e.total_applied += r.total_applied
    e.total_won     += r.total_won
    if (titleScore(r.single_name) > titleScore(e.single_name)) e.single_name = r.single_name
    map.set(key, e)
  }
  return [...map.values()]
    .map(e => ({ ...e, win_rate: e.total_applied ? Math.round(e.total_won / e.total_applied * 1000) / 10 : 0 }))
    .sort((a, b) => {
      const ga = GROUP_ORDER.indexOf(a.group), gb = GROUP_ORDER.indexOf(b.group)
      if (ga !== gb) return (ga < 0 ? 99 : ga) - (gb < 0 ? 99 : gb)
      return eventNumber(b.event_key) - eventNumber(a.event_key)
    })
}

// 把 detail API 的 (單曲, 成員, 場地, 部, 抽次) 列彙整成表格列，cells 以 `${session}:${round}` 為鍵。
//   - bySingle=false（有選成員）：一列一張單曲＋場地，另外算出搭檔
//   - bySingle=true（只選單曲）：一列一個成員（多人合場維持「A・B」一列）＋場地，
//     單人列在前、多人列在後，各自依 團體→期別→五十音；activeOnly 時隱藏全員都已畢業的列
export function buildDetailRows(data, { member, bySingle, activeOnly, isActive, orderIndex }) {
  const map = {}
  for (const r of data) {
    const key = `${r.group}:${r.event_key}:${r.member_name}:${r.venue}`
    if (!map[key]) {
      const names = r.member_name.split('・').map(n => n.trim()).filter(Boolean)
      const partners = names.filter(n => n !== member)
      map[key] = {
        group:         r.group,
        single_number: r.single_number,
        event_key:     r.event_key,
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
    // 單曲號舊的在前；專輯單曲號都是 0，彼此再依張數排，同一活動內依場地
    return rows.sort((a, b) =>
      a.single_number !== b.single_number
        ? a.single_number - b.single_number
        : eventNumber(a.event_key) !== eventNumber(b.event_key)
          ? eventNumber(a.event_key) - eventNumber(b.event_key)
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
