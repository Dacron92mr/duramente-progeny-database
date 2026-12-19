#!/bin/bash
# Install a per-user calendar job. launchd coalesces missed calendar times on wake.
set -euo pipefail
umask 077

label=com.duramente.race-sync
domain="gui/$(id -u)"
service="$domain/$label"
agents_dir="$HOME/Library/LaunchAgents"
plist="$agents_dir/$label.plist"
log="$HOME/Library/Logs/duramente-race-sync.log"
repo="$(cd -- "$(dirname -- "$0")/.." && pwd -P)"

if [[ $# -gt 1 || (${1:-} != '' && ${1:-} != --uninstall) ]]; then
  echo "Usage: $0 [--uninstall]" >&2
  exit 2
fi
command -v launchctl >/dev/null || { echo 'This installer requires macOS launchctl.' >&2; exit 1; }
launchctl print "$domain" >/dev/null
loaded=false
if launchctl print "$service" >/dev/null 2>&1; then loaded=true; fi
if [[ ${1:-} == --uninstall ]]; then
  if [[ $loaded == true ]]; then launchctl bootout "$service"; fi
  rm -f -- "$plist"
  echo "Uninstalled $label."
  exit 0
fi

if [[ "$(git -C "$repo" symbolic-ref --short -q HEAD)" != main ]]; then
  echo 'Run this installer from the main checkout used for race sync.' >&2
  exit 1
fi
[[ -r "$repo/scripts/local_race_sync.sh" ]] || { echo "Missing local_race_sync.sh in $repo/scripts" >&2; exit 1; }
python_cmd="${DURAMENTE_PYTHON:-python3}"
# launchd does not source interactive shell profiles. Use the verified interpreter,
# including its virtual environment, and locate Git independently of those profiles.
if ! python_path=$("$python_cmd" -E -c 'import sys; from pdfminer.high_level import extract_text; print(sys.executable)'); then
  echo 'Set DURAMENTE_PYTHON to a Python 3 interpreter with pdfminer.six installed.' >&2
  exit 1
fi
git_dir="$(dirname -- "$(command -v git)")"
mkdir -p -- "$agents_dir" "$(dirname -- "$log")"
touch -- "$log"
stage="$(mktemp -d "$agents_dir/.duramente-race-sync.XXXXXXXX")"
trap 'rm -f -- "$stage/new" "$stage/previous"; rmdir "$stage"' EXIT
"$python_path" - "$stage/new" "$label" "$repo" "$python_path" "$git_dir" "$log" <<'PY'
import os
import plistlib
import sys

destination, label, repo, python, git_dir, log = sys.argv[1:]
job = {
    "Label": label,
    "ProgramArguments": ["/bin/bash", os.path.join(repo, "scripts/local_race_sync.sh")],
    "WorkingDirectory": repo,
    "EnvironmentVariables": {
        "DURAMENTE_PYTHON": python,
        "PATH": f"{git_dir}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
    },
    "StartCalendarInterval": [
        {"Weekday": day, "Hour": 11, "Minute": 0} for day in (0, 1, 4)
    ],
    "StandardOutPath": log,
    "StandardErrorPath": log,
}
with open(destination, "wb") as output:
    plistlib.dump(job, output)
PY

if [[ $loaded == true ]] && cmp -s "$stage/new" "$plist"; then
  echo "Already installed: $service"
  exit 0
fi
if [[ -e $plist ]]; then cp -p -- "$plist" "$stage/previous"; fi
if [[ $loaded == true ]]; then launchctl bootout "$service"; fi
mv -- "$stage/new" "$plist"
if launchctl enable "$service" && launchctl bootstrap "$domain" "$plist"; then
  launchctl print "$service" >/dev/null
  echo "Installed $service for Sunday, Monday and Thursday at 11:00 local time. Log: $log"
else
  if [[ -f $stage/previous ]]; then
    mv -- "$stage/previous" "$plist"
    if [[ $loaded == true ]]; then launchctl bootstrap "$domain" "$plist"; fi
  else
    rm -f -- "$plist"
  fi
  echo "Failed to load $service." >&2
  exit 1
fi
