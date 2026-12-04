import assert from 'node:assert/strict'
import test from 'node:test'
import { calcWanzhouDamage, wanzhouCinderFactor, wanzhouSharpCritical } from '../system/zzz_wanzhou_damage.js'

const damageAreas = (bp, level, extra) => ({
  crit: Math.min(1, Number.parseFloat(bp.crit.final) / 100 + (extra.critRateAdd || 0)),
  critdmg: Number.parseFloat(bp.critdam.final) / 100,
  boost: extra.boost || 1,
  vulnerability: extra.vulnerability || 1,
  resistance: 1 - (extra.enemyResistance - (extra.resIgnoreAdd || 0)),
  defence: .5 + (extra.defIgnoreAdd || 0) * .1,
  stun: extra.stunVulnerability,
})
const buffAreas = () => ({
  boost: 1, vulnerability: 1, critRateAdd: 0, critdmgAdd: 0,
  penRatioAdd: 0, penValueAdd: 0, resIgnoreAdd: 0, defIgnoreAdd: 0,
  stunVulnerabilityAdd: 0, anomalyProficiencyAdd: 0, anomalyBoost: 1,
  anomalyCritRateAdd: 0, anomalyCritdmgAdd: 0, anomalyDurationAdd: 0,
  penetrationAdd: 0, sheerBoost: 1, sharpdmgAdd: 0, sharpeningAdd: 0,
  attackAdd: 0, multiplierAdd: 0, impactAdd: 0, hpAdd: 0, defenceAdd: 0, anomalyMasteryAdd: 0,
  applied: [], missing: [],
})
const buffContext = () => ({ charName: '挽昼', weapon: '蜃炎梦火', weaponProfession: 7, profession: 7, refine: 1, suits: [], rank: 4, tLevel: 5, baseProps: {} })
const displayBuff = b => ({ ...b, value: `${Number(b.value) * 100}%` })

test('sharp crit has first and overflow-triggered second roll; shows highest sharp outcome', () => {
  assert.deepEqual(wanzhouSharpCritical(.8, 1.5), {
    firstRate: .8,
    secondRate: 0,
    expect: 1 - .8 + .8 * 2.5,
    highest: 2.5,
  })
  const over = wanzhouSharpCritical(1.25, 1.5)
  assert.equal(over.secondRate, .25)
  assert.equal(over.expect, 1 - 1 + 1 * 2.5 * (1 + .25 * 1.5))
  assert.equal(over.highest, 2.5 * 2.5)
})

test('WanZhou uses local skill levels, defense scaling, default enemy settings, cinder and settlement', () => {
  let seenEnemy
  const avatar = {
    id: 1601, level: 60, rank: 4, element_type: 201, avatar_profession: 7,
    skills: [
      { skill_type: 0, level: 16 }, { skill_type: 1, level: 16 },
      { skill_type: 3, level: 16 }, { skill_type: 5, level: 5 }, { skill_type: 6, level: 16 },
    ],
    weapon: {
      name: '蜃炎梦火', star: 1,
      talent_content: '暴击率提升20%；火属性伤害提升20%；火属性锐化伤害提升10%',
    },
    equip: [],
    properties: [
      { property_name: '锐暴伤害', final: '150.0%' },
      { property_name: '暴击伤害', final: '64.4%' },
    ],
  }
  const bp = {
    def: { final: '2500' }, crit: { final: '80%' }, critdam: { final: '64.4%' },
    dmgbonus: { final: '0%' },
  }
  const result = calcWanzhouDamage({
    bp, level: 60, avatar, charName: '挽昼', getBuffAreas: buffAreas,
    buildBuffContext: buffContext, damageBuffDisplay: displayBuff,
    calcDamageAreas: (_bp, _level, extra) => {
      seenEnemy = [extra.enemyLevel, extra.enemyResistance, extra.stunVulnerability]
      return damageAreas(_bp, _level, extra)
    },
  })
  assert.equal(result.ok, true)
  assert.equal(result.isWanzhou, true)
  assert.equal(result.skills.length, 10)
  assert.deepEqual(seenEnemy, [70, 0, 1])
  const normal = result.skills.find(s => s.name === '普攻：斩棘四段')
  assert.equal(normal.level, 16)
  assert.equal(normal.parts.length, 2)
  assert.match(normal.parts[1].name, /毁伤（3层残痕）/)
  const q4 = result.skills.find(s => s.name.includes('重塑万象'))
  assert.ok(q4.calc.settlement > 0)
  assert.equal(q4.calc.cinderRepeat, 1)
  // 暴击率直接用面板值（米游社面板已含暴伤转暴击），不再叠加折算，故为 80
  assert.equal(q4.calc.firstCritRate, 80)
  assert.ok(q4.calc.settlementHighest > 0)
  assert.ok(wanzhouCinderFactor({ key: 'q4', rank: 4, firstCinder: true }) > wanzhouCinderFactor({ key: 'q4', rank: 4 }))
})
