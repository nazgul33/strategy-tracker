#!/bin/bash
# Prints how the app of a compose file came up, from its log since the container last started:
# its "[main] listening" line, the line of a server left idle because another one holds its
# database (that line takes 90 seconds to show), or a fatal error. Exits 0 only for a listening
# server. Reads only; changes nothing.
# Usage, from the repo root: prod_helpers/print_server_start.sh <compose file> <env file>
compose=(docker compose -f "$1" --env-file "$2")
told_waiting=""
for _ in $(seq 1 65); do
  id=$("${compose[@]}" ps -aq app 2>/dev/null | head -1)
  if [ -n "$id" ]; then
    started=$(docker inspect -f '{{.State.StartedAt}}' "$id" 2>/dev/null)
    log=$(docker logs --since "$started" "$id" 2>&1)
    line=$(grep -E '\[main\] listening|This server \(.*\) is idle|\[main\] fatal' <<<"$log" | tail -1)
    if [ -n "$line" ]; then
      echo "$line"
      grep -q '\[main\] listening' <<<"$line"
      exit $?
    fi
    if [ -z "$told_waiting" ] && grep -q 'another session holds the lock' <<<"$log"; then
      grep 'another session holds the lock' <<<"$log" | tail -1
      told_waiting=1
    fi
  fi
  sleep 2
done
echo "no listening, idle or fatal line after 130 seconds; see: ${compose[*]} logs app"
exit 1
