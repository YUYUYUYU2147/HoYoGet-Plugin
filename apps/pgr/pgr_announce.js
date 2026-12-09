import fs from 'node:fs'
import path from 'node:path'
import { pluginPriority, yaml, config, makeForwardMsg, render } from '#HoYoGet'
import * as api from '../../system/pgr_api.js'

/**
 * 库街区公告资讯推送（战双帕弥什）
 * - 定时轮询 kurobbs 公告（eventType 1=活动, 2=资讯），发现新帖推送配置的群
 * - 状态（已推送过的 postId）存 data/pgr/announce_state.json，重启不重复推送
 * - 群聊/开关/间隔/类型在锅巴「战双攻略源/兑换码 → 公告推送」配置
 */
const STATE_FILE = './plugins/HoYoGet-Plugin/data/pgr/announce_state.json'

function readState() {
  try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) || {} } catch { return {} }
}
function writeState(s) {
  try { fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true }); fs.writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)) } catch { /* ignore */ }
}
function parseGroups(v) {
  return String(v || '').split(/[,，\s]+/).map(s => s.trim()).filter(s => /^\d{5,}$/.test(s))
}
function postUrl(postId) {
  return `https://www.kurobbs.com/postDetail.html?postId=${postId}`
}

// 正式服两个板块：战双(2)、鸣潮(3)
const GAMES = [
  { key: 'pgr', id: 2, name: '战双帕弥什', en: 'PUNISHING GRAY RAVEN' },
  { key: 'ww', id: 3, name: '鸣潮', en: 'WUTHERING WAVES' },
]
const COVER_CACHE = './plugins/HoYoGet-Plugin/data/pgr/announce-cover'

