/**
 * 从 ZZZ-Plugin 的伤害模型里提取「角色 → 技能 → 各等级倍率」。
 *
 * 数据性质说明（重要）：
 *   技能倍率与异常结算项目同步自 YUYUYUYU2147/ZZZ-Plugin 的公开角色数据。
 *   这里只提取倍率**数值**，不搬运其计算引擎：
 *   - 不复制 Calculator.js（伤害公式我们自己实现）
 *   - 不复制 score.js（驱动盘评分我们用另一套口径）
 *   - 只读 data.json 里的 skill 倍率数组与 calc.js 里的技能中文名映射
 *
 * 三个来源文件（均来自 ZZZ-Plugin，本机已安装）：
 *   resources/map/PartnerId2Data.json   角色 id ↔ 简称/全名
 *   dist/model/damage/character/<角色>/calc.js     技能键 → 中文技能名
 *   dist/model/damage/character/<角色>/data.json   技能键 → 16 级倍率数组
 *
 * 用法：node tools/extract_zzz_skill_rate.mjs [--zzz-root <ZZZ-Plugin checkout>]
 */

import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const ANOMALY_TYPES = new Set(['强击', '灼烧', '碎冰', '感电', '侵蚀', '紊乱', '畏缩', '霜寒'])
const rootArg = process.argv.indexOf('--zzz-root')
const rootOption = rootArg >= 0 ? process.argv[rootArg + 1] : ''
// ZZZ-Plugin 不一定在 process.cwd() 下（例如从插件目录里直接跑脚本），
// 可用 --zzz-root 指定上游主分支 checkout，默认逐个候选位置找。
const ZZZ = (rootOption || process.env.ZZZ_PLUGIN_ROOT) ? path.resolve(rootOption || process.env.ZZZ_PLUGIN_ROOT) : [
  path.join(process.cwd(), 'plugins', 'ZZZ-Plugin'),
  path.join(ROOT, '..', 'ZZZ-Plugin'),
].find(p => fs.existsSync(path.join(p, 'dist', 'model', 'damage', 'character'))) || ''
const MAP_FILE = path.join(ZZZ, 'resources', 'map', 'PartnerId2Data.json')
const CHAR_DIR = path.join(ZZZ, 'dist', 'model', 'damage', 'character')
const OUT = path.join(ROOT, 'system', 'default', 'zzz_skill_rate.json')

/**
 * calc.js 里技能条目形如
 *   { name: '强化特殊技：鲨卷风', type: 'EQ2', after: ({ damage }) => damage.add('EQ1') }
 *
 * `after` 表达「这一招的伤害还要**加上**别的招式的伤害」，有两种算子：
 *   damage.add('CCX0') —— 追加另一个技能键的完整伤害（子段有自己的倍率与乘区）
 *   damage.x(3)         —— 整条伤害乘以系数
 * 多段技能（鲨卷风 = 横扫 + 后续段、蓄力攻击 = 蓄力 + 回旋斩击）就靠这个表达，
 * 不算进去的话这些招式会低估一大截。
 *
 * 直接 import 模块拿结构化数据（after 是函数，拿 toString() 再解析算子），
 * 比正则啃源码稳：calc.js 里有换行、双引号字符串、块语句 body 的写法差异。
 */
const OP_RE = /damage\.(add|x|fnc)\s*\(\s*(?:'([^']*)'|"([^"]*)"|(-?[\d.]+))[^)]*\)/g

function parseAfterOps(fn) {
  if (typeof fn !== 'function') return []
  const src = fn.toString()
  const ops = []
  let m
  while ((m = OP_RE.exec(src))) {
    const kind = m[1]
    if (kind === 'add') ops.push({ op: 'add', key: m[2] || m[3] || '' })
    else if (kind === 'x') ops.push({ op: 'x', n: Number(m[4]) })
    // fnc 内部是箭头函数/表达式，静态不可知，不收录
  }
  return ops.filter(o => o.op !== 'add' || o.key)
}

/** 读 calc.js 的 skills 数组 → [{ name, key, isMain, isHide, ops }] */
async function loadCalcSkills(calcFile) {
  try {
    const mod = await import(pathToFileURL(calcFile).href)
    // 老角色是 `export const skills = [...]`，新角色改成 `export default { skills: [...] }`
    const skills = Array.isArray(mod.skills)
      ? mod.skills
      : (Array.isArray(mod.default?.skills) ? mod.default.skills : null)
    if (!skills) return null
    return skills
      .filter(s => s && s.type && typeof s.type === 'string')
      .map(s => ({
        name: String(s.name || '').trim(),
        key: String(s.type).trim(),
        kind: ANOMALY_TYPES.has(String(s.type).trim()) ? 'anomaly' : 'skill',
        element: typeof s.element === 'string' ? s.element : '',
        isMain: !!s.isMain,
        isHide: !!s.isHide,
        ops: parseAfterOps(s.after),
      }))
  } catch (err) {
    console.warn(`  ${path.basename(path.dirname(calcFile))}：calc.js 解析失败（${err.message}），技能名与多段关系按缺失处理`)
    return null
  }
}

/** 角色 id → 简称/全名，用来把目录名对上游戏内的名字 */
function loadPartnerMap() {
  try {
    const raw = JSON.parse(fs.readFileSync(MAP_FILE, 'utf-8'))
    const byId = {}
    for (const [id, v] of Object.entries(raw)) {
      byId[id] = { name: v.name || '', fullName: v.full_name || v.name || '' }
    }
    return byId
  } catch (err) {
    console.warn('读不到 PartnerId2Data.json，角色 id 将不写入：', err.message)
    return {}
  }
}

