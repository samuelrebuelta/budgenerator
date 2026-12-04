#!/bin/bash
set -euo pipefail

module=$(cd "$(dirname "$0")/.." && pwd -P)
mobile=$(cd "$module/../.." && pwd -P)
root=$(cd "$mobile/../.." && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/bg018-product-port.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
node "$module/prepare-engine.cjs" "$mobile" "$work/engine"
clang -std=gnu11 -I"$module/ios" -I"$work/engine" -c "$module/ios/PrivateSQLite.c" -o "$work/sqlite.o"
clang -std=gnu11 -Wall -Wextra -Werror -I"$module/ios" -I"$work/engine" \
  "$module/tests/ProductPortHost.c" "$module/ios/PrivateJournal.c" "$work/sqlite.o" -o "$work/product-port"
cd "$root"
BG018_PRODUCT_PORT_HOST="$work/product-port" "$root/node_modules/.bin/vitest" run \
  ${1:+--config "$1"} tests/budgetJournalProductNative.test.ts
