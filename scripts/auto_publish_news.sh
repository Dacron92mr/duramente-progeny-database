#!/bin/bash
# No arguments prints a draft. Only a checked external file can authorize a push.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
repo=$(cd "$(dirname "$0")/.." && pwd -P)
if [[ $# == 0 ]]; then exec python3 "$repo/scripts/publish_ready.py"; fi
if [[ $# != 2 || "$1" != --approved || ! -f "$2" ]]; then
  echo '用法：bash scripts/auto_publish_news.sh --approved /path/to/reviewed.json' >&2
  exit 2
fi
approved=$(python3 -c 'import pathlib,sys;print(pathlib.Path(sys.argv[1]).resolve())' "$2")
cd "$repo"
[[ "$approved" != "$repo/"* && $(git branch --show-current) == main && -z $(git status --porcelain) ]] || {
  echo '请在干净的 main 上运行，并将审核文件放在仓库外。' >&2
  exit 1
}
git fetch --quiet origin refs/heads/main
base=$(git rev-parse HEAD)
[[ "$base" == "$(git rev-parse FETCH_HEAD)" ]] || { echo '请先同步 main，再核对最新候选。' >&2; exit 1; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
stage="$tmp/checkout"
git clone -q --no-hardlinks --single-branch -b main "$repo" "$stage"
[[ $(git -C "$stage" rev-parse HEAD) == "$base" ]]
git -C "$stage" config user.name "$(git config user.name)"
git -C "$stage" config user.email "$(git config user.email)"
(
  cd "$stage"
  python3 scripts/publish_ready.py --approved "$approved"
  python3 -m unittest discover -s scripts/tests -q
  node --test tests/*.test.mjs
  git add -- data .github/sync
  git diff --cached --check
  git commit -qm 'Publish reviewed news briefs'
)
# Use the configured remote and credential helper. Concurrent pushes fail closed.
[[ -z $(git status --porcelain) && $(git rev-parse HEAD) == "$base" && $(git branch --show-current) == main ]]
git fetch --quiet "$stage" refs/heads/main
next=$(git rev-parse FETCH_HEAD)
git push origin "$next:refs/heads/main"
if [[ -z $(git status --porcelain) && $(git rev-parse HEAD) == "$base" && $(git branch --show-current) == main ]]; then
  git merge --ff-only "$next"
fi
