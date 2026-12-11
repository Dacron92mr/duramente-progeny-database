#!/bin/bash
# Local, non-interactive race refresh. Only validated, isolated changes go to origin.
set -euo pipefail
umask 077
export GIT_TERMINAL_PROMPT=0
export PYTHONUNBUFFERED=1
repo=$(cd "$(dirname "$0")/.." && pwd -P)
python=${DURAMENTE_PYTHON:-python3}
log_dir=${DURAMENTE_LOG_DIR:-"$HOME/Library/Logs"}
reports="$log_dir/duramente-race-sync"
mkdir -p "$reports"
exec >>"$log_dir/duramente-race-sync.log" 2>&1
log() { printf '[%s] %s\n' "$(date '+%Y-%m-%d %H:%M:%S %z')" "$*"; }
cd "$repo"

# macOS has flock(2) but no flock command. The shell keeps this descriptor open;
# the kernel also releases it if a job is killed or the Mac restarts.
exec 9>>"$reports/runner.lock"
"$python" -c 'import fcntl, sys
try: fcntl.flock(9, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError: sys.exit("另一轮赛绩同步仍在运行，本轮跳过。")'

clean_main() {
  local branch changes
  branch=$(git symbolic-ref --quiet --short HEAD) || return 1
  changes=$(git status --porcelain=v1 --untracked-files=all) || return 1
  [[ "$branch" == main && -z "$changes" ]]
}
check_checkout() {
  if ! clean_main; then
    log "需要干净的 main 工作目录，已停止。"
    return 1
  fi
}

log "开始本机赛后增量同步"
check_checkout
git pull --ff-only origin main
base=$(git rev-parse HEAD)
if [[ "$base" != "$(git rev-parse FETCH_HEAD)" ]]; then
  log "main 含有尚未推送的本地提交，已停止。"
  exit 1
fi
initial=$base
run_dir=$(mktemp -d "$reports/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXX")
stage="$run_dir/checkout"
cleanup() {
  local status=$?
  cd "$repo"
  if [[ -d "$stage" ]]; then git worktree remove --force "$stage"; fi
  log "本轮退出码 ${status}，报告目录 $run_dir"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

for attempt in 1 2 3; do
  git worktree add --quiet --detach "$stage" "$base"
  cd "$stage"
  report="$run_dir/sync-report-$attempt.json"
  status=0
  "$python" scripts/weekly_sync.py --mode incremental --source netkeiba --apply --report "$report" || status=$?
  [[ -s "$report" ]] || { log "同步退出 ${status}，未生成报告。"; exit 1; }
  "$python" -c 'import json, sys
with open(sys.argv[1]) as stream: report = json.load(stream)
if report.get("batch_acceptable") is not (int(sys.argv[2]) == 0):
    sys.exit("报告与进程结果不一致，已停止发布。")' "$report" "$status"
  "$python" scripts/sync_meta.py --report "$report" --run-url '' --event local
  git add -- data/sync_meta.json
  if [[ "$status" == 0 ]]; then
    git add -- data .github/sync/race_refresh.json
  elif [[ "$status" != 75 && -f .github/sync/race_refresh.json ]]; then
    git add -- .github/sync/race_refresh.json
  fi
  if git diff --cached --quiet; then exit "$status"; fi
  git diff --cached --check
  git commit -qm 'Record local race refresh and review progress'
  commit=$(git rev-parse HEAD)
  cd "$repo"
  check_checkout
  if [[ "$(git rev-parse HEAD)" != "$initial" ]]; then
    log "同步期间本地主线已前移，已停止发布。"
    exit 1
  fi
  if git -C "$stage" push origin HEAD:refs/heads/main; then
    published=$commit
    break
  fi
  # A news update can land while a race batch is running. Re-read the new
  # catalogue and validate against that tree before another non-forced push.
  git fetch origin main
  remote=$(git rev-parse FETCH_HEAD)
  if git merge-base --is-ancestor "$commit" "$remote"; then
    published=$remote  # Remote accepted the push but the acknowledgement was lost.
    break
  fi
  if [[ "$remote" == "$base" || "$attempt" == 3 ]]; then
    log "推送未完成。报告已保存，下次将从主线重新核对。"
    exit 1
  fi
  log "远端主线已前移，从最新版本重新核对（第 $((attempt+1)) 次）。"
  git worktree remove --force "$stage"
  base=$remote
done
log "已发布 $published"
if clean_main && [[ "$(git rev-parse HEAD)" == "$initial" ]]; then
  git merge --ff-only "$published"
else
  log "运行期间本地工作目录已变化，已保留本地状态。"
fi
exit "$status"
