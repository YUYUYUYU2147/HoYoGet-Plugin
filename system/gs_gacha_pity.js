/** Recompute Genshin pull counters from the merged full per-pull history. */
export function recalcGsPool(pool = {}) {
  const records = Array.isArray(pool.records) ? pool.records : []
  records.sort((a, b) => String(a?.id || '').localeCompare(String(b?.id || ''), 'en', { numeric: true }))
  let sinceFive = 0
  let sinceFour = 0
  let fourNum = 0
  const fivePulls = []
  for (const record of records) {
    sinceFive++
    sinceFour++
    if (String(record?.rank_type || '') === '5') {
      record.gacha_count = sinceFive
      fivePulls.push(sinceFive)
      sinceFive = 0
    } else {
      delete record.gacha_count
    }
    if (String(record?.rank_type || '') === '4') {
      fourNum++
      sinceFour = 0
    }
  }
  pool.records = records
  pool.totalPulls = records.length
  pool.fiveNum = fivePulls.length
  pool.fourNum = fourNum
  pool.pity = sinceFive
  pool.fourPity = sinceFour
  pool.avgPity = fivePulls.length
    ? (fivePulls.reduce((sum, count) => sum + count, 0) / fivePulls.length).toFixed(1)
    : '0.0'
  return pool
}
