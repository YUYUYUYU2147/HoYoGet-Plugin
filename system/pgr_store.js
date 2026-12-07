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

export function setBinding(qq, { uid, token, serverId, name } = {}) {
  const k = keyOf(qq)
  if (!k) return false
  const all = readAll()
  all[k] = {
    uid: String(uid || ''),
    token: String(token || ''),
    serverId: String(serverId || '1000'),
    name: String(name || ''),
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

/** 所有已绑定账号（供统计/排名等扩展使用） */
export function listBindings() {
  return Object.entries(readAll()).map(([qq, v]) => ({ qq, ...v }))
}
