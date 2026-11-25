import assert from 'node:assert/strict'
import test from 'node:test'
import { BH3_BARE_ABYSS_RULE } from '../system/bh3_command_rules.js'

test('routes !深渊 aliases to BH3 without capturing 原神 #深渊', () => {
  assert.equal(BH3_BARE_ABYSS_RULE.test('!深渊'), true)
  assert.equal(BH3_BARE_ABYSS_RULE.test('！深渊'), true)
  assert.equal(BH3_BARE_ABYSS_RULE.test('！ 深渊'), true)
  assert.equal(BH3_BARE_ABYSS_RULE.test('崩三深渊'), false)
  assert.equal(BH3_BARE_ABYSS_RULE.test('#深渊'), false)
})
