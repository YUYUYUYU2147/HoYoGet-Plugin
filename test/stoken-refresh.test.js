import assert from 'node:assert/strict'
import test from 'node:test'
import { getStokenCandidates, refreshWithStokenCandidates } from '../system/stoken_refresh.js'

test('prefers stoken_v2, then retries stoken if refresh fails', async () => {
  const attempted = []
  const outcome = await refreshWithStokenCandidates([
    { name: 'stoken', token: 'legacy' },
    { name: 'stoken_v2', token: 'v2' },
  ], async token => {
    attempted.push(token)
    return token === 'legacy'
      ? { ltokenV2: 'ltoken', cookieTokenV2: 'cookie-token', ck: 'cookie' }
      : { sendMsg: ['failed'] }
  })

  assert.deepEqual(attempted, ['v2', 'legacy'])
  assert.equal(outcome.token, 'legacy')
  assert.equal(outcome.attempts, 2)
  assert.equal(outcome.result.ltokenV2, 'ltoken')
})

test('stops after a successful v2 refresh', async () => {
  const attempted = []
  const outcome = await refreshWithStokenCandidates([
    { name: 'stoken', token: 'legacy' },
    { name: 'stoken_v2', token: 'v2' },
  ], async token => {
    attempted.push(token)
    return { ltokenV2: 'ltoken', cookieTokenV2: 'cookie-token', ck: 'cookie' }
  })

  assert.deepEqual(attempted, ['v2'])
  assert.equal(outcome.token, 'v2')
  assert.equal(outcome.attempts, 1)
})

test('retries the alternate token after a request error', async () => {
  const attempted = []
  const outcome = await refreshWithStokenCandidates([
    { name: 'stoken_v2', token: 'v2' },
    { name: 'stoken', token: 'legacy' },
  ], async token => {
    attempted.push(token)
    if (token === 'v2') throw new Error('temporary request failure')
    return { ltokenV2: 'ltoken', cookieTokenV2: 'cookie-token', ck: 'cookie' }
  })

  assert.deepEqual(attempted, ['v2', 'legacy'])
  assert.equal(outcome.token, 'legacy')
  assert.equal(outcome.attempts, 2)
})

test('deduplicates equivalent credentials and keeps the legacy unknown-token fallback', () => {
  assert.deepEqual(getStokenCandidates([
    { name: 'stoken', token: 'same' },
    { name: 'stoken_v2', token: 'same' },
  ]), ['same'])
  assert.deepEqual(getStokenCandidates([{ name: 'other', token: 'legacy-fallback' }]), ['legacy-fallback'])
  assert.deepEqual(getStokenCandidates([
    { name: 'other', token: 'must-not-win' },
    { name: 'stoken_v2' },
  ]), [])
  assert.deepEqual(getStokenCandidates([]), [])
})

test('tries once with an empty token when QR response contains no token', async () => {
  const attempted = []
  const outcome = await refreshWithStokenCandidates([], async token => {
    attempted.push(token)
    return { refreshFailure: { reason: 'missing_stoken' } }
  })

  assert.deepEqual(attempted, [''])
  assert.equal(outcome.attempts, 1)
  assert.equal(outcome.result.refreshFailure.reason, 'missing_stoken')
})
