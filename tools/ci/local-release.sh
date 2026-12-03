#!/usr/bin/env bash
# 本地定时发布（方案 B）：准备 CHANGELOG/版本 -> 推 release/<version> 分支 -> 开 PR。
# 后续的 check -> auto merge -> tag -> Release 由云端 workflow 完成，本脚本不直接改 v3。
#
# 用法：
#   tools/ci/local-release.sh           # 正式执行
#   tools/ci/local-release.sh --dry     # 干跑：只生成并打印，不提交不推送
#
# 依赖：git（HTTPS + credential.helper=store 已存 token）、node、curl。
# 定时：见文末 crontab 注释（北京时间 0 点）。
set -euo pipefail

# cron 环境精简，显式补 PATH / HOME，避免 git/curl/node 找不到
export PATH=/usr/local/bin:/usr/bin:/bin:/usr/local/sbin:/usr/sbin:/sbin
export HOME="${HOME:-/root}"

# 支持用 LOCAL_RELEASE_REPO 指定仓库（脚本被拷到 ~/.local/bin 时 $0 不指向仓库）
REPO_DIR="${LOCAL_RELEASE_REPO:-$(cd "$(dirname "$0")/../.." && pwd)}"
cd "$REPO_DIR"

DRY=0
[ "${1:-}" = "--dry" ] && DRY=1

# 单实例锁 + 日志（cron 并发/重入保护）
LOCK="${LOCAL_RELEASE_LOCK:-/tmp/hoyoget-local-release.lock}"
LOG="${LOCAL_RELEASE_LOG:-$HOME/.local/state/hoyoget-local-release.log}"
mkdir -p "$(dirname "$LOG")"
exec 9>"$LOCK"
if ! flock -n 9; then
  echo "[local-release] $(date '+%F %T') 已有实例在跑，跳过" >>"$LOG" 2>&1
  exit 0
fi
if [ "$DRY" != "1" ]; then
  exec >>"$LOG" 2>&1
fi

log() { printf '[local-release] %s %s\n' "$(date '+%F %T')" "$*"; }

# 默认分支从远程读取（本仓库为 v3）
DEFAULT_BRANCH="$(git symbolic-ref --short refs/remotes/origin/HEAD 2>/dev/null | sed 's#^origin/##' || true)"
[ -n "$DEFAULT_BRANCH" ] || DEFAULT_BRANCH="v3"
REPO_SLUG="$(git remote get-url origin | sed -E 's#.*github\.com[:/]([^/]+/[^/.]+)(\.git)?#\1#')"

log "repo=$REPO_SLUG default=$DEFAULT_BRANCH 当前分支=$(git rev-parse --abbrev-ref HEAD)"

# 1. 同步最新默认分支；有未提交改动则中止（避免把工作区脏改混进发布）
git fetch origin --quiet
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  log "工作区有未提交改动，终止（先清理后再跑）"; exit 1
fi
git checkout "$DEFAULT_BRANCH" --quiet
git pull --ff-only origin "$DEFAULT_BRANCH" --quiet || true

# 2. 生成 CHANGELOG 与版本号（release.mjs prepare 会改 CHANGELOG.md 与 package.json）
VERSION="$(node tools/ci/release.mjs version)"
BRANCH="release/${VERSION}"
log "版本 v${VERSION} 分支 ${BRANCH}"

# 一天一版：当天版本 tag 已存在则说明今天已发布过，跳过（避免同版本重复 CHANGELOG/tag 冲突）
if git rev-parse "v${VERSION}" >/dev/null 2>&1; then
  log "v${VERSION} 已发布（tag 已存在），今日跳过"
  exit 0
fi

SUMMARY_FILE="$(mktemp)"
export RELEASE_SUMMARY_FILE="$SUMMARY_FILE"
node tools/ci/release.mjs prepare

if git diff --quiet -- CHANGELOG.md package.json; then
  log "无变更（已是最新发布内容），退出"; exit 0
