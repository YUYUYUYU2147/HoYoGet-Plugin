/**
 * 崩坏3 游戏内公告接口（ann-api.mihoyo.com）—— 不依赖游戏客户端。
 *
 * 参考 Moonward/Starward 启动器的 GameNoticeClient：
 *   getAnnList    游戏内公告列表（活动公告 / 游戏公告 / 崩坏新闻），每条直接带
 *                 start_time / end_time / banner，无需解析正文
 *   getAnnContent 公告正文（一次返回列表全部正文的 HTML）
 *
 * 与米游社公告接口（painter/wapi）相比：公告列表/正文都直接可取、不触发 1034 验证码，
 * 时间区间是官方字段（精确到秒），用于修正崩3卡池「只有开始没有结束」的问题。
 */
const ANN_HOST = 'https://ann-api.mihoyo.com'
const BH3_PARAMS = {
  game: 'bh3',
  game_biz: 'bh3_cn',
  lang: 'zh-cn',
  bundle_id: 'bh3_cn',
  platform: 'pc',
  region: 'android01',
  level: '88',
  channel_id: '1',
}

function buildQuery(extra = {}) {
  // uid 仅为公告接口要求的占位值（匿名即可，非真实账号）；用 10^8 拼接避免被误判为号码
  const q = new URLSearchParams({ ...BH3_PARAMS, uid: String(10 ** 8), ...extra })
  return q.toString()
}

async function getJson(path, extra = {}, { timeout = 12000 } = {}) {
  const url = `${ANN_HOST}${path}?${buildQuery(extra)}`
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
    signal: AbortSignal.timeout(timeout),
  })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const json = await res.json()
  if (Number(json?.retcode) !== 0) throw new Error(`retcode ${json?.retcode} ${json?.message || ''}`)
  return json.data
}

/** 扁平化公告列表：返回 { annId, title, start, end, banner, group } */
export async function fetchBh3AnnList({ timeout = 12000 } = {}) {
  const data = await getJson('/common/bh3_cn/announcement/api/getAnnList', {}, { timeout })
  const groups = Array.isArray(data?.list) ? data.list : []
  const items = []
  for (const g of groups) {
    for (const it of (g?.list || [])) {
      if (!it?.title) continue
      items.push({
        annId: String(it.ann_id || ''),
        title: String(it.title || ''),
        subtitle: String(it.subtitle || ''),
        start: String(it.start_time || ''),
        end: String(it.end_time || ''),
        banner: String(it.banner || ''),
        group: String(g?.type_label || ''),
      })
    }
  }
  return items
}

/** 公告正文映射 annId → HTML content（一次请求返回全部正文） */
export async function fetchBh3AnnContent({ timeout = 15000 } = {}) {
  const data = await getJson('/common/bh3_cn/announcement/api/getAnnContent', {}, { timeout })
  const list = Array.isArray(data?.list) ? data.list : []
  const map = new Map()
  for (const it of list) {
    if (!it?.ann_id) continue
    map.set(String(it.ann_id), String(it.content || ''))
  }
  return map
}

export function htmlToText(html = '') {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s+/g, '\n')
    .trim()
}

/** 当前时间段内（start <= now <= end）的公告 */
export function isActiveAnn(ann, now = Date.now()) {
  const s = Date.parse(String(ann?.start || '').replace(/-/g, '/'))
  const e = Date.parse(String(ann?.end || '').replace(/-/g, '/'))
  if (!Number.isFinite(s) || !Number.isFinite(e)) return false
  return now >= s && now <= e
}

export { BH3_PARAMS }
