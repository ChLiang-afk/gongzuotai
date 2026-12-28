#!/usr/bin/env bash
set -euo pipefail
umask 077
export PATH=/usr/bin:/bin TZ=Asia/Shanghai PYTHONDONTWRITEBYTECODE=1
cd "$(dirname "$0")/.."
export GZT_STATE_DIR="${GZT_STATE_DIR:-/var/lib/gongzuotai-feeds}"
mkdir -p "$GZT_STATE_DIR"
job=${1:?job}
case "$job" in
  hot) cmd=(python3 scripts/fetch_hot.py --repo-root .); limit=200 ;;
  daily) cmd=(python3 daily/publish.py); limit=175 ;;
  check) exec python3 scripts/feed_health.py ;;
  *) exit 2 ;;
esac
exec 9>"$GZT_STATE_DIR/refresh.lock"
flock -w 45 9 || exit 75
for attempt in 1 2; do
  echo "$(date -Is) $job attempt $attempt"
  if timeout --kill-after=8 "$limit" nice -n 10 "${cmd[@]}"; then
    date -Is >"$GZT_STATE_DIR/$job.ok"
    echo "$(date -Is) $job ok"
    exit 0
  fi
  if [[ "$attempt" == 1 ]]; then sleep 15; fi
done
logger -t gongzuotai-feeds -p user.err "$job failed twice; see /var/log/gongzuotai-feeds.log"
exit 1
