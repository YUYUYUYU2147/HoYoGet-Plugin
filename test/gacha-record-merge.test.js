import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeGachaRecord } from '../system/gacha_record_merge.js'

test('refresh does not lower the known 13-pull count to a truncated 7-pull count', () => {
  const merged = mergeGachaRecord(
    { id: '123', name: '限定光锥', gacha_count: 13, is_up: true },
    { id: '123', name: '限定光锥', gacha_count: 7, is_up: false, icon: 'new-icon' },
  )
  assert.equal(merged.gacha_count, 13)
  assert.equal(merged.name, '限定光锥')
  assert.equal(merged.icon, 'new-icon')
  assert.equal(merged.is_up, false)
})

test('pull count accepts the newer larger value and normalizes legacy num fields', () => {
  assert.equal(mergeGachaRecord({ id: '1', num: 7 }, { id: '1', gacha_count: 13 }).gacha_count, 13)
  assert.equal(mergeGachaRecord({ id: '1', gacha_count: 13 }, { id: '1', num: 15 }).gacha_count, 15)
})
