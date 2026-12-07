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

/**
 * 基础 POST 请求。
 * @returns {Promise<{ok:boolean, code:number, msg:string, data:any}>}
 *   kurobbs 正常返回 { code:200, success:true, data:... }；未登录/无 token 时 code 220。
 */
async function post(url, data, token, { timeout = 15000 } = {}) {
  const body = new URLSearchParams()
  for (const [k, v] of Object.entries(data || {})) {
    if (v === undefined || v === null) continue
    body.append(k, String(v))
  }
  let res
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: baseHeaders(token),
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

/** 判定 token 是否有效：能拉到角色列表即视为有效 */
export async function verifyToken(token) {
  const r = await roleList(token)
  if (!r.ok) return { ok: false, msg: r.msg || 'token 无效或已过期' }
  if (!Array.isArray(r.data) || !r.data.length) return { ok: false, msg: '该 token 下没有战双角色' }
  return { ok: true, roles: r.data }
}

export { URLS, GAME_ID }
