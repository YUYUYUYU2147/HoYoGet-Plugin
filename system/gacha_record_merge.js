/**
 * Merge pull-count metadata for the same five-star record.
 * Different sources can report different truncated pity values for the exact
 * same record. A lower refreshed value must not erase a higher known count.
 */
export function maxRecordPullCount(oldRecord = {}, newRecord = {}) {
  const before = Number(oldRecord.gacha_count ?? oldRecord.num)
  const after = Number(newRecord.gacha_count ?? newRecord.num)
  if (Number.isFinite(before) && Number.isFinite(after)) return Math.max(before, after)
  if (Number.isFinite(after)) return after
  if (Number.isFinite(before)) return before
  return null
}

export function mergeGachaRecord(oldRecord = {}, newRecord = {}) {
  const merged = { ...oldRecord }
  for (const [key, value] of Object.entries(newRecord)) {
    if (value === '' || value === null || value === undefined) continue
    if (key === 'gacha_count' || key === 'num') continue
    merged[key] = value
  }
  const pullCount = maxRecordPullCount(oldRecord, newRecord)
  if (pullCount !== null) {
    merged.gacha_count = pullCount
    delete merged.num
  }
  return merged
}
