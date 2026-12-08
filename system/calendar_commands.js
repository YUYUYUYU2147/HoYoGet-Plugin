export const CALENDAR_COMMAND_RE = /^[#%*＊]?\s*(?:(原神|星铁|星穹|崩铁|绝区零|zzz|崩三|崩坏3|崩坏三)\s*)?日历(?:表|列表)?$/i
export const ACTIVITY_CALENDAR_COMMAND_RE = /^[#*＊]?\s*(?:(原神|星铁|星穹|崩铁)\s*)?活动日历(?:\s+(\d{5,12}))?$/i

export function calendarGameFromCommand(message = '') {
  const text = String(message)
  const word = text.match(/(原神|星铁|星穹|崩铁|绝区零|zzz|崩三|崩坏3|崩坏三)/i)?.[1] || ''
  if (word) {
    if (/崩三|崩坏3|崩坏三/i.test(word)) return 'bh3'
    if (/星铁|星穹|崩铁/i.test(word)) return 'sr'
    if (/绝区零|zzz/i.test(word)) return 'zzz'
    return 'gs'
  }
  if (/^\s*[%％]/.test(text)) return 'zzz'
  if (/^\s*[\*＊]/.test(text)) return 'sr'
  return 'gs'
}

/** 活动日历后面可带 UID：#原神活动日历 123456 / *星铁活动日历 123456 */
export function activityCalendarUid(message = '') {
  return String(message).match(/活动日历\s+(\d{5,12})\s*$/)?.[1] || ''
}
