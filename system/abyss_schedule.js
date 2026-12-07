/**
 * 崩三正式服深渊排期表：数据驱动渲染。
 *
 * 数据写在 system/default/abyss_schedule.json（可用锅巴指向自定义文件），
 * 结构：
 *   title/subtitle/period/cycle/source  —— 表头信息
 *   rows[]: { date, boss, no, env, buff }
 *     - date 日期区间，如 "2026.09.25–09.27"
 *     - boss Boss 名（用于匹配图标）
 *     - no   编号，如 "#1571"
 *     - env  环境全称，如 "火焰环境"
 *     - buff 效果简写键（火/冰/雷/物/克制/影舞/流变/远程/血棘/虚数/点燃/统御）
 *
 * 渲染时自动：匹配 Boss 图标、按环境上色、生成语义化的 buff 说明。
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_DATA = path.join(__dirname, 'default', 'abyss_schedule.json');
const ENEMY_ICONS = path.join(__dirname, 'default', 'bh3_enemy_icons.json');
const BATTLE_ICONS = path.join(__dirname, '..', 'resources', 'bh3_battlefield', 'boss_icons.json');

// 效果简写 → 完整说明
export const BUFF_TEXT = {
  '火': '敌人受到的火焰元素伤害增加50%，冰冻元素伤害减少50%',
  '冰': '敌人受到的冰冻元素伤害增加50%，火焰元素伤害减少50%',
  '雷': '敌人受到的雷电元素伤害增加50%，物理伤害减少50%',
  '物': '敌人受到的物理伤害增加50%，雷电元素伤害减少50%',
  '克制': '属性克制关系提升20%',
  '影舞': '每有1个【星影偕行】特性角色，全队全伤害+15%（上限30%）；【命运之轮】激活时全队全伤害+40%',
  '流变': '每有1个【天渊威仪】特性角色，全队全伤害+10%；【升变之理】激活时全队全伤害+40%',
  '远程': '敌人受到的远程攻击伤害增加50%，近战攻击伤害减少50%',
  '血棘': '敌人在流血状态时受到伤害提高40%，流血伤害提高45%',
  '虚数': '虚数属性角色造成的伤害提高20%',
  '点燃': '敌人在点燃状态时受到伤害提高40%，点燃伤害提高45%',
  '统御': '召唤物伤害提高30%；场上存在自身召唤物时，角色伤害提高20%',
  /* 9.2 版本新增/改名的深渊环境 */
  '坚阵': '敌人受到的物理和元素伤害提高45%；获得护盾保护，护盾被击破期间敌人受到伤害提高40%',
  '影星': '每有1个「星影」特性角色全队全伤害+15%（上限30%）；「命定之轮」激活时全队全伤害+40%',
  '星冥': '每有1个「万有之星」特性角色全队全伤害+15%（上限30%）；「无存之仪」激活时全队全伤害+40%',
  '炽星': '星之环系统激活时全队全伤害+30%；「星环爆发」期间全队全伤害额外+20%',
  '雷电': '敌人受到的雷电元素伤害增加50%，物理伤害减少50%',
  '触电': '敌人在麻痹状态及麻痹结束后4秒内受到的伤害提高40%',
  '火焰': '敌人受到的火焰元素伤害增加50%，冰冻元素伤害减少50%',
  '极源': '每有1个「星图相生」特性角色全队全伤害+10%；「天衍之杯」激活时全队全伤害+40%',
  /* 9.2 国服正式排期（按提供的准确排期内容校订） */
  '坚岩': '敌人受到的物理伤害和粉碎伤害提高45%，获得护盾保护，护盾被击破期间敌人受到伤害提高40%',
  '影异': '队伍里每有一个【影鬃修行】特性角色，全队角色造成的全伤害提高15%，上限为30%；【命运之轮】激活时，全队角色造成的全伤害额外提高40%',
  '流变92': '队伍里每有一个【天渊星位】特性角色，全队角色造成的全伤害提高10%；【升变之渊】激活时，全队角色造成的全伤害提高40%',
  '烁星': '烁之环等级越高时，全队角色造成的全伤害提高30%，【星环爆发】状态下全队角色造成的全伤害额外提高20%',
  '星冕': '队伍里每有一个【万有之理】特性角色，全队角色造成的全伤害提高15%，上限为30%；【无存之仪】激活时，全队角色造成的全伤害提高40%',
  '极渊': '队伍里每有一个【星渊织律】特性角色，全队角色造成的全伤害提高10%；【天衍之环】激活时，全队角色造成的全伤害提高40%',
  '触电92': '敌人在感电状态及感电结束后4秒内受到伤害提高40%',
};

