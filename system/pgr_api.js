/**
 * 战双帕弥什（PGR）kurobbs 社区接口封装。
 *
 * gameId = 2。所有接口基地址 https://api.kurobbs.com，均为 POST form 表单。
 * 参考 docs/PGRUID接口清单.md 与 PGRUID 项目：
 *   · 角色数据系列 /haru/roleBox/*  需要 serverId + roleId + token
 *   · 资源系列   /haru/resource/*   只需 roleId + token（token 有效性要求严格）
 *   · 角色列表   /gamer/role/list   用 token 拉账号下角色，可据此探测 serverId
 *
 * 说明：token 是社区 JWT，每个 UID 必须用其所属账号的 token 查询，跨账号会返回空数据。
 */
const BASE = 'https://api.kurobbs.com'
const GAME_ID = 2
const CONTENT_TYPE = 'application/x-www-form-urlencoded'
const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) KuroGameBox/4.0.0'
// 签到接口是 App/游戏盒子端的，UA 与查询接口不同；缺失这些头会返回 102「服务器外部错误」
const SIGN_UA = 'Mozilla/5.0 (Linux; Android 14; 23127PN0CC Build/UKQ1.230804.001; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/127.0.6533.15 Mobile Safari/537.36 Kuro/2.2.0 KuroGameBox/2.2.0'

const URLS = {
  roleList: `${BASE}/gamer/role/list`,
  refreshData: `${BASE}/haru/roleBox/refreshData`,
  accountData: `${BASE}/haru/roleBox/accountData`,
  baseData: `${BASE}/haru/roleBox/baseData`,
  dailyData: `${BASE}/haru/roleBox/dailyData`,
  roleIndex: `${BASE}/haru/roleBox/roleIndex`,
  roleDetail: `${BASE}/haru/roleBox/roleDetail`,
  currentMonth: `${BASE}/haru/resource/currentMonth`,
  halfYear: `${BASE}/haru/resource/halfOfYear`,
  mine: `${BASE}/user/mineV2`,
  bbsSignIn: `${BASE}/user/signIn`,
  bbsSignInfo: `${BASE}/user/signIn/info`,
  gameSignIn: `${BASE}/encourage/signIn/v2`,
  gameSignInfo: `${BASE}/encourage/signIn/initSignInV2`,
}

function baseHeaders(token) {
  const h = {
    'Content-Type': CONTENT_TYPE,
    source: 'ios',
    'User-Agent': UA,
    // devCode 实测只要非空即可；用「IP, UA」形态模拟真机抓包
    devCode: `127.0.0.1, ${UA}`,
  }
  if (token) h.token = token
  return h
}

/** 社区签到 / 用户信息接口的头（source 必须是 android） */
function bbsHeaders(token) {
  return {
    'Content-Type': CONTENT_TYPE,
    source: 'android',
    'User-Agent': SIGN_UA,
    devCode: `127.0.0.1, ${SIGN_UA}`,
    ...(token ? { token } : {}),
  }
}

/** 游戏签到接口的头：缺 pragma/origin/x-requested-with 等会返回 102 */
function gameHeaders(token) {
  return {
    pragma: 'no-cache',
    'cache-control': 'no-cache',
    accept: 'application/json, text/plain, */*',
    source: 'android',
    'User-Agent': SIGN_UA,
    'Content-Type': CONTENT_TYPE,
    origin: 'https://web-static.kurobbs.com',
    'x-requested-with': 'com.kurogame.kjq',
    'sec-fetch-site': 'same-site',
    'sec-fetch-mode': 'cors',
    'sec-fetch-dest': 'empty',
    'accept-language': 'zh-CN,zh;q=0.9,en-US;q=0.8,en;q=0.7',
    devCode: `127.0.0.1, ${SIGN_UA}`,
    ...(token ? { token } : {}),
  }
}

/**
 * 基础 POST 请求。
 * @returns {Promise<{ok:boolean, code:number, msg:string, data:any}>}
 *   kurobbs 正常返回 { code:200, success:true, data:... }；未登录/无 token 时 code 220。
 */
async function post(url, data, token, { timeout = 15000, headers } = {}) {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(data || {})) {
    if (v === undefined || v === null) continue
    body.append(k, String(v))
  }
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: headers || baseHeaders(token),
      body,
      signal: AbortSignal.timeout(timeout),
    })
  } catch (err) {
    return { ok: false, code: -1, msg: `网络请求失败：${err?.message || err}`, data: null }
  }
  let json
  try {
    json = await res.json()
  } catch {
    return { ok: false, code: res.status, msg: `接口返回非 JSON（HTTP ${res.status}）`, data: null }
  }
  const code = Number(json?.code)
  const ok = (code === 200 || json?.success === true) && json?.data !== undefined
  return {
    ok,
    code: Number.isFinite(code) ? code : res.status,
    msg: String(json?.msg || json?.message || ''),
    data: json?.data ?? null,
    raw: json,
  }
}

/** 账号下角色列表（用于绑定/探测 serverId） */
export async function roleList(token) {
  return post(URLS.roleList, { gameId: GAME_ID }, token)
}

