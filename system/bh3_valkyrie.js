const BH3_RECORD_HOST = 'https://act-api-takumi.mihoyo.com'
const REGION_LABEL = {
  android01: '安卓国服', ios01: 'iOS国服', pc01: '桌面服', bb01: 'B服',
  yyb01: '应用宝服', hun01: '渠道服', hun02: '渠道服',
  cn_gf01: '官服', cn_qd01: 'B服', os_usa: '美服', os_euro: '欧服', os_asia: '亚服', os_cht: '港澳台服',
}
const ATTRIBUTE = {
  1: ['生物', 'bio', 'bh3_生物.svg'],
  2: ['异能', 'psy', 'bh3_异能.svg'],
  3: ['机械', 'mech', 'bh3_机械.svg'],
  4: ['量子', 'qua', 'bh3_量子.svg'],
  5: ['虚数', 'img', 'bh3_虚数.svg'],
  6: ['星尘', 'sd', 'bh3_星尘.svg'],
}
const RANK = ['', 'B', 'A', 'S', 'SS', 'SSS']
const ICON_BASE = 'https://api-takumi-static.mihoyo.com'

export function bh3AssetUrl(value = '') {
  const raw = String(value || '').trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  if (raw.startsWith('//')) return `https:${raw}`
  return raw.startsWith('/') ? ICON_BASE + raw : raw
}

export function normalizeBh3Valkyrie(item = {}) {
  const character = item.character || item
  const avatar = character.avatar || character
  const id = String(avatar.id || character.id || '')
  const attribute = ATTRIBUTE[Number(avatar.attribute_id)] || ['未知', 'unknown']
  const stigmatas = Array.from({ length: 3 }, (_, index) => {
    const row = character.stigmatas?.[index] || {}
    const empty = !row.id || !row.name
    return {
      slot: ['上', '中', '下'][index],
      name: empty ? '' : String(row.name || '').replace(/\s*[（(\[【]?(?:上|中|下)[）)\]】]?\s*$/, ''),
      icon: empty ? '' : bh3AssetUrl(row.icon),
      level: Number(row.level) || 0,
      rarity: Number(row.rarity) || 0,
      empty,
    }
  })
  const weapon = character.weapon && character.weapon.id && character.weapon.name ? {
    name: String(character.weapon.name),
    icon: bh3AssetUrl(character.weapon.icon),
    level: Number(character.weapon.level) || 0,
    rarity: Number(character.weapon.rarity) || 0,
    homologyLevel: Number(character.weapon.homology_level) || 0,
  } : null
  return {
    id,
    name: String(avatar.name || `女武神 ${id}`),
    level: Number(avatar.level) || 0,
    star: Number(avatar.star) || 0,
    rank: RANK[Number(avatar.star)] || (avatar.star ? `★${avatar.star}` : ''),
    attribute: attribute[0],
    attributeClass: attribute[1],
    attributeIcon: attribute[2],
    icon: bh3AssetUrl(avatar.sec_part_icon || avatar.half_length_icon_path || avatar.icon_path),
    portrait: bh3AssetUrl(avatar.image_path || avatar.large_background_path || avatar.figure_path || avatar.background_path),
    chosen: item.is_chosen === true,
    weapon,
    stigmatas,
    costumes: (character.costumes || []).filter(row => row?.name).map(row => ({
      name: String(row.name), icon: bh3AssetUrl(row.icon),
    })),
  }
}

export function sortBh3Valkyries(items = []) {
  const cards = (items || []).map(normalizeBh3Valkyrie)
  const pinned = cards.slice(0, 5)
  const rest = cards.slice(5).sort((a, b) => (b.star - a.star) || (b.level - a.level) || a.name.localeCompare(b.name, 'zh-CN'))
  return [...pinned, ...rest]
}

export function resolveBh3Valkyrie(cards = [], query = '', roleAliases = {}) {
  const text = String(query || '').trim()
  if (!text) return null
  if (/^\d+$/.test(text)) {
    const byId = cards.find(card => card.id === text)
    if (byId) return byId
    const index = Number(text) - 1
    if (index >= 0 && index < cards.length) return cards[index]
  }
  const clean = value => String(value || '').replace(/[\s·・「」『』【】（）()\-—_]/g, '').toLowerCase()
  const key = clean(text)
  const exactName = cards.find(card => clean(card.name) === key)
  if (exactName) return exactName

  const aliasEntry = Object.entries(roleAliases || {}).find(([name, aliases]) =>
    (Array.isArray(aliases) ? aliases : [aliases]).some(alias => clean(alias) === key),
  )
  const canonicalName = aliasEntry?.[0]
  if (!canonicalName) return null

  return cards.find(card => clean(card.name) === clean(canonicalName)) || null
}

export function bh3CharactersUrl(uid, server) {
  const query = new URLSearchParams({ role_id: String(uid), server: String(server) })
  return `${BH3_RECORD_HOST}/game_record/appv2/honkai3rd/api/characters?${query}`
}

export function bh3ServerName(region = '') {
  return REGION_LABEL[region] || region || '崩坏3服务器'
}
