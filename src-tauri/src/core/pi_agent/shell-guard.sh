# Pi starts each Unix shell in its own group. Keep a member there until the
# workload is gone. It can signal that group even after the leader exits.
group=$1
PATH=/usr/bin:/bin
(
  while IFS= read -r line <&7; do :; done
  kill -KILL "-$group"
) &
reader=$!
exec 7<&-

# Check for background commands only once their original shell exits.
while kill -0 "$group" 2>/dev/null; do sleep 1; done
while :; do
  # The scanner reports its own PID before exec so its presence in this
  # group does not keep an otherwise finished guard alive.
  snapshot=$(exec /bin/sh -c 'echo "$$"; exec ps -A -o pid= -o pgid= -o stat=') || break
  printf '%s\n' "$snapshot" | awk -v group="$group" -v guard="$$" -v reader="$reader" '
    NR == 1 { scanner = $1; next }
    $2 == group && $1 != guard && $1 != reader && $1 != scanner && $3 !~ /^Z/ { live = 1 }
    END { exit live ? 0 : 1 }
  '
  case $? in
    0) sleep 1 ;;
    1) kill "$reader" 2>/dev/null; break ;;
    *) break ;;
  esac
done
# If inspection failed, keep the reader until the session closes.
wait "$reader" 2>/dev/null
