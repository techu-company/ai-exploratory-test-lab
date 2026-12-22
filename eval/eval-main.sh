#!/bin/bash
# Scores the 9 main runs with the frozen oracle (v2.1). Run in WSL from the lab directory.
export PATH="$HOME/.local/node/node-v24.22.2-linux-x64/bin:$PATH"
for i in 1 2 3 4 5 6 7 8 9; do
  echo "== main-$i $(date -Is)"
  node eval/evaluate-run.mjs "runs/main-$i" > "runs/main-$i/eval.log" 2>&1
  grep -E '^R[0-9]' "runs/main-$i/eval.log"
done
echo "== done $(date -Is)"