async function localizeCover(url, tag = '') {
  if (!url || !/^https?:/i.test(url)) return ''
  try {
    fs.mkdirSync(COVER_CACHE, { recursive: true })
    const ext = (String(url).match(/\.(png|jpe?g|webp|gif)/i)?.[1] || 'jpg').toLowerCase()
    let h = 2166136261
    for (let i = 0; i < url.length; i++) { h ^= url.charCodeAt(i); h = Math.imul(h, 16777619) }
    const file = path.join(COVER_CACHE, `${(h >>> 0).toString(16)}${tag ? '-' + tag : ''}.${ext}`)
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

/** 拉取各游戏公告并按游戏分组（已本地化封面），供渲染 */
async function collectByGame(types, perGame = 6) {
  const games = []
  for (const g of GAMES) {
    const items = []
    const seen = new Set()
    for (const et of types) {
      let r
      try { r = await api.announceList({ eventType: et, pageSize: 20, gameId: g.id }) } catch { continue }
      if (!r.ok) continue
      for (const it of r.data) {
        if (seen.has(it.postId)) continue
        seen.add(it.postId)
        items.push(it)
        if (items.length >= perGame) break
      }
      if (items.length >= perGame) break
    }
    items.sort((a, b) => b.time - a.time)
    const list = []
    for (const it of items.slice(0, perGame)) {
      list.push({
        title: it.title,
        date: it.time ? new Date(it.time * 1000).toLocaleDateString('zh-CN') : '',
        cover: await localizeCover(it.cover, it.postId),
        postId: it.postId,
      })
    }
    games.push({ key: g.key, name: g.name, en: g.en, items: list })
  }
  return games.filter(g => g.items.length)
}

function parseTypes(v) {
  const t = String(v || '2').split(/[,，\s]+/).map(s => Number(s)).filter(n => n === 1 || n === 2)
  return t.length ? t : [2]
}

/** 定时任务无事件环境：直接用渲染后端截图，避免依赖 e.runtime */
async function renderAnnounceNoEvent(bot) {
  const { default: renderService } = await import('../../../lib/core/render/index.js')
  await renderService.load?.()
  const tplFile = path.resolve('./plugins/HoYoGet-Plugin/resources/pgr_help/announce.html')
  // 复用 render.js 的 beforeRender 逻辑要点：ppath + sys.scale
  const path0 = 'pgr_help/announce'
  const paths = path0.split('/')
  const depth = paths.length + 3
  const ppath = '../'.repeat(depth) + 'plugins/HoYoGet-Plugin/resources/'
  const games = await collectByGame(parseTypes((config() || {}).pgr_announce_types), 6)
  if (!games.length) return null
  const out = { sys: { scale: 'style=zoom:2' }, ppath, tplFile, _plugin: '米哈游', saveId: 'announce', games, quality: 100 }
  const seg = await renderService.screenshot('米哈游/pgr_help/announce', out)
  return seg || null
}



export class pgr_announce extends plugin {
  constructor() {
    super({
      name: '[库洛]战双公告推送',
      dsc: '库街区公告资讯定时推送',
      event: 'message',
      priority: pluginPriority('pgr_announce', 0),
      rule: [
        { reg: '^[#*%!＃＊％！]?\\s*(?:米哈游)?\\s*(?:pgr|战双帕弥什|战双|帕弥什)\\s*(?:资讯|新闻)\\s*$', fnc: 'showNews' },
        { reg: '^[#*%!＃＊％！]?\\s*(?:米哈游)?\\s*(?:pgr|战双帕弥什|战双|帕弥什)\\s*(?:公告|公告栏)\\s*$', fnc: 'showNotice' },
        { reg: '^[#*%!＃＊％！]?\\s*(?:米哈游)?\\s*(?:pgr|战双帕弥什|战双|帕弥什)\\s*(?:活动|活动栏)\\s*$', fnc: 'showActivity' },
      ],
    })
    // 定时轮询：每分钟检查一次「是否到推送间隔」由 state.lastRun 控制，避免频繁打接口
    this.task = [{
      cron: '*/5 * * * *', // 每 5 分钟触发，实际按配置间隔推送
      name: '[库洛]公告资讯推送',
      log: false,
      fnc: () => this.poll(),
    }]
  }

  /** 手动：pgr公告 显示最近公告（不推群，仅回当前会话） */
  async showNews() { return this.renderBoard('资讯', [2]) }
  async showNotice() { return this.renderBoard('公告', [3]) }
  async showActivity() { return this.renderBoard('活动', [1]) }

  async renderBoard(title, types) {
    await this.reply(`正在获取库街区${title}…`, true, { recallMsg: 60 })
    const games = (await collectByGame(types, 6)).filter(g => g.items.length)
    if (!games.length) return this.reply(`暂无${title}。`)
    const boardTitle = `库街区${title}`
    try {
      const img = await render('pgr_help/announce', { games, boardTitle }, { e: this.e, ret: false })
      return await this.e.reply(img)
    } catch (err) {
      logger.warn?.(`[HoYoGet][pgr公告] 渲染失败，回退文本：${err?.message || err}`)
      const lines = [`【${boardTitle}】`]
      for (const g of games) { lines.push(`— ${g.name} —`); g.items.forEach(it => lines.push(`${it.title}（${it.date}）\n${postUrl(it.postId)}`)) }
      return this.reply(lines.join('\n'))
    }
  }




  async poll() {
    const cfg = config() || {}
    if (cfg.pgr_announce_enable === false) return
    const groups = parseGroups(cfg.pgr_announce_groups)
    if (!groups.length) return
    const bot = globalThis.Bot
    if (!bot?.pickGroup) return

    const interval = Math.max(5, Number(cfg.pgr_announce_interval) || 30)
    const state = readState()
    const now = Date.now()
    if (state.lastRun && now - state.lastRun < interval * 60 * 1000) return
    state.lastRun = now

    const types = parseTypes(cfg.pgr_announce_types)
    const seen = new Set(Array.isArray(state.seen) ? state.seen : [])
    const fresh = []
    for (const et of types) {
      for (const g of GAMES) {
        let r
        try { r = await api.announceList({ eventType: et, pageSize: 20, gameId: g.id }) } catch { continue }
        if (!r.ok) continue
        for (const it of r.data) {
          if (seen.has(it.postId)) continue
          if (!state.inited) { seen.add(it.postId); continue }
          fresh.push({ ...it, gameName: g.name })
        }
      }
    }
    state.seen = [...seen, ...fresh.map(f => f.postId)].slice(-300)
    if (!state.inited) { state.inited = true; writeState(state); return }
    if (!fresh.length) { writeState(state); return }

    // 渲染成图（无事件环境：借用 renderService 直接截图）
    let img = null
    try { img = await renderAnnounceNoEvent(bot) } catch (err) { logger.warn?.(`[HoYoGet][pgr公告] 渲染失败：${err?.message || err}`) }

    for (const gid of groups) {
      try {
        const g = bot.pickGroup(Number(gid), true) || bot.pickGroup(Number(gid))
        if (img) await g.sendMsg(img)
        else {
          // 回退文本
          const lines = ['【库街区新公告】']
          for (const it of fresh) lines.push(`${it.gameName}｜${it.title}（${it.date || ''}）\n${postUrl(it.postId)}`)
          await g.sendMsg(lines.join('\n'))
        }
      } catch (err) {
        logger.warn?.(`[HoYoGet][pgr公告] 推送群 ${gid} 失败：${err?.message || err}`)
      }
    }
    logger.mark?.(`[HoYoGet][pgr公告] 推送 ${fresh.length} 条新公告到 ${groups.length} 个群`)
    writeState(state)
  }

}

export default pgr_announce
