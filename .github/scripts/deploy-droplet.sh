#!/usr/bin/env bash
set -euo pipefail

target_commit=${1:?Expected the commit tested by CI}
app_dir=${2:?Expected the Droplet checkout directory}
pm2_name=${3:?Expected the PM2 process name}

if [[ ! $target_commit =~ ^[0-9a-f]{40}$ ]]; then
  echo 'Expected a full Git commit SHA.' >&2
  exit 1
fi

cd -- "$app_dir"
exec 9>"$(git rev-parse --git-path careerhive-deploy.lock)"
flock 9

if [[ $(git branch --show-current) != master ]] ||
    ! git diff --quiet || ! git diff --cached --quiet; then
  echo 'Deployment requires a master checkout with no tracked edits.' >&2
  exit 1
fi

check_remote_head() {
  git fetch --no-tags origin refs/heads/master
  if [[ $(git rev-parse FETCH_HEAD) != "$target_commit" ]]; then
    echo 'Skipping deployment because master moved to a newer commit.'
    exit 0
  fi
}

check_remote_head

previous_commit=$(git rev-parse HEAD)
git merge-base --is-ancestor "$previous_commit" "$target_commit"
if [[ ! -r back-end/.env || ! -d back-end/node_modules || ! -d front-end/dist ]] ||
    [[ ! $(pm2 pid "$pm2_name") =~ ^[1-9][0-9]*$ ]]; then
  echo 'Expected a running PM2 app, an existing build, and a readable back-end/.env.' >&2
  exit 1
fi

staging=$(mktemp -d "$PWD/.careerhive-deploy.XXXXXXXX")
promoting=0

http_ok() {
  local status
  status=$(curl --silent --max-time 3 --output /dev/null --write-out '%{http_code}' "$1") &&
    [[ $status == 200 ]]
}

wait_for_app() {
  local attempt
  for attempt in {1..15}; do
    if http_ok http://127.0.0.1:3000/api/health &&
        http_ok http://127.0.0.1:3000/api/jobs; then
      return 0
    fi
    sleep 2
  done
  return 1
}

restore_directory() {
  local active=$1 backup=$2
  if [[ -d "$staging/$backup" ]]; then
    if [[ -e "$active" ]]; then
      mv -- "$active" "$staging/failed-$backup" || return 1
    fi
    mv -- "$staging/$backup" "$active"
  fi
}

cleanup() {
  local status=$?
  if (( status && promoting )); then
    echo "Deploy failed. Restoring $previous_commit." >&2
    if ! (git reset --keep "$previous_commit" &&
        restore_directory front-end/dist previous-dist &&
        restore_directory back-end/node_modules previous-modules &&
        pm2 restart "$pm2_name" && wait_for_app); then
      echo "Rollback needs attention. Deployment artifacts are at $staging." >&2
      exit "$status"
    fi
  fi
  rm -rf -- "$staging"
  exit "$status"
}
trap cleanup EXIT

mkdir "$staging/source"
git archive "$target_commit" | tar -x -C "$staging/source"
(
  cd "$staging/source/front-end"
  npm install --include=dev --no-package-lock --no-audit --no-fund
  npm run build
) </dev/null
(
  cd "$staging/source/back-end"
  npm install --omit=dev --no-package-lock --no-audit --no-fund
) </dev/null

index="$staging/source/front-end/dist/index.html"
if [[ ! -f $index || ! -s $index ]]; then
  echo 'Expected a nonempty index.html in the staged frontend build.' >&2
  exit 1
fi

check_remote_head
git merge --ff-only "$target_commit"
promoting=1
mv -- front-end/dist "$staging/previous-dist"
mv -- "$staging/source/front-end/dist" front-end/dist
mv -- back-end/node_modules "$staging/previous-modules"
mv -- "$staging/source/back-end/node_modules" back-end/node_modules
pm2 restart "$pm2_name"
wait_for_app
echo "Deployed $target_commit. Health and jobs responded."
