#!/bin/bash
# ps.sh <regex> [checks...]：每項各開一個程序同時跑
export LC_ALL=C.UTF-8; ROOT="$(cd "$(dirname "$0")/../.." && pwd)"; rm -rf /tmp/dist-scan; cp -r "$ROOT"/dist-harness /tmp/dist-scan; export DIST=/tmp/dist-scan; cd "$ROOT"
re="$1"; shift; for c in ${@:-C1 C2 C4 C5 C6 C18}; do node "$ROOT/過夜/工具/scan.cjs" "$re" $c > /tmp/scan-$c.log 2>&1 & done; wait; cat /tmp/scan-C*.log | grep -v 個狀態; rm -f /tmp/scan-C*.log
