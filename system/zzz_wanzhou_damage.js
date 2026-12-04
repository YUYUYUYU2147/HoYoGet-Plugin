import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DATA_FILE = path.join(ROOT, 'system/default/zzz_wanzhou_damage.json')
const ITEM_FILE = path.join(ROOT, 'system/default/zzz_item_stat.json')
const norm = v => String(v ?? '').replace(/,/g, '').trim()
const number = v => {
  const s = norm(v)
  const n = Number.parseFloat(s)
  if (!Number.isFinite(n)) return 0
  return s.includes('%') ? n / 100 : n
}
const round = (v, digits = 4) => Math.round(Number(v) * 10 ** digits) / 10 ** digits

let dataCache
let itemCache
function loadData() {
  if (!dataCache) dataCache = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'))
  return dataCache
}
function loadItems() {
  if (!itemCache) {
    try { itemCache = JSON.parse(fs.readFileSync(ITEM_FILE, 'utf8')) } catch { itemCache = { weapons: {} } }
  }
  return itemCache
}

/** 锐暴在首次暴击后进行一次独立判定；二段概率来自超过100%的暴击率。 */
export function wanzhouSharpCritical(rate, sharpDamage) {
  const first = Math.min(1, Math.max(0, Number(rate) || 0))
  const second = Math.min(1, Math.max(0, (Number(rate) || 0) - 1))
  const sharp = Math.max(0, Number(sharpDamage) || 0)
  return {
    firstRate: first,
    secondRate: second,
    expect: 1 - first + first * (1 + sharp) * (1 + second * sharp),
    highest: (1 + sharp) * (second > 0 ? 1 + sharp : 1),
  }
}

export function wanzhouCinderFactor({ key, isMutilation = false, rank = 0, firstCinder = false } = {}) {
  const cinderSkills = new Set(['a3', 'e4', 'e8', 'q2', 'q4'])
  const base = isMutilation ? .4 : cinderSkills.has(key) ? .6 : Number(rank) >= 2 ? .3 : 0
  const bonus = (Number(rank) >= 2 ? .35 : 0)
    + (Number(rank) >= 4 && firstCinder && ['e8', 'q4'].includes(key) ? .65 : 0)
  return base * (1 + bonus)
}

function weaponBonuses(avatar) {
  const weapon = avatar?.weapon || {}
  if (weapon.name !== '蜃炎梦火') return { active: false, critRate: 0, fireBoost: 0, sharpBoost: 0 }
  const refine = Math.max(1, Math.min(5, Number(weapon.star) || 1))
  let desc = String(weapon.talent_content || '')
  if (!desc) {
    const row = loadItems().weapons?.['14160']
    desc = String(row?.talents?.[String(refine)] || '')
  }
  const read = re => {
    const m = desc.replace(/<[^>]*>/g, '').match(re)
    return m ? Number(m[1]) / 100 : 0
  }
  return {
    active: true,
    critRate: read(/暴击率提升([\d.]+)%/),
    fireBoost: read(/火属性伤害提升([\d.]+)%/),
    sharpBoost: read(/火属性锐化伤害提升([\d.]+)%/),
  }
}

function cdmgTraitValue(avatar, bp) {
  // The passive converts each 1% of initial CDMG (base + added stats), not only
  // the current disk roll. The profile's final property already represents that
  // initial stat; use it once to avoid reconstructing partial gear sources.
  const row = avatar?.properties?.find(property => property.property_name === '暴击伤害')
  return Math.max(0, number(row?.final ?? bp?.critdam?.final))
}

function buffRow(name, src, type, value, format = 'percent') {
  const shown = format === 'number' ? String(round(value, 2)) : `${round(value * 100, 1)}%`
  return { name, src, type, value: shown }
}

/**
 * WanZhou's local damage simulation. It reuses HoYoGet's common buff and
 * damage-area helpers, with the character-specific defense/sharpening/crit,
 * cinder, mutilation, and cinder-settlement rules layered on top.
 */
