import assert from 'node:assert/strict'
import test from 'node:test'
import { ACTIVITY_CALENDAR_COMMAND_RE, activityCalendarUid, calendarGameFromCommand } from '../system/calendar_commands.js'

test('routes Genshin and Star Rail activity calendars to the right game', () => {
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('#活动日历'), true)
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('*活动日历'), true)
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('#原神活动日历'), true)
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('#星铁活动日历'), true)
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('*星铁活动日历'), true)
  assert.equal(calendarGameFromCommand('#原神活动日历'), 'gs')
  assert.equal(calendarGameFromCommand('#星铁活动日历'), 'sr')
  assert.equal(calendarGameFromCommand('*活动日历'), 'sr')
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('#崩三活动日历'), false)
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('%活动日历'), false)
})

test('activity calendar accepts an optional UID', () => {
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('#原神活动日历 100000001'), true)
  assert.equal(ACTIVITY_CALENDAR_COMMAND_RE.test('*星铁活动日历 100000001'), true)
  assert.equal(activityCalendarUid('#原神活动日历 100000001'), '100000001')
  assert.equal(activityCalendarUid('*星铁活动日历 100000001'), '100000001')
  assert.equal(activityCalendarUid('#原神活动日历'), '')
  assert.equal(activityCalendarUid('#原神活动日历 abc'), '')
})
