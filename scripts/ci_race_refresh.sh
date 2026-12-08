#!/usr/bin/env bash
# Publish only a snapshot freshly validated against the current main commit.
set -euo pipefail
working_tree="$PWD"
report="$RUNNER_TEMP/sync-report.json"
args=(--mode "$SYNC_MODE" --source netkeiba --limit "$SYNC_LIMIT" --report "$report")
if [[ -n "$SYNC_HORSE_ID" ]]; then args+=(--horse-id "$SYNC_HORSE_ID"); fi
if [[ "$APPLY_UPDATES" == true ]]; then args+=(--apply); fi

# Exit 75 is reserved by weekly_sync for a confirmed upstream access limit.
# Check the published streak and last success only after the push succeeds.
finish_attempt() {
  local notice
  if [[ "$status" == 75 && "${GITHUB_EVENT_NAME:-}" == schedule ]]; then
    if notice=$(python scripts/sync_meta.py "${meta_args[@]}" --scheduled-access-warning); then
      echo "::warning::$notice"
      exit 0
    fi
    echo '::error::netkeiba 访问受限，已达到告警阈值或缺少近期成功记录。请查看同步报告。'
  fi
  exit "$status"
}
for attempt in 1 2 3; do
  cd "$working_tree"
  status=0
  python scripts/weekly_sync.py "${args[@]}" || status=$?
  [[ -f "$report" ]] || exit 1
  cp "$report" "$RUNNER_TEMP/sync-attempt-$attempt.json"
  if [[ "$APPLY_UPDATES" != true ]]; then exit "$status"; fi
  meta_args=(--report "$report" --run-url "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" --event "${GITHUB_EVENT_NAME:-unknown}")
  python scripts/sync_meta.py "${meta_args[@]}"
  git add data/sync_meta.json
  if [[ "$status" != 75 && -f .github/sync/race_refresh.json ]]; then git add .github/sync/race_refresh.json; fi
  if [[ "$status" == 0 ]]; then git add data; fi
  if git diff --cached --quiet; then finish_attempt; fi
  changed=false
  if ! git diff --cached --quiet -- data; then changed=true; fi
  git config user.name 'github-actions[bot]'
  git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
  base=$(git rev-parse HEAD)
  git commit -m 'Refresh checked race records and review progress'
  if git push origin HEAD:main; then
    echo "changed=$changed" >> "$GITHUB_OUTPUT"
    finish_attempt
  fi
  git fetch origin main
  if [[ "$(git rev-parse origin/main)" == "$base" || "$attempt" == 3 ]]; then exit 1; fi
  # A concurrent merge may have changed news, profiles and every derived index.
  # Re-run the complete plan and its validation on the newer tree before publishing.
  working_tree="$RUNNER_TEMP/race-sync-$attempt"
  git worktree add --detach "$working_tree" origin/main
  mv "$report" "$RUNNER_TEMP/stale-report-$attempt.json"
done
