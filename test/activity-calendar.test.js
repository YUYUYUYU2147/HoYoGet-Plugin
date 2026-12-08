import assert from 'node:assert/strict'
import test from 'node:test'
import { buildActivityCalendarView, normalizeGsCalendar, normalizeSrCalendar } from '../system/activity_calendar.js'

const NOW = new Date(2026, 11, 8, 12, 0, 0).getTime()
const parts = (text) => {
  const [date, time = '00:00:00'] = text.split(' ')
  const [year, month, day] = date.split('-').map(Number)
  const [hour, minute, second] = time.split(':').map(Number)
  return { year, month, day, hour, minute, second }
}

test('normalizes the Genshin act_calendar payload', () => {
  const data = {
    act_list: [
      {
        id: 11,
        name: '进行中活动',
        type: 'ActTypeHardChallenge',
        start_time: parts('2026-12-01 10:00:00'),
        end_time: parts('2026-12-12 03:59:59'),
        reward_list: [{ name: '原石', num: 450, rarity: 5, icon: 'primogem.png' }],
      },
      {
        id: 12,
        name: '未开启活动',
        start_time: parts('2026-12-20 10:00:00'),
        end_time: parts('2027-01-02 03:59:59'),
        reward_list: [],
      },
      {
        id: 13,
        name: '已结束活动',
        start_time: parts('2026-11-01 10:00:00'),
        end_time: parts('2026-12-05 03:59:59'),
      },
    ],
    fixed_act_list: [{
      id: 0,
      name: '幻想真境剧诗',
      type: 'ActTypeRoleCombat',
      start_time: parts('2026-12-01 04:00:00'),
      end_time: parts('2027-01-01 03:59:59'),
      tower_detail: { star_num: 9, total_star_num: 12 },
    }],
    avatar_card_pool_list: [{
      pool_id: 1,
      pool_name: '角色活动祈愿',
      version_name: '7.2',
      start_time: parts('2026-12-01 18:00:00'),
      end_time: parts('2026-12-15 14:59:59'),
      avatars: [
        { name: '五星角色', icon: 'a.png', rarity: 5 },
        { name: '四星角色', icon: 'b.png', rarity: 4 },
      ],
    }],
    weapon_card_pool_list: [{
      pool_id: 2,
      pool_name: '武器活动祈愿',
      version_name: '7.2',
      start_time: parts('2026-12-16 18:00:00'),
      end_time: parts('2026-12-31 14:59:59'),
      weapon: [{ name: '五星武器', icon: 'w.png', rarity: 5 }],
    }],
    mixed_card_pool_list: [{
      pool_id: 3,
      pool_name: '集录祈愿',
      version_name: '7.2',
      start_time: parts('2026-11-01 18:00:00'),
      end_time: parts('2026-12-01 14:59:59'),
      avatars: [{ name: '过期角色', icon: 'c.png', rarity: 5 }],
    }],
  }

  const result = normalizeGsCalendar(data, NOW)
  assert.deepEqual(result.pools.map(pool => pool.title), ['角色活动祈愿', '武器活动祈愿'])
  assert.equal(result.pools[0].typeLabel, '角色祈愿')
  assert.equal(result.pools[0].members.length, 2)
  assert.equal(result.pools[1].members[0].name, '五星武器')

  assert.equal(result.activities.some(item => item.title === '已结束活动'), false)
  const active = result.activities.find(item => item.title === '进行中活动')
  assert.equal(active.status, 'active')
  assert.equal(active.typeLabel, '幽境危战')
  assert.deepEqual(active.rewards[0], { name: '原石', num: 450, icon: 'primogem.png', rarity: 5 })
  const fixed = result.activities.find(item => item.title === '幻想真境剧诗')
  assert.deepEqual(fixed.progress, { current: 9, total: 12 })
  assert.equal(result.activities.find(item => item.title === '未开启活动').status, 'upcoming')
  assert.equal(result.version, '7.2')
})