/** 从角色列表里找某 roleId 的 serverId，找不到默认 1000 */
export async function detectServerId(roleId, token) {
  const r = await roleList(token)
  if (r.ok && Array.isArray(r.data)) {
    const hit = r.data.find((x) => String(x?.roleId) === String(roleId))
    if (hit?.serverId) return String(hit.serverId)
  }
  return '1000'
}

/** 刷新角色数据（可选，绑定后调一次让服务端快照最新） */
export async function refreshData(roleId, serverId, token) {
  return post(URLS.refreshData, { roleId, serverId }, token)
}

function gameReq(url, roleId, serverId, token) {
  return post(url, { roleId, serverId }, token)
}
function resourceReq(url, roleId, token) {
  return post(url, { roleId }, token)
}

export const accountData = (roleId, serverId, token) => gameReq(URLS.accountData, roleId, serverId, token)
export const baseData = (roleId, serverId, token) => gameReq(URLS.baseData, roleId, serverId, token)
export const dailyData = (roleId, serverId, token) => post(URLS.dailyData, { roleId, serverId, type: 2 }, token)
export const roleIndex = (roleId, serverId, token) => gameReq(URLS.roleIndex, roleId, serverId, token)
export const roleDetail = (roleId, serverId, characterId, token) =>
  post(URLS.roleDetail, { roleId, serverId, characterId }, token)
export const currentMonth = (roleId, token) => resourceReq(URLS.currentMonth, roleId, token)
export const halfYear = (roleId, token) => resourceReq(URLS.halfYear, roleId, token)

/** 库街区用户信息（含 userId，游戏签到必须带上） */
export async function mine(token) {
  return post(URLS.mine, { type: 1 }, token, { headers: bbsHeaders(token) })
}

/** 北京时间月份，两位字符串（游戏签到要的 reqMonth） */
export function beijingMonth(now = new Date()) {
  return String(new Date(now.getTime() + 8 * 3600 * 1000).getUTCMonth() + 1).padStart(2, '0')
}

/** 战双游戏签到（库街区「游戏签到」V2） */
export async function signGame({ roleId, serverId, kuroUserId, token } = {}) {
  return post(URLS.gameSignIn, {
    gameId: GAME_ID,
    serverId: serverId || '1000',
    roleId: roleId || '',
    userId: kuroUserId || '',
    reqMonth: beijingMonth(),
  }, token, { headers: gameHeaders(token) })
}

/** 战双游戏签到状态 */
export async function gameSignInfo({ roleId, serverId, kuroUserId, token } = {}) {
  return post(URLS.gameSignInfo, {
    gameId: GAME_ID,
    serverId: serverId || '1000',
    roleId: roleId || '',
    userId: kuroUserId || '',
  }, token, { headers: gameHeaders(token) })
}

/** 库街区社区签到 */
export async function signBbs(token) {
  return post(URLS.bbsSignIn, { gameId: GAME_ID }, token, { headers: bbsHeaders(token) })
}

/** 库街区社区签到状态（hasSignIn / continueDays） */
export async function bbsSignInfo(token) {
  return post(URLS.bbsSignInfo, { gameId: GAME_ID }, token, { headers: bbsHeaders(token) })
}

/** 把游戏签到响应归一成 { status: success|already|expired|fail, goods, msg } */
export function normalizeGameSign(r) {
  if (!r) return { status: 'fail', msg: '接口无响应' }
  if (r.code === 200) {
    const list = Array.isArray(r.data?.todayList) ? r.data.todayList
      : Array.isArray(r.data?.goodsList) ? r.data.goodsList
        : Array.isArray(r.data) ? r.data : []
    return {
      status: 'success',
      goods: list.map(g => ({
        name: String(g?.goodsName || g?.name || '奖励'),
        num: Number(g?.goodsNum ?? g?.num) || 0,
      })),
    }
  }
  if (r.code === 1511) return { status: 'already' }
  if (r.code === 220) return { status: 'expired' }
  if (r.code === 1505) return { status: 'fail', msg: '签到活动已过期（请检查月份/服务器）' }
  return { status: 'fail', msg: String(r.msg || `接口返回 ${r.code ?? '未知错误'}`) }
}

/** 把社区签到响应归一成 { status: success|already|expired|fail, gains, continueDays, msg } */
export function normalizeBbsSign(r) {
  if (!r) return { status: 'fail', msg: '接口无响应' }
  if (r.code === 200 || r.success === true || r.status === true) {
    const gains = Array.isArray(r.data?.gainVoList) ? r.data.gainVoList : []
    return {
      status: 'success',
      gains: gains.map(g => Number(g?.gainValue) || 0),
      continueDays: Number(r.data?.continueDays) || 0,
    }
  }
  if (r.code === 1511) return { status: 'already' }
  if (r.code === 220) return { status: 'expired' }
  return { status: 'fail', msg: String(r.msg || `接口返回 ${r.code ?? '未知错误'}`) }
}

/** 判定 token 是否有效：能拉到角色列表即视为有效 */
export async function verifyToken(token) {
  const r = await roleList(token)
  if (!r.ok) return { ok: false, msg: r.msg || 'token 无效或已过期' }
  if (!Array.isArray(r.data) || !r.data.length) return { ok: false, msg: '该 token 下没有战双角色' }
  return { ok: true, roles: r.data }
}

