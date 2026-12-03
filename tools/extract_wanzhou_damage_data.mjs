#!/usr/bin/env node
/** Extract WanZhou's damage_percentage curves and core-level scenario values. */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const rootArg = process.argv.indexOf('--mys-root')
const rootOption = rootArg >= 0 ? process.argv[rootArg + 1] : ''
const candidates = rootOption || process.env.MYS_PLUGIN_ROOT
  ? [path.resolve(rootOption || process.env.MYS_PLUGIN_ROOT)]
  : [path.join(process.cwd(), 'plugins', 'Mys-plugin'), path.join(ROOT, '..', 'Mys-plugin')]
const sourceFile = candidates.map(root => path.join(root, 'lib/components/Panel/resources/meta-zzz/character/挽昼/data.json'))
  .find(file => fs.existsSync(file))
if (!sourceFile) throw new Error('找不到 Mys-plugin 挽昼本地角色数据；可用 --mys-root 指定 Mys-plugin checkout')

const detail = JSON.parse(fs.readFileSync(sourceFile, 'utf8'))
function resolveTable(skillKey, tableKey, seen = new Set()) {
  const id = `${skillKey}/${tableKey}`
  if (seen.has(id)) throw new Error(`挽昼技能表引用循环：${id}`)
  const row = detail.talent?.[skillKey]?.tables?.[tableKey]
  if (!row) throw new Error(`挽昼技能表缺失：${id}`)
  const ref = row.values?.ref
  if (!ref) return row
  return resolveTable(ref.skill, String(ref.table), new Set(seen).add(id))
}

const skillType = { a: 0, d: 2, e: 1, q: 3, s: 6 }
const sceneDefs = [
  { key: 'a', label: '普攻：斩棘四段', type: 'AP', stacks: 3 },
  { key: 'a2', label: '普攻：执旌四段', type: 'AP', stacks: 3 },
  { key: 'a3', label: '普攻：执旌·聚锋', type: 'AX', cinder: true },
  { key: 's6', label: '反制支援：希望堡垒', type: 'LT' },
  { key: 'e3', label: '强化E：焚夜·曦生（改）', type: 'EQ', stacks: 3 },
  { key: 'e7', label: '强化E：燃灯·晦尽（改）', type: 'EQ', stacks: 3 },
  { key: 'e4', label: '强化E：焚夜·长暗终焉', type: 'EQ', cinder: true },
  { key: 'e8', label: '强化E：永昼之炬[含烬灭]', type: 'EQ', cinder: true, settleCinder: true },
  { key: 'q2', label: '终结技：此行，共赴前路', type: 'RZ', cinder: true },
  { key: 'q4', label: '终结技：重塑万象[含烬灭]', type: 'RZ', cinder: true, settleCinder: true },
]

const sceneRows = sceneDefs.map(scene => {
  const talent = detail.talent?.[scene.key]
  const type = `${scene.type}:${scene.key}`
  if (!talent) throw new Error(`挽昼代表招式缺失：${scene.key}`)
  const tables = []
  for (const [tableKey, original] of Object.entries(talent.tables || {})) {
    if (original.name === '毁伤伤害倍率') continue
    const row = resolveTable(scene.key, tableKey)
    if (row.source?.property !== 'damage_percentage') continue
    if (!Array.isArray(row.values) || row.values.length < 16 || row.values.some(v => !Number.isFinite(Number(v)))) {
      throw new Error(`挽昼伤害倍率数据无效：${scene.key}/${tableKey}`)
    }
    tables.push({ name: original.name, values: row.values.slice(0, 16).map(Number) })
  }
  if (!tables.length) throw new Error(`挽昼招式没有伤害倍率：${scene.key}`)
  return {
    ...scene,
    skillType: skillType[scene.key[0]],
    type,
    levelMultipliers: Array.from({ length: 16 }, (_, level) => tables.reduce((sum, row) => sum + row.values[level], 0)),
    parts: tables.map(row => row.name),
  }
})

const mutilationRow = Object.entries(detail.talent.a.tables || {}).find(([, row]) => row.name === '毁伤伤害倍率')
if (!mutilationRow) throw new Error('挽昼毁伤倍率数据缺失')
const mutilationValues = resolveTable('a', mutilationRow[0]).values
if (!Array.isArray(mutilationValues) || mutilationValues.length < 16) throw new Error('挽昼毁伤等级倍率无效')

const coreBonuses = []
for (let level = 1; level <= 7; level++) {
  const refs = detail.coreTalents?.levels?.[String(level)]?.[0]?.desc || []
  const [passiveIndex, textIndex] = refs[0] || []
  const passive = detail.passive?.[passiveIndex]
  const text = textIndex === -1 ? passive?.desc : passive?.descData?.[textIndex]
  const plain = String(text || '').replace(/<[^>]*>/g, '')
  const crit = plain.match(/获得\[极昼\]效果，暴击率提升([\d.]+)%/)
  const ignoreDef = plain.match(/无视目标([\d.]+)%的防御力/)
  if (!crit || !ignoreDef) throw new Error(`挽昼核心等级 ${level} 缺少极昼数据`)
  coreBonuses.push({ crit: Number(crit[1]) / 100, ignoreDef: Number(ignoreDef[1]) / 100 })
}

const output = {
  _comment: '挽昼本地技能倍率与核心等级参数；从 Mys-plugin resources/meta-zzz/character/挽昼/data.json 的 damage_percentage 与核心文本提取。计算公式按 HoYoGet 当前挽昼伤害模型实现。',
  _source: 'Mys-plugin/lib/components/Panel/resources/meta-zzz/character/挽昼/data.json',
  characterId: 1601,
  baseSharpDamage: Number(detail.baseAttr?.sharpCdmg) || 150,
  skillTypes: { 0: 'a/a2/a3', 1: 'e*', 2: 'd*', 3: 'q*', 6: 's*' },
  scenes: sceneRows,
  mutilationMultipliers: mutilationValues.slice(0, 16).map(Number),
  coreBonuses,
}

const outFile = path.join(ROOT, 'system/default/zzz_wanzhou_damage.json')
fs.writeFileSync(outFile, `${JSON.stringify(output, null, 2)}\n`)
console.log(`写入 ${outFile}：代表招式 ${sceneRows.length} 条、毁伤等级 ${output.mutilationMultipliers.length} 档、核心等级 ${coreBonuses.length} 档`)