test('normalizes the Star Rail get_act_calender payload', () => {
  const data = {
    cur_game_version: '4.7',
    act_list: [
      {
        id: 21,
        name: '剧场版绒绒号：欢闹厨房',
        act_type: 'ActivityTypeOther',
        time_info: { start_time: '2026-11-09 04:00:00', end_time: '2026-12-23 03:59:59' },
        total_progress: 60,
        current_progress: 20,
        reward_list: [{ name: '星琼', num: 1200, rarity: 5, icon: 'jade.png' }],
      },
      {
        id: 22,
        name: '异器盈界',
        act_type: 'ActivityTypeDouble',
        act_status: 'DoubleRewardActStatusUnopened',
        time_info: { start_time: '2026-12-11 04:00:00', end_time: '2026-12-23 03:59:59' },
      },
      {
        id: 23,
        name: '已经结束',
        time_info: { start_time: '2026-11-01 04:00:00', end_time: '2026-12-05 03:59:59' },
      },
      { id: 24, name: '货币战争', act_status: 'RogueTournActStatusProgress', time_info: {} },
    ],
    challenge_list: [{
      group_id: 2028,
      name_mi18n: '虚事成理',
      challenge_type: 'ChallengeTypeStory',
      time_info: { start_time: '2026-11-30 04:00:00', end_time: '2027-01-11 03:59:59' },
      total_progress: 12,
      current_progress: 11,
      reward_list: [{ name: '星琼', num: 900, rarity: 5, icon: 'jade.png' }],
    }, {
      group_id: 2029,
      name_mi18n: '物竞天择',
      challenge_type: 'ChallengeTypeChasm',
      time_info: { start_time: '2026-11-02 04:00:00', end_time: '2026-12-14 03:59:59' },
      total_progress: 36,
      current_progress: 33,
    }],
    avatar_card_pool_list: [{
      id: '105',
      name: '愚戏众星',
      type: 'CardPoolRole',
      version: '4.7',
      time_info: { start_time: '2026-11-11 10:00:00', end_time: '2026-12-22 15:00:00' },
      avatar_list: [{ item_name: '星神★阿哈', icon_url: 'avatar.png', rarity: '5' }],
    }],
    equip_card_pool_list: [{
      id: '106',
      name: '流光定影',
      type: 'CardPoolEquipment',
      version: '4.7',
      time_info: { start_time: '2026-11-11 10:00:00', end_time: '2026-12-22 15:00:00' },
      equip_list: [{ item_name: '当第一声「阿哈」响起', item_url: 'cone.png', rarity: '5' }],
    }],
  }

  const result = normalizeSrCalendar(data, NOW)
  assert.equal(result.version, '4.7')
  assert.deepEqual(result.pools.map(pool => pool.typeLabel), ['角色跃迁', '光锥跃迁'])
  assert.equal(result.pools[0].members[0].name, '星神★阿哈')
  assert.equal(result.pools[1].members[0].icon, 'cone.png')

  assert.equal(result.activities.some(item => item.title === '已经结束'), false)
  assert.equal(result.activities.some(item => item.title === '货币战争'), false)
  const act = result.activities.find(item => item.title === '剧场版绒绒号：欢闹厨房')
  assert.equal(act.status, 'active')
  assert.deepEqual(act.progress, { current: 20, total: 60 })
  const challenge = result.activities.find(item => item.title === '虚事成理')
  assert.equal(challenge.typeLabel, '虚构叙事')
  assert.deepEqual(challenge.progress, { current: 11, total: 12 })
  assert.equal(result.activities.find(item => item.title === '物竞天择').typeLabel, '混沌回忆')
  assert.equal(result.activities.find(item => item.title === '异器盈界').status, 'upcoming')
})

test('builds the display view with status, countdown and member ranks', () => {
  const result = normalizeGsCalendar({
    act_list: [{
      id: 1,
      name: '进行中活动',
      start_time: parts('2026-12-01 10:00:00'),
      end_time: parts('2026-12-12 03:59:59'),
      reward_list: [{ name: '原石', num: 450, rarity: 5 }],
    }],
    avatar_card_pool_list: [{
      pool_id: 1,
      pool_name: '角色活动祈愿',
      version_name: '7.2',
      start_time: parts('2026-12-01 18:00:00'),
      end_time: parts('2026-12-15 14:59:59'),
      avatars: [{ name: '五星角色', icon: 'a.png', rarity: 5 }],
    }],
    weapon_card_pool_list: [{
      pool_id: 2,
      pool_name: '武器活动祈愿',
      version_name: '7.2',
      start_time: parts('2026-12-16 18:00:00'),
      end_time: parts('2026-12-31 14:59:59'),
      weapon: [{ name: '五星武器', icon: 'w.png', rarity: 4 }],
    }],
  }, NOW)
  const view = buildActivityCalendarView({
    ...result,
    uid: '123456',
    serverName: '天空岛',
  }, new Date(NOW))

  assert.equal(view.uid, '123456')
  assert.equal(view.pools[0].statusText, '进行中')
  assert.match(view.pools[0].countdownText, /后结束$/)
  assert.equal(view.pools[0].members[0].rankText, '5★')
  assert.equal(view.pools[0].members[0].grade, 's')
  assert.equal(view.pools[1].statusText, '即将开始')
  assert.match(view.pools[1].countdownText, /后开启$/)
  assert.equal(view.pools[1].members[0].rankText, '4★')
  assert.equal(view.pools[1].members[0].grade, 'a')
  assert.equal(view.activities[0].progressText, '')
  assert.equal(view.activities[0].rewards[0].num, 450)
  assert.equal(view.active, 2)
  assert.equal(view.upcoming, 1)
})
