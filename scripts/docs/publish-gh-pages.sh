#!/usr/bin/env bash
# 把构建好的文档站发布到 gh-pages 分支。
#
# 为什么用分支而不是 Pages 的 artifact 部署：artifact 每次都是整份替换，历史版本快照
# 会被一并抹掉。分支式发布天然累积，旧版本链接才能在多次发布后依然可访问。
#
# 环境变量：
#   DOCS_DIR        构建产物目录，默认 docs-dist
#   DOCS_BRANCH     目标分支，默认 gh-pages
#   CURRENT_VERSION 当前站点版本（写进 versions.json 的 current）
#   版本快照由构建阶段产出（build.mjs 的 DOCS_SNAPSHOT_VERSION），本脚本只把它们累积进分支。
#   GH_TOKEN        推送凭据；本地测试可用 DOCS_REMOTE_URL + DOCS_DRY_RUN=1
set -euo pipefail

DOCS_DIR="${DOCS_DIR:-docs-dist}"
TARGET_BRANCH="${DOCS_BRANCH:-gh-pages}"
CURRENT_VERSION="${CURRENT_VERSION:-0.0.0}"

if [ ! -f "$DOCS_DIR/index.html" ]; then
  echo "[publish] 缺少构建产物：$DOCS_DIR/index.html" >&2
  exit 1
fi
DOCS_DIR="$(cd "$DOCS_DIR" && pwd)"

if [ -n "${DOCS_REMOTE_URL:-}" ]; then
  REMOTE_URL="$DOCS_REMOTE_URL"
elif [ -n "${GITHUB_REPOSITORY:-}" ]; then
  TOKEN="${GH_TOKEN:-${GITHUB_TOKEN:-}}"
  # GITHUB_SERVER_URL 自带 scheme，拼令牌地址前必须先剥掉；否则会拼成
  # https://x-access-token:…@https://github.com/… 这种解析不了的地址（CI 上一路 128）。
  SERVER="${GITHUB_SERVER_URL:-https://github.com}"
  SERVER="${SERVER#http://}"
  SERVER="${SERVER#https://}"
  if [ -n "$TOKEN" ]; then
    REMOTE_URL="https://x-access-token:${TOKEN}@${SERVER}/${GITHUB_REPOSITORY}.git"
  else
    REMOTE_URL="https://${SERVER}/${GITHUB_REPOSITORY}.git"
  fi
else
  echo "[publish] 需要 DOCS_REMOTE_URL 或 GITHUB_REPOSITORY" >&2
  exit 1
fi

work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

# 浅克隆已有站点；分支还不存在时从空仓库起步，避免把主仓库历史带进来。
if git clone --depth 1 --branch "$TARGET_BRANCH" "$REMOTE_URL" "$work/site" >/dev/null 2>&1; then
  echo "[publish] 复用已有分支 $TARGET_BRANCH"
else
  echo "[publish] $TARGET_BRANCH 不存在，创建空分支"
  mkdir -p "$work/site"
  git -C "$work/site" init -q
  git -C "$work/site" remote add origin "$REMOTE_URL"
  git -C "$work/site" checkout -q -b "$TARGET_BRANCH"
fi

cd "$work/site"

# 保留已发布的历史快照目录 v<version>/，其余内容整体替换。
mkdir -p "$work/keep"
# 注意：BSD/GNU 的 cp 对 "v1.0/" 这种带尾斜杠的源会把内容摊平进目标目录，
# 必须去掉尾斜杠，快照目录才会作为子目录保留下来。
for dir in v*/; do
  [ -d "$dir" ] || continue
  cp -a "${dir%/}" "$work/keep/"
done

find . -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
# 先铺历史快照，再铺本次构建：同一版本被重建时，新产物必须赢过旧副本，
# 反过来会把刚修好的页面用旧快照盖回去（root 修了、/v<version>/ 还是旧的）。
cp -a "$work/keep/." .
cp -a "$DOCS_DIR/." .

node -e '
  const fs = require("node:fs")
  const current = process.argv[1]
  const versions = fs.readdirSync(".")
    .filter((name) => /^v\d/.test(name) && fs.statSync(name).isDirectory())
    .map((name) => name.slice(1))
  const all = Array.from(new Set([current, ...versions]))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  fs.writeFileSync("versions.json", JSON.stringify({ current, versions: all }, null, 2) + "\n")
  console.log("[publish] versions.json -> " + all.join(", "))
' "$CURRENT_VERSION"

git add -A
if git diff --cached --quiet; then
  echo "[publish] 内容无变化，跳过提交"
  exit 0
fi

git -c user.name="github-actions[bot]" \
    -c user.email="41898282+github-actions[bot]@users.noreply.github.com" \
    commit -q -m "docs: publish $CURRENT_VERSION"
if [ "${DOCS_DRY_RUN:-}" = "1" ]; then
  echo "[publish] DRY RUN：已生成提交，未推送"
  exit 0
fi
git push -q origin "HEAD:$TARGET_BRANCH"
echo "[publish] 已推送 $TARGET_BRANCH"
