import assert from 'node:assert/strict'
import test from 'node:test'
import { BH3_VALKYRIE_DETAIL_RULE, BH3_VALKYRIE_LIST_RULE, parseBh3ValkyrieDetailCommand } from '../system/bh3_command_rules.js'
import { bh3CharactersUrl, normalizeBh3Valkyrie, resolveBh3Valkyrie, sortBh3Valkyries } from '../system/bh3_valkyrie.js'

test('accepts the standalone prefixed Valkyrie roster command and existing aliases', () => {
  assert.equal(BH3_VALKYRIE_LIST_RULE.test('！女武神列表'), true)
  assert.equal(BH3_VALKYRIE_LIST_RULE.test('!女武神列表 2'), true)
  assert.equal(BH3_VALKYRIE_LIST_RULE.exec('！女武神列表 3')?.[1], '3')
  assert.equal(BH3_VALKYRIE_LIST_RULE.test('#崩三女武神列表'), true)
  assert.equal(BH3_VALKYRIE_LIST_RULE.test('崩三装甲列表'), true)
  assert.equal(BH3_VALKYRIE_LIST_RULE.test('女武神列表'), false)
})

test('accepts a prefixed Valkyrie name-panel shortcut and the full command', () => {
  const shortcut = BH3_VALKYRIE_DETAIL_RULE.exec('！死生之律者面板')
  assert.equal(shortcut?.[2], '死生之律者')
  assert.equal(BH3_VALKYRIE_DETAIL_RULE.exec('!死生之律者面板 123456')?.[3], '123456')
  assert.equal(BH3_VALKYRIE_DETAIL_RULE.exec('#崩三女武神面板 死生之律者')?.[1], '死生之律者')
  assert.deepEqual(parseBh3ValkyrieDetailCommand('！死生之律者面板'), {
    roleQuery: '死生之律者',
    uid: '',
    shortcut: true,
  })
  assert.deepEqual(parseBh3ValkyrieDetailCommand('#崩三女武神面板 死生之律者 123456'), {
    roleQuery: '死生之律者',
    uid: '123456',
    shortcut: false,
  })
  assert.deepEqual(parseBh3ValkyrieDetailCommand('！死生之律者面板 123456'), {
    roleQuery: '死生之律者',
    uid: '123456',
    shortcut: true,
  })
})

test('builds the captured official characters endpoint with encoded query values', () => {
  const url = new URL(bh3CharactersUrl('268414253', 'pc01'))

  assert.equal(url.hostname, 'act-api-takumi.mihoyo.com')
  assert.equal(url.pathname, '/game_record/appv2/honkai3rd/api/characters')
  assert.equal(url.searchParams.get('role_id'), '268414253')
  assert.equal(url.searchParams.get('server'), 'pc01')
})

test('normalizes the official Valkyrie equipment response for the panel', () => {
  const card = normalizeBh3Valkyrie({
    is_chosen: true,
    character: {
      avatar: {
        id: '2202',
        name: '真我·人之律者',
        star: 5,
        level: 80,
        attribute_id: 2,
        sec_part_icon: 'https://example.test/elysia-icon.png',
        image_path: 'https://example.test/elysia-scene-hd.png',
        large_background_path: 'https://example.test/elysia-art.png',
      },
      weapon: {
        id: 510304,
        name: '无瑕之眷·册礼',
        rarity: 6,
        level: 65,
        homology_level: 1,
        icon: 'https://example.test/bow.png',
      },
      stigmatas: [
        { id: 35894, name: '梭伦(上)', rarity: 5, level: 50, icon: 'https://example.test/top.png' },
        { id: 0, name: '', rarity: 0, level: 0, icon: '' },
        { id: 35914, name: '梭伦(下)', rarity: 5, level: 50, icon: 'https://example.test/bottom.png' },
      ],
      costumes: [
        { name: '春好桃夭', icon: 'https://example.test/costume.png' },
        { name: '', icon: '' },
      ],
    },
  })

  assert.equal(card.id, '2202')
  assert.equal(card.rank, 'SSS')
  assert.equal(card.attribute, '异能')
  assert.equal(card.attributeClass, 'psy')
  assert.equal(card.attributeIcon, 'bh3_异能.svg')
  assert.equal(card.chosen, true)
  assert.equal(card.portrait, 'https://example.test/elysia-scene-hd.png')
  assert.equal(card.weapon.homologyLevel, 1)
  assert.deepEqual(card.stigmatas.map(({ slot, name, empty }) => ({ slot, name, empty })), [
    { slot: '上', name: '梭伦', empty: false },
    { slot: '中', name: '', empty: true },
    { slot: '下', name: '梭伦', empty: false },
  ])
  assert.deepEqual(card.costumes.map(costume => costume.name), ['春好桃夭'])
})

test('resolves a Valkyrie by name, armor id, and roster index', () => {
  const cards = sortBh3Valkyries([
    { character: { avatar: { id: '2202', name: '真我·人之律者', star: 5, level: 80 } } },
    { character: { avatar: { id: '612', name: '识之律者', star: 5, level: 80 } } },
  ])

  assert.equal(resolveBh3Valkyrie(cards, '真我人之律者')?.id, '2202')
  assert.equal(resolveBh3Valkyrie(cards, '612')?.name, '识之律者')
  assert.equal(resolveBh3Valkyrie(cards, '2')?.id, '612')
})

test('resolves Valkyries through the existing BH3 role alias table', () => {
  const cards = [
    { character: { avatar: { id: '2501', name: '嗨♪爱愿妖精♥', star: 5, level: 80 } } },
  ].map(item => sortBh3Valkyries([item])[0])
  const aliases = {
    '嗨♪爱愿妖精♥': ['嗨♪爱愿妖精♥', '星辰爱莉希雅', '星辰爱莉'],
  }

  assert.equal(resolveBh3Valkyrie(cards, '星辰爱莉', aliases)?.name, '嗨♪爱愿妖精♥')
})
