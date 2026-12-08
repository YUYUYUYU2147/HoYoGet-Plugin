/**
 * 米游社个人「活动日历」（原神 / 星铁）。
 *
 * 和绝区零的 activity_calendar / gacha_calendar 一样，这里读取的是战绩页那份
 * 个人日历，而不是公告列表：
 *   原神  POST game_record/app/genshin/api/act_calendar
 *         → act_list / fixed_act_list / avatar_card_pool_list / weapon_card_pool_list / mixed_card_pool_list
 *   星铁  GET  game_record/app/hkrpg/api/get_act_calender（官方拼错的 calender）
 *         → act_list / challenge_list / avatar_card_pool_list / equip_card_pool_list
 *
 * 需要本人 CK。CK、设备指纹与 DS 全部走插件已有通道：
 *   - CK 从 data/Stoken/<QQ>.yaml 取，优先目标 UID 自己的账号，其次当前 QQ 的其它账号，
 *     最后是同游戏任意账号（公开战绩，任意有效 CK 都能读）。
 *   - 原神用 mhy.getHeaders 默认 DS；星铁用 getDs2(query)（实测默认 DS 会 -10001）。
 *   - 请求走 mhyFetch，被米游社风控拦了会自动切代理。
 */
import { getAccount, listAccounts } from './ck_store.js'

const GS_URL = 'https://api-takumi-record.mihoyo.com/game_record/app/genshin/api/act_calendar'
const SR_URL = 'https://api-takumi-record.mihoyo.com/game_record/app/hkrpg/api/get_act_calender'
const GAME_NAMES = { gs: '原神', sr: '崩坏：星穹铁道' }
const TIMEOUT = 15000
/* 这些 retcode 说明是 CK / 设备 / 验证码侧的问题，换下一个候选 CK 再试 */
const RETRY_CODES = new Set([-100, -101, -10001, 10001, 10101, 10041, 1034, 10035])
const MAX_POOL_LEAD_DAYS = 45
const MAX_ACT_LEAD_DAYS = 45

let HOYO = null
async function hoyo() {
  if (!HOYO) {
    const mod = await import('#HoYoGet')
    HOYO = { mhy: mod.mhy, mhyFetch: mod.mhyFetch }
  }
  return HOYO
}

