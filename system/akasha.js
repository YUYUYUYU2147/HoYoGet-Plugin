/**
 * Akasha System 数据访问层
 *
 * 站点 https://akasha.cv 前面挂着 Cloudflare。实测**不需要浏览器**：
 * 只要把 User-Agent 伪装成 GsCore / GenshinUID（社区爬虫的常规标识），
 * 普通 fetch 就能直接拿到 JSON，不带这个 UA 才会被 403「Just a moment...」拦下来。
 * （这个 UA 来自社区已有的 Akasha 集成实现，属于对方服务默认放行的标识。）
 *
 * 接口：
 *   GET /api/v2/leaderboards/categories[?characterId=][&variant=stygian]
 *       · 不传 id：全部角色的配装方案（每项含 characterName / short / count）
 *       · variant=stygian：幽境危战各期榜单目录
 *   GET /api/leaderboards?sort=calculation.result&order=-1&size=20&page=1
 *       &filter=&uids=&p=&fromId=&li=&variant=<short>&calculationId=<cid>02
 *       · 角色配装的全球榜
 *   GET /api/leaderboards/stygian?version=<x_y>&sort=stygianScore&order=-1
 *       &size=1&page=1&filter=
 *       · 幽境危战全球榜（按分数排序，可用 uid= 过滤单个人）
 */

const AKASHA_ORIGIN = 'https://akasha.cv'
const AKASHA_UA = 'GsCore / GenshinUID / 6.2.0'

/** 统一的 akasha 请求；返回解析后的 JSON */
async function akashaRequest(route, { timeout = 15000 } = {}) {
  const url = new URL(route, `${AKASHA_ORIGIN}/api/`)
  const res = await fetch(url, {
    signal: AbortSignal.timeout(timeout),
    headers: {
      'User-Agent': AKASHA_UA,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: 'application/json',
    },
  })
  if (!res.ok) {
    const hint = res.status === 403 ? '（站点验证拦截，请稍后重试）' : ''
    throw new Error(`Akasha HTTP ${res.status}${hint}`)
  }
  const j = await res.json()
  if (!j || (!('data' in j) && !('totalRows' in j))) throw new Error('Akasha 返回格式错误')
  return j
}

/**
 * 配装方案列表。
 * characterId 传空/不传时返回**全部角色**的方案，用它建「角色名 → characterId」映射。
 */
async function listCategories(characterId = null) {
  const qs = characterId ? `?characterId=${characterId}` : ''
  const j = await akashaRequest(`v2/leaderboards/categories${qs}`)
  return Array.isArray(j?.data) ? j.data : []
}

/**
 * 某配装的全球榜。
 *
 * 关键：`calculationId` **不能**用 `characterId + '02'` 拼 —— 那只是角色的默认方案，
 * 同一角色的多套配装会全部撞到同一个 ID 上（拉回来一模一样的数据）。
 * 真正的方案 ID 在 `cat.weapons[].calculationId` 里（每个武器档位一个），
 * 与网站 URL 的 `/leaderboards/<calculationId>/<variant>` 一一对应。
 *
 * variant 取该武器档位的 defaultVariant（如 180er），没有就用 cat.short 的小写。
 */
async function fetchLeaderboard(cat, { size = 20, page = 1 } = {}) {
  const w = (cat.weapons || [])[0] || {}
  const calcId = w.calculationId || `${cat.characterId}02`
  const variant = w.defaultVariant || String(cat.short || '').toLowerCase()
  const qs = [
    'sort=calculation.result',
    'order=-1',
    `size=${size}`,
    `page=${page}`,
    'filter=',
    'uids=',
    'p=',
    'fromId=',
    'li=',
    `variant=${encodeURIComponent(variant)}`,
    `calculationId=${calcId}`,
  ].join('&')
  const j = await akashaRequest(`leaderboards?${qs}`)
  return { list: Array.isArray(j?.data) ? j.data : [] }
}

/** 低层：发一次 leaderboards 查询，返回 data 数组 */
async function leaderboardQuery({ calculationId, variant, order, p, size, page = 1 }) {
  const qs = [
    'sort=calculation.result',
    `order=${order}`,
    `size=${size}`,
    `page=${page}`,
    'filter=',
    'uids=',
    `p=${encodeURIComponent(p)}`,
    'fromId=',
    'li=',
    `variant=${encodeURIComponent(variant)}`,
    `calculationId=${calculationId}`,
  ].join('&')
  const j = await akashaRequest(`leaderboards?${qs}`)
  return Array.isArray(j?.data) ? j.data : []
}

/**
 * 以「自己在该配装下的伤害值」为中心，取排名相邻的玩家片段。
 *
 * akasha 的 leaderboards 支持按伤害值过滤：
 *   p=gt|<值>  order=1   → 取「比你高一点」的紧邻若干位（升序，最关键的是分数几乎相同的几个人）
 *   p=lt|<值>  order=-1  → 取「比你低」的紧邻几十位（降序）
 * 两条合并后按伤害排序去重，就得到跨越你名次的一小段（含你自己）。
 *
 * 注意 order 的方向：gt 升序才从最接近你的开始往上取；lt 降序才从最接近你的开始往下取。
 *
 * @param {object} o
 * @param {string} o.calculationId 该配装的 calculationId（fit.calculationId）
 * @param {string} o.variant       榜单 variant（fit.short 小写，或 calculationId）
 * @param {number} o.result        本人的伤害值（fit.result）
 * @param {number} [o.above=6]     向上取的条数（含本人附近）
 * @param {number} [o.below=50]    向下取的条数
 * @returns {Promise<Array>} 去重后的原始 row 数组（已按伤害降序）
 */
