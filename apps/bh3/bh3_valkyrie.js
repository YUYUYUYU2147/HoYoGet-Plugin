import fs from 'node:fs'
import YAML from 'yaml'
import { api, mhy, pluginPriority, render, yaml } from '#HoYoGet'
import { getBh3UidList } from '../../system/bh3_uid.js'
import { BH3_VALKYRIE_DETAIL_RULE, BH3_VALKYRIE_LIST_RULE, parseBh3ValkyrieDetailCommand } from '../../system/bh3_command_rules.js'
import { makeGenshinLoader } from '../../system/genshin_loader.js'
import { bh3ServerName, resolveBh3Valkyrie, sortBh3Valkyries } from '../../system/bh3_valkyrie.js'

const getNoteUser = makeGenshinLoader('model/mys/NoteUser.js', ['model/mys/NoteUser.js'])
const STOKEN_DIR = './plugins/HoYoGet-Plugin/data/Stoken'
const trimStigma = name => String(name || '').replace(/\s*[（(\[【]?(?:上|中|下)[）)\]】]?\s*$/, '')

export class bh3_valkyrie extends plugin {
  constructor() {
    super({
      name: '[米哈游]崩三女武神面板',
      dsc: '查询崩坏3女武神列表及武器圣痕面板',
      event: 'message',
      priority: pluginPriority('bh3_valkyrie', Number.MIN_SAFE_INTEGER),
      rule: [
        { reg: BH3_VALKYRIE_LIST_RULE.source, fnc: 'valkyrieList' },
        { reg: BH3_VALKYRIE_DETAIL_RULE.source, fnc: 'valkyrieDetail' },
      ],
    })
  }

  async accept(e) {
    const command = parseBh3ValkyrieDetailCommand(e?.msg)
    if (!command?.shortcut) return
    this.e = e
    await this.valkyrieDetail(e)
    return 'return'
  }

  async resolveAccount(e, uidHint = '') {
    const qq = String(e.user_id || e.sender?.user_id || '')
    if (!qq) return { error: '无法识别用户账号' }
    const { list } = await getBh3UidList(e, qq)
    const boundUids = new Set(list.map(row => String(row.uid)))
    let uid = String(uidHint || '')
    if (uid && !boundUids.has(uid)) return { error: `UID ${uid} 未在当前账号绑定，请先扫码绑定该账号` }
    if (!uid) {
      try { uid = String(await redis.get(`HoYoGet:bh3_uid:${qq}`) || '') } catch { uid = '' }
    }
    if (!uid || !boundUids.has(uid)) uid = list[0]?.uid || ''
    if (!uid) return { error: '还没有绑定崩坏3账号，请先扫码绑定女武神数据对应的游戏账号' }

    const stokenFile = `${STOKEN_DIR}/${qq}.yaml`
    let stokens = {}
    try { if (fs.existsSync(stokenFile)) stokens = YAML.parse(fs.readFileSync(stokenFile, 'utf8')) || {} } catch { stokens = {} }
    const entry = stokens[uid]
    if (!entry) return { error: `UID ${uid} 没有找到绑定凭据，请重新扫码绑定` }
    let ck = ''
    try {
      const NoteUser = await getNoteUser()
      const user = NoteUser ? await NoteUser.create(qq) : null
      if (entry.stuid) ck = user?.mysUsers?.[String(entry.stuid)]?.ck || ''
    } catch { /* 回退为无 Cookie 提示 */ }
    if (!ck) return { error: `UID ${uid} 没有找到可用的米游社 Cookie，请重新扫码绑定` }
    return { uid, region: entry.region || list.find(row => row.uid === uid)?.region || 'pc01', ck }
  }

  async fetchCharacters(e, auth) {
    const headers = mhy.getHeaders(e, auth.ck)
    const result = await api(e, {
      type: 'bh3_valkyries', uid: auth.uid, game: 'bh3', server: auth.region, headers,
    })
    if (!result || result.retcode !== 0) {
      const message = result?.message || '米游社角色接口暂时不可用'
      return { error: `获取女武神资料失败：${message}` }
    }
    const raw = result.data?.characters
    if (!Array.isArray(raw)) return { error: '女武神接口未返回角色列表，请稍后重试' }
    return {
      cards: sortBh3Valkyries(raw),
      role: result.data?.role || {},
    }
  }

  async valkyrieList(e) {
    const match = String(e.msg || '').match(BH3_VALKYRIE_LIST_RULE)
    const pageInput = Number(match?.[1]) || 1
    const auth = await this.resolveAccount(e)
    if (auth.error) return e.reply(auth.error)
    try {
      const result = await this.fetchCharacters(e, auth)
      if (result.error) return e.reply(result.error)
      const pageSize = 15
      const pages = Math.max(1, Math.ceil(result.cards.length / pageSize))
      if (pageInput > pages) return e.reply(`最多只有 ${pages} 页，请检查页码`)
      const cards = result.cards.slice((pageInput - 1) * pageSize, pageInput * pageSize)
        .map((card, index) => ({ ...card, index: (pageInput - 1) * pageSize + index + 1 }))
      return render('bh3_valkyrie/list', {
        uid: auth.uid,
        server: bh3ServerName(auth.region),
        cards,
        total: result.cards.length,
        chosenCount: result.cards.filter(card => card.chosen).length,
        page: pageInput,
        pages,
      }, { e, ret: true })
    } catch (err) {
      logger.error?.(`[HoYoGet][bh3_valkyrie] 女武神列表失败：${err?.message || err}`)
      return e.reply(`女武神列表获取失败：${err?.message || err}`)
    }
  }

  async valkyrieDetail(e) {
    const { roleQuery, uid: uidHint } = parseBh3ValkyrieDetailCommand(e.msg) || { roleQuery: '', uid: '' }
    const auth = await this.resolveAccount(e, uidHint)
    if (auth.error) return e.reply(auth.error)
    try {
      const result = await this.fetchCharacters(e, auth)
      if (result.error) return e.reply(result.error)
      const roleAliases = yaml.get('./plugins/HoYoGet-Plugin/system/default/bh3_js_names.yaml') || {}
      const card = resolveBh3Valkyrie(result.cards, roleQuery, roleAliases)
      if (!card) return e.reply(`UID ${auth.uid} 的女武神列表里没有「${roleQuery}」，请先发 #崩三女武神列表 查看名称或序号`)
      return render('bh3_valkyrie/detail', {
        uid: auth.uid,
        server: bh3ServerName(auth.region),
        rosterTotal: result.cards.length,
        card: { ...card, stigmatas: card.stigmatas.map(row => ({ ...row, name: trimStigma(row.name) })) },
      }, { e, ret: true })
    } catch (err) {
      logger.error?.(`[HoYoGet][bh3_valkyrie] 女武神面板失败：${err?.message || err}`)
      return e.reply(`女武神面板获取失败：${err?.message || err}`)
    }
  }
}
