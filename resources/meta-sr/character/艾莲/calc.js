const markedEnhancedBasic = { enhancedBasic: true, biteMark: true }

export const details = [{
  title: "普攻伤害·咬痕目标",
  params: { biteMark: true },
  dmg: ({ talent }, dmg) => dmg(talent.a["参数 1"], "a")
}, {
  title: "战技伤害·主目标",
  dmg: ({ talent }, dmg) => dmg(talent.e["参数 1"], "e")
}, {
  title: "战技伤害·相邻目标",
  dmg: ({ talent }, dmg) => dmg(talent.e["参数 2"], "e")
}, {
  title: "冰海潜游式·3点咬合力（主目标）",
  params: markedEnhancedBasic,
  dmg: ({ talent }, dmg) => dmg(talent.a2["参数 1"], "a")
}, {
  title: "冰海潜游式·6点咬合力（单敌）",
  params: markedEnhancedBasic,
  dmg: ({ talent }, dmg) => dmg(talent.a2["参数 1"] + 3 * talent.a2["参数 3"], "a")
}, {
  title: "冰海潜游式·相邻目标直击",
  params: { enhancedBasic: true },
  dmg: ({ talent }, dmg) => dmg(talent.a2["参数 2"], "a")
}, {
  title: "终结技伤害·咬痕目标",
  dmg: ({ talent }, dmg) => dmg(talent.q["参数 1"] + talent.q["参数 2"], "q")
}, {
  title: "终结技伤害·其余目标",
  dmg: ({ talent }, dmg) => dmg(talent.q["参数 1"], "q")
}, {
  title: "鲨牙布追加攻击",
  dmg: ({ talent }, dmg) => dmg(talent.t["参数 2"], "t")
}, {
  title: "零号连线·冰海潜游式（单敌）",
  params: markedEnhancedBasic,
  dmg: ({ talent }, dmg) => {
    // 零号连线：额外造成一次等同于艾莲该倍率的冰属性伤害，并弹射 3 次
    const times = Number(talent.t2["参数 2"]) || 1
    return dmg(talent.t2["参数 1"] * times, "a")
  }
}, {
  title: "秘技入战伤害·每个目标",
  params: { techniqueEntry: true },
  dmg: ({ talent }, dmg) => dmg(talent.z["参数 4"])
}]

export const defDmgIdx = 4
export const mainAttr = "atk,cpct,cdmg"
export const createdBy = "Mys-plugin"

export const buffs = [{
  title: "战技-咬痕：目标受到的普攻伤害提高[aEnemydmg]%",
  check: ({ params }) => params.biteMark === true,
  data: { aEnemydmg: ({ talent }) => talent.e["参数 5"] * 100 }
}, {
  title: "行迹-漫游模式：按2名队友提供增益计算，暴伤提高[cdmg]%，伤害提高[dmg]%",
  tree: 1,
  check: ({ params }) => !params.techniqueEntry,
  data: { cdmg: 128, dmg: 48 }
}, {
  title: "艾莲1魂：冰海潜游式的冰属性抗性穿透提高[kx]%",
  cons: 1,
  check: ({ params }) => params.enhancedBasic === true,
  data: { kx: 20 }
}, {
  title: "艾莲2魂：鲨牙布已攻击，下一次冰海潜游式的暴伤提高[aCdmg]%",
  cons: 2,
  check: ({ params }) => params.enhancedBasic === true,
  data: { aCdmg: 40 }
}, {
  title: "艾莲4魂：冰海潜游式无视目标[aIgnore]%的防御力",
  cons: 4,
  check: ({ params }) => params.enhancedBasic === true,
  data: { aIgnore: 24 }
}, {
  title: "艾莲6魂：冰海潜游式的冰属性抗性穿透额外提高[kx]%",
  cons: 6,
  check: ({ params }) => params.enhancedBasic === true,
  data: { kx: 20 }
}]
