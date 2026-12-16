#!/usr/bin/env bash
set -euo pipefail

expected_commit=${1:?Expected the commit that exported the Greenhouse snapshot}
if [[ ! $expected_commit =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Expected a full Git commit SHA.' >&2
  exit 1
fi

exec 9>"$(git rev-parse --git-path careerhive-deploy.lock)"
flock 9

if [[ $(git branch --show-current) != master || $(git rev-parse HEAD) != "$expected_commit" ]] ||
    ! git diff --quiet || ! git diff --cached --quiet; then
  echo 'The Droplet checkout differs from the refresh commit. Run the refresh after deployment finishes.' >&2
  exit 1
fi

cd back-end
NODE_ENV=production node scripts/import-greenhouse-jobs.js --apply-snapshot
