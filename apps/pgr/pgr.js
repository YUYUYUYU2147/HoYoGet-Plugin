import { pluginPriority, yaml } from '#HoYoGet'
import * as api from '../../system/pgr_api.js'
import { getBinding, setBinding, delBinding, patchBinding, listBindings } from '../../system/pgr_store.js'

const HELP = [
  '【战双帕弥什】指令（前缀 pgr / 战双 均可）：',
  '  pgr绑定 <token>          绑定账号（token 为库街区 JWT）',
  '  pgr绑定 <uid> <token>    该 token 下有多个角色时指定 UID',
  '  pgr解绑                  删除本账号绑定',
  '  pgr角色                  账号角色列表（等级/服务器/段位）',
  '  pgr体力                  血清 / 委托 / 活跃 / Boss 日程',
  '  pgr资源                  当前黑卡与研发资源 + 近半年汇总',
  '  pgr练度                  角色数 / 总评分 / 剧情 / 涂装等',
  '  pgr角色列表              box 内角色（等级/属性/品质）',
  '  pgr签到                  战双游戏签到 + 库街区社区签到',
  '  pgr签到信息              查询今天两项签到状态',
  '  pgr自动签到 [开/关]      查看或切换本账号每日自动签到',
].join('\n')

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

    if (!rest || /^(帮助|help|用法)$/i.test(rest)) return this.reply(HELP)
    if (/^绑定/.test(rest)) return this.bind(rest.replace(/^绑定\s*/, ''))
    if (/^(解绑|删除绑定|取消绑定)$/.test(rest)) return this.unbind()

    if (!binding?.token) return this.reply(`还没有绑定战双账号。\n请发送「pgr绑定 <token>」绑定（可先看「pgr帮助」）。`)
    if (/^(签到信息|签到状态)$/.test(rest)) return this.signInfo(binding)
    if (/^签到/.test(rest)) return this.sign(binding)
    if (/^自动签到/.test(rest)) return this.autoSign(rest, binding)
    if (rest === '角色' || rest === '账号' || rest === '信息') return this.account(binding)
    if (/^(体力|血清|日常|便笺)$/.test(rest)) return this.daily(binding)
    if (/^(资源|黑卡|流水)$/.test(rest)) return this.resource(binding)
    if (/^(练度|box|BOX)$/.test(rest)) return this.base(binding)
    if (/^(角色列表|box角色|角色盒)$/.test(rest)) return this.roleIndex(binding)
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

  async account(binding) {
    if (!(await this.ensureToken(binding))) return
    const r = await api.accountData(binding.uid, binding.serverId, binding.token)
    if (!r.ok || !r.data) return this.tokenErr(r)
    const d = r.data
    const lines = [
      `【战双账号】${d.roleName || binding.name || ''}`,
      `UID：${d.roleId || binding.uid}　服务器：${d.serverName || binding.serverId}　等级：${d.level ?? '?'}${d.rank ? `　段位：${d.rank}` : ''}`,
    ]
    return this.reply(lines.join('\n'))
  }

  async daily(binding) {
    if (!(await this.ensureToken(binding))) return
    const r = await api.dailyData(binding.uid, binding.serverId, binding.token)
    if (!r.ok || !r.data) return this.tokenErr(r)
    const d = r.data
    const lines = ['【战双体力/日程】']
    const a = d.actionData || {}
    const serumTotal = a.total || 240
    const serumR = remainText(a.refreshTimeStamp)
    lines.push(`血清：${a.cur ?? 0}/${serumTotal}${a.cur >= serumTotal ? '（已满）' : serumR ? `　下次恢复约 ${serumR}` : ''}`)
    const dorm = d.dormData || {}
    lines.push(`委托：${dorm.cur ?? 0}/${dorm.total ?? 0}${dorm.status === 1 ? '（进行中）' : ''}`)
    const act = d.activeData || {}
    lines.push(`活跃：${act.cur ?? 0}/${act.total ?? 100}`)
    for (const boss of d.bossData || []) {
      if (!boss?.name) continue
      const t = remainText(boss.refreshTimeStamp) || remainText(boss.expireTimeStamp)
      const val = boss.value || (boss.total ? `${boss.cur ?? 0}/${boss.total}` : '')
      lines.push(`· ${boss.name}${val ? `：${val}` : ''}${t ? `（剩余 ${t}）` : ''}`)
    }
    if (d.temporaryClose) lines.push('（部分功能维护中）')
    return this.reply(lines.join('\n'))
  }

  async resource(binding) {
    if (!(await this.ensureToken(binding))) return
    const [cur, half] = await Promise.all([
      api.currentMonth(binding.uid, binding.token),
      api.halfYear(binding.uid, binding.token),
    ])
    if (!cur.ok && !half.ok) return this.tokenErr(cur.ok ? half : cur)
    const lines = ['【战双资源】']
    if (cur.ok && cur.data) {
      const c = cur.data
      lines.push(`当前黑卡：${c.currentBlackCard ?? 0}　研发资源：${c.currentDevelopResource ?? 0}　贸易凭据：${c.currentTradeCredit ?? 0}`)
    } else {
      lines.push('当前资源：获取失败（token 对资源接口可能已失效，可重新绑定）')
    }
    if (half.ok && half.data) {
      const h = half.data
      lines.push(`近半年累计黑卡：${h.totalBlackCard ?? 0}　研发资源：${h.totalDevelopResource ?? 0}`)
    }
    return this.reply(lines.join('\n'))
  }

  async base(binding) {
    if (!(await this.ensureToken(binding))) return
    const r = await api.baseData(binding.uid, binding.serverId, binding.token)
    if (!r.ok || !r.data) return this.tokenErr(r)
    const d = r.data
    const lines = [
      '【战双练度】',
      `角色数：${d.characterCount ?? 0}　总评分：${d.roleAllScore ?? 0}`,
      `剧情进度：${d.storyProcess ?? '?'}　涂装进度：${d.fashionProcess ?? '?'}`,
      `成就：${d.achievement ?? 0}　活跃天数：${d.grandTotalLoginNum ?? 0}`,
      `补给箱：${d.sgTreasureBoxCount ?? 0}/${d.sgTreasureBoxTotalCount ?? 0}`,
    ]
    return this.reply(lines.join('\n'))
  }

  async roleIndex(binding) {
    if (!(await this.ensureToken(binding))) return
    const r = await api.roleIndex(binding.uid, binding.serverId, binding.token)
    if (!r.ok || !r.data) return this.tokenErr(r)
    const list = Array.isArray(r.data.characterList) ? r.data.characterList : []
    if (!list.length) return this.reply('没有角色数据。')
    const lines = [`【战双角色列表】共 ${list.length} 名`]
    for (const c of list.slice(0, 60)) {
      const q = c.quality ? `　${'S'.repeat(Math.min(c.quality, 6))}` : ''
      lines.push(`· ${c.bodyName || '?'}　Lv.${c.level ?? '?'}　${c.element || ''}${q}`)
    }
    return this.reply(lines.join('\n'))
  }

  async sign(binding) {
    const result = await this.performSign(this.e.user_id, binding)
    return this.reply([
      `【战双签到】${binding.name || ''}（UID ${binding.uid}）`,
      formatSignLine('战双签到', result.game),
      formatSignLine('社区签到', result.bbs),
    ].join('\n'))
  }

  async signInfo(binding) {
    const kuroUserId = await this.ensureKuroUserId(this.e.user_id, binding)
    const lines = [`【战双签到状态】${binding.name || ''}（UID ${binding.uid}）`]
    const bbs = await api.bbsSignInfo(binding.token)
    if (bbs.ok) {
      lines.push(`社区签到：${bbs.data?.hasSignIn ? '今日已签到' : '今日未签到'}${bbs.data?.continueDays ? `（连签 ${bbs.data.continueDays} 天）` : ''}`)
    } else if (bbs.code === 220) {
      lines.push('社区签到：token 已失效，请重新 pgr绑定')
    } else {
      lines.push(`社区签到：查询失败（${bbs.msg || bbs.code}）`)
    }
    if (!kuroUserId) {
      lines.push('战双签到：无法获取库街区用户信息，请重新 pgr绑定')
      return this.reply(lines.join('\n'))
    }
    const game = await api.gameSignInfo({
      roleId: binding.uid, serverId: binding.serverId, kuroUserId, token: binding.token,
    })
    if (game.ok) {
      lines.push(`战双签到：${game.data?.isSigIn ? '今日已签到' : '今日未签到'}${game.data?.sigInNum ? `（本月 ${game.data.sigInNum} 天）` : ''}`)
      if (game.data?.eventEndTimes) lines.push(`本期活动至：${game.data.eventEndTimes}`)
    } else if (game.code === 220) {
      lines.push('战双签到：token 已失效，请重新 pgr绑定')
    } else {
      lines.push(`战双签到：查询失败（${game.msg || game.code}）`)
    }
    return this.reply(lines.join('\n'))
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
