#!/bin/sh
# npm can silently omit an optional platform binary after a dropped download.
set -eu
cd "$(dirname "$0")"

check_tools() {
  node --input-type=module -e 'import "rolldown"; import "lightningcss"' &&
    node_modules/.bin/oxlint --version >/dev/null
}

lock=node_modules/.package-lock.json
if [ "${1:-}" != check ] && [ -e "$lock" ] && [ -x node_modules/.bin/vite ] &&
   [ -x node_modules/.bin/tsc ] && [ ! package-lock.json -nt "$lock" ] &&
   [ ! package.json -nt "$lock" ] && check_tools 2>/dev/null; then
  exit 0
fi

install_locked() {
  npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund \
    --prefer-offline --maxsockets=4 && check_tools
}

status=0
install_locked || status=$?
[ "$status" -eq 1 ] || exit "$status"

echo "前端依赖安装不完整，2 秒后用同一锁文件重试一次。" >&2
sleep 2
install_locked
