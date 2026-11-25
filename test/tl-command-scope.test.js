import assert from 'node:assert/strict'
import test from 'node:test'
import { getAllStaminaScope, getTlPrefixGame } from '../system/tl_command_scope.js'

test('unprefixed 全部体力 remains cross-game while *全部体力 scopes to Star Rail', () => {
  assert.deepEqual(getAllStaminaScope('全部体力'), { type: 'all' })
  assert.deepEqual(getAllStaminaScope('*全部体力'), { type: 'game', game: 'sr' })
})

test('maps explicit game prefixes and leaves prefixed non-total commands alone', () => {
  assert.equal(getTlPrefixGame('#全部体力'), 'gs')
  assert.equal(getTlPrefixGame('%全部体力'), 'zzz')
  assert.equal(getTlPrefixGame('！全部体力'), 'bh3')
  assert.equal(getAllStaminaScope('*星铁全部体力'), null)
})
