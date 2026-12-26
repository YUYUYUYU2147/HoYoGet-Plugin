#!/usr/bin/env node
/**
 * 自动发布辅助脚本。
 *
 * 用法（在仓库根执行）：
 *   node tools/ci/release.mjs prepare   # 收集自上个 tag 以来的提交，按 Conventional
 *                                       # Commits 分类生成 CHANGELOG 段落，计算日期版本号，
 *                                       # 写回 CHANGELOG.md 与 package.json（供发布 PR 使用）
 *   node tools/ci/release.mjs version   # 仅打印本次日期版本号，如 2026.12.4
 *   node tools/ci/release.mjs changes   # 仅打印将被写入 CHANGELOG 的段落（预览）
 *
 * 版本号采用「日期版本」：v<YYYY.M.D>（UTC 日期）。发布 PR 合并后由 workflow 打同名 tag。
 *
 * Conventional Commits 分类：
 *   feat → 新功能 / fix → 修复 / perf → 性能 / refactor → 重构
 *   docs → 文档 / test → 测试 / build → 构建 / ci → 持续集成
 *   style → 样式 / chore → 杂项 / revert → 回滚
 * 其它不匹配的归入「其它」。
 */
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const CHANGELOG = path.join(ROOT, 'CHANGELOG.md')
const PKG = path.join(ROOT, 'package.json')

const git = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()

/** 今天的日期版本号：v<YYYY.M.D>，按北京时间（UTC+8）算，避免凌晨（UTC 前一天）算成前一天 */
function dateVersion(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 3600 * 1000)
  const y = bj.getUTCFullYear()
  const m = bj.getUTCMonth() + 1
  const d = bj.getUTCDate()
  return `${y}.${m}.${d}`
}

/** 判断某版本 tag 是否已存在（用于当日去重：一天只发一次） */
function tagExists(version) {
  try {
    git(['rev-parse', '--verify', '--quiet', `refs/tags/v${version}`])
    return true
  } catch {
    return false
  }
}

/** 上一个 tag（不存在则返回空串，表示首次发布） */
function lastTag() {
  try {
    const out = git(['tag', '--sort=-creatordate'])
    return out ? out.split('\n')[0] : ''
  } catch {
    return ''
  }
}

/** 自上个 tag 以来的提交（hash ⇥ subject），首次发布则取最近 100 条 */
function collectCommits() {
  const range = lastTag() ? `${lastTag()}..HEAD` : 'HEAD'
  const args = ['log', '--no-merges', '--format=%H%x1f%s']
  if (!lastTag()) args.push('-n', '100')
  args.push(range)
  const out = git(args)
  if (!out) return []
  return out.split('\n').filter(Boolean).map((line) => {
    const [hash, subject] = line.split('\x1f')
    return { hash, subject: subject || '' }
  })
}

// Conventional Commits：type(scope)!: desc
const CC_RE = /^([a-z]+)(?:\(([^)]+)\))?(!)?:\s*(.+)$/i

const TYPE_LABEL = {
  feat: '新功能', fix: '修复', perf: '性能', refactor: '重构',
  docs: '文档', test: '测试', build: '构建', ci: '持续集成',
  style: '样式', chore: '杂项', revert: '回滚',
}
// 分类在 CHANGELOG 里的展示顺序（feat/fix 优先）
const TYPE_ORDER = ['feat', 'fix', 'perf', 'refactor', 'docs', 'test', 'build', 'ci', 'style', 'chore', 'revert', 'other']

function classify(commits) {
  const buckets = new Map()
  for (const c of commits) {
    // 去掉标题开头的 emoji / 符号（如「🐛 fix(攻略): …」），再按 CC 解析
    const cleaned = c.subject.replace(/^[^\p{L}\p{N}]+/u, '').trim()
    const m = cleaned.match(CC_RE)
    const type = m ? m[1].toLowerCase() : 'other'
    const scope = m?.[2] || ''
    const breaking = !!m?.[3]
    const desc = m ? m[4] : cleaned
    const t = TYPE_LABEL[type] ? type : 'other'
    if (!buckets.has(t)) buckets.set(t, [])
    buckets.get(t).push({ scope, desc, breaking, short: c.hash.slice(0, 7) })
  }
  return buckets
}

function buildChangelogSection(version, commits) {
  const buckets = classify(commits)
  const lines = [`## v${version}`, '']
  const date = version.split('.').join('-')
  const pad = (n) => String(n).padStart(2, '0')
  const [y, m, d] = version.split('.').map(Number)
  lines.push(`更新日期 ${y}-${pad(m)}-${pad(d)}`, '')
  if (!commits.length) {
    lines.push('本次无新增提交。', '')
    return lines.join('\n')
  }
  for (const type of TYPE_ORDER) {
    const items = buckets.get(type)
    if (!items || !items.length) continue
    const label = type === 'other' ? '其它' : TYPE_LABEL[type]
    lines.push(`### ${label}`, '')
    for (const it of items) {
      const scope = it.scope ? `**${it.scope}**：` : ''
      const bang = it.breaking ? '**（破坏性变更）** ' : ''
      lines.push(`- ${bang}${scope}${it.desc}（${it.short}）`)
    }
    lines.push('')
  }
  return lines.join('\n')
}