/* ===== 社区攻略（库街区帖子搜索 + 帖子详情） ===== */

/** 社区帖子搜索/详情接口的头：需要 source=android + devcode + version + origin，缺则 102 */
function communityHeaders(token) {
  return {
    'Content-Type': CONTENT_TYPE,
    source: 'android',
    'User-Agent': UA,
    devcode: `127.0.0.1, ${UA}`,
    version: '2.2.0',
    origin: 'https://web-static.kurobbs.com',
    referer: 'https://web-static.kurobbs.com/',
    'x-requested-with': 'com.kurogame.kjq',
    ...(token ? { token } : {}),
  }
}

/** 社区帖子搜索：POST /forum/search/v2/post，gameId=2。匿名（无 token）即可搜 */
export async function searchPosts({ keyword = '', pageIndex = 1, pageSize = 20, userId = '' } = {}, token = '') {
  const data = { gameId: GAME_ID, keyword, pageIndex, pageSize }
  if (userId) data.userId = userId
  const r = await post(`${BASE}/forum/search/v2/post`, data, token, { headers: communityHeaders(token) })
  if (!r.ok) return r
  const raw = r.data?.postList || r.data?.list || r.data?.records || []
  const items = (Array.isArray(raw) ? raw : []).map((p) => ({
    postId: String(p?.postId || ''),
    title: String(p?.postTitle || p?.subject || '').replace(/<\/?em>/g, ''),
    userId: String(p?.userId || ''),
    nickname: String(p?.userName || ''),
    created: Math.floor(Number(p?.createTimestamp || p?.createShowTimestamp || 0) / 1000) || 0,
    images: (Array.isArray(p?.imgContent) ? p.imgContent : []).map(i => (typeof i === 'string' ? i : i?.url)).filter(Boolean),
  })).filter((x) => x.postId)
  return { ok: true, code: 200, msg: '', data: items, hasNext: !!r.data?.hasNext }
}

/** 从帖子富文本 postContent 树里提取正文图片 URL（排除 banner） */
function extractContentImages(node, out = []) {
  if (Array.isArray(node)) { node.forEach(n => extractContentImages(n, out)); return out }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if ((k === 'img' || k === 'url' || k === 'image') && typeof v === 'string'
        && /^https?:/.test(v) && /\/forum\//.test(v)) out.push(v)
      else extractContentImages(v, out)
    }
  }
  return out
}

/** 从帖子富文本 postContent 树里提取纯文本 */
function extractContentText(node, out = []) {
  if (Array.isArray(node)) { node.forEach(n => extractContentText(n, out)); return out }
  if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (k === 'content' && typeof v === 'string') out.push(v)
      else if (k !== 'children') extractContentText(v, out)
    }
  }
  return out
}

/** 帖子详情：POST /forum/getPostDetail，取 postDetail 正文图集 */
export async function postDetail(postId, token = '') {
  const data = { postId, isOnlyPublisher: 1, showOrderType: 2 }
  const r = await post(`${BASE}/forum/getPostDetail`, data, token, { headers: communityHeaders(token) })
  if (!r.ok) return r
  const d = r.data || {}
  const inner = d.postDetail || d.post || d
  const fromContent = extractContentImages(inner?.postContent || d?.postContent || [])
  const imgs = [...new Set(fromContent)]
  return {
    ok: true, code: 200, msg: '',
    data: {
      postId: String(inner?.id || inner?.postId || postId),
      title: String(inner?.postTitle || inner?.subject || '').replace(/<\/?em>/g, ''),
      nickname: String(inner?.userName || inner?.user?.userName || inner?.user?.nickName || ''),
      created: Math.floor(Number(inner?.createTimestamp || inner?.createdAt || 0) / 1000) || 0,
      images: imgs,
      text: extractContentText(inner?.postContent || d?.postContent || []).join('').slice(0, 4000),
    },
  }
}

/** 库街区公告/活动列表：POST /forum/companyEvent/findEventList，gameId=2。匿名可拉 */
export async function announceList({ eventType = 1, pageSize = 20, gameId = GAME_ID } = {}, token = '') {
  const data = { gameId, pageSize, eventType }
  const r = await post(`${BASE}/forum/companyEvent/findEventList`, data, token, { headers: communityHeaders(token) })
  if (!r.ok) return r
  const raw = r.data?.list || r.data?.postList || []
  const items = (Array.isArray(raw) ? raw : []).map((x) => ({
    id: String(x?.id || ''),
    postId: String(x?.postId || ''),
    title: String(x?.postTitle || x?.title || '').replace(/<\/?em>/g, ''),
    cover: String(x?.coverUrl || x?.cover || ''),
    type: Number(x?.eventType ?? eventType),
    time: Math.floor(Number(x?.publishTime || x?.firstPublishTime || x?.shelveTime || 0) / 1000) || 0,
  })).filter((x) => x.postId)
  return { ok: true, code: 200, msg: '', data: items }
}

export { URLS, GAME_ID }


