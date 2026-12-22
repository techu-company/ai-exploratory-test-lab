#!/bin/bash
# Main runs (frozen order, all 12 bugs). Run from the lab directory on the Windows host (Git Bash).
set -u
ORDER="main-1:A0 main-2:A1 main-3:A2 main-4:A1 main-5:A2 main-6:A0 main-7:A2 main-8:A0 main-9:A1"
for item in $ORDER; do
  id=${item%%:*}; cond=${item##*:}
  [ -d "runs/$id" ] && { echo "skip $id (exists)"; continue; }
  echo "$(date -Is) start $id $cond"
  node harness/run.mjs --id "$id" --cond "$cond" --flags all --minutes 45 > "runs-$id.out" 2>&1
  node harness/scan.mjs "runs/$id" > /dev/null 2>&1
  echo "$(date -Is) end $id: $(grep -o '"disqualified": [a-z]*' runs/$id/scan.json) reports=$(ls runs/$id/reports 2>/dev/null | wc -l)"
done
