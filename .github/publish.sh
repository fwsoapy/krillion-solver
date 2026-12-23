#!/usr/bin/env bash
# publish.sh "message" paths...: commits those paths if they changed and pushes. When another job pushed first, it goes on top.
set -euo pipefail
msg=$1; shift
git config user.name "github-actions[bot]"
git config user.email "github-actions[bot]@users.noreply.github.com"
git add -- "$@"
if git diff --cached --quiet; then echo "Nothing new."; exit 0; fi
git commit -qm "$msg"
for i in 1 2 3 4 5; do
  if git pull -q --rebase --autostash && git push -q; then echo "Pushed."; exit 0; fi
  git rebase --abort 2>/dev/null || true
  sleep $((i * 5))
done
echo "Could not push."; exit 1
