#!/bin/bash
set -euo pipefail
module=$(cd "$(dirname "$0")/.." && pwd -P)
mobile=$(cd "$module/../.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/bg018-admission-host.XXXXXX")
work=$(cd "$work" && pwd -P)
trap 'rm -rf -- "$work"' EXIT
ulimit -c 0

node "$module/prepare-engine.cjs" "$mobile" "$work/engine"
cc=(-std=gnu11 -fvisibility=hidden -I"$module/ios" -I"$work/engine")
clang "${cc[@]}" -c "$module/ios/PrivateSQLite.c" -o "$work/sqlite.o"
clang "${cc[@]}" -Wall -Wextra -Werror -DBG018_ADMISSION_TEST -c "$module/ios/PrivateJournal.c" -o "$work/bridge.o"
clang -std=gnu11 -I"$module/ios" -Wall -Wextra -Werror "$module/tests/ProductAdmissionHost.c" "$work/sqlite.o" "$work/bridge.o" \
  -lsqlite3 -o "$work/engine-test"
fixtures=(fresh used purged partial seal lost changed race unused displaced)
mkdir -m 700 "${fixtures[@]/#/$work/}"
"$work/engine-test" "${fixtures[@]/#/$work/}"
test -z "$(ls -A "$work/unused")"
for fixture in seal displaced; do
  test -f "$work/$fixture/displaced"
  test ! -e "$work/$fixture/BG018ProductSQLite/budget-creation.sqlite"
done
test -z "$(find "$work" -name 'budget-creation.sqlite-*' -print)"
