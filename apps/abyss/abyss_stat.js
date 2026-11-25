/**
 * 深渊 / 挑战战绩（玩家自己的记录）
 *
 *   #米哈游深境螺旋 [上期]        原神
 *   #米哈游混沌回忆 [上期]        星铁
 *   #米哈游虚构叙事 [上期]        星铁
 *   #米哈游末日幻影 [上期]        星铁
 *   #米哈游王棋 / 异相仲裁 [上期]  星铁
 *
 * 数据走米游社 record 接口（内联的 miao MysApi，不依赖 miao 插件本体），
 * 模板用 miao 作者的 stat/*.html（已复制到 resources/abyss_stat/ 并改成独立页面）。
 */
import { render, pluginPriority } from '#HoYoGet'
import { metaResRel } from '#hoyo.miao.path'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const PLUGIN_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
/** 该 QQ 是否已绑定设备指纹（data/fp/<qq>.yaml 且含 fp） */
function hasDeviceFp(e) {
  const qq = String(e?.user_id || '').trim()
  if (!qq) return false
  const f = path.join(PLUGIN_ROOT, 'data', 'fp', `${qq}.yaml`)
  try {
    if (!fs.existsSync(f)) return false
    return /(^|\n)\s*fp\s*:\s*\S+/.test(fs.readFileSync(f, 'utf8'))
  } catch {
    return false
  }
}

/** 10041/10102 时统一给出可执行的排查建议（优先引导绑定设备） */
function bindHint(e, rc) {
  if (![10041, 10102].includes(Number(rc))) return ''
  if (!hasDeviceFp(e)) {
    return '\n\n米游社返回 10041/10102（数据未公开），常见原因是缺少设备指纹。\n'
      + '建议先绑定设备：\n'
      + '· 发送 #米哈游绑定设备 （按提示填入设备信息）\n'
      + '· 或把已绑定机器的 plugins/HoYoGet-Plugin/data/fp/<QQ>.yaml 拷过来\n'
      + '绑定后重发本指令。'
  }
  return '\n\n米游社返回 10041/10102（数据未公开）：\n'
    + '1) 确认用的是本人 CK（不是公共 CK），必要时重新 #扫码绑定；\n'
    + '2) 到米游社「我的 → 战绩」确认未隐藏。'
}

/** 模板里 <% include(_tpl_path+'/avatar-card.html') %> 用的目录（我们自己的副本） */
/* 圣遗物词条 key → 中文（面板里用的简称） */
const ATTR_CN = {
  hp: '生命值', hpPlus: '小生命', hpPct: '生命值',
  atk: '攻击力', atkPlus: '小攻击', atkPct: '攻击力',
  def: '防御力', defPlus: '小防御', defPct: '防御力',
  cpct: '暴击率', cdmg: '暴击伤害', mastery: '元素精通',
  recharge: '元素充能', dmg: '伤害加成', phy: '物理伤害',
  heal: '治疗加成', shield: '护盾强效', diffelem: '元素抗性',
  speed: '速度', stance: '击破特攻', effPct: '效果命中', effDef: '效果抵抗',
  pyro: '火伤', hydro: '水伤', cryo: '冰伤', electro: '雷伤',
  anemo: '风伤', geo: '岩伤', dendro: '草伤', physical: '物伤',
}
/* 这些 key 的数值是固定值（不带 %），其余都是百分比 */
const FLAT_KEYS = new Set(['hpPlus', 'atkPlus', 'defPlus'])
const attrName = key => ATTR_CN[key] || key
/* 五张卡片并排时雷达只有一百多像素宽，轴名用两字简称才放得下 */
const RADAR_SHORT = {
  生命值: '生命', 攻击力: '攻击', 防御力: '防御',
  暴击率: '暴击', 暴击伤害: '暴伤', 元素充能: '充能',
}
/* 异相仲裁段位图标：接口给的是 ChallengePeakRankIconTypeXxx，
   模板要的是 icon_type_N.png 里的数字（1铜/2金/3银/4彩）。 */
const PEAK_RANK_ICON = {
  None: 0, Copper: 1, Bronze: 1, Gold: 2,
  Silver: 3, Platinum: 3, Diamond: 4, Ultra: 4,
}
const peakIconType = type => PEAK_RANK_ICON[String(type || '').replace('ChallengePeakRankIconType', '')] ?? 0
const shortRadar = radar => radar && {
  ...radar,
  labels: radar.labels.map(l => ({ ...l, label: RADAR_SHORT[l.label] || l.label })),
}

const abyssTplPath = () => path.join(PLUGIN_ROOT, 'resources', 'abyss_stat', 'tpl') + path.sep
/* art-template 的沙箱里没有全局 Array，模板不能写 Array(n)。
   这里在模块侧生成重复数组，模板只调用 repeat(n)。 */
const repeat = n => Array.from({ length: Math.max(0, Math.min(20, Math.floor(Number(n) || 0))) })
/**
 * 角色立绘 / 武器图 / 圣遗物图的 URL 前缀。
 *
 * metaResRel() 会长出「图片实际所在的那个 resources」（优先本插件自己的，
 * 没有才回落到 plugins/miao-plugin/resources），所以两边都可用：
 * 图片已经拷进本插件，miao 装了/没装都不影响。
 */
const miaoResPath = () => '../../../../..' + '/' + metaResRel()
import { buildGsAbyss, buildSrChallengeData, SR_CFG, timeCalc, elemIcon, normalizeGsCharDetail } from '../../system/abyss_stat.js'
import { buildRadar } from '../../system/radar.js'
import { getRoleProfile } from '../../system/roleProfile.js'

/** 米游社星铁挑战接口的错误码说明 */
function describeSrErr(code) {
  switch (Number(code)) {
    case 10102: return '米游社数据未公开（战绩隐藏）'
    case 10041: return '米游社未开放该接口（战绩未公开）'
    case 1008: return '请求过于频繁被限流，请稍后再试'
    case -10001: return '请求被限流或参数无效（米游社 -10001），请稍后重试'
    case -502: return '米游社服务异常（-502），请稍后重试'
    default: return code ? `接口未返回数据（retcode ${code}）` : '接口未返回数据'
  }
}

