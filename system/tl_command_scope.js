const PREFIX_GAME = {
  '#': 'gs',
  '*': 'sr',
  '%': 'zzz',
  '!': 'bh3',
  '！': 'bh3',
}

export function getTlPrefixGame(message = '') {
  const prefix = String(message).trim().match(/^[#*%!！]/)?.[0]
  return PREFIX_GAME[prefix] || ''
}

export function getAllStaminaScope(message = '') {
  const text = String(message).trim()
  if (!/^[#*%!！]*全部体力$/.test(text)) return null
  const game = getTlPrefixGame(text)
  return game ? { type: 'game', game } : { type: 'all' }
}
