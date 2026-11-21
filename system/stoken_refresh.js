export function getStokenCandidates(tokens = []) {
  const candidates = []
  let hasNamedStoken = false
  for (const name of ['stoken_v2', 'stoken']) {
    const entry = tokens.find(item => item?.name === name)
    if (entry) hasNamedStoken = true
    const token = entry?.token
    if (token && !candidates.includes(token)) candidates.push(token)
  }
  if (!hasNamedStoken && tokens[0]?.token) candidates.push(tokens[0].token)
  return candidates
}

export async function refreshWithStokenCandidates(tokens, refresh) {
  const candidates = getStokenCandidates(tokens)
  if (!candidates.length) candidates.push('')

  let lastOutcome
  for (let index = 0; index < candidates.length; index++) {
    const token = candidates[index]
    try {
      const result = await refresh(token)
      if ((result?.ltokenV2 || result?.ltoken) && result?.cookieTokenV2 && result?.ck) {
        return { token, result, attempts: index + 1 }
      }
      lastOutcome = { token, result, attempts: index + 1 }
    } catch (error) {
      lastOutcome = { token, error, attempts: index + 1 }
    }
  }

  if (lastOutcome?.error) throw lastOutcome.error
  return lastOutcome
}