// 效果简写 → 环境圆点样式类
export const ENV_CLASS = {
  '火': 'fire', '冰': 'ice', '雷': 'thunder', '物': 'phys', '克制': 'counter',
  '影舞': 'shadow', '流变': 'flow', '远程': 'ranged', '血棘': 'blood',
  '虚数': 'imaginary', '点燃': 'ignite', '统御': 'summon',
  /* 9.2 环境：颜色类复用既有圆点样式 */
  '坚阵': 'phys', '影星': 'shadow', '星冥': 'blood', '炽星': 'imaginary',
  '雷电': 'thunder', '触电': 'thunder', '火焰': 'fire', '极源': 'flow',
  '坚岩': 'phys', '影异': 'shadow', '流变92': 'flow', '烁星': 'imaginary',
  '星冕': 'blood', '极渊': 'flow', '触电92': 'thunder',
};

// 名称别名（数据里的写法 → 图标库写法）
const ICON_ALIAS = {
  '陨冰之律者': '「陨影冰骸」',
  '支配之律者·乌合之众': '支配之律者 乌合之众',
  '迷之忍者': '谜之忍者 八重霞',
  '八重霞': '谜之忍者 八重霞',
  // 战场数据里的写法与图鉴略有差异
  '异星肃卫·补阙': '异星肃卫-补阙',
  '陨星·奈埃拉': '陨星-奈埃尔',
  '无敌瑞岁瑶鼓·年年麒麟号': '无敌嬉岁瑞鼓·年年糕糕号',
  '鏖魔多': '摩录多',
  '至阳之兽-祸斗': '祸斗',
  '死兆之兽': '殉死之兽',
  '黑之熊死': '黑之熊死',
  // 9.2 排期里与图鉴写法不一致的写法
  '姿婆 阿湿波': '阿湿波',
  '姿-「轮转无我」': '娑-「轮转无我」',
  '「深忆」奔狼的领主': '奔狼的领主',
  '密猎士-月魂': '苍骑士·月魂',
  '呱姆魔术师': '吼姆魔术师',
  '「深忆」MHT-3B 天堂使者': 'MHT-3B 天堂使者',
};

// 判断日期区间是否包含今天。
// 支持格式：2026.09.25–09.27（跨年可写全）、2026.09.29 - 10.04
export function isCurrentRange(dateStr, now = new Date()) {
  const txt = String(dateStr || '').replace(/[–—~至]/g, '-').trim();
  const m = txt.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})\s*-\s*(?:\d{4}[.\-/])?(\d{1,2})[.\-/](\d{1,2})/);
  if (!m) return false;
  const y = Number(m[1]);
  const start = new Date(y, Number(m[2]) - 1, Number(m[3]), 0, 0, 0);
  // 结束月日：若小于开始月，视为跨年
  let endY = y;
  let endM = Number(m[4]);
  const endD = Number(m[5]);
  if (endM < Number(m[2])) endY = y + 1;
  const end = new Date(endY, endM - 1, endD, 23, 59, 59);
  const t = now.getTime();
  return t >= start.getTime() && t <= end.getTime();
}

let _icons = null;
let _iconsNorm = null;
/** 规范化名字：去空格、中点、连字符、各种括号，用于宽松匹配 */
const normBossName = s => String(s || '').replace(/[\s·・\-—–_「」『』【】（）()]/g, '');
function loadIcons() {
  if (_icons) return _icons;
  const map = {};
  try {
    const e = JSON.parse(fs.readFileSync(ENEMY_ICONS, 'utf8')).bosses || {};
    Object.assign(map, e);
  } catch {}
  try {
    const b = JSON.parse(fs.readFileSync(BATTLE_ICONS, 'utf8')).bosses || {};
    for (const v of Object.values(b)) if (v?.name && !map[v.name]) map[v.name] = v.avatar || v.raw || '';
  } catch {}
  _icons = map;
  // 规范化索引：同名冲突时保留先出现的（图鉴源优先）
  const norm = {};
  for (const [k, v] of Object.entries(map)) {
    const nk = normBossName(k);
    if (nk && !norm[nk]) norm[nk] = v;
  }
  _iconsNorm = norm;
  return map;
}

