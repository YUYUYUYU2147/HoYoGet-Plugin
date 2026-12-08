import { pluginPriority, yaml, render, config, makeForwardMsg, oldPostWarn, qualityScale } from '#HoYoGet'
import * as api from '../../system/pgr_api.js'
import { getBinding, setBinding, delBinding, patchBinding, listBindings } from '../../system/pgr_store.js'
import fs from 'node:fs'
import path from 'node:path'

// 面板图本地缓存：远程图先下到本地，模板引用本地文件，
// 避免渲染器不等网络（waitUntil=load）导致图没加载完就截图（出空白/小图）
const PANEL_CACHE_DIR = './plugins/HoYoGet-Plugin/data/pgr-panel-cache'
async function localizeImage(url, tag = '') {
  if (!url || !/^https?:/i.test(url)) return ''
  try {
    fs.mkdirSync(PANEL_CACHE_DIR, { recursive: true })
    const ext = (String(url).match(/\.(png|jpe?g|webp|gif)/i)?.[1] || 'png').toLowerCase()
    let h = 2166136261
    for (let i = 0; i < url.length; i++) { h ^= url.charCodeAt(i); h = Math.imul(h, 16777619) }
    const file = path.join(PANEL_CACHE_DIR, `${(h >>> 0).toString(16)}-${tag}.${ext}`)
    if (!fs.existsSync(file) || fs.statSync(file).size === 0) {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0', source: 'android' }, signal: AbortSignal.timeout(12000) })
      if (!res.ok) return ''
      const buf = Buffer.from(await res.arrayBuffer())
      if (!buf.length) return ''
      fs.writeFileSync(file, buf)
    }
    return 'file://' + path.resolve(file)
  } catch { return '' }
}

const HELP = [
  '【战双帕弥什】指令（前缀 pgr / 战双 均可）：',
  '  pgr绑定 <token>          绑定账号（token 为库街区 JWT）',
  '  pgr绑定 <uid> <token>    该 token 下有多个角色时指定 UID',
  '  pgr解绑                  删除本账号绑定',
  '  pgr主页                  账号 + 练度 + 角色列表合成大图',
  '  pgr体力                  血清 / 委托 / 活跃 / Boss 日程',
  '  pgr资源                  当前黑卡与研发资源 + 近半年汇总',
  '  pgr黑卡预估              伊甸作战室版本奖励资源统计图',
  '  pgr签到                  战双游戏签到 + 库街区社区签到',
  '  pgr签到信息              查询今天两项签到状态',
  '  pgr自动签到 [开/关]      查看或切换本账号每日自动签到',
  '  pgr攻略 <角色名>         搜库街区社区攻略帖并合并转发',
].join('\n')

/** 帮助图分组数据：按「绑定 / 账号 / 养成 / 签到」归类，供 resources/pgr_help 模板渲染 */
const HELP_GROUPS = [
  {
    code: '01', name: '账号绑定', en: 'ACCOUNT', tone: 'crimson',
    items: [
      { key: 'pgr绑定 <token>', desc: '绑定战双账号，token 为库街区登录 JWT' },
      { key: 'pgr绑定 <uid> <token>', desc: '该 token 下有多个角色时指定 UID' },
      { key: 'pgr解绑', desc: '删除当前账号绑定' },
    ],
  },
  {
    code: '02', name: '账号信息', en: 'PROFILE', tone: 'cyan',
    items: [
      { key: 'pgr主页', desc: '账号 + 练度 + 角色列表合成大图' },
    ],
  },
  {
    code: '03', name: '资源与日程', en: 'RESOURCE', tone: 'gold',
    items: [
      { key: 'pgr体力', desc: '血清 / 委托 / 活跃度 / Boss 日程' },
      { key: 'pgr资源', desc: '当前黑卡与研发资源 + 近半年汇总' },
      { key: 'pgr黑卡预估', desc: '伊甸作战室版本奖励资源统计图' },
    ],
  },
  {
    code: '04', name: '签到', en: 'SIGN-IN', tone: 'crimson',
    items: [
      { key: 'pgr签到', desc: '战双游戏签到 + 库街区社区签到' },
      { key: 'pgr签到信息', desc: '查询今天两项签到状态与连签天数' },
      { key: 'pgr自动签到 开/关', desc: '切换本账号每日自动签到' },
    ],
  },
  {
    code: '05', name: '攻略', en: 'GUIDE', tone: 'cyan',
    items: [
      { key: 'pgr攻略 <角色名>', desc: '搜库街区社区攻略帖并合并转发' },
    ],
  },
]

const maskToken = (t) => {
  const s = String(t || '')
  return s.length <= 12 ? '***' : `${s.slice(0, 6)}…${s.slice(-4)}`
}

function fmtTime(ts) {
  const n = Number(ts)
  if (!n) return ''
  const d = new Date(n > 1e12 ? n : n * 1000)
  return isNaN(d.getTime()) ? '' : d.toLocaleString('zh-CN', { hour12: false })
}
function remainText(ts) {
  const n = Number(ts)
  if (!n) return ''
  const sec = n - Math.floor(Date.now() / 1000)
  if (sec <= 0) return ''
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  return h > 0 ? `${h} 小时 ${m} 分` : `${m} 分`
}

function clampInt(value, min, max, fallback) {
  const n = Number(value)
  if (!Number.isFinite(n)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(n)))
}

function formatSignLine(label, r) {
  if (!r) return `${label}：失败（接口无响应）`
  if (r.status === 'success') {
    const goods = (r.goods || []).map(g => `${g.name}×${g.num}`).join('、')
    const gains = (r.gains || []).map(n => `库洛币×${n}`).join('、')
    const extra = goods || gains
    const days = r.continueDays ? `，连签 ${r.continueDays} 天` : ''
    return `${label}：成功${extra ? `（${extra}${days}）` : days ? `（${days.slice(1)}）` : ''}`
  }
  if (r.status === 'already') return `${label}：今日已签到`
  if (r.status === 'expired') return `${label}：token 已失效，请重新 pgr绑定`
  return `${label}：失败（${r.msg || '未知错误'}）`
}