export function calcWanzhouDamage({ bp, level, avatar, getBuffAreas, calcDamageAreas, buildBuffContext, damageBuffDisplay }) {
  const data = loadData()
  const rates = new Map((avatar?.skills || []).map(row => [Number(row.skill_type), Number(row.level)]))
  const weapon = weaponBonuses(avatar)
  const rank = Number(avatar?.rank) || 0
  const coreLevel = Math.max(1, Math.min(7, rates.get(5) || 1))
  const core = data.coreBonuses[coreLevel - 1] || data.coreBonuses[0]
  const defense = Math.max(0, number(bp?.def?.final))
  if (!(defense > 0)) return { ok: false, error: '面板防御力为 0，无法计算挽昼伤害' }
  const cdmgTraits = cdmgTraitValue(avatar, bp)
  const coreCrit = Number(core?.crit) || 0
  const coreDefIgnore = Number(core?.ignoreDef) || 0
  const extraAbilitySharp = .25
  const critConversion = cdmgTraits * .35
  const baseContext = buildBuffContext(avatar, '挽昼', bp)
  const buffMiss = new Set()
  const rows = []

  const calcPart = (scene, multiplier, rangeKey) => {
    const baseBuff = getBuffAreas({
      ...baseContext,
      charName: '挽昼', charFull: '挽昼',
      element: 'Fire', key: rangeKey, dynLevel: coreLevel,
    })
    for (const missing of baseBuff.missing || []) {
      if (!missing.includes('角色（挽昼）未收录')) buffMiss.add(missing)
      if (weapon.active && missing.includes('音擎「蜃炎梦火」未收录')) buffMiss.delete(missing)
    }
    const rankIgnore = rank >= 6 ? .15 : 0
    const rankResIgnore = rank >= 1 ? .15 : 0
    const rankBoost = rank >= 4 ? .1 : 0
    const custom = {
      ...baseBuff,
      /* 暴击率直接用面板值：米游社面板已包含「暴伤转暴击」被动与核心/音擎等常驻加成，
         这里只需叠加战斗中 buff（baseBuff.critRateAdd），不再重复加 critConversion/coreCrit/weapon.critRate。 */
      critRateAdd: baseBuff.critRateAdd || 0,
      defIgnoreAdd: (baseBuff.defIgnoreAdd || 0) + coreDefIgnore + rankIgnore,
      resIgnoreAdd: (baseBuff.resIgnoreAdd || 0) + rankResIgnore,
      boost: (baseBuff.boost || 1) + rankBoost + weapon.fireBoost,
      sharpdmgAdd: (baseBuff.sharpdmgAdd || 0) + extraAbilitySharp,
      sharpeningAdd: (baseBuff.sharpeningAdd || 0) + weapon.sharpBoost,
      stunVulnerability: 1,
      enemyLevel: Number(avatar?.enemyLv) || 70,
      enemyResistance: 0,
      isSheer: false,
    }
    const areas = calcDamageAreas(bp, level, custom)
    const def = Math.max(0, defense + (baseBuff.defenceAdd || 0))
    const totalMultiplier = Math.max(0, Number(multiplier) + (baseBuff.multiplierAdd || 0))
    const base = def * totalMultiplier
    const critRate = number(bp?.crit?.final) + custom.critRateAdd
    const baseSharp = avatar?.properties?.find(row => row.property_name === '锐暴伤害')
      ? number(avatar.properties.find(row => row.property_name === '锐暴伤害').final)
      : Number(data.baseSharpDamage) / 100
    const sharpDamage = Math.max(0, baseSharp + custom.sharpdmgAdd)
    const sharpCritical = wanzhouSharpCritical(critRate, sharpDamage)
    const areasMultiplier = areas.boost * areas.vulnerability * areas.resistance * areas.defence * areas.stun * (1 + (custom.sharpeningAdd || 0))
    const expect = base * areasMultiplier * sharpCritical.expect
    const crit = base * areasMultiplier * sharpCritical.highest
    const manualApplied = [
      coreCrit ? buffRow('核心被动：极昼', '核心被动', '暴击率', coreCrit) : null,
      coreDefIgnore ? buffRow('核心被动：极昼', '核心被动', '无视防御', coreDefIgnore) : null,
      weapon.critRate ? buffRow('蜃炎梦火·常驻', '音擎', '暴击率', weapon.critRate) : null,
      weapon.active && weapon.fireBoost ? buffRow('蜃炎梦火·灼息', '音擎', '增伤', weapon.fireBoost) : null,
      weapon.active && weapon.sharpBoost ? buffRow('蜃炎梦火·灼息', '音擎', '锐化增伤', weapon.sharpBoost) : null,
      extraAbilitySharp ? buffRow('额外能力：众愿一心', '额外能力', '锐暴伤害', extraAbilitySharp) : null,
      rankResIgnore ? buffRow('1影：火抗无视', '影画', '无视抗性', rankResIgnore) : null,
      rankBoost ? buffRow('4影：全伤提升', '影画', '增伤', rankBoost) : null,
      rankIgnore ? buffRow('6影：无视防御', '影画', '无视防御', rankIgnore) : null,
    ].filter(Boolean)
    const applied = [...(baseBuff.applied || []).map(row => ({ ...row, value: damageBuffDisplay(row) })), ...manualApplied]
    return {
      baseBuff, custom, areas, def, totalMultiplier, base, critRate, cdmgTraits,
      conversion: critConversion, sharpDamage, sharpCritical, areasMultiplier,
      expect, crit, applied,
    }
  }

  for (const scene of data.scenes) {
    const skillLevel = rates.get(Number(scene.skillType))
    if (!Number.isInteger(skillLevel) || skillLevel < 1) continue
    const mainRate = Number(scene.levelMultipliers?.[Math.min(16, skillLevel) - 1])
    if (!(mainRate > 0)) continue
    const firstCinder = !!scene.settleCinder && rank >= 4
    const main = calcPart(scene, mainRate, scene.type)
    const mainCinderFactor = wanzhouCinderFactor({ key: scene.key, rank, firstCinder })
    let totalExpect = main.expect
    let totalCrit = main.crit
    let totalBase = main.base
    let totalMultiplier = main.totalMultiplier
    let cinderExpect = main.expect * mainCinderFactor
    let cinderCrit = main.crit * mainCinderFactor
    let mutilationPart = null
    let mutilationCinderFactor = 0
    const parts = [{
      name: scene.label,
      key: scene.key,
      rate: round(main.totalMultiplier, 3),
      base: Math.round(main.base),
      expect: Math.round(main.expect),
      crit: Math.round(main.crit),
      boost: round(main.areas.boost, 3),
      critArea: round(main.sharpCritical.expect, 3),
      defArea: round(main.areas.defence, 4),
    }]
    const buffRows = [...main.applied]
    const mutilationStacks = Number(scene.stacks) || 0
    if (mutilationStacks > 0) {
      const level = Math.min(16, skillLevel)
      const mutilationRate = Number(data.mutilationMultipliers?.[level - 1]) * mutilationStacks
      mutilationPart = calcPart({ ...scene, key: 'a', type: 'AP:a:9', isMutilation: true }, mutilationRate, 'AP:a:9')
      mutilationCinderFactor = wanzhouCinderFactor({ key: 'a', isMutilation: true, rank })
      totalExpect += mutilationPart.expect
      totalCrit += mutilationPart.crit
      totalBase += mutilationPart.base
      totalMultiplier += mutilationPart.totalMultiplier
      cinderExpect += mutilationPart.expect * mutilationCinderFactor
      cinderCrit += mutilationPart.crit * mutilationCinderFactor
      parts.push({
        name: `毁伤（${mutilationStacks}层残痕）`, key: 'a:9', rate: round(mutilationPart.totalMultiplier, 3),
        base: Math.round(mutilationPart.base), expect: Math.round(mutilationPart.expect), crit: Math.round(mutilationPart.crit),
        boost: round(mutilationPart.areas.boost, 3), critArea: round(mutilationPart.sharpCritical.expect, 3),
        defArea: round(mutilationPart.areas.defence, 4),
      })
      buffRows.push(...mutilationPart.applied)
    }
    const cinderRepeat = scene.settleCinder && rank >= 6 && scene.key === 'q4' ? 1.8 : 1
    const settlement = scene.settleCinder ? cinderExpect * cinderRepeat : 0
    const settlementCrit = scene.settleCinder ? cinderCrit * cinderRepeat : 0
    totalExpect += settlement
    totalCrit += settlementCrit
    if (settlement) parts.push({
      name: `烬灭结算${cinderRepeat > 1 ? ' ×1.8' : ''}`,
      key: 'cinder-settlement', rate: 0, base: Math.round(cinderExpect),
      expect: Math.round(settlement), crit: Math.round(settlementCrit),
      boost: 1, critArea: 1, defArea: 1,
    })

    const primaryArea = main.areas
    const rankBoost = rank >= 4 ? .1 : 0
    const cinderRatio = wanzhouCinderFactor({ key: scene.key, rank, firstCinder })
    const cinderText = `${round(cinderRatio * 100, 1)}%`
    const calc = {
      kind: 'sharp',
      atk: Math.round(main.def),
      defense: Math.round(main.def),
      panelCritRate: round(number(bp?.crit?.final) * 100, 2),
      sharpCritRate: round(main.critRate * 100, 2),
      rate: round(totalMultiplier, 3),
      base: Math.round(totalBase),
      critRate: round(main.critRate * 100, 2),
      critdmg: round(main.cdmgTraits * 100, 2),
      critConversion: round(main.conversion * 100, 2),
      coreCrit: round(coreCrit * 100, 2),
      weaponCrit: round(weapon.critRate * 100, 2),
      sharpDamage: round(main.sharpDamage * 100, 2),
      firstCritRate: round(main.sharpCritical.firstRate * 100, 2),
      secondSharpRate: round(main.sharpCritical.secondRate * 100, 2),
      sharpExpectation: round(main.sharpCritical.expect, 4),
      sharpHighest: round(main.sharpCritical.highest, 4),
      mainFormula: `${Math.round(main.defense)} × ${round(main.totalMultiplier, 3)} × ${round(main.areasMultiplier, 4)}`,
      mainExpected: Math.round(main.expect),
      mainHighest: Math.round(main.crit),
      mutilationFormula: mutilationPart ? `${Math.round(mutilationPart.def)} × ${round(mutilationPart.totalMultiplier, 3)} × ${round(mutilationPart.areasMultiplier, 4)}` : '',
      mutilationExpected: mutilationPart ? Math.round(mutilationPart.expect) : 0,
      mutilationHighest: mutilationPart ? Math.round(mutilationPart.crit) : 0,
      mutilationCinderRatio: round(mutilationCinderFactor * 100, 1),
      mainCinderRatio: round(mainCinderFactor * 100, 1),
      mainCinderAmount: Math.round(main.expect * mainCinderFactor),
      mutilationCinderAmount: mutilationPart ? Math.round(mutilationPart.expect * mutilationCinderFactor) : 0,
      cinderRepeat,
      mainSharpExpectation: round(main.sharpCritical.expect, 4),
      mainSharpHighest: round(main.sharpCritical.highest, 4),
      mutilationSharpExpectation: mutilationPart ? round(mutilationPart.sharpCritical.expect, 4) : 0,
      mutilationSharpHighest: mutilationPart ? round(mutilationPart.sharpCritical.highest, 4) : 0,
      boost: round(primaryArea.boost, 4),
      boostFormula: `1 + Σ 增伤 + 专武火伤 ${round(weapon.fireBoost * 100, 1)}% + 4影 ${round(rankBoost * 100, 1)}%`,
      vulnerability: round(primaryArea.vulnerability, 4),
      resistance: round(primaryArea.resistance, 4),
      defence: round(primaryArea.defence, 4),
      defIgnore: round(main.custom.defIgnoreAdd * 100, 2),
      stun: round(primaryArea.stun, 4),
      sharpening: round(1 + customAreaSharp(main), 4),
      cinderRatio: cinderText,
      cinderAmount: Math.round(cinderExpect),
      cinderHighest: Math.round(cinderCrit),
      settlement: Math.round(settlement),
      settlementHighest: Math.round(settlementCrit),
      enemyLevel: Number(avatar?.enemyLv) || 70,
      expect: Math.round(totalExpect),
      crit: Math.round(totalCrit),
      parts,
    }
    rows.push({
      name: scene.label,
      skillType: scene.skillType,
      key: scene.type,
      kind: 'sharp',
      level: skillLevel,
      rate: round(totalMultiplier, 3),
      totalRate: round(totalBase / (defense || 1), 3),
      base: Math.round(totalBase),
      boost: round(primaryArea.boost, 3),
      expect: Math.round(totalExpect),
      crit: Math.round(totalCrit),
      adds: mutilationStacks ? ['a:9'] : [],
      parts,
      buffList: [...new Map(buffRows.map(row => [`${row.src}|${row.name}|${row.type}|${row.value}`, row])).values()],
      buffNames: [...new Set(buffRows.map(row => row.name))],
      buffMiss: main.baseBuff.missing || [],
      calc,
    })
  }
  if (!rows.length) return { ok: false, error: '挽昼技能资料表无法读取角色技能等级' }
  rows.sort((a, b) => b.expect - a.expect)
  const top = rows[0]
  const notes = [
    `挽昼本地倍率模型：${top.calc.enemyLevel}级敌人、无属性抗性、未失衡；默认极昼与额外能力生效。`,
    '防御力作为基础区；锐化伤害触发普通暴击，锐暴独立判定且不使用普通暴击伤害。',
    '普攻四段、改强化E按3层残痕计算毁伤；烬灭仅结算本招积攒量，不含历史烬痕。',
    '烬灭按本次锐化伤害积攒量直接结算；未公开系数的燎源灼烧未计入。',
    '暴击伤害词条按每1%转换0.35%暴击率；暴击栏显示最高锐暴结果。',
    [...buffMiss].filter(msg => !msg.includes('角色（挽昼）未收录')).length
      ? `未收录增益：${[...new Set([...buffMiss])].filter(msg => !msg.includes('角色（挽昼）未收录')).join('、')}` : '',
  ].filter(Boolean)
  return {
    ok: true,
    isWanzhou: true,
    atk: Math.round(defense),
    areas: top.calc,
    critdmg: top.calc.sharpDamage / 100,
    buffRows: top.buffList,
    buffMiss: [...new Set(rows.flatMap(row => row.buffMiss || []))],
    notes,
    skills: rows,
    top,
    areasTxt: `锐暴期望×${top.calc.sharpExpectation} 锐化增伤×${top.calc.sharpening} 抗性×${top.calc.resistance} 防御×${top.calc.defence}`,
  }
}

function customAreaSharp(result) {
  return Number(result.custom?.sharpeningAdd) || 0
}
