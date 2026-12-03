import assert from 'node:assert/strict'
import test from 'node:test'
import { anomalyMultiplier, calcAnomalyDamage, calcSheerDamage, findAnomalyData } from '../system/zzz_damage_math.js'
import { getBuffAreas } from '../system/zzz_buff.js'

const anomalyRows = [
  { name: '灼烧', element_type: 201, sub_element_type: 0, duration: 10, interval: .5, multiplier: .5,
    discover: { fixed_multiplier: 4.5, multiplier: .5 } },
  { name: '紊乱', element_type: 201, sub_element_type: 0, duration: 10, interval: .5, multiplier: 0,
    discover: { fixed_multiplier: 4.5, multiplier: .5 } },
  { name: '强击', element_type: 200, sub_element_type: 0, duration: 0, interval: 0, multiplier: 7.13 },
]

test('selects anomaly profile by damage element and subtype', () => {
  assert.equal(findAnomalyData(anomalyRows, { type: '灼烧', elementType: 201, subElementType: 0 })?.multiplier, .5)
  assert.equal(findAnomalyData(anomalyRows, { type: '灼烧', elementType: 200 }), null)
})

test('counts periodic anomaly ticks and uses the dedicated disorder formula', () => {
  const burn = anomalyMultiplier(anomalyRows[0], { type: '灼烧' })
  assert.equal(burn.ticks, 20)
  assert.equal(burn.multiplier, 10)
  const oneBurn = anomalyMultiplier(anomalyRows[0], { type: '灼烧', singleTick: true })
  assert.equal(oneBurn.multiplier, .5)
  const disorder = anomalyMultiplier(anomalyRows[1], { type: '紊乱', durationAdd: 5 })
  assert.equal(disorder.ticks, 30)
  assert.equal(disorder.multiplier, 19.5)
})

test('anomaly damage applies proficiency, level, anomaly boost and its separate crit area', () => {
  const result = calcAnomalyDamage({
    atk: 1000, multiplier: 7.13, anomalyProficiency: 200, level: 60,
    anomalyCritRate: .5, anomalyCritdmg: 1, boost: 1.2, vulnerability: 1.1,
    resistance: 1.2, defence: .5, stun: 1, anomalyBoost: 1.3,
  })
  assert.equal(result.base, 7130)
  assert.equal(result.proficiencyArea, 2)
  assert.equal(result.levelArea, 2)
  assert.equal(result.critArea, 1.5)
  assert.equal(result.expect, 7130 * 1.2 * 1.1 * 1.2 * .5 * 2 * 2 * 1.3 * 1.5)
  assert.equal(result.crit, 7130 * 1.2 * 1.1 * 1.2 * .5 * 2 * 2 * 1.3 * 2)
  assert.equal(calcAnomalyDamage({ atk: 100, multiplier: 1, anomalyProficiency: 100, level: 60 }).crit, null)
})

test('rupture sheer damage uses truncated penetration force and skips defence', () => {
  const result = calcSheerDamage({ atk: 1001, rate: 2, penetrationAdd: 31, critRate: .5, critdmg: 1, sheerBoost: 1.2 })
  assert.equal(result.penetration, Math.trunc(1001 * .3) + 31)
  assert.equal(result.base, result.penetration * 2)
  assert.equal(result.expect, result.base * 1.5 * 1.2)
  assert.equal(result.crit, result.base * 2 * 1.2)
})

test('upstream rule data resolves anomaly-only buffs and their skill ranges', () => {
  const active = getBuffAreas({ charName: '简', element: 'Physical', key: '强击', rank: 0, dynLevel: 7 })
  assert.equal(active.anomalyCritdmgAdd, .5)
  const outOfRange = getBuffAreas({ charName: '简', element: 'Physical', key: '普攻', rank: 0, dynLevel: 7 })
  assert.equal(outOfRange.anomalyCritdmgAdd, 0)
})
