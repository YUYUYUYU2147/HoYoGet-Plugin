export const BH3_BARE_ABYSS_RULE = /^[!！]\s*深渊$/
export const BH3_VALKYRIE_LIST_RULE = /^(?:[#!！]*(?:米游社)?崩(?:三|坏3|坏三)(?:女武神列表|装甲列表)|[#!！]+(?:米游社)?女武神列表)(?:\s+(\d+))?$/i
export const BH3_VALKYRIE_DETAIL_RULE = /^(?:[#!！]*(?:米游社)?崩(?:三|坏3|坏三)女武神面板\s+(.+?)|[!！](?:米游社)?(.+?)面板(?:\s+(\d{6,12}))?)\s*$/i

export function parseBh3ValkyrieDetailCommand(message) {
  const match = String(message || '').match(BH3_VALKYRIE_DETAIL_RULE)
  if (!match) return null
  const query = String(match[1] || match[2] || '').trim()
  const uidMatch = query.match(/^(.*)\s+(\d{6,12})$/)
  return {
    roleQuery: String(uidMatch?.[1] ?? query).trim(),
    uid: match[3] || uidMatch?.[2] || '',
    shortcut: Boolean(match[2]),
  }
}