export const GS_SPIRAL_RULE = {
  // #深渊 / #深境螺旋 都归原神；不带前缀的「深渊」不再默认成原神，避免和星铁混
  reg: /^#(?:米哈游)?\s*(?:原神)?\s*(上期|往期)?\s*(深境螺旋|深境|深渊|原神深渊)$/i.source,
  fnc: 'gsSpiral',
}
const RULES = [
  // *深渊 = 星铁深渊总览；#深渊 归原神深境螺旋（GS_SPIRAL_RULE），不能再用 [*#] 一起吞
  { reg: /^\*(?:米哈游)?\s*(?:星铁|崩铁|星穹)?\s*(上期|往期)?\s*(深渊|逐光捡金|逐光)$/i.source, fnc: 'srAbyss' },
  { reg: /^#(?:米哈游)?\s*(?:星铁|崩铁|星穹)\s*(上期|往期)?\s*(深渊|逐光捡金|逐光)$/i.source, fnc: 'srAbyss' },
  { reg: /^[*#]?(?:米哈游)?\s*(?:星铁|崩铁|星穹)?\s*(上期|往期)?\s*(混沌回忆|混沌|忘却之庭|忘却)$/i.source, fnc: 'srChaos' },
  { reg: /^[*#]?(?:米哈游)?\s*(?:星铁|崩铁|星穹)?\s*(上期|往期)?\s*(虚构叙事|虚构)$/i.source, fnc: 'srStory' },
  { reg: /^[*#]?(?:米哈游)?\s*(?:星铁|崩铁|星穹)?\s*(上期|往期)?\s*(末日幻影|末日)$/i.source, fnc: 'srBoss' },
  { reg: /^[*#]?(?:米哈游)?\s*(?:星铁|崩铁|星穹)?\s*(上期|往期)?\s*(王棋|异相仲裁|异相|仲裁)$/i.source, fnc: 'srPeak' },
]

export class abyss_stat extends plugin {
  constructor() {
    super({
      name: '[米哈游]深渊战绩',
      dsc: '星铁混沌 / 虚构 / 末日 / 王棋的战绩图',
      event: 'message',
      // 要压过 miao / genshin 的同名指令（数字越小越先执行）
      priority: pluginPriority('abyss_stat', -33000),
      rule: RULES,
    })
  }

  /**
   * 取 MysApi 实例（失败时回复并返回 null）。
   *
   * 必须用 'cookie' 而不是 'all'：'all' 允许回落到公共 CK 池，拿别人的 CK 查你的 UID，
   * 米游社统一返回 10102「Data is not public for the user」——看着像战绩被隐藏，
   * 实际是 CK 不是本人的。genshin 的深渊走的也是只认自身 CK 的那条路。
   */
  async mys(e, game) {
    e.isSr = game === 'sr'
    let miao
    try {
      miao = await import('#hoyo.miao.models')
    } catch (err) {
      await e.reply(`内置数据层加载失败：${err?.message || err}`)
      return null
    }
    /* 只用**本人**的 CK（auth='cookie'），不能用 'all'：
       'all' 会回落到公共 CK 池，拿别人的 CK 查你的 UID，米游社一律返回
       10041/10102「数据未公开」，表现为深渊整块没有数据。
       genshin 的深渊走的也是只认自身 CK 的那条路。 */
    let mys = null
    /* 这里不能直接用 runtime.getMysInfo('cookie')：
       runtime._mysInfo 是按 targetType 缓存的，'cookie' 在整个进程里只初始化一次，
       谁先调用就决定了当时的 e.game。
       e.game 优先于 e.isSr（getSelfUid 里 `e.game || (e.isSr ? 'sr' : 'gs')`），
       所以若那一刻 e.game 是 'gs'，就会拿到**原神 UID**去查星铁深渊，
       米游社返回 1008「用户信息不匹配」，表现就是深渊整块没有数据。

       正确做法：绕开 runtime 缓存，自己用目标游戏初始化一份 mysInfo。 */
    try {
      mys = await this.initSrMysInfo(e, game, miao)
    } catch (_) {
      mys = null
    }
    if (!mys) {
      try { mys = await miao.MysApi.init(e, 'all') } catch (_) { mys = null }
    }
    if (!mys) {
      await e.reply(`请先绑定${game === 'sr' ? '星铁' : '原神'}账号，并确认 Cookie 有效`)
      return null
    }
    /* 不在这里做 checkCk()：
       checkCk 会额外打一次米游社接口判活，偶尔因风控直接失败，
       于是「接口其实能用」的情况被我们自己挡掉，表现为深渊数据整块为空。
       真拿不到数据时，下面每个玩法都会各自带出具体的错误原因。 */
    return mys
  }

  /**
   * 按目标游戏初始化一份 mysInfo（只用本人 CK），不走 runtime 的 _mysInfo 缓存。
   *
   * 背景：runtime.getMysInfo(targetType) 用 `this._mysInfo[targetType]` 缓存，
   * 'cookie' 这一项全进程只初始化一次。第一次初始化时 e.game 是什么，
   * 就决定了 getSelfUid 取原神还是星铁的 UID —— 而 e.game 是全局共用的，
   * 别的插件残留成 'gs' 就会让星铁深渊永远查不到（retcode 1008 用户信息不匹配）。
   *
   * 这里自己 new 一个 MysInfo 并指定游戏，取完立刻把 e.game 还原。
   */
  async initSrMysInfo(e, game, miao) {
    /* 鉴权与取 CK 全部走插件内置的 MysInfo，外部 genshin 插件装与不装都能用 */
    let MysInfo = null
    try {
      const mod = await import("../../system/genshin_loader.js").then(m => m.loadGenshinModule("abyss:mysInfo", ["model/mys/mysInfo.js"])).then(r => ({ default: r.ok ? r.value : null }))
      MysInfo = mod.default
    } catch (_) {
      return null
    }
    if (!MysInfo) return null
    const oldGame = e.game
    let mysInfo = null
    try {
      e.game = game
      /* 'detail' 在 genshin 的 auth 白名单里 → 只认本人 CK（onlySelfCk） */
      mysInfo = await MysInfo.init(e, 'detail')
    } catch (_) {
      mysInfo = null
    } finally {
      e.game = oldGame
    }
    if (!mysInfo?.uid || !mysInfo?.ckInfo?.ck) return null
    const mys = new miao.MysApi(e, mysInfo.uid, mysInfo)
    e._mys = mys
    return mys
  }

  /** 原神深境螺旋 */
  async gsSpiral(e) {
    const type = /(上期|往期)/.test(String(e.msg || '')) ? 2 : 1
    const mys = await this.mys(e, 'gs')
    // 返回 true 表示已处理：框架遇到 false/undefined 会 continue 到别的插件，
    // 原神深渊就可能落到 genshin 的同名指令上。
    if (!mys) return true
    let raw
    try {
      raw = await mys.getSpiralAbyss(type)
    } catch (err) {
      return e.reply(`查询深境螺旋失败：${err?.message || err}`)
    }
    if (!raw?.floors?.length) return e.reply('没有查到本期深境螺旋记录，可能还没打或未公开。')

    const data = buildGsAbyss(raw)
    /* 统计项可能缺字段（米游社部分账号不返回战技/爆发榜），打出来便于排查 */
    try {
      logger.mark?.(`[HoYoGet][abyss_stat] 统计项 ${data.stat?.length || 0} 个：`
        + (data.stat || []).map(x => x.title).join('/')
        + ` | 原始字段：damage=${!!raw.damage_rank} take=${!!raw.take_damage_rank} defeat=${!!raw.defeat_rank}`
        + ` e=${!!raw.normal_skill_rank} q=${!!raw.energy_skill_rank}`)
    } catch (_) { }
    /* 角色详情（头像/武器/圣遗物）：模板按 avatars[id] 渲染角色卡，
       取不到就传空对象，模板里有 avatar 判空，只是不显示卡片 */
    const avatars = await this.fetchAvatars(e, mys, data)
    const profile = await getRoleProfile(e, mys.uid, 'gs').catch(() => ({}))
    if (profile.avatar) profile.avatar = String(profile.avatar).replace(/^http:/, 'https:')
    /* 右栏的深渊 BOSS 信息：接口（spiralAbyss）不返回怪物，从速览同一份数据源补，
       按层号对齐；取不到就不显示右栏，不影响主图 */
    /* 培养雷达 + 圣遗物评分只挂在最高层（第 12 层）下面，且只展示顶部统计
       （最强一击/最高承伤/最多击破/战技/爆发）对应的那几个角色，低层不显示。
       没有面板数据的角色也保留卡片（头像/套装），雷达与评分留空。 */
    const statIds = [...new Set((data.stat || []).map(s => Number(s.id)).filter(Boolean))]
    const markKeyOf = mark => String(mark || '').toLowerCase().replace(/[^a-z]/g, '')
    const artisTeams = statIds.map(id => {
      const a = avatars[id]
      if (!a) return null
      const sets = a.artisSet?.sets || {}
      const setText = Object.keys(sets).length
        ? Object.entries(sets).map(([name, count]) => `${name}×${count}`).join(' + ')
        : ''
      const mark = a.artisSummary?.mark || ''
      return {
        id,
        name: a.name || '',
        face: a.qFace || a.face || '',
        setName: a.artisSummary?.set || a.artisSet?.name || '',
        setText,
        mark,
        markKey: markKeyOf(mark),
        score: a.artisSummary?.score || '',
        radar: a.radar || null,
      }
    }).filter(Boolean)
    const floorNums = Object.keys(data.floors || {}).map(Number).filter(Number.isFinite)
    const topFloor = floorNums.length ? Math.max(...floorNums) : 0
    if (topFloor && data.floors[topFloor]) data.floors[topFloor].artisTeams = artisTeams

    const bosses = await this.fetchFloorBosses()
    logger.mark?.(`[HoYoGet][abyss_stat] BOSS 配置层数：${Object.keys(bosses).join(',') || '无'}`
      + ` | 本图层：${Object.keys(data.floors || {}).join(',')}`)
    const miaoRes = miaoResPath()
    return render('abyss_stat/abyss-summary', {
      abyss: data,
      uid: mys.uid,
      profile,
      avatars,
      // 角色卡模板（tpl/avatar-card.html）里的图片都相对 miao resources
      _res_path: miaoRes,
      _miao_path: miaoRes,
      timeCalc,
      elemIcon,
      repeat,
      tplPath: abyssTplPath(),
      msg: type === 2 ? '上期' : '',
      stat: data.stat || [],
      bossesByFloor: bosses,
      sys: { copyright: '' },
    }, { e, ret: true, dsf: 4 })
  }

  /** 当期深渊每层的怪物/BOSS（来自速览的数据源），失败返回 {} */
  async fetchFloorBosses() {
    try {
      const { getAbyssBossesByFloor } = await import('./abyss_now.js')
      return await getAbyssBossesByFloor({})
    } catch (err) {
      logger.debug?.(`[HoYoGet][abyss_stat] 深渊 BOSS 配置获取失败：${err?.message || err}`)
      return {}
    }
  }

  /**
   * 取深渊用到的角色详情，整理成模板要的 { id: 角色卡数据 }。
   * 失败返回空对象（模板会跳过角色卡，不影响其它内容）。
   */
  async fetchAvatars(e, mys, abyss) {
    const ids = new Set()
    for (const floor of Object.values(abyss.floors || {})) {
      for (const lv of (floor.levels || [])) {
        for (const key of ['up', 'down']) {
          for (const id of (lv[key]?.avatars || [])) ids.add(id)
        }
      }
    }
    /* 顶部统计（最强一击/最高承伤…）也是按角色 id 取立绘，
       漏掉它们会导致对应那张卡被模板的 {{if avatar}} 过滤掉（少一项） */
    for (const s of (abyss.stat || [])) {
      if (s?.id) ids.add(Number(s.id) || s.id)
    }
    if (!ids.size) return {}
    try {
      const miao = await import('#hoyo.miao.models')
      /* 角色详情必须用「本深渊记录对应的那个 uid + 本人 CK」来取。
         注意：新版 character/list 返回的是 { list: [...] }，而内置 miao 的
         setMysCharData 只认 { avatars: [...] }，所以必须先归一化，否则即使
         接口 retcode=0 也会被当成「没有角色」（看着像 CK 失效，其实不是）。 */
      const normalize = d => {
        const n = normalizeGsCharDetail(d)
        return Array.isArray(n?.avatars) && n.avatars.length ? n : null
      }
      let detail = null
      try {
        detail = normalize(await mys.getCharacter())
      } catch (err) {
        logger.mark?.(`[HoYoGet][abyss_stat] record-mys.getCharacter 抛错：${err?.message || err}`)
      }
      /* 角色详情需要 cookie 权限：部分环境返回的 mys 无 CK，getCharacter 会返回空 */
      if (!detail) {
        /* 注意：MysApi.init(e,'cookie') 会把 e._mys 覆盖成 cookie 缓存里的那个账号，
           之后 Player.create(e) 就会按那个（可能是错的）账号取角色。这里先存起来还原。 */
        const prevMys = e._mys
        try {
          const cookieMys = await miao.MysApi.init(e, 'cookie')
          if (cookieMys) detail = normalize(await cookieMys.getCharacter())
        } catch (err) {
          logger.mark?.(`[HoYoGet][abyss_stat] cookie-mys.getCharacter 抛错：${err?.message || err}`)
        } finally {
          e._mys = prevMys
        }
      }
      /* 先按 uid 构造 Player（会自动读取本地 PlayerData 缓存，里面通常已有完整角色）。
         接口临时失败时用本地缓存兜底，避免角色卡整块消失。 */
      const player = miao.Player.create(mys.uid || e._mys?.uid || e.uid, 'gs')
      if (detail) player.setMysCharData(detail)
      else logger.mark?.(`[HoYoGet][abyss_stat] 角色详情接口为空，改用本地 PlayerData 缓存`
        + ` | uid=${mys.uid} cookieUid=${e._mys?.uid} retcode=${e?._retcode ?? '-'}`)
      const ret = player.getAvatarData([...ids]) || {}
      if (!Object.keys(ret).length) {
        logger.mark?.(`[HoYoGet][abyss_stat] 角色卡为空：队列角色 ${[...ids].join(',')}`
          + ` | 缓存角色 ${(player.getAvatarIds?.() || []).join(',')}`)
        return {}
      }
      /* 左栏要列出每队的圣遗物详情（单件：套装/等级/主词条/副词条），
         getAvatarData 只给套装汇总，单件要单独取，失败忽略 */
      for (const id of Object.keys(ret)) {
        try {
          const av = player.getAvatar(id)
          /* 只有完整面板（isProfile）才有 attr / 圣遗物评分；
             米游社橱窗数据只有套装名，雷达和评分留空。 */
          if (av?.isProfile && av.attr && Object.keys(av.attr).length) {
            ret[id] = {
              ...ret[id],
              radar: shortRadar(buildRadar(av, 'gs')),
            }
          }
          const arts = av?.getArtisDetail?.() || {}
          const list = Object.keys(arts)
            .sort((a, b) => Number(a) - Number(b))
            .map(k => {
              const v = arts[k] || {}
              const fmtAttr = x => {
                if (!x?.key) return ''
                const n = Number(x.value)
                const pct = !FLAT_KEYS.has(x.key)
                return `${attrName(x.key)}${pct ? n.toFixed(1) + '%' : ' ' + Math.round(n)}`
              }
              return {
                slot: Number(k),
                name: v.name || '',
                set: v.set || '',
                level: v.level || 0,
                icon: v.img || '',
                main: v.main ? fmtAttr({ key: v.main.key, value: v.main.value }) : '',
                attrs: (v.attrs || []).map(fmtAttr).filter(Boolean),
              }
            })
            .filter(x => x.name || x.set)
          const mark = av?.getArtisMark?.(true) || {}
          const score = Number(mark._mark)
          if (list.length || score) {
            ret[id] = {
              ...ret[id],
              ...(list.length ? { artisDetail: list } : {}),
              artisSummary: {
                set: ret[id]?.artisSet?.name || '',
                mark: mark.markClass || '',
                score: score ? (Math.round(score * 10) / 10).toFixed(1) : '',
              },
            }
          }
        } catch (_) { /* 单角色取不到就跳过 */ }
      }
      /* 缺面板的角色（深渊里出现过、但米游社角色详情里没有）会导致立绘/圣遗物为空，
         把名单打出来方便判断是「没展示圣遗物」还是「角色不在橱窗」 */
      const missing = [...ids].filter(id => !ret[id])
      const noArtis = Object.values(ret).filter(a => !a?.artisSet?.imgs?.length).map(a => a?.name)
      logger.mark?.(`[HoYoGet][abyss_stat] 角色卡：需要 ${ids.size} 个，取到 ${Object.keys(ret).length} 个`
        + (missing.length ? `，缺面板：${missing.join(',')}` : '')
        + (noArtis.length ? `，无圣遗物：${noArtis.join(',')}` : ''))
      return ret
    } catch (err) {
      logger.debug?.(`[HoYoGet][abyss_stat] 角色详情获取失败：${err?.message || err}`)
      return {}
    }
  }

  /** 星铁战绩楼层里的角色详情，供模板的 avatars[id] 使用；失败返回空对象 */
  async fetchSrAvatars(e, mys, data) {
    const ids = new Set()
    for (const floor of (data.floors || [])) {
      for (const node of (floor.nodes || [])) {
        for (const a of (node.avatars || [])) {
          if (a?.id) ids.add(Number(a.id) || a.id)
        }
      }
    }
    if (!ids.size) return {}
    try {
      const miao = await import('#hoyo.miao.models')
      /* 同原神：先用战绩记录对应的那条 mys（uid/游戏正确），再按需补 cookie 权限 */
      let detail = null
      try {
        detail = await mys.getCharacter()
      } catch (_) { /* 退回 cookie 权限实例 */ }
      if (!detail?.avatars && !detail?.avatar_list) {
        /* MysApi.init(e,'cookie') 会覆盖 e._mys，先存后还原，避免 Player 取到错的账号 */
        const prevMys = e._mys
        try {
          const cookieMys = await miao.MysApi.init(e, 'cookie')
          if (cookieMys) detail = await cookieMys.getCharacter()
        } catch (_) { /* 用上面的结果兜底 */ } finally {
          e._mys = prevMys
        }
      }
      if (!detail?.avatars && !detail?.avatar_list) {
        logger.mark?.(`[HoYoGet][abyss_stat] 星铁角色详情接口为空，改用本地 PlayerData 缓存 | uid=${mys.uid}`)
      }
      /* 用战绩记录的 uid 构造 Player（会读取本地缓存），绝不能用可能被 cookie 缓存污染的 e._mys */
      const player = miao.Player.create(mys.uid || e._mys?.uid || e.uid, 'sr')
      if (detail?.avatars || detail?.avatar_list) player.setMysCharData(detail)
      return player.getAvatarData([...ids]) || {}
    } catch (err) {
      logger.debug?.(`[HoYoGet][abyss_stat] 星铁角色详情获取失败：${err?.message || err}`)
      return {}
    }
  }

  /** 星铁系（混沌 / 虚构 / 末日 / 王棋） */
  async srChallenge(e, key) {
    const cfg = SR_CFG[key]
    const type = /(上期|往期)/.test(String(e.msg || '')) ? 2 : 1
    const mys = await this.mys(e, 'sr')
    // 同上：必须返回 truthy，否则会被别的插件接手
    if (!mys) return true
    let raw
    try {
      raw = await mys[cfg.api](type)
    } catch (err) {
      return e.reply(`查询${cfg.title}失败：${err?.message || err}`)
    }
    const data = buildSrChallengeData(raw, cfg, type)
    if (!data) {
      const rc = Number(e?._retcode ?? raw?.retcode)
      const suffix = bindHint(e, rc) || (rc ? `\n接口 retcode=${rc}` : '')
      return e.reply(`没有查到本期${cfg.title}记录，可能还没打或未公开。${suffix}`)
    }
    const modeKey = { chaos: 'sr_chaos', story: 'sr_fiction', boss: 'sr_shadow' }[key]
    const [avatars, bossMap, buffList] = await Promise.all([
      this.fetchSrAvatars(e, mys, data),
      key === 'peak'
        ? import('./abyss_now.js')
          .then(m => m.getSrArbKingBosses({ offset: type === 2 ? 1 : 0 }))
          .catch(() => ({}))
        : modeKey
          ? import('./abyss_now.js')
            .then(m => m.getSrBossesByFloor(modeKey, { offset: type === 2 ? 1 : 0 }))
            .catch(() => ({}))
          : Promise.resolve({}),
      modeKey
        ? import('./abyss_now.js')
          .then(m => m.getSrBuffs?.(modeKey) || [])
          .catch(() => [])
        : Promise.resolve([]),
    ])
    /* 混沌/虚构/末日的接口节点里经常没有 buff（尤其混沌），单页就会整块「队伍增益」消失。
       用 Alioth 速览的当期关卡增益/战技兜底，挂到每个缺 buff 的节点上。 */
    const clean = s => String(s || '')
      .replace(/<color=[^>]*>/gi, '').replace(/<\/color>/gi, '')
      .replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ').trim()
    if (buffList?.length) {
      const synthetic = {
        id: 'alioth_buff',
        icon: '',
        name_mi18n: buffList.map(x => x.name).filter(Boolean).join(' / '),
        desc_mi18n: buffList.map(x => clean(x.desc)).filter(Boolean).join('\n'),
      }
      for (const f of (data.floors || [])) {
        for (const node of [f.node1, f.node2, f.node3, ...(f.nodes || [])]) {
          if (node && node.avatars?.length && !node.buff && !node.raw?.buff && !node.raw?.maze_buff) {
            node.buff = synthetic
          }
        }
      }
    }
    /* 王棋：右栏 BOSS 与左栏关卡一一对应，直接用 { knight, king } 索引表，
       不再走混沌/虚构/末日那套按楼层对齐的逻辑。 */
    const peakBosses = key === 'peak' ? (bossMap || {}) : null
    const userFloors = (data.floors || [])
      .map(f => ({ index: Number(f.index) }))
      .filter(f => Number.isFinite(f.index))
      .sort((a, b) => b.index - a.index)
    const bossEntries = Object.entries(bossMap || {})
      .map(([index, halves]) => ({ index: Number(index), halves }))
      .filter(b => Number.isFinite(b.index))
      .sort((a, b) => b.index - a.index)
    const userFloorIdx = new Set(userFloors.map(f => f.index))
    /* 虚构/末日的战绩 floor.index 可能是 4/3/2/1，而 Alioth 只收录 4/3；
       先按 index 精确匹配，没匹配上就按「从高到低」的顺序对齐，避免整个右栏空掉。 */
    const matchedBosses = bossEntries.filter(b => userFloorIdx.has(b.index))
    const alignedBosses = matchedBosses.length
      ? matchedBosses
      : bossEntries.map((b, i) => ({
        ...b,
        index: Number(userFloors[i]?.index ?? b.index),
      }))
    /* 逐层对应：右栏 BOSS 与左栏楼层一一对应，保留全部层（不再只取最后两层） */
    let srBosses = key === 'peak' ? [] : alignedBosses
    /* 逐层对应的 BOSS 索引表：模板按 floor.index 取该层 BOSS，实现左右逐层对齐 */
    const srBossByFloor = {}
    for (const b of srBosses) srBossByFloor[b.index] = b.halves
    if (!srBosses.length && key !== 'peak') {
      logger.mark?.(`[HoYoGet][abyss_stat] ${cfg.title}右栏无怪物数据`
        + `（user floors: ${userFloors.map(f => f.index).join('/') || '无'}`
        + `；Alioth floors: ${bossEntries.map(b => b.index).join('/') || '无'}）`)
    }
    /* 异相仲裁模板（challenge-peak.html）读的是**单条** record
       （record.group / record.boss_info / record.mob_infos），
       不是 challenge_peak_records 数组。之前把数组原样传进去，
       模板里所有 record.* 都取不到，整张图只剩空壳。 */
    const peakRecord = key === 'peak' ? (data.record || {}) : null
    const peakBrief = key === 'peak'
      ? (raw?.challenge_peak_best_record_brief
        || (peakRecord?.group
          ? {
            boss_stars: peakRecord.boss_stars,
            mob_stars: peakRecord.mob_stars,
            total_battle_num: peakRecord.battle_num,
            challenge_peak_rank_icon_type: '',
          }
          : {}))
      : null
    /* 顶部玩家头像：星铁 index 接口（与 *深渊 同款），取不到模板回退星铁图标 */
    let avatar = ''
    let nickname = ''
    try {
      const profile = await getRoleProfile(e, mys.uid, 'sr')
      avatar = profile?.avatar || ''
      nickname = String(profile?.nickname || '').trim()
      if (avatar) avatar = String(avatar).replace(/^http:/, 'https:')
    } catch (err) {
      logger.debug?.(`[HoYoGet][abyss_stat] 取玩家头像失败：${err?.message || err}`)
    }
    if (!nickname) logger.mark?.('[HoYoGet][abyss_stat] 单玩法页未取到游戏昵称')
    /* 混沌/虚构/末日：有「快速通关」层（满星继承）时只渲染有 BOSS 数据的楼层
       （混沌 10~12、虚构/末日 3~4），并把快速通关层整合成一行汇总，没快速通关就全部渲染。王棋不走此逻辑。 */
    let renderStory = data
    let fastSummary = null
    if (key !== 'peak') {
      const hasFast = (data.floors || []).some(f => f.isFast)
      if (hasFast) {
        const bossIdxs = new Set(Object.keys(srBossByFloor || {}).map(Number))
        const filtered = (data.floors || []).filter(f => bossIdxs.has(Number(f.index)))
        const fastFloors = (data.floors || []).filter(f => f.isFast)
          .slice().sort((a, b) => b.index - a.index)
        if (filtered.length) renderStory = { ...data, floors: filtered }
        if (fastFloors.length) {
          fastSummary = {
            first: fastFloors[0].name,
            last: fastFloors[fastFloors.length - 1].name,
            count: fastFloors.length,
          }
        }
      }
    }
    return render(`abyss_stat/${cfg.tpl}`, {
      story: renderStory,
      fastSummary,
      ...(key === 'peak'
        ? {
          challenge_peak_records: peakRecord,
          challenge_peak_best_record_brief: peakBrief,
          icon_type: peakIconType(peakBrief?.challenge_peak_rank_icon_type),
        }
        : {}),
      uid: mys.uid,
      avatar,
      nickname: raw?.role?.nickname || nickname || '',
      avatars,
      mysFailed: !Object.keys(avatars).length,
      srBosses,
      srBossByFloor,
      peakBosses,
      /* 框架截图默认视口只有 800px，会触发 sr-bosses.css 的窄屏兜底把左栏压到 384。
         传 wide 让页面强制走 1200 宽两栏（王棋走 1776）。 */
      wide: true,
      /* 单页 CSS 也带时间戳，避免浏览器缓存旧样式 */
      assetVer: Date.now(),
      viewport: { width: key === 'peak' ? 1900 : 1600, height: 600 },
      timeCalc,
      elemIcon,
      repeat,
      sys: { copyright: '' },
    }, { e, ret: true, dsf: 3, maxDsf: 3 })
  }

  srChaos(e) { return this.srChallenge(e, 'chaos') }
  srStory(e) { return this.srChallenge(e, 'story') }
  srBoss(e) { return this.srChallenge(e, 'boss') }
  srPeak(e) { return this.srChallenge(e, 'peak') }

  /**
   * 星铁深渊总览：混沌 + 虚构 + 末日 + 王棋。
   * 版式直接套 genshin 的 abyss_all：每类一列长图，几列横向拼成一张宽图，
   * 顶部只额外加一条本插件自己的标题栏。
   */
  async srAbyss(e) {
    const type = /(上期|往期)/.test(String(e.msg || '')) ? 2 : 1
    const mys = await this.mys(e, 'sr')
    /* 注意：这里必须返回 truthy。
       框架匹配到规则后，若插件函数返回 false/undefined，会 continue 去找下一个插件，
       于是 genshin 的「#星铁深渊」会接手并出它自己的图（表现为 *深渊 被抢）。
       拿不到 CK 时 mys() 已经回复过提示，这里返回 true 表示「已处理」。 */
    if (!mys) return true
    const keys = ['chaos', 'story', 'boss', 'peak']
    const columns = []
    const errors = []
    let priv = 0
    /* challenge / challenge_story / challenge_boss 有些账号会返回 10041（米游社不开放），
       但 challenge_brief 仍能拿到当期/上期的期数名、星数、最高层、场次。
       先取一次，主接口全挂时用它兜底，至少能出概览卡。 */
    let brief = null
    try {
      const b = await mys.getChallengeBrief?.()
      if (b && Array.isArray(b.list)) brief = b.list
    } catch (_) { brief = null }
    /* 关卡增益 / 战技：从 Alioth 速览数据取，挂到该玩法的每个节点上 */
    const buffMap = {}
    try {
      const now2 = await import('./abyss_now.js')
      const pairs = [['chaos', 'sr_chaos'], ['story', 'sr_fiction'], ['boss', 'sr_shadow'], ['peak', 'sr_arb']]
      for (const [k, modeKey] of pairs) {
        const list = await now2.getSrBuffs?.(modeKey) || []
        if (list.length) buffMap[k] = list
      }
    } catch (err) {
      logger.debug?.(`[HoYoGet][abyss_stat] 取星铁关卡增益失败：${err?.message || err}`)
    }

    for (const key of keys) {
      const cfg = SR_CFG[key]
      let raw = null
      try {
        raw = await mys[cfg.api](type)
        /* 米游社对短时间内的重复请求会限流，返回 -10001 invalid request
           （连原本正常的接口也会一起挂）。这种要等一下重试，
           否则一次限流就表现为「深渊数据全空」。 */
        if (!raw && Number(e?._retcode) === -10001) {
          await new Promise(r => setTimeout(r, 3000))
          const retry = await mys[cfg.api](type)
          if (retry) raw = retry
        }
      } catch (err) {
        errors.push(`${cfg.title}: ${err?.message || err}`)
        continue
      }
      if (!raw) {
        const code = e?._retcode
        if (code === 10102 || code === 10041) priv++
        errors.push(`${cfg.title}: ${describeSrErr(code)}`)
        continue
      }
      const data = buildSrChallengeData(raw, cfg, type)
      if (!data) continue
      const col = this.buildSrColumn(data, cfg, raw, key, false, buffMap[key] || [])
      if (col) columns.push(col)
      else if (data) {
        /* 有数据但没有可渲染的楼层（比如本期只打了快速通关）：仍然出一列，
           至少把星数/最高关卡/周期显示出来，不然整列消失会让人以为没数据。 */
        const empty = this.buildSrColumn(data, cfg, raw, key, true, buffMap[key] || [])
        if (empty) columns.push(empty)
      }
    }


    /* 逐类兜底：某一类主接口拿不到（10041 未公开 / 限流），
       就用 challenge_brief 里对应那条的摘要补一列概览。
       brief 里有当期/上期的期数名、星数、最高层、场次，够画概览卡了。 */
    if (brief?.length) {
      const typeMap = { Chasm: 'chaos', Story: 'story', Boss: 'boss', Peak: 'peak' };
      const have = new Set(columns.map(c => c.key));
      for (const item of brief) {
        const key = typeMap[item.challenge_type];
        if (!key || have.has(key)) continue;
        const sch = type === 2 ? (item.last_schedule || item.cur_schedule) : (item.cur_schedule || item.last_schedule);
        if (!sch) continue;
        const cfg = SR_CFG[key];
        columns.push({
          key,
          type: key === 'chaos' ? 'abyss' : key,
          title: cfg.title,
          hasStarMode: !!sch.has_tierce,
          maxLabel: key === 'boss' ? '最高难度' : '最高关卡',
          showRound: key !== 'boss',
          showTotalScore: key !== 'chaos',
          showNodeScore: true,
          periodText: '',
          group: {},
          briefOnly: true,
          periodName: sch.group_name || '',
          list: {
            star_num: Number(sch.finish_star_count || 0),
            max_floor: sch.finish_floor_name || '',
            battle_num: Number(sch.times || 0),
          },
          floors: [],
          fastFloors: [],
          history: [],
        });
        have.add(key);
        logger.mark?.(`[HoYoGet][abyss_stat] *深渊 ${cfg.title} 主接口无数据，已用概览接口补一列`)
      }
    }

    /* 王棋本期没打（无楼层且挑战次数为 0）就整列不显示，避免只剩「上期未参与」占位。 */
    const peakEmpty = columns.findIndex(c => c.key === 'peak'
      && !(c.floors?.length) && !Number(c.list?.battle_num))
    if (peakEmpty !== -1) columns.splice(peakEmpty, 1)

    if (!columns.length) {
      if (errors.some(e => /限流|-10001|-502/.test(e))) {
        await e.reply('米游社接口限流了（invalid request / -502），这是短时限流，不是没有数据。\n'
          + '请等 1~2 分钟后再发一次 *深渊；若依旧失败，再看下面的具体错误。\n'
          + errors.join('\n'))
        return true
      }
      if (priv === keys.length) {
        await e.reply(`米游社返回「数据未公开」(10041/10102)。${bindHint(e, 10041)}`)
        return true
      }
      logger.mark?.(`[HoYoGet][abyss_stat] *深渊 四类都无数据：${errors.join(' | ') || '接口未返回楼层'}`)
      await e.reply('没有查到本期星铁深渊数据，可能还没打或面板未公开。'
        + (errors.length ? `\n${errors.join('\n')}` : ''))
      return true
    }

    /* 王棋列：把 Alioth 的王棋/骑士关卡信息（等级、机制 tag、怪物弱点）挂到各层卡片 */
    const peakCol = columns.find(c => c.key === 'peak')
    if (peakCol?.floors?.length) {
      try {
        const now3 = await import('./abyss_now.js')
        const pb = await now3.getSrArbKingBosses?.({ offset: type === 2 ? 1 : 0 }) || {}
        peakCol.floors.forEach((fl, i) => {
          fl.bossHalf = i === 0
            ? (pb.king?.[4] || pb.king?.[5] || null)
            : (pb.knight?.[i] || null)
          if (i === 0 && fl.bossHalf) fl.bossHalf.label = '王棋 BOSS'
        })
      } catch (err) {
        logger.debug?.(`[HoYoGet][abyss_stat] 取王棋关卡信息失败：${err?.message || err}`)
      }
    }

    /* 与 genshin 同款：每列 430 CSS 宽，列间距 12，容器左右各 16 */
    const totalWidth = columns.length * 430 + 32 + Math.max(columns.length - 1, 0) * 12
    logger.mark?.(`[HoYoGet][abyss_stat] *深渊 列：${columns.map(c => `${c.title} ${c.list?.star_num}星/${c.floors?.length || 0}层`).join(' | ')}`)
    /* 顶部头像用玩家自己的游戏头像（星铁 index 接口），取不到再回退星铁图标 */
    let avatar = ''
    let nickname = ''
    try {
      const profile = await getRoleProfile(e, mys.uid, 'sr')
      avatar = profile?.avatar || ''
      nickname = String(profile?.nickname || '').trim()
      if (avatar) avatar = String(avatar).replace(/^http:/, 'https:')
    } catch (err) {
      logger.debug?.(`[HoYoGet][abyss_stat] 取玩家头像失败：${err?.message || err}`)
    }
    logger.mark?.(`[HoYoGet][abyss_stat] 昵称=${JSON.stringify(nickname)} 头像=${avatar ? 'ok' : '空'}`)
    const img = await render('abyss_stat/sr-abyss-all', {
      period: type === 2 ? '上期' : '当期',
      uid: mys.uid,
      avatar,
      nickname,
      columns,
      totalWidth,
      contentWidth: totalWidth - 32,
      /* CSS / fill.js 必须带版本号：Chromium 会缓存同一 URL，
         改完样式或脚本不换 URL 就永远跑旧文件（表现为「怎么改都没变化」）。 */
      assetVer: Date.now(),
      /* 版权注释统一放在 abyss_stat/_footer.html，由合并模板 include 一次；
         不在每一列/每个子图里各写一份。 */
      footerTpl: path.join(PLUGIN_ROOT, 'resources', 'abyss_stat', '_footer.html'),
      sys: { copyright: '' },
    }, { e, ret: true, dsf: 2, viewport: { width: Math.max(1000, totalWidth), height: 900 } })
    /* render 失败返回 false 时框架会 continue 到下一个插件（genshin 会接手出它自己的图）。
       这里兜底成 true，保证「*深渊」由本插件独占处理。 */
    if (!img) {
      logger.warn?.('[HoYoGet][abyss_stat] *深渊 出图失败')
      return e.reply('星铁深渊总览出图失败，请稍后重试。')
    }
    return img
  }

  /**
   * 一类玩法 → 一列。字段名保持 genshin abyss_all 模板的约定
   * （list.star_num / list.max_floor / list.battle_num / floors[].node_1 …），
   * 这样模板可以原样复用，不用改写。
   */
  buildSrColumn(data, cfg, raw, key, allowEmpty = false, buffs = []) {
    if (!data) return null
    const type = cfg.type
    const group = data.group || {}
    /* 末日幻影的 BOSS 立绘在 group 里，模板要 upper/lower/tierce_boss */
    const bossGroup = {
      upper_boss: group?.upper_boss || null,
      lower_boss: group?.lower_boss || null,
      tierce_boss: group?.tierce_boss || null,
    }
    const allFloors = (data.floors || [])
      .filter(f => (f.nodes || []).some(n => n?.avatars?.length))
      .sort((a, b) => (Number(b.index) || 0) - (Number(a.index) || 0))
      .sort((a, b) => (Number(b.index) || 0) - (Number(a.index) || 0))
    /* 只渲染最后 2 层：混沌回忆有 12 层，全画出来整图能到 15000px，
       超过 Chromium 截图上限（16384px，dsf 还要再乘）直接截不出来。
       概览卡里的星数/最高层/场次仍按全部层统计，不受影响。 */
    const floors = allFloors.slice(0, 4)
      .map(f => {
        const node = n => {
          if (!n || !n.avatars?.length) return null
          const b = n.raw?.buff || n.raw?.maze_buff
            || (Array.isArray(n.raw?.buff_list) ? n.raw.buff_list[0] : null)
          return {
            hasData: true,
            score: n.score,
            round_num: Number(n.round_num || 0),
            challenge_time_str: n.time || '',
            /* 接口自带 buff 优先；没有就用 Alioth 速览的关卡增益/战技（该期通用） */
            buff: b
              ? { id: b.id || b.name || 'buff', icon: b.icon || '', name_mi18n: b.name_mi18n || b.name || '', desc_mi18n: String(b.desc_mi18n || b.desc || '').replace(/<[^>]+>/g, '').trim() }
              : (buffs.length
                ? {
                  id: 'buff_' + (n.index || 0),
                  icon: '',
                  name_mi18n: buffs.map(x => x.name).filter(Boolean).join(' / '),
                  desc_mi18n: buffs.map(x => String(x.desc || '').replace(/<color=[^>]*>/gi, '').replace(/<\/color>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n'),
                }
                : null),
            buffs: buffs.map(x => ({ name: x.name || '', desc: String(x.desc || '').replace(/<color=[^>]*>/gi, '').replace(/<\/color>/gi, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() })),
            avatars: (n.avatars || []).map(a => ({
              icon: a.icon || '',
              rarity: a.rarity || 5,
              rank: a.rank || 0,
              level: a.level || 80,
              element: a.element || '',
            })),
          }
        }
        const allscore = (f.nodes || []).reduce((sum, n) => sum + (Number(n?.score) || 0), 0)
        /* 节点来源两种：buildSrChallenge 给 node1/node2/node3（混沌/虚构/末日），
           异相仲裁直接给 nodes 数组（首领 + 多组小怪）。这里都归一成一个数组。 */
        const nodeList = (f.nodes?.length
          ? f.nodes
          : [f.node1, f.node2, f.node3]
        ).filter(n => n && n.avatars?.length)
        return {
          name: f.name,
          star_num: f.star,
          round_num: f.roundNum || 0,
          allscore,
          hasTierceRecord: !!f.extraStar,
          mob_star: f.mobStar || 0,
          node_1: node(nodeList[0]),
          node_2: node(nodeList[1]),
          node_3: node(nodeList[2]),
        }
      })
    if (!floors.length && !allowEmpty) return null

    return {
      key,
      type: key === 'chaos' ? 'abyss' : key,
      title: cfg.title,
      hasStarMode: floors.some(f => f.hasTierceRecord),
      /* 异相仲裁：小怪星数合计（各层 mob_star 求和），显示在概览卡 */
      mobStar: floors.reduce((sum, f) => sum + (Number(f.mob_star) || 0), 0),
      maxLabel: key === 'boss' ? '最高难度' : '最高关卡',
      showRound: key !== 'boss',
      showTotalScore: key !== 'chaos',
      showNodeScore: true,
      /* 快速通关层：既保留汇总文案，也逐层给出候选卡（fill.js 用来补齐列高） */
      fastSummary: (() => {
        const fast = (data.floors || [])
          .filter(f => f.isFast)
          .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0))
        return fast.length
          ? {
            first: fast[0].name,
            last: fast[fast.length - 1].name,
            count: fast.length,
            star: Number(fast[0].star ?? fast[0].star_num ?? 3) || 0,
          }
          : null
      })(),
      fastFloors: (data.floors || [])
        .filter(f => f.isFast)
        .sort((a, b) => (Number(a.index) || 0) - (Number(b.index) || 0))
        .map(f => ({
          name: String(f.name || '').trim(),
          star: Number(f.star ?? f.star_num ?? 0) || 0,
          round: Number(f.roundNum ?? f.round_num ?? 0) || 0,
        })),
      sectionTitle: String(cfg.title || '').replace(/（.*?）/g, '').trim(),
      periodText: timeCalc(data.beginTime) && timeCalc(data.endTime)
        ? `${timeCalc(data.beginTime)} - ${timeCalc(data.endTime)}`
        : '',
      group: bossGroup,
      buffs: (buffs || []).map(x => ({ name: String(x.name || '').replace(/<[^>]+>/g, '').trim(), desc: String(x.desc || '').replace(/<color=[^>]*>/gi, '').replace(/<\/color>/gi, '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim() })),
      list: {
        star_num: data.totalStar ?? 0,
        max_floor: data.bestFloor || data.periodName || '',
        battle_num: data.battleNum ?? 0,
      },
      floors,
    }
  }

}