const clean = (s) => String(s || '').replace(/[\s「」【】]/g, '')

async function main() {
  if (!fs.existsSync(CHAR_DIR)) {
    console.error('找不到 ZZZ-Plugin 的伤害模型目录，先安装 ZZZ-Plugin')
    process.exit(1)
  }
  const partnerMap = loadPartnerMap()

  // 目录名（简称）→ 角色 id。ZZZ-Plugin 的目录用简称，PartnerId2Data 也有 name 字段
  const name2id = new Map()
  for (const [id, v] of Object.entries(partnerMap)) {
    for (const n of [v.name, v.fullName]) {
      if (n) name2id.set(clean(n), Number(id))
    }
  }

  const result = {}
  const dirs = fs.readdirSync(CHAR_DIR).filter(d => fs.statSync(path.join(CHAR_DIR, d)).isDirectory())
  let skillTotal = 0
  let anomalySkillTotal = 0
  const noSkillName = []
  let multiHit = 0

  for (const dir of dirs) {
    const dataFile = path.join(CHAR_DIR, dir, 'data.json')
    const calcFile = path.join(CHAR_DIR, dir, 'calc.js')
    if (!fs.existsSync(dataFile)) continue

    let skill
    try {
      skill = JSON.parse(fs.readFileSync(dataFile, 'utf-8')).skill || {}
    } catch (err) {
      console.warn(`  跳过 ${dir}：data.json 解析失败（${err.message}）`)
      continue
    }
    if (!Object.keys(skill).length) continue

    // 技能键 → 中文名/多段关系；calc.js 里没有的键（如 AXP/AXQ 这类强化分支）留空名
    const key2name = {}
    const key2extra = {}
    const key2element = {}
    const anomalySkills = []
    if (fs.existsSync(calcFile)) {
      for (const it of (await loadCalcSkills(calcFile)) || []) {
        if (it.kind === 'anomaly') {
          anomalySkills.push({ name: it.name, type: it.key })
          continue
        }
        key2name[it.key] = it.name
        if (it.element) key2element[it.key] = it.element
        if (it.ops.length || it.isMain || it.isHide) key2extra[it.key] = { ops: it.ops, isMain: it.isMain, isHide: it.isHide }
      }
    }

    const skills = []
    for (const [key, arr] of Object.entries(skill)) {
      if (!Array.isArray(arr) || !arr.length) continue
      const name = key2name[key] || ''
      if (!name) noSkillName.push(`${dir}/${key}`)
      // 数组顺序即技能 1..N 级；统一补成同长度，缺级按末值兜底
      const rates = arr.map(v => Number(v))
      const ex = key2extra[key]
      skills.push({
        name, key, maxLevel: rates.length, rates,
        ...(key2element[key] ? { element: key2element[key] } : {}),
        ...(ex ? { ops: ex.ops, isMain: ex.isMain, isHide: ex.isHide } : {}),
      })
      if (ex?.ops?.length) multiHit++
      skillTotal++
    }
    if (!skills.length) continue

    const id = name2id.get(clean(dir))
    result[dir] = {
      name: dir,
      id: id || null,
      fullName: id && partnerMap[id] ? partnerMap[id].fullName : dir,
      skills,
      ...(anomalySkills.length ? { anomalySkills } : {}),
    }
    anomalySkillTotal += anomalySkills.length
  }

  const payload = {
    _comment: '绝区零倍率/异常结算技能定义同步自 YUYUYUYU2147/ZZZ-Plugin dist/model/damage/character/*/{data.json,calc.js}，非米游社接口返回。HoYoGet 独立实现计算公式；上游许可证见 resources/zzz/ZZZ-Plugin-LICENSE.txt。',
    _source: 'https://github.com/YUYUYUYU2147/ZZZ-Plugin/tree/main/dist/model/damage/character',
    _regenerate: 'node tools/extract_zzz_skill_rate.mjs（需已安装 ZZZ-Plugin）',
    _ops: 'ops 是多段技能的组合关系：{op:"add",key} 表示该招伤害还要加上 key 那一招的完整伤害；{op:"x",n} 表示整条伤害乘 n。取自 calc.js 的 after 回调。',
    _anomalySkills: 'anomalySkills 是 calc.js 显式声明的异常结算项目；倍率由 AnomalyData.json 和角色异常面板计算。仅收录标准异常 type，不包含角色自定义 dmg/before 公式。',
    generatedAt: new Date().toISOString(),
    count: Object.keys(result).length,
    skillCount: skillTotal,
    chars: result
  }
  fs.writeFileSync(OUT, JSON.stringify(payload, null, 1), 'utf-8')

  console.log(`角色 ${payload.count} 个 / 技能条目 ${payload.skillCount} 个`)
  console.log(`异常结算项目 ${anomalySkillTotal} 个`)
  console.log(`写入 ${OUT}（${(fs.statSync(OUT).size / 1024).toFixed(0)} KB）`)
  if (multiHit) console.log(`其中 ${multiHit} 个技能带多段组合（ops）`)
  if (noSkillName.length) {
    console.log(`提示：${noSkillName.length} 个技能键在 calc.js 里没有中文名（多为强化分支），已按空名保存：`)
    console.log('  ' + noSkillName.slice(0, 12).join(', ') + (noSkillName.length > 12 ? ' …' : ''))
  }
}

await main()
