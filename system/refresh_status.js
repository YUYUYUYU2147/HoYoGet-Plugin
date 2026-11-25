export function summarizeRefreshStatus(statuses = []) {
  const results = [...statuses].map(Boolean)
  const successCount = results.filter(Boolean).length
  const failureCount = results.length - successCount

  if (results.length > 0 && failureCount === 0) {
    return { statusText: '刷新成功', statusClass: '', successCount, failureCount }
  }
  if (successCount > 0) {
    return { statusText: `部分成功 ${successCount}/${results.length}`, statusClass: 'warn', successCount, failureCount }
  }
  return { statusText: '刷新失败', statusClass: 'fail', successCount, failureCount }
}
