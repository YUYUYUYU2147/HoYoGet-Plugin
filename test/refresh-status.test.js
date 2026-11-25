import assert from 'node:assert/strict'
import test from 'node:test'
import { summarizeRefreshStatus } from '../system/refresh_status.js'

test('reports success only when every attempted account refreshed', () => {
  assert.deepEqual(summarizeRefreshStatus([true, true]), {
    statusText: '刷新成功', statusClass: '', successCount: 2, failureCount: 0,
  })
})

test('reports partial success when account refresh results differ', () => {
  assert.deepEqual(summarizeRefreshStatus([true, false, true]), {
    statusText: '部分成功 2/3', statusClass: 'warn', successCount: 2, failureCount: 1,
  })
})

test('reports failure for all-failed and empty refresh sets', () => {
  assert.deepEqual(summarizeRefreshStatus([false, false]), {
    statusText: '刷新失败', statusClass: 'fail', successCount: 0, failureCount: 2,
  })
  assert.deepEqual(summarizeRefreshStatus([]), {
    statusText: '刷新失败', statusClass: 'fail', successCount: 0, failureCount: 0,
  })
})
