import assert from 'node:assert/strict'
import test from 'node:test'
import { recalcGsPool } from '../system/gs_gacha_pity.js'

const pullRows = (start, count, rank = '3') => Array.from({ length: count }, (_, index) => ({
  id: String(start + index),
  rank_type: rank,
}))

test('recounts weapon pity after merging an older local tail with the latest API window', () => {
  const oldLocal = pullRows(1, 6)
  const latestApiWindow = pullRows(7, 7)
  const pool = recalcGsPool({ records: [...latestApiWindow, ...oldLocal] })
  assert.equal(pool.pity, 13)
  assert.equal(pool.totalPulls, 13)
})

test('merged pity resets at the most recent five-star and counts subsequent pulls only', () => {
  const records = [
    ...pullRows(1, 4),
    { id: '5', rank_type: '5' },
    ...pullRows(6, 13),
  ]
  const pool = recalcGsPool({ records })
  assert.equal(pool.records.find(row => row.rank_type === '5').gacha_count, 5)
  assert.equal(pool.pity, 13)
  assert.equal(pool.fiveNum, 1)
  assert.equal(pool.avgPity, '5.0')
})

test('four-star pity is also rebuilt from the merged pull history', () => {
  const pool = recalcGsPool({ records: [
    ...pullRows(1, 6),
    { id: '7', rank_type: '4' },
    ...pullRows(8, 3),
  ] })
  assert.equal(pool.fourNum, 1)
  assert.equal(pool.fourPity, 3)
})
