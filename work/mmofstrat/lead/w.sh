#!/bin/bash
# usage: w.sh AFTER_ID  -> waits up to ~570 s, retrying bridge fetch failures
cd /Users/anovosel/Documents/starling || exit 1
end=$((SECONDS+570))
while [ $SECONDS -lt $end ]; do
  left=$((end-SECONDS)); [ $left -lt 20 ] && break
  timeout $((left+5)) ./starling wait --after "$1" --from btquake,btcrypto,btwx,btecon,btjudge --timeout $left > work/mmofstrat/lead/poll.out 2>&1
  if grep -q '"matched"' work/mmofstrat/lead/poll.out; then python3 work/mmofstrat/lead/r.py work/mmofstrat/lead/poll.out; exit 0; fi
  grep -qE "fetch failed|ECONNREFUSED|aborted" work/mmofstrat/lead/poll.out || break
  /bin/sleep 5
done
echo "no reply"; tail -c 200 work/mmofstrat/lead/poll.out
