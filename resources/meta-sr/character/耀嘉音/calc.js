function getSkillAttackBonus ({ talent, cons, calc, attr }) {
  const ratio = talent.e["参数 1"] + (cons >= 2 ? 0.12 : 0)
  return calc(attr.atk) * ratio + talent.e["参数 3"]
}

function getEnhancedBasicDamage ({ talent, cons }, dmg) {
  return dmg(talent.a2["参数 1"] * (cons >= 4 ? 1.6 : 1), "a")
}

export const details = [{
  title: "普攻伤害",
  params: { skillActive: false },
  dmg: ({ talent }, dmg) => dmg(talent.a["参数 1"], "a")
}, {
  title: "战技攻击力加成",
  params: { skillActive: false },
  dmg: data => ({ avg: getSkillAttackBonus(data) })
}, {
  title: "高歌，倾落华彩·每个目标",
  dmg: getEnhancedBasicDamage
}, {
  title: "终结技伤害·每个目标",
  dmg: ({ talent, cons }, dmg) => dmg(talent.q["参数 1"] * (cons >= 4 ? 2 : 1), "q")
}, {
  title: "结界附加伤害·每个目标",
  dmg: ({ talent }, dmg) => dmg(talent.q["参数 4"])
}, {
  title: "零号连线·共舞主目标",
  dmg: ({ talent }, dmg) => dmg(talent.a3["参数 1"], "a")
}, {
  title: "零号连线·共舞相邻目标",
  dmg: ({ talent }, dmg) => dmg(talent.a3["参数 2"], "a")
}, {
  title: "1魂·高歌触发的真实伤害（单敌）",
  cons: 1,
  dmg: (data, dmg) => {
    const hit = getEnhancedBasicDamage(data, dmg)
    return { dmg: hit.dmg * 0.24, avg: hit.avg * 0.24 }
  }
}]

export const defDmgIdx = 2
export const defParams = { skillActive: true }
export const mainAttr = "atk,cpct,cdmg"
export const createdBy = "Mys-plugin"

export const buffs = [{
  title: "战技-虹光为你闪耀：攻击力提高[atkPlus]",
  check: ({ params }) => params.skillActive,
  sort: 8,
  data: { atkPlus: getSkillAttackBonus }
}, {
  title: "终结技结界：目标受到的伤害提高[enemydmg]%",
  data: { enemydmg: ({ talent }) => talent.q["参数 3"] * 100 }
}, {
  title: "天赋-弹奏银河的讯息：满层切分音使普攻伤害提高[aDmg]%",
  data: { aDmg: ({ talent }) => talent.t["参数 1"] * talent.t["参数 3"] * 100 }
}, {
  title: "行迹-幻想音阶：暴击率提高[cpct]%，暴伤提高[cdmg]%",
  tree: 1,
  sort: 9,
  data: {
    cpct: 50,
    cdmg: ({ calc, attr }) => Math.min(200, Math.max(0, Math.floor((calc(attr.atk) - 2000) / 200) * 20))
  }
}, {
  title: "行迹-不夜巡演：持有切分音时伤害提高[dmg]%",
  tree: 3,
  data: { dmg: 40 }
}, {
  title: "耀嘉音2魂：满层切分音使暴伤提高[cdmg]%",
  cons: 2,
  data: { cdmg: ({ talent }) => Math.min(40, talent.t["参数 3"] * 4) }
}, {
  title: "耀嘉音6魂：结界内全属性抗性穿透提高[kx]%",
  cons: 6,
  data: { kx: 20 }
}]