function writePrepare(version, section) {
  // 更新 package.json version
  const pkg = JSON.parse(fs.readFileSync(PKG, 'utf8'))
  pkg.version = version
  fs.writeFileSync(PKG, JSON.stringify(pkg, null, 2) + '\n')

  // 插入到「## 未发布」块之后；没有锚点则插在标题说明后
  let md = fs.readFileSync(CHANGELOG, 'utf8')
  const anchor = '## 未发布'
  const idx = md.indexOf(anchor)
  if (idx >= 0) {
    // 跳过「## 未发布」这一行以及紧随的空行/日期行，直接插在其后
    const afterAnchor = md.indexOf('\n', idx) + 1
    md = md.slice(0, afterAnchor) + '\n' + section + '\n' + md.slice(afterAnchor).replace(/^\n+/, '')
  } else {
    // 插在文件头部说明后的第一处分节前
    const firstH2 = md.indexOf('\n## ')
    if (firstH2 >= 0) md = md.slice(0, firstH2 + 1) + '\n' + section + '\n' + md.slice(firstH2 + 1)
    else md = md + '\n' + section + '\n'
  }
  fs.writeFileSync(CHANGELOG, md)
}

function main() {
  const cmd = process.argv[2] || 'version'
  const version = dateVersion()
  if (cmd === 'version') {
    process.stdout.write(version)
    return
  }
  const commits = collectCommits()
  const section = buildChangelogSection(version, commits)
  if (cmd === 'changes') {
    process.stdout.write(section)
    return
  }
  if (cmd === 'prepare') {
    // 当日去重：北京时间当天已有 v<日期> tag 就跳过（push 与 schedule 都触发时也只发一次）
    if (tagExists(version)) {
      if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nskipped=true\n`)
      }
      process.stdout.write(`v${version} 今日已发布（tag 已存在），跳过\n`)
      return
    }
    // 自上个 tag 以来没有任何新提交时不要发布：不 bump 版本、不写「本次无新增提交」的
    // CHANGELOG 占位段、更不能开空发布 PR/打空 tag。
    if (!commits.length) {
      if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nskipped=true\n`)
      }
      process.stdout.write(`自上个 tag 以来无新提交，跳过发布 v${version}\n`)
      return
    }
    // 已经合并进默认分支但 tag 还没打上（release-tag 与 prepare 在同一个 push 上并行，
    // 存在几秒的竞态窗口）：版本号与 CHANGELOG 段落都已就位，直接跳过，避免重复插入。
    const mergedPkgVersion = JSON.parse(fs.readFileSync(PKG, 'utf8')).version
    if (mergedPkgVersion === version && fs.readFileSync(CHANGELOG, 'utf8').includes(`## v${version}`)) {
      if (process.env.GITHUB_OUTPUT) {
        fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nskipped=true\n`)
      }
      process.stdout.write(`v${version} 已合并，等待 release-tag 打 tag，跳过\n`)
      return
    }
    writePrepare(version, section)
    // 输出给 workflow 读取
    if (process.env.GITHUB_OUTPUT) {
      fs.appendFileSync(process.env.GITHUB_OUTPUT, `version=${version}\nskipped=false\n`)
    }
    // 生成提交正文（供 git commit -F 使用）：版本、提交数、分类统计
    if (process.env.RELEASE_SUMMARY_FILE) {
      const buckets = classify(commits)
      const stat = TYPE_ORDER
        .filter((t) => buckets.get(t)?.length)
        .map((t) => `${t === 'other' ? '其它' : TYPE_LABEL[t]} ${buckets.get(t).length}`)
        .join('、')
      const body = [
        `chore(release): v${version}`,
        '',
        `版本 v${version}：自上个 tag 以来共 ${commits.length} 条提交${stat ? '（' + stat + '）' : ''}。`,
        '',
        '本提交由发布流程自动生成：按 Conventional Commits 分类整理的 CHANGELOG，',
        '以及 package.json 的版本号更新。合并后自动打 tag 并创建 GitHub Release。',
      ].join('\n')
      fs.writeFileSync(process.env.RELEASE_SUMMARY_FILE, body + '\n')
    }
    process.stdout.write(`prepared v${version}（${commits.length} 条提交）\n`)
    return
  }
  console.error(`未知子命令：${cmd}`)
  process.exit(1)
}

main()
