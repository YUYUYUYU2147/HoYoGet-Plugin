import assert from 'node:assert/strict'
import test from 'node:test'
import { beijingMonth, normalizeBbsSign, normalizeGameSign } from '../system/pgr_api.js'

test('beijingMonth 按 UTC+8 计算签到月份', () => {
  assert.equal(beijingMonth(new Date('2026-12-31T15:59:00Z')), '12')
  assert.equal(beijingMonth(new Date('2026-12-31T16:00:00Z')), '01')
})

test('战双游戏签到结果分类', () => {
  assert.deepEqual(
    normalizeGameSign({ code: 200, data: { todayList: [{ goodsName: '螺母', goodsNum: 100000 }] } }),
    { status: 'success', goods: [{ name: '螺母', num: 100000 }] },
  )
  assert.equal(normalizeGameSign({ code: 1511 }).status, 'already')
  assert.equal(normalizeGameSign({ code: 220 }).status, 'expired')
  assert.deepEqual(
    normalizeGameSign({ code: 102, msg: '服务器外部错误' }),
    { status: 'fail', msg: '服务器外部错误' },
  )
})

test('库街区社区签到结果分类', () => {
  assert.deepEqual(
    normalizeBbsSign({ code: 200, data: { gainVoList: [{ gainValue: 30 }], continueDays: 2 } }),
    { status: 'success', gains: [30], continueDays: 2 },
  )
  assert.equal(normalizeBbsSign({ code: 1511 }).status, 'already')
  assert.equal(normalizeBbsSign({ code: 220 }).status, 'expired')
  assert.equal(normalizeBbsSign({ code: 500, msg: '失败' }).status, 'fail')
})