export class pgr extends plugin {
  constructor() {
    super({
      name: '[米哈游]战双帕弥什',
      dsc: '战双帕弥什账号数据（库街区公开接口）',
      event: 'message',
      priority: pluginPriority('pgr', 0),
      rule: [
        {
          reg: '^[#*%!＃＊％！]?\\s*(?:米哈游)?\\s*(?:pgr|战双帕弥什|战双|帕弥什)\\s*(.*)$',
          fnc: 'handle',
        },
      ],
    })
    // 每日自动签到：战双游戏签到 + 库街区社区签到。
    // 与米游社签到一样，cron 在构造时读配置，改时间/开关后需 #重启 生效。
    const signCfg = yaml.get('./plugins/HoYoGet-Plugin/config/sign.yaml') || {}
    if (Number(signCfg.pgr_zd_sign) === 1) {
      const hour = clampInt(signCfg.pgr_sign_hour, 0, 23, 8)
      const minute = clampInt(signCfg.pgr_sign_minute, 0, 59, 30)
      this.task = [{
        cron: `0 ${minute} ${hour} * * *`,
        name: '[库洛]自动任务',
        log: true,
        fnc: () => this.autoSignAll(),
      }]
    }
  }

  async handle() {
    const raw = String(this.e.msg || '')
    const m = raw.match(/^[#*%!＃＊％！]?\s*(?:米哈游)?\s*(?:pgr|战双帕弥什|战双|帕弥什)\s*([\s\S]*)$/i)
    const rest = (m ? m[1] : '').trim()
    const binding = getBinding(this.e.user_id)

    if (!rest || /^(帮助|help|用法)$/i.test(rest)) return this.help()
    if (/^绑定/.test(rest)) return this.bind(rest.replace(/^绑定\s*/, ''))
    if (/^(解绑|删除绑定|取消绑定)$/.test(rest)) return this.unbind()
    // 攻略不需要绑定账号，先于绑定校验。支持「pgr攻略 角色」与「pgr角色攻略」两种写法
    if (config()?.pgr_guide_enable !== false) {
      const m1 = rest.match(/^攻略\s*(.+)$/)          // pgr攻略 露西亚
      const m2 = rest.match(/^(.+?)\s*(攻略|一图流)$/) // pgr露西亚攻略
      if (m1 && m1[1].trim()) return this.guide(m1[1].trim())
      if (m2 && m2[1].trim()) return this.guide(m2[1].trim())
    }

    if (!binding?.token) return this.reply(`还没有绑定战双账号。\n请发送「pgr绑定 <token>」绑定（可先看「pgr帮助」）。`)
    if (/^(签到信息|签到状态)$/.test(rest)) return this.signInfo(binding)
    if (/^签到/.test(rest)) return this.sign(binding)
    if (/^自动签到/.test(rest)) return this.autoSign(rest, binding)
    if (/^(主页|首页|档案|总览)$/.test(rest)) return this.home(binding)
    const pm = rest.match(/^(.+?)\s*面板$/)   // pgr深红囚影面板 / pgr面板 深红囚影
    if (pm && pm[1].trim()) return this.panel(binding, pm[1].trim())
    const pm2 = rest.match(/^面板\s*(.+)$/)
    if (pm2 && pm2[1].trim()) return this.panel(binding, pm2[1].trim())
    if (/^(体力|血清|日常|便笺)$/.test(rest)) return this.daily(binding)
    if (/^(资源|黑卡|流水)$/.test(rest)) return this.resource(binding)
    if (/^(黑卡预估|预估|黑卡预测|预估黑卡)$/.test(rest)) return this.estimate(binding)
    return this.reply(`没有这条指令。\n${HELP}`)
  }

  reply(msg) {
    return this.e.reply(msg, true)
  }

  /** token 失效统一处理 */
  async ensureToken(binding) {
    if (!binding?.token) {
      await this.reply('还没有绑定战双账号，请先「pgr绑定 <token>」。')
      return false
    }
    return true
  }

  /** 帮助：渲染战双风格指令图；渲染失败时回退纯文本 */
  async help() {
    try {
      if (typeof render !== 'function') throw new Error('render 未正确导入')
      if (!this.e?.runtime) throw new Error('事件缺少 e.runtime（渲染器未挂载）')
      const img = await render('pgr_help/pgr_help', { groups: HELP_GROUPS }, { e: this.e, ret: true })
      return img
    } catch (err) {
      logger.error?.(`[HoYoGet][pgr] 帮助图渲染失败：${err?.stack || err?.message || err}`)
      return this.reply(HELP)
    }
  }

  /** 通用出图：渲染模板，失败回退纯文本。fallback 为函数（惰性生成）或字符串 */
  async renderCard(tpl, data, fallback) {
    try {
      if (typeof render !== 'function') throw new Error('render 未正确导入')
      if (!this.e?.runtime) throw new Error('事件缺少 e.runtime')
      return await render(tpl, data, { e: this.e, ret: true })
    } catch (err) {
      logger.error?.(`[HoYoGet][pgr] ${tpl} 渲染失败：${err?.stack || err?.message || err}`)
      return this.reply(typeof fallback === 'function' ? fallback() : fallback)
    }
  }

  /**
   * 战双攻略：搜库街区战双分区帖子（gameId=2），取帖内图集合并转发。
   * 自定义攻略源：pgr_guide_authors(作者 userId)、pgr_guide_keywords(关键词模板)。
   */
  async guide(name) {
    if (!name) return this.reply('用法：pgr攻略 <角色名>')
    const cfg = config() || {}
    const authors = String(cfg.pgr_guide_authors || '').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
    const kwTpls = String(cfg.pgr_guide_keywords || '攻略,一图流,养成').split(/[,，\s]+/).map(s => s.trim()).filter(Boolean)
    // 搜索关键词：每个模板拼成「角色名 模板」，如「露西亚 攻略」
    const keywords = kwTpls.length ? kwTpls.map(t => `${name} ${t}`.trim()) : [`${name} 攻略`]

    await this.reply(`正在搜索「${name}」攻略，请稍后…`, true, { recallMsg: 60 })

    // 收集候选帖子：配置了作者时优先只看这些作者，找不到再回退全网
    const collect = async (onlyAuthors) => {
      const seen = new Set()
      const out = []
      for (const kw of keywords) {
        const r = await api.searchPosts({ keyword: kw, pageIndex: 1, pageSize: 20 }, '')
        if (!r.ok) continue
        for (const post of r.data || []) {
          if (seen.has(post.postId)) continue
          if (onlyAuthors && !authors.includes(String(post.userId))) continue
          if (post.title && !post.title.includes(name)) continue
          seen.add(post.postId)
          out.push(post)
          if (out.length >= 4) break
        }
        if (out.length >= 4) break
      }
      return out
    }
    let picked = []
    try {
      if (authors.length) picked = await collect(true)
      if (!picked.length) picked = await collect(false)
    } catch (err) {
      logger.warn?.(`[HoYoGet][pgr] 攻略搜索失败：${err?.message || err}`)
    }

    if (!picked.length) {
      return this.reply(`未找到「${name}」的攻略帖子。可确认角色名，或在锅巴「战双攻略源」配置作者/关键词。`, true)
    }

    // 拉详情取图集
    const nodes = []
    for (const post of picked) {
      let images = post.images
      if (!images?.length) {
        const d = await api.postDetail(post.postId, '')
        if (d.ok) images = d.data.images
      }
      images = (images || []).filter(Boolean).slice(0, 9)
      if (!images.length) continue
      const lines = [post.nickname ? `作者：${post.nickname}` : '', post.title || `${name} 攻略`].filter(Boolean)
      if (post.created) lines.push(`发布：${new Date(post.created * 1000).toLocaleString('zh-CN', { hour12: false })}${oldPostWarn?.(post.created) || ''}`)
      lines.push(`原帖：https://www.kurobbs.com/postDetail/${post.postId}`)
      const segs = images.map(u => segment.image(u))
      nodes.push([lines.join('\n'), segs[0]])
      for (const seg of segs.slice(1)) nodes.push([seg])
      if (nodes.length >= 12) break
    }

    if (!nodes.length) return this.reply(`找到「${name}」相关帖子，但未取到图片，请稍后重试。`, true)
    if (cfg.pgr_guide_forward === 'off') {
      for (const item of nodes) await this.e.reply(item)
    } else {
      await this.e.reply(await makeForwardMsg(this.e, nodes, `「${name}」攻略来啦~`))
    }
    return true
  }

  async bind(arg) {
    let uid = ''
    let token = String(arg || '').trim()
    const sp = token.split(/\s+/)
    if (sp.length >= 2 && /^\d{5,12}$/.test(sp[0])) {
      uid = sp[0]
      token = sp.slice(1).join(' ').trim()
    }
    if (!token) return this.reply('用法：pgr绑定 <token>　或　pgr绑定 <uid> <token>')

    const r = await api.roleList(token)
    if (!r.ok) {
      if (r.code === 220) return this.reply('token 无效或已过期（接口提示：访问令牌不能为空/失效），请重新获取库街区 token。')
      return this.reply(`绑定失败：${r.msg || 'token 校验不通过'}`)
    }
    const roles = Array.isArray(r.data) ? r.data : (r.data?.list || [])
    if (!roles.length) return this.reply('该 token 下没有战双角色，请确认 token 是否属于战双账号。')

    let role = null
    if (uid) {
      role = roles.find((x) => String(x.roleId) === String(uid))
      if (!role) {
        return this.reply(`该 token 下没有 UID ${uid} 的角色。可选：\n${roles.map((x) => `${x.roleId} ${x.roleName || ''}`).join('\n')}`)
      }
    } else if (roles.length === 1) {
      role = roles[0]
    } else {
      return this.reply([
        '该 token 下有多个战双角色，请指定 UID 再绑定：',
        ...roles.map((x) => `  pgr绑定 ${x.roleId} <token>`),
        '（角色：' + roles.map((x) => `${x.roleId}·${x.roleName || '?'}`).join('，') + '）',
      ].join('\n'))
    }

    const serverId = String(role.serverId || '1000')
    // 游戏签到要的是库街区 userId（不是游戏 roleId），绑定时顺手取一次存下来
    let kuroUserId = ''
    try {
      const mine = await api.mine(token)
      kuroUserId = String(mine?.data?.mine?.userId || '')
    } catch { /* ignore */ }
    const prev = getBinding(this.e.user_id)
    setBinding(this.e.user_id, {
      uid: role.roleId,
      token,
      serverId,
      name: role.roleName || '',
      kuroUserId: kuroUserId || prev?.kuroUserId || '',
      autoSign: prev?.autoSign !== false,
    })
    // 绑定后尝试刷新一次快照（失败不影响绑定）
    try { await api.refreshData(role.roleId, serverId, token) } catch { /* ignore */ }
    return this.reply(`绑定成功：${role.roleName || ''}（UID ${role.roleId}，server ${serverId}）\nToken：${maskToken(token)}\n发送「pgr签到」「pgr体力」「pgr资源」「pgr角色」查看数据。`)
  }

  async unbind() {
    const ok = delBinding(this.e.user_id)
    return this.reply(ok ? '已解绑战双账号。' : '当前没有绑定。')
  }

  async daily(binding) {
    if (!(await this.ensureToken(binding))) return
    const r = await api.dailyData(binding.uid, binding.serverId, binding.token)
    if (!r.ok || !r.data) return this.tokenErr(r)
    const d = r.data
    const a = d.actionData || {}
    const serumTotal = a.total || 240
    const serumR = remainText(a.refreshTimeStamp)
    const dorm = d.dormData || {}
    const act = d.activeData || {}
    const pct = (cur, total) => (total ? Math.max(0, Math.min(100, Math.round((cur / total) * 100))) : null)

    const stats = [
      {
        label: '血清', tone: 'accent', bar: '',
        value: `${a.cur ?? 0}`, suffix: ` / ${serumTotal}`,
        pct: pct(a.cur ?? 0, serumTotal),
        hint: (a.cur ?? 0) >= serumTotal ? '已满' : (serumR ? `下次恢复约 ${serumR}` : ''),
      },
      {
        label: '委托', tone: 'cyan', bar: 'cyan',
        value: `${dorm.cur ?? 0}`, suffix: ` / ${dorm.total ?? 0}`,
        pct: pct(dorm.cur ?? 0, dorm.total ?? 0),
        hint: dorm.status === 1 ? '进行中' : '',
      },
      {
        label: '每日活跃', tone: 'gold', bar: 'gold',
        value: `${act.cur ?? 0}`, suffix: ` / ${act.total ?? 100}`,
        pct: pct(act.cur ?? 0, act.total ?? 100),
        hint: '',
      },
    ]
    const bosses = (d.bossData || []).filter(b => b?.name).map((b) => {
      const t = remainText(b.refreshTimeStamp) || remainText(b.expireTimeStamp)
      const value = b.value || (b.total ? `${b.cur ?? 0}/${b.total}` : '')
      return { name: b.name, img: b.img || '', value, hint: t ? `剩余 ${t}` : '' }
    })

    const textLines = ['【战双体力/日程】']
    textLines.push(`血清：${a.cur ?? 0}/${serumTotal}${(a.cur ?? 0) >= serumTotal ? '（已满）' : serumR ? `　下次恢复约 ${serumR}` : ''}`)
    textLines.push(`委托：${dorm.cur ?? 0}/${dorm.total ?? 0}${dorm.status === 1 ? '（进行中）' : ''}`)
    textLines.push(`活跃：${act.cur ?? 0}/${act.total ?? 100}`)
    for (const b of bosses) textLines.push(`· ${b.name}${b.value ? `：${b.value}` : ''}${b.hint ? `（${b.hint}）` : ''}`)
    if (d.temporaryClose) textLines.push('（部分功能维护中）')

    return this.renderCard('pgr_help/daily', {
      name: binding.name || '未命名',
      uid: binding.uid,
      server: `server ${binding.serverId}`,
      stats,
      bosses,
      closing: !!d.temporaryClose,
    }, textLines.join('\n'))
  }

  async resource(binding) {
    if (!(await this.ensureToken(binding))) return
    const [cur, half] = await Promise.all([
      api.currentMonth(binding.uid, binding.token),
      api.halfYear(binding.uid, binding.token),
    ])
    if (!cur.ok && !half.ok) return this.tokenErr(cur.ok ? half : cur)

    let current = null
    if (cur.ok && cur.data) {
      const c = cur.data
      current = {
        blackCard: c.currentBlackCard ?? 0,
        develop: c.currentDevelopResource ?? 0,
        credit: c.currentTradeCredit ?? 0,
        monthBlackCard: c.monthBlackCard ?? 0,
        monthDevelop: c.monthDevelopResource ?? 0,
        monthCredit: c.monthTradeCredit ?? 0,
      }
    }
    let halfData = null
    let months = []
    if (half.ok && half.data) {
      const h = half.data
      halfData = {
        totalBlackCard: h.totalBlackCard ?? 0,
        totalDevelop: h.totalDevelopResource ?? 0,
        totalCredit: h.totalTradeCredit ?? 0,
        monthCount: (h.perMonthList || []).length,
      }
      const raw = h.perMonthList || []
      const maxBC = Math.max(1, ...raw.map(m => Number(m.monthBlackCard) || 0))
      const maxDV = Math.max(1, ...raw.map(m => Number(m.monthDevelopResource) || 0))
      const maxCR = Math.max(1, ...raw.map(m => Number(m.monthTradeCredit) || 0))
      const pct = (v, max) => Math.max(2, Math.round((Number(v) || 0) / max * 100))
      months = raw.map((m) => ({
        month: m.month,
        label: String(m.month || '').replace(/^\d{4}年/, '').replace(/月$/, '月'),
        blackCard: m.monthBlackCard ?? 0,
        develop: m.monthDevelopResource ?? 0,
        credit: m.monthTradeCredit ?? 0,
        top: !!m.isHighest,
        bcPct: pct(m.monthBlackCard, maxBC),
        dvPct: pct(m.monthDevelopResource, maxDV),
        crPct: pct(m.monthTradeCredit, maxCR),
      })).reverse() // 旧→新 从左到右
    }

    const err = !(cur.ok && cur.data)
    const textLines = ['【战双资源】']
    if (current) textLines.push(`当前黑卡：${current.blackCard}　研发资源：${current.develop}　贸易凭据：${current.credit}`)
    else textLines.push('当前资源：获取失败（token 对资源接口可能已失效，可重新绑定）')
    if (halfData) textLines.push(`近半年累计黑卡：${halfData.totalBlackCard}　研发资源：${halfData.totalDevelop}`)

    return this.renderCard('pgr_help/resource', {
      name: binding.name || '未命名',
      uid: binding.uid,
      current,
      half: halfData,
      months,
      err,
    }, textLines.join('\n'))
  }

  /** 黑卡预估：用当前月已得 + 近半年月均，推算本月/月底可得黑卡 */
  async estimate() {
    const cfg = config() || {}
    // 黑卡预估来源帖（伊甸作战室 版本奖励资源统计）；可在锅巴「战双攻略源」配置 pgr_estimate_post
    const postId = String(cfg.pgr_estimate_post || '1567581776133042176').trim()
    if (!/^\d{6,}$/.test(postId)) return this.reply('黑卡预估来源帖 ID 无效，请在锅巴「战双攻略源」检查 pgr_estimate_post')

    await this.reply('正在获取黑卡预估图，请稍后…', true, { recallMsg: 60 })

    // 先取详情图集，失败或为空再退回搜索结果 imgContent
    let images = []
    let title = ''
    let nick = ''
    try {
      const d = await api.postDetail(postId, '')
      if (d.ok && d.data?.images?.length) {
        images = d.data.images
        title = d.data.title
        nick = d.data.nickname
      }
    } catch { /* ignore */ }
    if (!images.length) {
      try {
        const s = await api.searchPosts({ keyword: (title || '版本奖励资源统计'), pageIndex: 1, pageSize: 20 }, '')
        const hit = (s.data || []).find(p => p.postId === postId) || (s.data || []).find(p => p.images.length)
        if (hit) { images = hit.images; title = title || hit.title; nick = nick || hit.nickname }
      } catch { /* ignore */ }
    }

    if (!images.length) return this.reply('未取到黑卡预估图，请稍后重试，或在锅巴「战双攻略源」更换 pgr_estimate_post。', true)

    images = images.filter(Boolean).slice(0, 9)
    const lines = [`【战双黑卡预估】${title ? title : ''}`.trim()]
    if (nick) lines.push(`作者：${nick}`)
    lines.push(`原帖：https://www.kurobbs.com/postDetail.html?postId=${postId}`)
    const segs = images.map(u => segment.image(u))
    const nodes = [[lines.join('\n'), segs[0]]]
    for (const seg of segs.slice(1)) nodes.push([seg])

    if (cfg.pgr_guide_forward === 'off') {
      for (const item of nodes) await this.e.reply(item)
    } else {
      await this.e.reply(await makeForwardMsg(this.e, nodes, '战双黑卡预估'))
    }
    return true
  }


  /** pgr面板 <角色名>：角色详情面板（立绘 + 属性 + 武器 + 意识 + 共鸣） */
  async panel(binding, name) {
    if (!(await this.ensureToken(binding))) return
    const idx = await api.roleIndex(binding.uid, binding.serverId, binding.token)
    if (!idx.ok || !Array.isArray(idx.data?.characterList)) return this.tokenErr(idx)
    const all = idx.data.characterList
    const kw = String(name || '').replace(/\s+/g, '')
    const c = all.find(x => String(x.bodyName || '') === kw)
      || all.find(x => String(x.bodyName || '').includes(kw))
      || all.find(x => kw.includes(String(x.bodyName || '')))
    if (!c) {
      const names = all.map(x => x.bodyName).filter(Boolean).join('、')
      return this.reply(`没有找到角色「${name}」。已拥有：${names}`)
    }

    const rd = await api.roleDetail(binding.uid, binding.serverId, c.bodyId, binding.token)
    if (!rd.ok || !rd.data?.character) return this.tokenErr(rd)
    const ch = rd.data.character
    const body = ch.body || {}
    const wi = ch.weaponInfo || {}

    const EL_SET = new Set(['物理', '火', '雷', '冰', '暗', '空', '独域'])
    const elName = (el) => { const ps = String(el || '').split(',').map(s => s.trim()); return ps.find(p => EL_SET.has(p)) || ps[0] || '' }
    const EL_COLOR = { '雷': 'lei', '冰': 'bing', '火': 'huo', '空': 'kong', '物理': 'wuli', '暗': 'an', '独域': 'mixed' }
    const EF_SET = new Set(['覆冰', '焚烧', '熠光', '电束', '真意斩', '紊乱', '黯衍'])

    const weapon = wi.weapon || {}
    const suit = wi.suit || {}
    const resonance = (wi.resonanceList || []).map(r => ({ name: r.name, icon: r.iconUrl, desc: r.skillDescription }))
    // 意识/芯片套装（chipSuitList：通常 2 套）
    const chipSuits = (ch.chipSuitList || []).map(s => ({
      name: s.name, icon: s.iconUrl, num: s.num,
      desc: s.descriptionSix || s.descriptionFour || s.descriptionTwo || '',
    }))
    // 6 部位共鸣
    const chips = (ch.chipResonanceList || []).map(s => ({
      site: s.site,
      icon: s.chipIconUrl,
      name: s.chipName,
      super: { awake: s.superAwake, desc: s.superDescription, icon: s.superSlotIconUrl },
      sub: { awake: s.subAwake, desc: s.subDescription, icon: s.subSlotIconUrl },
    }))

    const data = {
      name: body.bodyName || c.bodyName,
      roleName: body.roleName || '',
      uid: binding.uid,
      server: `server ${binding.serverId}`,
      element: body.element || c.element,
      elKey: EL_COLOR[elName(body.element || c.element)] || 'an',
      elPng: elName(body.element || c.element),
      elementDetail: body.elementDetail || '',
      effect: (body.effect || c.effect || ''),
      efIcon: (() => {
        const ef = body.effect || c.effect || ''
        return EF_SET.has(ef) && fs.existsSync(path.join(process.cwd(), 'plugins/HoYoGet-Plugin/resources/pgr_help/effect', ef + '.png'))
          ? `pgr_help/effect/${ef}.png` : ''
      })(),
      career: body.career || '',
      careerIcon: (() => {
        const cr = body.career || ''
        return cr && fs.existsSync(path.join(process.cwd(), 'plugins/HoYoGet-Plugin/resources/pgr_help/career', cr + '.png'))
          ? `pgr_help/career/${cr}.png` : ''
      })(),
      grade: ch.grade || c.grade || '',
      fightAbility: ch.fightAbility ?? c.fightAbility ?? 0,
      level: c.level ?? '?',
      // 立绘用大头像（132px 圆足够）；imgUrl 是 2000×3240 全身大图，塞小圆里既糊又拖慢加载
      portrait: body.iconUrl || c.iconUrl || '',
      icon: body.iconUrl || c.iconUrl || '',
      weapon: { name: weapon.name, icon: weapon.iconUrl, skill: weapon.skillName, desc: weapon.skillDescription, overrun: wi.overRunLevel ?? 0, maxOverrun: wi.maxOverrunLevel ?? 0, quality: wi.quality ?? 0 },
      suit: { name: suit.name, icon: suit.iconUrl, two: suit.skillDescriptionTwo, four: suit.skillDescriptionFour, six: suit.skillDescriptionSix },
      resonance,
      chipSuits,
      chips,
    }

    const text = [
      `【战双面板】${data.name} ${data.roleName}`,
      `元素 ${data.element}${data.effect ? '/' + data.effect : ''} · ${data.career} · 评级 ${data.grade} · 战力 ${data.fightAbility}`,
      `武器：${weapon.name || '—'}${suit.name ? `　意识：${suit.name}` : ''}`,
    ].join('\n')

    // 把所有远程图本地化（立绘/武器/意识/共鸣图标），渲染不依赖网络时序
    try {
      const [p, w, ...rest] = await Promise.all([
        localizeImage(data.portrait, 'portrait'),
        localizeImage(data.weapon.icon, 'weapon'),
        ...data.chipSuits.map((s, i) => localizeImage(s.icon, `suit${i}`)),
        ...data.chips.map((c2, i) => localizeImage(c2.icon, `chip${i}`)),
        ...data.chips.flatMap((c2, i) => [localizeImage(c2.super.icon, `sup${i}`), localizeImage(c2.sub.icon, `sub${i}`)]),
        ...data.resonance.map((r, i) => localizeImage(r.icon, `reso${i}`)),
      ])
      if (p) data.portrait = p
      if (w) data.weapon.icon = w
      // rest 已去掉 portrait / weapon，从 index 0 开始就是 chipSuits
      let k = 0
      for (let i = 0; i < data.chipSuits.length; i++) { if (rest[k]) data.chipSuits[i].icon = rest[k]; k++ }
      for (let i = 0; i < data.chips.length; i++) { if (rest[k]) data.chips[i].icon = rest[k]; k++ }
      for (let i = 0; i < data.chips.length; i++) { if (rest[k]) data.chips[i].super.icon = rest[k]; k++; if (rest[k]) data.chips[i].sub.icon = rest[k]; k++ }
      for (let i = 0; i < data.resonance.length; i++) { if (rest[k]) data.resonance[i].icon = rest[k]; k++ }
    } catch { /* ignore, 回退用远程 URL */ }

    return this.renderCard('pgr_help/panel', data, text)
  }

  /** pgr主页：账号 + 练度 + 角色列表 合并成一张大图 */
  async home(binding) {
    if (!(await this.ensureToken(binding))) return
    const [accR, baseR, idxR] = await Promise.all([
      api.accountData(binding.uid, binding.serverId, binding.token),
      api.baseData(binding.uid, binding.serverId, binding.token),
      api.roleIndex(binding.uid, binding.serverId, binding.token),
    ])
    if (!accR.ok && !baseR.ok && !idxR.ok) return this.tokenErr(accR.ok ? (baseR.ok ? idxR : baseR) : accR)

    const a = accR.ok ? (accR.data || {}) : {}
    const bd = baseR.ok ? (baseR.data || {}) : {}
    const all = (idxR.ok && Array.isArray(idxR.data?.characterList)) ? idxR.data.characterList : []

    const EL_SET = new Set(['物理', '火', '雷', '冰', '暗', '空', '独域'])
    const elName = (el) => { const ps = String(el || '').split(',').map(s => s.trim()); return ps.find(p => EL_SET.has(p)) || ps[0] || '' }
    const EF_SET = new Set(['覆冰', '焚烧', '熠光', '电束', '真意斩', '紊乱', '黯衍'])
    const EL_COLOR = { '雷': 'lei', '冰': 'bing', '火': 'huo', '空': 'kong', '物理': 'wuli', '暗': 'an', '独域': 'mixed' }
    const elKey = (el) => EL_COLOR[elName(el)] || 'an'
    const numPct = (s) => { const n = parseFloat(String(s || '').replace('%', '')); return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : null }

    const SHOW = 40
    const sorted = [...all].sort((x, y) => (y.fightAbility || 0) - (x.fightAbility || 0))
    const maxPower = sorted[0]?.fightAbility || 0
    const roles = sorted.slice(0, SHOW).map(c => ({
      name: c.bodyName || '?', level: c.level ?? '?', element: c.element || '',
      elKey: elKey(c.element),
      elIcon: elName(c.element) ? `pgr_help/element/${elName(c.element)}.png` : '',
      effect: c.effect || '',
      efIcon: EF_SET.has(c.effect) ? `pgr_help/effect/${c.effect}.png` : '',
      rank: c.roleRank || '',
      grade: c.grade || (c.quality ? 'S'.repeat(Math.min(c.quality, 6)) : ''),
      q5: (c.quality || 0) >= 5,
      icon: c.iconUrl || '',
      fightAbility: c.fightAbility ?? 0,
      powerPct: maxPower ? Math.max(8, Math.round(((c.fightAbility || 0) / maxPower) * 100)) : 8,
    }))

    const text = [
      `【战双主页】${a.roleName || binding.name || ''}`,
      `UID ${a.roleId || binding.uid} · ${a.serverName || ('server ' + binding.serverId)} · 等级 ${a.level ?? '?'}${a.rank ? ' · 段位 ' + a.rank : ''}`,
      `角色数 ${bd.characterCount ?? all.length} · 总评分 ${bd.roleAllScore ?? '?'} · 成就 ${bd.achievement ?? 0}`,
      `剧情 ${bd.storyProcess ?? '?'} · 涂装 ${bd.fashionProcess ?? '?'}`,
      `角色列表（按战力前 ${roles.length}/${all.length}）：`,
      ...roles.map(c => `· ${c.name} Lv.${c.level} ${c.element}${c.grade ? ' ' + c.grade : ''}`),
    ].join('\n')

    return this.renderCard('pgr_help/home', {
      name: a.roleName || binding.name || '未命名',
      uid: a.roleId || binding.uid,
      server: a.serverName || `server ${binding.serverId}`,
      level: a.level ?? '?',
      rank: a.rank ?? '',
      avatar: a.headIconUrl || '',
      characterCount: bd.characterCount ?? all.length,
      roleAllScore: bd.roleAllScore ?? '—',
      achievement: bd.achievement ?? '—',
      loginNum: bd.grandTotalLoginNum ?? '—',
      storyProcess: bd.storyProcess ?? '—',
      storyPct: numPct(bd.storyProcess),
      fashionProcess: bd.fashionProcess ?? '—',
      fashionPct: numPct(bd.fashionProcess),
      boxCount: bd.sgTreasureBoxCount ?? '—',
      boxTotal: bd.sgTreasureBoxTotalCount ?? '—',
      total: all.length,
      shown: roles.length,
      more: all.length > roles.length,
      roles,
    }, text)
  }

  async sign(binding) {
    const result = await this.performSign(this.e.user_id, binding)
    const mapSign = (r) => {
      if (!r) return { state: '失败', ok: false, bad: true, hint: '接口无响应' }
      if (r.status === 'success') {
        const goods = (r.goods || []).map(g => `${g.name}×${g.num}`).join('、')
        const gains = (r.gains || []).map(n => `库洛币×${n}`).join('、')
        return { state: '成功', ok: true, bad: false, hint: [goods || gains, r.continueDays ? `连签 ${r.continueDays} 天` : ''].filter(Boolean).join(' · ') }
      }
      if (r.status === 'already') return { state: '今日已签', ok: true, bad: false, hint: r.continueDays ? `连签 ${r.continueDays} 天` : '' }
      if (r.status === 'expired') return { state: 'token 失效', ok: false, bad: true, hint: '请重新 pgr绑定' }
      return { state: '失败', ok: false, bad: true, hint: r.msg || '未知错误' }
    }
    const g = mapSign(result.game)
    const b = mapSign(result.bbs)
    const text = [
      `【战双签到】${binding.name || ''}（UID ${binding.uid}）`,
      formatSignLine('战双签到', result.game),
      formatSignLine('社区签到', result.bbs),
    ].join('\n')
    return this.renderCard('pgr_help/sign', {
      title: '每日签到',
      name: binding.name || '未命名',
      uid: binding.uid,
      signs: [
        { label: '战双签到', tone: 'accent', state: g.state, ok: g.ok, bad: g.bad, hint: g.hint },
        { label: '社区签到', tone: 'cyan', state: b.state, ok: b.ok, bad: b.bad, hint: b.hint },
      ],
      notes: [],
      hasErr: g.bad || b.bad,
    }, text)
  }

  async signInfo(binding) {
    const kuroUserId = await this.ensureKuroUserId(this.e.user_id, binding)
    const lines = [`【战双签到状态】${binding.name || ''}（UID ${binding.uid}）`]
    const bbs = await api.bbsSignInfo(binding.token)
    let bbsSign = { label: '社区签到', tone: 'cyan', state: '未知', ok: false, bad: false, hint: '' }
    if (bbs.ok) {
      bbsSign = {
        label: '社区签到', tone: 'cyan',
        state: bbs.data?.hasSignIn ? '今日已签' : '未签到',
        ok: !!bbs.data?.hasSignIn, bad: false,
        hint: bbs.data?.continueDays ? `连签 ${bbs.data.continueDays} 天` : '',
      }
      lines.push(`社区签到：${bbs.data?.hasSignIn ? '今日已签到' : '今日未签到'}${bbs.data?.continueDays ? `（连签 ${bbs.data.continueDays} 天）` : ''}`)
    } else if (bbs.code === 220) {
      bbsSign = { label: '社区签到', tone: 'cyan', state: 'token 失效', ok: false, bad: true, hint: '请重新 pgr绑定' }
      lines.push('社区签到：token 已失效，请重新 pgr绑定')
    } else {
      bbsSign = { label: '社区签到', tone: 'cyan', state: '查询失败', ok: false, bad: true, hint: bbs.msg || String(bbs.code) }
      lines.push(`社区签到：查询失败（${bbs.msg || bbs.code}）`)
    }

    let gameSign = { label: '战双签到', tone: 'accent', state: '未知', ok: false, bad: true, hint: '无法获取库街区用户信息' }
    if (!kuroUserId) {
      lines.push('战双签到：无法获取库街区用户信息，请重新 pgr绑定')
    } else {
      const game = await api.gameSignInfo({
        roleId: binding.uid, serverId: binding.serverId, kuroUserId, token: binding.token,
      })
      if (game.ok) {
        gameSign = {
          label: '战双签到', tone: 'accent',
          state: game.data?.isSigIn ? '今日已签' : '未签到',
          ok: !!game.data?.isSigIn, bad: false,
          hint: game.data?.sigInNum ? `本月 ${game.data.sigInNum} 天` : '',
        }
        lines.push(`战双签到：${game.data?.isSigIn ? '今日已签到' : '今日未签到'}${game.data?.sigInNum ? `（本月 ${game.data.sigInNum} 天）` : ''}`)
        if (game.data?.eventEndTimes) lines.push(`本期活动至：${game.data.eventEndTimes}`)
      } else if (game.code === 220) {
        gameSign = { label: '战双签到', tone: 'accent', state: 'token 失效', ok: false, bad: true, hint: '请重新 pgr绑定' }
        lines.push('战双签到：token 已失效，请重新 pgr绑定')
      } else {
        gameSign = { label: '战双签到', tone: 'accent', state: '查询失败', ok: false, bad: true, hint: game.msg || String(game.code) }
        lines.push(`战双签到：查询失败（${game.msg || game.code}）`)
      }
    }

    return this.renderCard('pgr_help/sign', {
      title: '签到状态',
      name: binding.name || '未命名',
      uid: binding.uid,
      signs: [gameSign, bbsSign],
      notes: [],
      hasErr: gameSign.bad || bbsSign.bad,
    }, lines.join('\n'))
  }

  async autoSign(rest, binding) {
    const arg = rest.replace(/^自动签到\s*/, '').trim()
    if (!arg) {
      return this.reply([
        `本账号每日自动签到：${binding.autoSign === false ? '已关闭' : '已开启'}`,
        '发送「pgr自动签到 开」或「pgr自动签到 关」切换。',
        '（总开关在锅巴「签到设置 → 战双自动签到」，总开关关闭后所有人都不会自动签）',
      ].join('\n'))
    }
    const on = /^(开|开启|打开)$/.test(arg)
    const off = /^(关|关闭|关掉)$/.test(arg)
    if (!on && !off) return this.reply('用法：pgr自动签到 开 / pgr自动签到 关')
    patchBinding(this.e.user_id, { autoSign: on })
    return this.reply(`已${on ? '开启' : '关闭'}本账号的每日自动签到。`)
  }

  /** 取库街区 userId；老绑定没存过就现取一次并补进文件 */
  async ensureKuroUserId(qq, binding) {
    if (binding.kuroUserId) return String(binding.kuroUserId)
    const r = await api.mine(binding.token)
    if (!r.ok) return ''
    const id = String(r.data?.mine?.userId || '')
    if (id) patchBinding(qq, { kuroUserId: id })
    return id
  }

  /** 对一个绑定执行两项签到（不负责回复，手动与定时任务共用） */
  async performSign(qq, binding) {
    const kuroUserId = await this.ensureKuroUserId(qq, binding)
    const game = kuroUserId
      ? api.normalizeGameSign(await api.signGame({
        roleId: binding.uid,
        serverId: binding.serverId,
        kuroUserId,
        token: binding.token,
      }))
      : { status: 'fail', msg: '无法获取库街区用户信息，请重新 pgr绑定' }
    const bbs = api.normalizeBbsSign(await api.signBbs(binding.token))
    return { game, bbs }
  }

  /** 定时任务：给所有开启自动签到的绑定各签一次，结果私聊到本人 */
  async autoSignAll() {
    const cfg = yaml.get('./plugins/HoYoGet-Plugin/config/sign.yaml') || {}
    if (Number(cfg.pgr_zd_sign) !== 1) return
    const bindings = listBindings().filter(row => row?.token && row.autoSign !== false)
    if (!bindings.length) {
      logger.mark('[库洛]自动任务：没有需要签到的账号')
      return
    }
    let gameSigned = 0
    let bbsSigned = 0
    let failed = 0
    for (const row of bindings) {
      const qq = String(row.qq || '')
      if (!qq) continue
      const binding = getBinding(qq)
      if (!binding?.token) continue
      let result
      try {
        result = await this.performSign(qq, binding)
      } catch (err) {
        failed++
        logger.warn(`[库洛]自动任务：QQ ${qq} 签到异常：${err?.message || err}`)
        continue
      }
      const gameDone = result.game.status === 'success' || result.game.status === 'already'
      const bbsDone = result.bbs.status === 'success' || result.bbs.status === 'already'
      if (gameDone) gameSigned++
      if (bbsDone) bbsSigned++
      if (!gameDone || !bbsDone) failed++
      const text = [
        '【库洛自动任务】',
        `角色：${binding.name || '未命名'}（UID ${binding.uid}）`,
        formatSignLine('战双签到', result.game),
        formatSignLine('社区签到', result.bbs),
      ].join('\n')
      try {
        await globalThis.Bot?.pickFriend?.(qq)?.sendMsg?.(text)
      } catch (err) {
        logger.warn(`[库洛]自动任务：私聊 QQ ${qq} 发送结果失败：${err?.message || err}`)
      }
    }
    logger.mark(`[库洛]自动任务完成：战双签到 ${gameSigned} 个账号，社区签到 ${bbsSigned} 个账号，失败 ${failed} 个`)
  }

  tokenErr(r) {
    if (r && r.code === 220) return this.reply('token 已失效，请重新「pgr绑定 <token>」。')
    return this.reply(`获取失败：${r?.msg || '接口无数据（可能 token 与该 UID 不匹配或已过期）'}`)
  }
}

export default pgr
