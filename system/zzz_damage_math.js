const num = value => Number.isFinite(Number(value)) ? Number(value) : 0
const clamp = (value, min, max) => Math.min(max, Math.max(min, value))

export function findAnomalyData(rows = [], { type, elementType, subElementType = 0 } = {}) {
  const source = Array.isArray(rows) ? rows.filter(row => Number(row?.element_type) === Number(elementType)) : []
  const candidates = type === '紊乱'
    ? source.filter(row => row?.discover)
    : source.filter(row => row?.name === type && Number(row?.multiplier) > 0)
  if (candidates.length === 1) return candidates[0]
  return candidates.find(row => Number(row.sub_element_type || 0) === Number(subElementType || 0)) || null
}

export function anomalyMultiplier(profile, { type = '', durationAdd = 0, singleTick = false } = {}) {
  if (!profile) return { multiplier: 0, ticks: 0, duration: 0 }
  const duration = Math.max(0, num(profile.duration) + num(durationAdd))
  const interval = num(profile.interval)
  const ticks = singleTick ? 1 : (duration > 0 && interval > 0 ? Math.floor(duration / interval + 1e-9) : 1)
  if (profile.discover && type === '紊乱') {
    return {
      multiplier: num(profile.discover.fixed_multiplier) + ticks * num(profile.discover.multiplier),
      ticks,
      duration,
    }
  }
  return { multiplier: num(profile.multiplier) * ticks, ticks, duration }
}

export function calcAnomalyDamage({
  atk,
  multiplier,
  anomalyProficiency,
  level,
  anomalyCritRate = 0,
  anomalyCritdmg = 0,
  boost = 1,
  vulnerability = 1,
  resistance = 1,
  defence = 1,
  stun = 1,
  anomalyBoost = 1,
} = {}) {
  const base = Math.max(0, num(atk)) * Math.max(0, num(multiplier))
  const critRate = clamp(num(anomalyCritRate), 0, 1)
  const critdmg = clamp(num(anomalyCritdmg), 0, 5)
  const proficiencyArea = clamp(num(anomalyProficiency) / 100, 0, 10)
  const levelArea = Math.max(0, 1 + (Math.max(1, num(level) || 1) - 1) / 59)
  const critArea = 1 + critRate * critdmg
  const commonArea = num(boost) * num(vulnerability) * num(resistance) * num(defence) * num(stun)
  const anomalyArea = proficiencyArea * levelArea * num(anomalyBoost)
  return {
    base,
    critRate,
    critdmg,
    critArea,
    proficiencyArea,
    levelArea,
    anomalyBoost: num(anomalyBoost),
    commonArea,
    expect: base * commonArea * anomalyArea * critArea,
    // ZZZ only exposes a critical anomaly value when the anomaly itself can crit.
    crit: critRate > 0 ? base * commonArea * anomalyArea * (1 + critdmg) : null,
  }
}

export function calcSheerDamage({
  atk,
  rate,
  penetrationAdd = 0,
  critRate = 0,
  critdmg = 0,
  boost = 1,
  vulnerability = 1,
  resistance = 1,
  stun = 1,
  sheerBoost = 1,
} = {}) {
  const attack = Math.max(0, num(atk))
  const penetration = clamp(Math.trunc(attack * 0.3) + num(penetrationAdd), 0, 10000)
  const base = penetration * Math.max(0, num(rate))
  const safeCritRate = clamp(num(critRate), 0, 1)
  const safeCritdmg = clamp(num(critdmg), 0, 5)
  const critArea = 1 + safeCritRate * safeCritdmg
  const commonArea = num(boost) * num(vulnerability) * num(resistance) * num(stun) * num(sheerBoost)
  return {
    penetration,
    base,
    critRate: safeCritRate,
    critdmg: safeCritdmg,
    critArea,
    commonArea,
    expect: base * critArea * commonArea,
    crit: base * (1 + safeCritdmg) * commonArea,
  }
}
