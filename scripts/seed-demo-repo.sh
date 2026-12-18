#!/usr/bin/env bash
# Create the staged demo repo on YOUR account, open the 5 planted-failure PRs,
# then have the bot fork it and turn on Actions on the fork.
# Needs: api/.env (DEMO_REPO, GITHUB_BOT_TOKEN, BOT_LOGIN), gh logged in as you.
# Run from repo root: pixi run bash scripts/seed-demo-repo.sh
set -euo pipefail
cd "$(dirname "$0")/.."
set -a; source <(tr -d "\r" < api/.env); set +a
: "${DEMO_REPO:?set DEMO_REPO in api/.env}" "${GITHUB_BOT_TOKEN:?}" "${BOT_LOGIN:?}"
NAME="${DEMO_REPO#*/}"
SEED="$PWD/demo-repo-seed"
WORK=$(mktemp -d)

echo "== create $DEMO_REPO"
if gh repo view "$DEMO_REPO" >/dev/null 2>&1; then
  echo "repo exists; reusing it (existing branches are skipped)"
  gh repo clone "$DEMO_REPO" "$WORK" -- -q
  cd "$WORK"
else
  cp -r "$SEED/base/." "$WORK/"
  cd "$WORK"
  git init -q -b main
  git config core.autocrlf false
  git add -A && git commit -qm "wolfpack: initial pricing library"
  gh repo create "$DEMO_REPO" --public --source . --push --description "Staged demo repo for RedRidingHood (CI fails on purpose)"
fi
git config core.autocrlf false

echo "== open planted PRs"
for case in "$SEED"/cases/*/; do
  # shellcheck disable=SC1091
  source "$case/meta"
  if git ls-remote --exit-code --heads origin "$BRANCH" >/dev/null 2>&1; then
    echo "skip $BRANCH (exists)"; continue
  fi
  git checkout -q main && git checkout -qb "$BRANCH"
  (cd "$case" && find . -type f ! -name meta -exec cp --parents {} "$WORK/" \;)
  git add -A && git commit -qm "$TITLE"
  git push -qu origin "$BRANCH"
  gh pr create -R "$DEMO_REPO" -B main -H "$BRANCH" -t "$TITLE" -b "Planted case: $(basename "$case")"
done

echo "== bot forks $DEMO_REPO"
GH_TOKEN="$GITHUB_BOT_TOKEN" gh repo fork "$DEMO_REPO" --clone=false || true
sleep 5
echo "== enable Actions on fork (PLAN.md §20 TODO)"
if GH_TOKEN="$GITHUB_BOT_TOKEN" gh api -X PUT "repos/$BOT_LOGIN/$NAME/actions/permissions" \
     -F enabled=true -f allowed_actions=all; then
  echo "Actions API call OK."
else
  echo "Actions API call FAILED. Enable by hand: https://github.com/$BOT_LOGIN/$NAME/actions"
fi
echo "== done. Watch runs: https://github.com/$DEMO_REPO/actions"
