import assert from 'node:assert/strict'
import test from 'node:test'
import { zzzpScoreWeight } from '../system/zzz_score_zzzp.js'

test('applies current Alice dynamic direct-damage score weights', () => {
  const result = zzzpScoreWeight({
    charName: '爱丽丝', stats: { atk: 2500, crit: .7, critdmg: .8, am: 100, ap: 100 },
    profession: 3, elementType: 200, baseProps: {}, rank: 0,
  })
  assert.equal(result.ruleName, 'ZZZ·直伤流')
  assert.equal(result.weight[31503], 1)
  assert.equal(result.weight[31203], .5)
  assert.equal(result.weight[20103], 1)
})

test('applies Ben high-crit defender score override', () => {
  const result = zzzpScoreWeight({
    charName: '本', stats: { atk: 1700, crit: .75, critdmg: .6 },
    profession: 5, elementType: 201, baseProps: {}, rank: 0,
  })
  assert.equal(result.ruleName, 'ZZZ·你没戴安全帽！')
  assert.equal(result.weight[13102], .5)
  assert.equal(result.weight[31603], 1)
})

test('adds Vivian high-mindscape crit-damage score weight', () => {
  const result = zzzpScoreWeight({
    charName: '薇薇安', stats: { atk: 2500, crit: .5, critdmg: .9, am: 100, ap: 150 },
    profession: 3, elementType: 205, baseProps: {}, rank: 4,
  })
  assert.equal(result.ruleName, 'ZZZ·高影画')
  assert.equal(result.weight[21103], .25)
})
