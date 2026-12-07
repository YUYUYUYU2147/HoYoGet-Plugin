/**
 * 战双帕弥什（PGR）绑定存储。
 *
 * 每个 QQ 存一条绑定：{ uid, token, serverId, name, updatedAt }。
 * token 属于敏感凭证，文件在 data/pgr/users.json（data/ 已被 .gitignore 忽略，不入库）。
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const DIR = path.join(ROOT, 'data', 'pgr')
const FILE = path.join(DIR, 'users.json')

function readAll() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'))
    return d && typeof d === 'object' ? d : {}
  } catch {
    return {}
  }
}
function writeAll(all) {
  fs.mkdirSync(DIR, { recursive: true })
  fs.writeFileSync(FILE, JSON.stringify(all, null, 2), 'utf8')
}

const keyOf = (qq) => String(qq || '').replace(/[^\d]/g, '')

export function getBinding(qq) {
  const k = keyOf(qq)
  if (!k) return null
  const all = readAll()
  return all[k] || null
}

export function setBinding(qq, { uid, token, serverId, name, kuroUserId, autoSign } = {}) {
  const k = keyOf(qq)
  if (!k) return false
  const all = readAll()
  const prev = all[k] || {}
  all[k] = {
    uid: String(uid || ''),
    token: String(token || ''),
    serverId: String(serverId || '1000'),
    name: String(name || ''),
    // 重新绑定时如果这次没取到库街区 userId，保留旧值，别把它清空
    kuroUserId: String(kuroUserId ?? prev.kuroUserId ?? ''),
    autoSign: autoSign === undefined ? prev.autoSign !== false : autoSign !== false,
    updatedAt: Date.now(),
  }
  writeAll(all)
  return true
}

export function delBinding(qq) {
  const k = keyOf(qq)
  if (!k) return false
  const all = readAll()
  if (!all[k]) return false
  delete all[k]
  writeAll(all)
  return true
}

/** 只更新部分字段（如 kuroUserId / autoSign），不会丢掉其它绑定信息 */
export function patchBinding(qq, patch = {}) {
  const k = keyOf(qq)
  if (!k) return null
  const all = readAll()
  if (!all[k]) return null
  all[k] = { ...all[k], ...patch, updatedAt: Date.now() }
  writeAll(all)
  return all[k]
}

/** 所有已绑定账号（供统计/排名等扩展使用） */
export function listBindings() {
  return Object.entries(readAll()).map(([qq, v]) => ({ qq, ...v }))
}