/** 按 Boss 名匹配图标，找不到返回空串 */
function iconOf(name) {
  const map = loadIcons();
  const n = ICON_ALIAS[name] || name;
  if (map[n]) return map[n];
  if (map[name]) return map[name];
  // 规范化匹配：忽略空格/中点/连字符/括号差异（如「凯文 · 卡斯兰娜」↔「凯文·卡斯兰娜」）
  const nn = normBossName(n);
  if (nn && _iconsNorm[nn]) return _iconsNorm[nn];
  // 剥掉「深忆」「仿品-」等前缀后再规范化匹配
  const stripped = normBossName(String(n).replace(/^「?深忆」?/, '').replace(/^仿品-/, ''));
  if (stripped && _iconsNorm[stripped]) return _iconsNorm[stripped];
  // 模糊：图鉴名包含该名或去掉后缀的关键前缀
  const key = String(name).replace(/·.*/, '').replace(/（.*/, '').replace(/\(.*/, '');
  for (const [kn, ku] of Object.entries(map)) {
    if (kn.includes(name) || (key && kn.includes(key))) return ku;
  }
  // 兜底近似
  if (name.includes('符华')) return map['识之律者'] || '';
  if (name === '冰之律者') return map['「陨影冰骸」'] || '';
  return '';
}

/**
 * 读取排期数据文件。file 留空用内置默认 JSON。
 * @returns {{title,subtitle,period,cycle,source,rows,stats}}
 */
export function readSchedule(file = '') {
  const target = file && fs.existsSync(file) ? file : DEFAULT_DATA;
  const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
  const rows = (raw.rows || []).map(r => {
    const buff = String(r.buff || '');
    return {
      date: r.date || '',
      isCurrent: isCurrentRange(r.date),
      boss: r.boss || '未知',
      no: r.no || '',
      note: r.note || '',
      env: r.env || '',
      buff: BUFF_TEXT[buff] || r.buff || '',
      envClass: ENV_CLASS[buff] || '',
      icon: iconOf(r.boss || ''),
    };
  });
  const envSet = new Set(rows.map(r => r.env).filter(Boolean));
  return {
    title: raw.title || '崩三深渊排期表',
    subtitle: raw.subtitle || '',
    period: raw.period || '',
    cycle: raw.cycle || '',
    rows,
    stats: {
      periods: rows.length,
      envCount: envSet.size,
      bossCount: new Set(rows.map(r => r.boss)).size,
    },
  };
}

/**
 * 读取记忆战场排期。数据在 battlefield_schedule.json：
 *   rows[]: { period, date, pos, boss, no, hp }
 * 按 period 分组，每期 3 个 Boss（UP1/2/3），渲染成「期数卡片」布局。
 */
const DEFAULT_BATTLEFIELD = path.join(__dirname, 'default', 'battlefield_schedule.json');

export function readBattlefieldSchedule(file = '') {
  const target = file && fs.existsSync(file) ? file : DEFAULT_BATTLEFIELD;
  const raw = JSON.parse(fs.readFileSync(target, 'utf8'));
  const all = (raw.rows || []).map(r => ({
    period: r.period || '',
    date: r.date || '',
    pos: r.pos || '',
    boss: r.boss || '未知',
    no: r.no || '',
    hp: Number(r.hp) || 0,
    icon: iconOf(r.boss || ''),
    isUp: String(r.pos).toUpperCase().startsWith('UP'),
    hpText: (Number(r.hp) || 0).toLocaleString('en-US'),
  }));
  // 按 period 分组（保持原顺序）
  const order = [];
  const map = new Map();
  for (const r of all) {
    if (!map.has(r.period)) { map.set(r.period, { period: r.period, date: r.date, isCurrent: isCurrentRange(r.date), bosses: [] }); order.push(r.period); }
    map.get(r.period).bosses.push(r);
  }
  const periods = order.map(p => map.get(p));
  return {
    title: raw.title || '崩三记忆战场排期表',
    subtitle: raw.subtitle || '',
    period: raw.period || '',
    cycle: raw.cycle || '',
    periods,
    stats: {
      periods: periods.length,
      bossCount: new Set(all.map(r => r.boss)).size,
    },
  };
}
