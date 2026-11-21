import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildPassportHeaders,
  buildQrLoginHeaders,
  exchangeStokenForV2,
  formatV2Cookie,
  QR_CREATE_URL,
  QR_STATUS_URL,
  serializePassportBody,
} from '../system/passport_auth.js'

const sourceStoken = ['source', 'token'].join('-')

test('uses the current BBS passport QR endpoints and browser request headers', () => {
  const headers = buildQrLoginHeaders('DEVICE123', 'life123')
  assert.equal(QR_CREATE_URL, 'https://passport-api.miyoushe.com/account/ma-cn-passport/app/createQRLogin')
  assert.equal(QR_STATUS_URL, 'https://passport-api.miyoushe.com/account/ma-cn-passport/app/queryQRLoginStatus')
  assert.equal(headers['x-rpc-device_id'], 'DEVICE123')
  assert.equal(headers['x-rpc-client_type'], '4')
  assert.equal(headers['x-rpc-game_biz'], 'bbs_cn')
  assert.match(headers['User-Agent'], /Chrome\/149/)
  assert.equal(headers['x-rpc-lifecycle_id'], 'life123')
})

test('exchanges the scanned stoken for both V2 credential types', async () => {
  const calls = []
  const result = await exchangeStokenForV2({
    stoken: sourceStoken,
    stuid: '74485304',
    mid: 'mid-value',
    deviceId: 'DEVICE123',
  }, async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) })
    const target = calls.at(-1).body.dst_token_type
    return {
      retcode: 0,
      data: {
        token: { token: `target-${target}`, token_type: target },
        user_info: { aid: '74485304' },
      },
    }
  })

  assert.deepEqual(calls.map(call => call.body.dst_token_type), [2, 4])
  assert.ok(calls.every(call => call.url.endsWith('/account/ma-cn-session/app/exchange')))
  assert.ok(calls.every(call => call.body.src_token.token_type === 1))
  assert.ok(calls.every(call => call.body.mid === 'mid-value'))
  assert.ok(calls.every(call => call.options.headers.DS.split(',').length === 3))
  assert.deepEqual(result, {
    data: {
      stuid: '74485304',
      mid: 'mid-value',
      ltokenV2: 'target-2',
      cookieTokenV2: 'target-4',
    },
  })
})

test('rejects an exchange response for a different account without exposing tokens', async () => {
  const result = await exchangeStokenForV2({
    stoken: sourceStoken,
    stuid: '74485304',
    mid: 'mid-value',
    deviceId: 'DEVICE123',
  }, async () => ({
    retcode: 0,
    data: { token: { token: 'untrusted-token', token_type: 2 }, user_info: { aid: '12345678' } },
  }))

  assert.deepEqual(result.refreshFailure, {
    reason: 'account_mismatch',
    target: 2,
    retcode: 0,
  })
})

test('builds a V2 cookie without relabeling V2 values as V1 fields', () => {
  const cookie = formatV2Cookie({
    stuid: '74485304',
    stoken: sourceStoken,
    mid: 'mid-value',
    ltokenV2: 'ltoken-value',
    cookieTokenV2: 'cookie-value',
  })

  assert.match(cookie, /ltoken_v2=ltoken-value;/)
  assert.match(cookie, /cookie_token_v2=cookie-value;/)
  assert.doesNotMatch(cookie, /(?:^|;)ltoken=/)
  assert.doesNotMatch(cookie, /(?:^|;)cookie_token=/)
})

test('signs the serialized passport request body and escapes SDK-sensitive characters', () => {
  const body = serializePassportBody({ value: '<a&b>' })
  assert.equal(body, '{"value":"\\u003ca\\u0026b\\u003e"}')
  const headers = buildPassportHeaders(body, 'DEVICE123', { now: 1_800_000_000_000, nonce: 'ABC123' })
  const [timestamp, nonce, signature] = headers.DS.split(',')
  assert.equal(timestamp, '1800000000')
  assert.equal(nonce, 'ABC123')
  assert.match(signature, /^[a-f0-9]{32}$/)
  assert.equal(headers['x-rpc-client_type'], '2')
  assert.equal(headers['x-rpc-sdk_version'], '2.44.0')
})