const toNum = value => {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

/** {year,month,day,...} → Date（本地时区，米游社给的就是东八区墙上时间） */
function dateFromParts(node) {
  if (!node || typeof node !== 'object') return null
  const year = toNum(node.year)
  if (!year) return null
  const date = new Date(
    year,
    toNum(node.month) - 1,
    toNum(node.day) || 1,
    toNum(node.hour),
    toNum(node.minute),
    toNum(node.second),
  )
  return Number.isNaN(date.getTime()) ? null : date
}

/** 秒 / 毫秒时间戳 → Date */
function dateFromTs(ts) {
  const n = toNum(ts)
  if (!n) return null
  const date = new Date(n > 1e12 ? n : n * 1000)
  return Number.isNaN(date.getTime()) ? null : date
}

/** "2026-11-30 04:00:00" → Date */
function dateFromText(text) {
  const raw = String(text || '').trim()
  if (!/^\d{4}[-/]\d{1,2}[-/]\d{1,2}/.test(raw)) return null
  const date = new Date(raw.replace(/\//g, '-'))
  return Number.isNaN(date.getTime()) ? null : date
}

/** 原神用 start_time/start_timestamp，星铁用 time_info，两种都兼容 */
function timeOf(item = {}) {
  const info = item.time_info || {}
  const start = dateFromParts(item.start_time)
    || dateFromTs(item.start_timestamp)
    || dateFromText(info.start_time)
    || dateFromTs(info.start_ts)
  const end = dateFromParts(item.end_time)
    || dateFromTs(item.end_timestamp)
    || dateFromText(info.end_time)
    || dateFromTs(info.end_ts)
  return { start, end }
}

function statusOf(start, end, now) {
  if (!end || end.getTime() <= now) return 'ended'
  if (start && start.getTime() > now) return 'upcoming'
  return 'active'
}

function rewardsOf(list, limit = 3) {
  return (Array.isArray(list) ? list : [])
    .filter(item => item && (item.name || item.item_name))
    .map(item => ({
      name: String(item.name || item.item_name),
      num: toNum(item.num),
      icon: String(item.icon || item.item_url || item.icon_url || ''),
      rarity: toNum(item.rarity),
    }))
    .sort((a, b) => (b.rarity - a.rarity) || (b.num - a.num))
    .slice(0, limit)
}

function progressOf(item = {}) {
  const total = toNum(item.total_progress)
  if (total > 0) return { current: toNum(item.current_progress), total }
  const tower = item.tower_detail || {}
  const totalStar = toNum(tower.total_star_num)
  if (totalStar > 0) return { current: toNum(tower.star_num), total: totalStar }
  return null
}

function activityTypeLabel(item, game) {
  if (game === 'gs') {
    const type = String(item.type || '')
    if (type === 'ActTypeRoleCombat') return '幻想真境剧诗'
    if (type === 'ActTypeHardChallenge') return '幽境危战'
    if (type === 'ActTypeDouble') return '双倍活动'
    return ''
  }
  const actType = String(item.act_type || '')
  if (actType === 'ActivityTypeDouble') return '双倍活动'
  if (actType === 'ActivityTypeOther') return '活动'
  const challenge = String(item.challenge_type || '')
  if (challenge === 'ChallengeTypeStory') return '虚构叙事'
  if (challenge === 'ChallengeTypeBoss') return '末日幻影'
  if (challenge === 'ChallengeTypeMemory' || challenge === 'ChallengeTypeChasm') return '混沌回忆'
  if (challenge === 'ChallengeTypePeak') return '异相仲裁'
  if (challenge) return '挑战'
  return ''
}

function gsPoolTypeLabel(pool) {
  const name = String(pool.pool_name || '')
  if (name.includes('武器')) return '武器祈愿'
  if (name.includes('集录') || name.includes('溯光')) return '集录祈愿'
  if (name.includes('角色')) return '角色祈愿'
  return name || '祈愿'
}

function srPoolTypeLabel(pool) {
  if (pool.type === 'CardPoolRole') return '角色跃迁'
  if (pool.type === 'CardPoolEquipment') return '光锥跃迁'
  return '跃迁'
}

function finishList(list) {
  return [...list].sort((a, b) => {
    const rank = (a.status === 'active' ? 0 : 1) - (b.status === 'active' ? 0 : 1)
    if (rank) return rank
    if (a.status === 'active') return (a.end?.getTime() || 0) - (b.end?.getTime() || 0)
    return (a.start?.getTime() || 0) - (b.start?.getTime() || 0)
  })
}

function firstVersion(pools) {
  return pools.find(pool => pool.version)?.version || ''
}

/** 原神 act_calendar → 统一结构；导出以便单测 */
export function normalizeGsCalendar(data = {}, now = Date.now()) {
  const pools = []
  const seenPools = new Set()
  for (const list of [data.avatar_card_pool_list, data.weapon_card_pool_list, data.mixed_card_pool_list]) {
    for (const pool of Array.isArray(list) ? list : []) {
      if (!pool) continue
      const key = pool.pool_id != null
        ? String(pool.pool_id)
        : `${pool.pool_name || ''}-${pool.version_name || ''}-${pool.start_timestamp || ''}`
      if (seenPools.has(key)) continue
      seenPools.add(key)
      const { start, end } = timeOf(pool)
      const status = statusOf(start, end, now)
      if (status === 'ended') continue
      if (start && start.getTime() > now + MAX_POOL_LEAD_DAYS * 86400000) continue
      const members = []
      for (const avatar of pool.avatars || []) {
        members.push({ name: avatar.name, icon: avatar.icon, rarity: toNum(avatar.rarity), kind: '角色' })
      }
      for (const weapon of pool.weapon || []) {
        members.push({ name: weapon.name, icon: weapon.icon, rarity: toNum(weapon.rarity), kind: '武器' })
      }
      if (!members.length) continue
      pools.push({
        id: key,
        title: String(pool.pool_name || '祈愿'),
        typeLabel: gsPoolTypeLabel(pool),
        version: String(pool.version_name || ''),
        status,
        start,
        end,
        members: members.slice(0, 8),
      })
    }
  }

  const activities = []
  const seenActs = new Set()
  for (const item of [...(data.act_list || []), ...(data.fixed_act_list || [])]) {
    const title = String(item?.name || '').trim()
    if (!title || seenActs.has(title)) continue
    const { start, end } = timeOf(item)
    const status = statusOf(start, end, now)
    if (status === 'ended') continue
    if (start && start.getTime() > now + MAX_ACT_LEAD_DAYS * 86400000) continue
    seenActs.add(title)
    activities.push({
      id: String(item.id ?? title),
      title,
      status,
      start,
      end,
      typeLabel: activityTypeLabel(item, 'gs'),
      progress: progressOf(item),
      rewards: rewardsOf(item.reward_list),
    })
  }

  return {
    game: 'gs',
    pools: finishList(pools),
    activities: finishList(activities),
    version: firstVersion(pools),
  }
}

/** 星铁 get_act_calender → 统一结构；导出以便单测 */
export function normalizeSrCalendar(data = {}, now = Date.now()) {
  const pools = []
  const seenPools = new Set()
  for (const list of [data.avatar_card_pool_list, data.equip_card_pool_list]) {
    for (const pool of Array.isArray(list) ? list : []) {
      if (!pool) continue
      const key = String(pool.id || `${pool.type || ''}-${pool.name || ''}-${pool.version || ''}`)
      if (seenPools.has(key)) continue
      seenPools.add(key)
      const { start, end } = timeOf(pool)
      const status = statusOf(start, end, now)
      if (status === 'ended') continue
      if (start && start.getTime() > now + MAX_POOL_LEAD_DAYS * 86400000) continue
      const members = []
      for (const avatar of pool.avatar_list || []) {
        members.push({
          name: avatar.item_name || avatar.name,
          icon: avatar.icon_url || avatar.item_avatar_icon_path,
          rarity: toNum(avatar.rarity),
          kind: '角色',
        })
      }
      for (const equip of pool.equip_list || []) {
        members.push({
          name: equip.item_name || equip.name,
          icon: equip.item_url || equip.icon_url,
          rarity: toNum(equip.rarity),
          kind: '光锥',
        })
      }
      if (!members.length) continue
      pools.push({
        id: key,
        title: String(pool.name || '跃迁'),
        typeLabel: srPoolTypeLabel(pool),
        version: String(pool.version || ''),
        status,
        start,
        end,
        members: members.slice(0, 8),
      })
    }
  }

  const activities = []
  const seenActs = new Set()
  for (const item of [...(data.act_list || []), ...(data.challenge_list || [])]) {
    const title = String(item?.name || item?.name_mi18n || '').trim()
    if (!title || seenActs.has(title)) continue
    const { start, end } = timeOf(item)
    const status = statusOf(start, end, now)
    if (status === 'ended') continue
    if (start && start.getTime() > now + MAX_ACT_LEAD_DAYS * 86400000) continue
    seenActs.add(title)
    activities.push({
      id: String(item.id ?? item.group_id ?? title),
      title,
      status,
      start,
      end,
      typeLabel: activityTypeLabel(item, 'sr'),
      progress: progressOf(item),
      rewards: rewardsOf(item.reward_list),
    })
  }

  return {
    game: 'sr',
    pools: finishList(pools),
    activities: finishList(activities),
    version: String(data.cur_game_version || firstVersion(pools)),
  }
}

/** 从绑定条目拼出 Cookie（与 apps/gs/gs_role.js 的 cookieOf 保持一致） */
function cookieOf(acc) {
  if (!acc) return ''
  const extra = String(acc.ck_stoken || '')
  if (/ltoken(?:_v2)?=/.test(extra) && /cookie_token(?:_v2)?=/.test(extra)) return extra
  const parts = []
  const isV2 = Boolean(acc.ltoken_v2 || acc.cookie_token_v2)
  if (acc.stuid) parts.push(`${isV2 ? 'ltuid_v2' : 'ltuid'}=${acc.stuid}`)
  if (acc.ltoken_v2) parts.push(`ltoken_v2=${acc.ltoken_v2}`)
  else if (acc.ltoken) parts.push(`ltoken=${acc.ltoken}`)
  if (acc.cookie_token_v2) parts.push(`cookie_token_v2=${acc.cookie_token_v2}`)
  else if (acc.cookie_token) parts.push(`cookie_token=${acc.cookie_token}`)
  if (extra) parts.push(extra)
  return parts.join('; ')
}

/** 解析目标 UID：指令里显式给的优先，其次当前 QQ 在该游戏下的第一个绑定 */
export function resolveActivityTarget(e, game, uidHint = '') {
  const qq = String(e?.user_id || e?.sender?.user_id || '')
  const own = listAccounts({ qq, game })
  const hint = String(uidHint || '').trim()
  const uid = hint || own[0]?.uid || ''
  const name = GAME_NAMES[game] || game
  if (!uid) {
    return {
      error: `没有找到${name} UID：请先绑定账号，或发送「${game === 'sr' ? '*星铁' : '#原神'}活动日历 <UID>」查询公开战绩。`,
    }
  }
  return { uid, qq, own: own.find(row => row.uid === uid) || null }
}

/** 候选 CK：目标 UID 自己的 → 当前 QQ 的 → 同游戏其它账号 */
function collectCandidates(game, targetUid, qq) {
  const rows = listAccounts({ game })
  const rank = row => (row.uid === targetUid ? 0 : row.qq === qq ? 1 : 2)
  const seen = new Set()
  const out = []
  for (const row of rows.sort((a, b) => rank(a) - rank(b))) {
    const acc = getAccount(row.qq, row.uid)
    const ck = cookieOf(acc)
    if (!ck || seen.has(ck)) continue
    seen.add(ck)
    out.push({ qq: row.qq, uid: row.uid, ck })
  }
  return out
}

async function parseJson(resp) {
  const text = await resp.text()
  try {
    return JSON.parse(text)
  } catch {
    return { retcode: -500, message: `接口返回非 JSON（HTTP ${resp.status}）` }
  }
}

async function requestOnce(deps, game, uid, server, cand) {
  const { mhy, mhyFetch } = deps
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT)
  try {
    if (game === 'gs') {
      const body = JSON.stringify({ role_id: String(uid), server })
      const headers = mhy.getHeaders({ user_id: cand.qq }, cand.ck)
      const resp = await mhyFetch(GS_URL, { method: 'POST', headers, body, signal: controller.signal })
      return await parseJson(resp)
    }
    const query = `role_id=${encodeURIComponent(uid)}&server=${encodeURIComponent(server)}`
    const headers = mhy.getHeaders({ user_id: cand.qq }, cand.ck)
    headers.DS = mhy.getDs2(query, '')
    const resp = await mhyFetch(`${SR_URL}?${query}`, { method: 'GET', headers, signal: controller.signal })
    return await parseJson(resp)
  } finally {
    clearTimeout(timer)
  }
}

function friendlyError(res, game) {
  const name = GAME_NAMES[game] || game
  const code = Number(res?.retcode)
  if (code === 10001) return `${name}活动日历获取失败：CK 已失效，请发送「#扫码登录」重新绑定。`
  if (code === -10001) return `${name}活动日历获取失败：米游社拒绝了请求（-10001），请稍后再试。`
  if (code === 1034 || code === 10035) return `${name}活动日历获取失败：米游社要求验证码，请稍后重试或先绑定常用设备。`
  if (code === 10041) return `${name}活动日历获取失败：设备指纹未通过（10041），请先发送「#设备绑定」绑定常用设备。`
  if (code === -501002) return `${name}活动日历获取失败：该账号未公开战绩，请到米游社开启「游戏数据公开」。`
  if (code === -1) return `${name}活动日历获取失败：${res?.message || '网络请求失败'}`
  return `${name}活动日历获取失败：${res?.message || '米游社接口没有返回数据'}（${res?.retcode ?? '?'}）`
}

/**
 * 拉取并解析个人活动日历。
 * @returns {Promise<{error?: string, game?: string, uid?: string, server?: string, serverName?: string,
 *   pools?: Array, activities?: Array, version?: string}>}
 */
export async function fetchActivityCalendar(e, game, uidHint = '') {
  if (!GAME_NAMES[game]) return { error: '活动日历目前只支持原神和星铁。' }
  const target = resolveActivityTarget(e, game, uidHint)
  if (target.error) return target
  const candidates = collectCandidates(game, target.uid, target.qq)
  if (!candidates.length) {
    return { error: `没有可用的米游社 CK，请先发送「#扫码登录」绑定${GAME_NAMES[game]}账号。` }
  }
  const deps = await hoyo()
  const server = deps.mhy.getServer(target.uid, game) || (game === 'gs' ? 'cn_gf01' : 'prod_gf_cn')
  let last = null
  for (const cand of candidates) {
    let res
    try {
      res = await requestOnce(deps, game, target.uid, server, cand)
    } catch (err) {
      last = {
        retcode: -1,
        message: err?.name === 'AbortError' ? '请求超时' : `请求失败：${err?.message || err}`,
      }
      continue
    }
    if (Number(res?.retcode) === 0) {
      const normalized = game === 'gs' ? normalizeGsCalendar(res.data) : normalizeSrCalendar(res.data)
      return {
        ...normalized,
        uid: String(target.uid),
        server,
        serverName: deps.mhy.getServerName(server),
      }
    }
    last = res
    if (!RETRY_CODES.has(Number(res?.retcode))) break
  }
  return { error: friendlyError(last, game) }
}

/* ---------------- 模板数据 ---------------- */

function pad(n) {
  return String(n).padStart(2, '0')
}

function fmtDate(date, now) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return '—'
  const text = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return date.getFullYear() === now.getFullYear()
    ? `${date.getMonth() + 1}/${date.getDate()} ${text}`
    : `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()} ${text}`
}

function remainText(now, end) {
  const diff = Math.max(0, end.getTime() - now.getTime())
  const days = Math.floor(diff / 86400000)
  const hours = Math.floor((diff % 86400000) / 3600000)
  const minutes = Math.floor((diff % 3600000) / 60000)
  if (days > 0) return `${days}天${hours}小时`
  if (hours > 0) return `${hours}小时${minutes}分`
  return `${minutes}分钟`
}

/** 把 normalize 结果整理成模板字段；导出以便预览与测试 */
export function buildActivityCalendarView(result = {}, now = new Date()) {
  const statusText = status => (status === 'upcoming' ? '即将开始' : '进行中')
  const countdownOf = item => {
    const upcoming = item.status === 'upcoming'
    const target = upcoming ? item.start : item.end
    if (!target) return ''
    return `${remainText(now, target)}${upcoming ? '后开启' : '后结束'}`
  }
  const periodOf = item => `${fmtDate(item.start, now)} — ${fmtDate(item.end, now)}`

  const pools = (result.pools || []).slice(0, 10).map(pool => ({
    ...pool,
    statusText: statusText(pool.status),
    period: periodOf(pool),
    countdownText: countdownOf(pool),
    members: (pool.members || []).map(member => ({
      ...member,
      grade: member.rarity >= 5 ? 's' : 'a',
      rankText: member.rarity >= 5 ? '5★' : '4★',
    })),
  }))
  const activities = (result.activities || []).slice(0, 30).map(item => ({
    ...item,
    statusText: statusText(item.status),
    period: periodOf(item),
    countdownText: countdownOf(item),
    progressText: item.progress ? `${item.progress.current}/${item.progress.total}` : '',
    rewards: (item.rewards || []).map(reward => ({ ...reward, num: reward.num > 0 ? reward.num : '' })),
  }))
  const all = [...pools, ...activities]
  return {
    game: result.game || 'gs',
    gameCn: GAME_NAMES[result.game] || '原神',
    uid: result.uid || '',
    serverName: result.serverName || '',
    version: result.version || '',
    nowText: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}`,
    pools,
    activities,
    poolCount: pools.length,
    activityCount: activities.length,
    active: all.filter(item => item.status === 'active').length,
    upcoming: all.filter(item => item.status === 'upcoming').length,
  }
}
