import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { collectCnScheduleData } from '../tools/bh3_cn_schedule_source.mjs'

const postHtml = `<div data-post="Seele_Leaks/123"><div class="tgme_widget_message_text">HI 3 7.3 崩坏3 超弦空间 怯火-高危区 虚树神骸-神秘主义</div></div>`

test('retries a failed Telegram request and continues to save parsed schedule data', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bh3-schedule-'))
  let requests = 0
  try {
    const record = await collectCnScheduleData({
      outDir,
      terms: ['超弦空间'],
      retries: 1,
      retryDelayMs: 0,
      fetchImpl: async () => {
        requests++
        if (requests === 1) throw new Error('temporary timeout')
        return { ok: true, text: async () => postHtml }
      },
    })
    assert.equal(requests, 2)
    assert.equal(record.posts[0].postId, 123)
    assert.deepEqual(record.failedQueries, [])
    assert.ok(await fs.stat(path.join(outDir, 'latest-data.json')))
  } finally {
    await fs.rm(outDir, { recursive: true, force: true })
  }
})

test('keeps results from healthy search terms when another term remains unavailable', async () => {
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'bh3-schedule-'))
  try {
    const record = await collectCnScheduleData({
      outDir,
      terms: ['超弦空间', '记忆战场'],
      retries: 0,
      retryDelayMs: 0,
      fetchImpl: async url => {
        if (url.includes(encodeURIComponent('超弦空间'))) throw new Error('temporary timeout')
        return { ok: true, text: async () => postHtml }
      },
    })
    assert.equal(record.posts[0].postId, 123)
    assert.equal(record.failedQueries.length, 1)
    assert.match(record.failedQueries[0], /^超弦空间:/)
  } finally {
    await fs.rm(outDir, { recursive: true, force: true })
  }
})

test('reports all source failures after bounded retries', async () => {
  await assert.rejects(() => collectCnScheduleData({
    outDir: path.join(os.tmpdir(), `bh3-schedule-no-write-${Date.now()}`),
    terms: ['超弦空间', '记忆战场'],
    retries: 1,
    retryDelayMs: 0,
    fetchImpl: async () => { throw new Error('Connect Timeout Error') },
  }), /访问排期数据源失败（已重试 1 次）/)
})