fi

if [ "$DRY" = "1" ]; then
  log "[dry] 生成内容预览："
  git --no-pager diff -- CHANGELOG.md package.json | head -60
  git checkout -- CHANGELOG.md package.json 2>/dev/null || true
  exit 0
fi

# 3. 建/复用 release 分支并提交
git checkout -B "$BRANCH" --quiet
git add CHANGELOG.md package.json
# 已在默认分支，提交信息用与云端一致的前缀，便于 release-tag 识别（squash 后也会用 PR 标题）
if [ -s "$SUMMARY_FILE" ]; then
  git -c user.name="local-release-bot" -c user.email="local-release-bot@users.noreply.github.com" commit -q -F "$SUMMARY_FILE"
  rm -f "$SUMMARY_FILE"
else
  git -c user.name="local-release-bot" -c user.email="local-release-bot@users.noreply.github.com" commit -q -m "chore(release): v${VERSION}"
fi
git push --force origin "$BRANCH"

# 4. 用 GitHub API 开 PR（已存在则复用），并开启 squash 自动合并
TOKEN="$(grep -m1 'github.com' "$HOME/.git-credentials" | sed -E 's#https://([^@]*)@github.com#\1#')"
U="$(echo "$TOKEN" | cut -d: -f1)"; P="$(echo "$TOKEN" | cut -d: -f2)"
[ -n "$P" ] && AUTH="$U:$P" || AUTH="$U"
API="https://api.github.com/repos/${REPO_SLUG}"

EXIST="$(curl -s -u "$AUTH" "${API}/pulls?head=${REPO_SLUG%%/*}:${BRANCH}&state=open" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const a=JSON.parse(s);console.log(a[0]?.number||"")}catch{console.log("")}})')"

if [ -z "$EXIST" ]; then
  BODY="自动发布 PR（本地定时）：按 Conventional Commits 汇总自上个 tag 以来的提交，版本 v${VERSION}。"
  EXIST="$(curl -s -u "$AUTH" -X POST "${API}/pulls" \
    -H 'Accept: application/vnd.github+json' \
    -d "{\"title\":\"chore(release): v${VERSION}\",\"head\":\"${BRANCH}\",\"base\":\"${DEFAULT_BRANCH}\",\"body\":\"${BODY}\"}" \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.number||("ERR:"+(j.message||s).slice(0,120)))}catch{console.log("")}})')"
  log "创建 PR #${EXIST}"
else
  log "复用已有 PR #${EXIST}"
fi

# 通过 GraphQL 开启 squash 自动合并：等 required checks 通过后云端自动合并（不直接合并，保留门禁）。
if printf '%s' "$EXIST" | grep -Eq '^[0-9]+$'; then
  PR_ID="$(curl -s -u "$AUTH" "${API}/pulls/${EXIST}" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).node_id||"")}catch{console.log("")}})')"
  if [ -n "$PR_ID" ]; then
    GQL="{\"query\":\"mutation(\\$id:ID!){enablePullRequestAutoMerge(input:{pullRequestId:\\$id,mergeMethod:SQUASH}){pullRequest{number}}}\",\"variables\":{\"id\":\"$PR_ID\"}}"
    R="$(curl -s -u "$AUTH" -X POST https://api.github.com/graphql -H 'Content-Type: application/json' -d "$GQL" \
      | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.errors?("ERR:"+JSON.stringify(j.errors).slice(0,140)):("auto-merge on #"+(j.data?.enablePullRequestAutoMerge?.pullRequest?.number||"?")))}catch{console.log("")}})')"
    log "$R"
  fi
fi

# 收尾：切回默认分支，避免本地停在 release 分支上影响后续提交
git checkout "$DEFAULT_BRANCH" --quiet 2>/dev/null || true

log "完成：v${VERSION} -> ${BRANCH}，PR 已就绪，等待云端 check/合并/tag"
