/**
 * 鸣潮（Wuthering Waves）兑换码抓取。
 * 主：4399 鸣潮专区 JSONP 静态文件（data_102.js），无需 token。
 * 备：loping151 自有服务 /top/waves/code（需 WavesToken）。
 * 返回统一结构 [{ order, reward, label, expireTs }]，具体过滤由调用方做。
 */

// 4399 路径参数：<年-1900><月-1><日><时><分>，补零仅日时分
function build4399Path(now = new Date()) {
  const p2 = (n) => String(n).padStart(2, '0')
  return `${now.getFullYear() - 1900}${now.getMonth() + 1}${p2(now.getDate())}${p2(now.getHours())}${p2(now.getMinutes())}`
}

// label「截止至11月8日23点59分」→ 过期时间戳（按 ±183 天就近归属年份）
function parseExpireTs(label, now = Date.now()) {
  const m = String(label || '').match(/(\d{1,2})月(\d{1,2})日(\d{1,2})点/)
  if (!m) return 0
  const mo = Number(m[1]), d = Number(m[2]), h = Number(m[3])
  const H = h >= 24 ? 23 : h
  const M = h >= 24 ? 59 : 0
  void H; void M
  const nowY = new Date(now).getFullYear()
  const cands = [nowY - 1, nowY, nowY + 1].map((y) => {
    const ts = new Date(y, mo - 1, d, h >= 24 ? 23 : h, h >= 24 ? 59 : 0, 0).getTime()
    return ts
  })
  // 选与当前时间差最小（±183 天内）的年份
  let best = 0, bestDiff = Infinity
  for (const ts of cands) {
    const diff = Math.abs(ts - now)
    if (diff < bestDiff) { bestDiff = diff; best = ts }
  }
  return best
}

/** 4399 拉取原始列表（[{order,reward,label,is_fail,expire_time}]） */
export async function fetch4399() {
  const now = new Date()
  const path = build4399Path(now)
  const url = `https://newsimg.5054399.com/comm/mlcxqcommon/static/wap/js/data_102.js?${path}&callback=cb&_${Date.now()}`
  let txt
  try {
    const res = await fetch(url, {
      headers: { Referer: 'https://www.4399.com/', 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return []
    txt = await res.text()
  } catch { return [] }
  const m = txt.match(/var\s+mlList\s*=\s*(\[[\s\S]*?\]);/)
  if (!m) return []
  try {
    const arr = JSON.parse(m[1])
    return Array.isArray(arr) ? arr : []
  } catch { return [] }
}

/** loping151 自有服务（备用），需 WavesToken */
export async function fetchLoping(token) {
  if (!token) return []
  try {
    const res = await fetch('https://wh.loping151.site/top/waves/code', {
      headers: { Authorization: `Bearer ${token}`, 'User-Agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(12000),
    })
    if (!res.ok) return []
    const j = await res.json()
    const data = j?.data ?? j
    const arr = Array.isArray(data) ? data : (Array.isArray(data?.list) ? data.list : [])
    return arr.map((x) => ({
      order: x?.order ?? x?.code ?? '',
      reward: x?.reward ?? '',
      label: x?.label ?? x?.desc ?? '',
      is_fail: String(x?.is_fail ?? '0'),
      expire_time: x?.expire_time ?? 0,
    }))
  } catch { return [] }
}

/**
 * 汇总兑换码：4399 主 + loping151 备，过滤过期/无效后返回。
 * @returns {Promise<Array<{code,reward,label,expireTs}>>}
 */
export async function getCodes({ wavesToken = '', now = Date.now() } = {}) {
  let raw = await fetch4399()
  if (!raw.length) raw = await fetchLoping(wavesToken)
  const out = []
  const seen = new Set()
  for (const x of raw) {
    const code = String(x.order || '').trim()
    if (!code) continue
    if (code.toUpperCase() === 'MINGCHAO') continue // 占位/通用无效码
    if (String(x.is_fail) === '1') continue // 已失效
    const expireExplicit = Number(x.expire_time) || 0
    const expireTs = expireExplicit > 0
      ? (expireExplicit > 1e12 ? expireExplicit : expireExplicit * 1000)
      : parseExpireTs(x.label, now)
    if (expireTs && expireTs < now) continue // 已过期
    if (seen.has(code)) continue
    seen.add(code)
    out.push({ code, reward: String(x.reward || ''), label: String(x.label || ''), expireTs })
  }
  // 未过期的排前面，其次按过期时间升序（越早到期越前）
  out.sort((a, b) => (a.expireTs || Infinity) - (b.expireTs || Infinity))
  return out
}
