#!/usr/bin/env bash
# A rejected fast-forward is replayed from fresh horse and news data on the runner.
set -euo pipefail
git config user.name 'github-actions[bot]'
git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
changed=false
for attempt in 1 2 3 4 5; do
  git fetch --no-tags origin "refs/heads/$BASE_BRANCH"
  base=$(git rev-parse FETCH_HEAD)
  git checkout --quiet --detach "$base"
  python scripts/ingest_x_news.py --issue-event "$GITHUB_EVENT_PATH" --reviewed > "$RUNNER_TEMP/x-result.json"
  status=$(jq -er '.status' "$RUNNER_TEMP/x-result.json")
  echo "收录结果 · $status" >> "$GITHUB_STEP_SUMMARY"
  jq -c '{post_id,source_url,horse_id,matched_horse_ids,reasons}' "$RUNNER_TEMP/x-result.json" >> "$GITHUB_STEP_SUMMARY"
  git add -- data
  if [[ -f .github/sync/news_decisions.json ]]; then git add -- .github/sync/news_decisions.json; fi
  if git diff --cached --quiet; then break; fi
  python -m unittest discover -s scripts/tests -p 'test_ingest_x_news.py' -q
  git diff --cached --check
  git commit -qm 'Record reviewed X submission'
  if git push origin "HEAD:refs/heads/$BASE_BRANCH"; then
    changed=true
    break
  fi
  remote=$(git ls-remote origin "refs/heads/$BASE_BRANCH" | cut -f1)
  if [[ "$attempt" == 5 || "$remote" == "$base" || -z "$remote" ]]; then exit 1; fi
  sleep "$((attempt * 2))"
done
echo "status=$status" >> "$GITHUB_OUTPUT"
echo "changed=$changed" >> "$GITHUB_OUTPUT"