async function fetchLeaderboardNeighbors({ calculationId, variant, result, above = 6, below = 50 }) {
  const r = Number(result)
  if (!calculationId || !Number.isFinite(r) || r <= 0) return []
  const v = variant || calculationId
  /* gt 用 floor(result)：把「与本人同分」的那几位也包含进来（浮点小于本人才会被排除），
     这样本人一定出现在上面那批里，便于标记「我」。 */
  const floor = Math.floor(r)
  const [upRows, downRows] = await Promise.all([
    leaderboardQuery({ calculationId, variant: v, order: 1, p: `gt|${floor}`, size: above }).catch(() => []),
    leaderboardQuery({ calculationId, variant: v, order: -1, p: `lt|${r}`, size: below }).catch(() => []),
  ])
  /* 合并去重（按 uid / _id），再按真实伤害值降序 */
  const seen = new Set()
  const merged = []
  for (const row of [...upRows, ...downRows]) {
    const key = String(row?.uid ?? '') + '|' + String(row?._id ?? '')
    if (seen.has(key)) continue
    seen.add(key)
    merged.push(row)
  }
  merged.sort((a, b) => (Number(b?.calculation?.result) || 0) - (Number(a?.calculation?.result) || 0))
  return merged
}

/** 幽境危战各期榜单目录（按新增时间倒序） */async function listStygianSchedules() {
  const j = await akashaRequest('v2/leaderboards/categories?variant=stygian&sort=addDate&order=-1')
  return Array.isArray(j?.data) ? j.data : []
}

/** 幽境危战某期的全球榜 */
async function fetchStygianLeaderboard(version, { size = 20, page = 1, uid = '' } = {}) {
  const qs = new URLSearchParams({
    version: String(version).replace('.', '_'),
    sort: 'stygianScore',
    order: '-1',
    size: String(size),
    page: String(page),
    // 传了 uid 时加上排除标记成绩的过滤，与网站 UID 搜索一致
    filter: uid ? '[susLevel]1[all]1' : '',
  })
  if (uid) qs.set('uid', String(uid))
  const j = await akashaRequest(`leaderboards/stygian?${qs}`)
  return { list: Array.isArray(j?.data) ? j.data : [] }
}

/**
 * 某个 UID 在一期幽境危战里的成绩与全球名次。
 * 幽境榜的 `index` 字段就是全球排名（与角色榜的 ranking 不同）。
 * 未上榜（没打或没上传）返回 null。
 */
async function fetchStygianRankOfUser(version, uid) {
  const { list } = await fetchStygianLeaderboard(version, { size: 1, uid })
  const row = list.find(v => String(v.uid) === String(uid))
  if (!row) return null
  return {
    rank: Number(row.index) || 0,
    score: Number(row.stygianScore) || 0,
    difficulty: Number(row.stygianIndex) || 0,
    seconds: Number(row.stygianSeconds) || 0,
    flagged: !!row.isCheating || Number(row.susLevel) > 0,
    nickname: row.owner?.nickname || '',
    region: row.owner?.region || '',
  }
}

/**
 * 某个 UID 的全部角色计算结果（含全球排名）。
 *
 * 这是「查我自己排第几」的唯一途径：`/api/leaderboards` 的 uids 参数被服务端忽略、
 * 而且只返回前 50，拿不到个人名次；`getCalculationsForUser` 则直接给出每个角色的
 * `calculations.fit.ranking` 与 `outOf`（如 14 / 232338）。
 */
async function getUserCalculations(uid) {
  const j = await akashaRequest(`getCalculationsForUser/${uid}`)
  return Array.isArray(j?.data) ? j.data : []
}

/**
 * 某 UID 在指定配装下的伤害明细。
 *
 * `getCalculationsForUser` 只给总分（`fit.result`），没有分技能明细；
 * 站点前端的伤害页走的是这个接口：`/api/damageDistribution/<calculationId>/<uid>/<md5>`，
 * 返回该 UID 在该角色上的**全部**配装（每项含 `additional` 分技能明细）。
 * 调用方按 `fit.calculationId` 挑出对应那一项即可。
 */
async function getDamageDistribution(calculationId, uid, md5) {
  const j = await akashaRequest(`damageDistribution/${calculationId}/${uid}/${md5}`)
  return Array.isArray(j?.data) ? j.data : []
}

/**
 * 某个 UID 在 Akasha 上展示的圣遗物（按暴击值降序）。
 *
 * Akasha 不做圣遗物全球排名，只提供每个圣遗物的 `critValue`
 * （暴击值 = 暴击率×2 + 暴击伤害，社区通用的泛用质量指标）。
 * 因此这里只能做「自己的圣遗物排行」，不是全球榜。
 */
async function getArtifactsByUid(uid) {
  const j = await akashaRequest(`artifactsByUid/${uid}`)
  const list = Array.isArray(j?.data) ? j.data : []
  return list.slice().sort((a, b) => (Number(b.critValue) || 0) - (Number(a.critValue) || 0))
}

/** 某个 UID 的账号信息（昵称、等级、服务器、拥有的角色等） */
async function getUserProfile(uid) {
  const j = await akashaRequest(`user/${uid}`)
  return j?.data || null
}

export {
  AKASHA_ORIGIN, AKASHA_UA, akashaRequest,
  listCategories, fetchLeaderboard, fetchLeaderboardNeighbors,
  listStygianSchedules, fetchStygianLeaderboard, fetchStygianRankOfUser,
  getUserCalculations, getUserProfile, getArtifactsByUid,
  getDamageDistribution,
}
