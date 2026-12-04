#!/bin/bash
set -euo pipefail

if [[ $# != 3 ]]; then
  echo 'usage: verify-typed-host.sh /path/to/Android/sdk /path/to/JDK /path/to/Gradle/modules-2/files-2.1' >&2
  exit 2
fi
module=$(cd "$(dirname "$0")/.." && pwd -P)
mobile=$(cd "$module/../.." && pwd -P)
sdk=$(cd "$1" && pwd -P)
jdk=$(cd "$2" && pwd -P)
gradle=$(cd "$3" && pwd -P)
work=$(mktemp -d "${TMPDIR:-/tmp}/bg018-typed-host.XXXXXX")
cleanup() {
  find "$work" -type d -exec chmod u+w '{}' +
  rm -rf -- "$work"
}
trap cleanup EXIT
export PYTHONDONTWRITEBYTECODE=1

jar() { find "$gradle/$1/$2" -name "$3" -print -quit; }
version=2.3.20
compiler=$(jar org.jetbrains.kotlin/kotlin-compiler-embeddable "$version" 'kotlin-compiler-embeddable-*.jar')
stdlib=$(jar org.jetbrains.kotlin/kotlin-stdlib "$version" 'kotlin-stdlib-*.jar')
daemon=$(jar org.jetbrains.kotlin/kotlin-daemon-embeddable "$version" 'kotlin-daemon-embeddable-*.jar')
reflect=$(jar org.jetbrains.kotlin/kotlin-reflect "$version" 'kotlin-reflect-*.jar')
annotations=$(jar org.jetbrains/annotations 23.0.0 'annotations-*.jar')
coroutines=$(jar org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm 1.8.0 'kotlinx-coroutines-core-jvm-*.jar')
android="$sdk/platforms/android-36/android.jar"
for dependency in "$compiler" "$stdlib" "$daemon" "$reflect" "$annotations" "$coroutines" "$android"; do test -f "$dependency"; done

node "$module/prepare-engine.cjs" "$mobile" "$work/engine"
cc=(-std=gnu11 -fPIC -fvisibility=hidden -I"$module/ios" -I"$work/engine")
clang "${cc[@]}" -c "$module/ios/PrivateSQLite.c" -o "$work/sqlite.o"
clang "${cc[@]}" -Wall -Wextra -Werror -c "$module/ios/PrivateJournal.c" -o "$work/bridge.o"
clang "${cc[@]}" "$module/tests/ProductStorageHost.c" "$work/sqlite.o" "$work/bridge.o" -o "$work/engine-test"
mkdir "$work/fixtures"
cd "$module/tests"
variants=(unused issued missing ready invalid-utf8 old-schema trigger wrong-id replaced hot old-ready no-markers)
python3 create-product-fixtures.py "$work/fixtures" "${variants[@]}"
fixtures=()
for variant in "${variants[@]}"; do fixtures+=("$work/fixtures/$variant"); done
find "$work/fixtures" -type f ! -path '*/ready/*' -exec shasum -a 256 '{}' + | sort > "$work/before"
find "$work/fixtures" -type f | sort > "$work/paths-before"
"$work/engine-test" "${fixtures[@]}"
find "$work/fixtures" -type f ! -path '*/ready/*' -exec shasum -a 256 '{}' + | sort > "$work/after"
find "$work/fixtures" -type f | sort > "$work/paths-after"
diff -u "$work/before" "$work/after"
diff -u "$work/paths-before" "$work/paths-after"
echo 'PASS: rejected fixture bytes and inventory unchanged (migration NONE, no CREATE or rollback debris)'

review=(race-id race-schema race-account race-slot race-inspect authority-ro journal-ro main-ro lock-ro)
mkdir "$work/review"
python3 create-product-fixtures.py "$work/review" "${review[@]}"
args=()
for fixture in "${review[@]}"; do args+=("$work/review/$fixture"); done
find "$work/review" -type f ! -path '*/race-*/*' -exec shasum -a 256 '{}' + | sort > "$work/review-before"
clang -std=gnu11 -I"$module/ios" -Wall -Wextra -Werror ProductStorageReviewHost.c "$work/sqlite.o" "$work/bridge.o" -lsqlite3 -o "$work/review-test"
review_status=0
"$work/review-test" "${args[@]}" || review_status=$?
find "$work/review" -type f ! -path '*/race-*/*' -exec shasum -a 256 '{}' + | sort > "$work/review-after"
diff -u "$work/review-before" "$work/review-after" || review_status=$?

mkdir -p "$work/swift/unused/Library/Application Support" "$work/swift/issued/Library" \
  "$work/swift/ready/Library" "$work/swift/legacy/Library/Application Support"
mkdir "$work/swift-fixtures"
python3 create-product-fixtures.py "$work/swift-fixtures" issued ready legacy
mv "$work/swift-fixtures/issued" "$work/swift/issued/Library/Application Support"
mv "$work/swift-fixtures/ready" "$work/swift/ready/Library/Application Support"
mv "$work/swift-fixtures/legacy/"BG018Product* "$work/swift/legacy/Library/"
swiftc -swift-version 6 -module-cache-path "$work/swift-cache" -Xcc -fmodule-map-file="$module/ios/ProductStorage.modulemap" \
  "$module/ios/ProductJournalStorage.swift" ProductStorageHost.swift "$work/sqlite.o" "$work/bridge.o" -o "$work/swift-test"
"$work/swift-test" "$work/swift/unused" "$work/swift/issued" "$work/swift/ready" "$work/swift/legacy" || review_status=$?
test "$review_status" -eq 0

clang "${cc[@]}" -Wall -Wextra -Werror -DBG018_PROVISION_TEST -c "$module/ios/PrivateJournal.c" -o "$work/provision-bridge.o"
clang -std=gnu11 -I"$module/ios" -Wall -Wextra -Werror ProductProvisionHost.c \
  "$work/sqlite.o" "$work/provision-bridge.o" -lsqlite3 -o "$work/provision-test"
mkdir "$work/provision"
python3 create-product-fixtures.py "$work/provision" no-markers
mkdir -m 700 "$work/provision/"{ready,before,after,close,publish,sync,abrupt,competing,seal-race,before-revalidation,close-race,guardian-fail,guardian-lost}
"$work/provision-test" "$work/provision/"{ready,before,after,close,publish,sync,no-markers,abrupt,competing,seal-race,before-revalidation,close-race,guardian-fail,guardian-lost}

mkdir -p "$work/ios-provision/Library/Application Support"
swiftc -swift-version 6 -module-cache-path "$work/swift-cache" -Xcc -fmodule-map-file="$module/ios/ProductStorage.modulemap" \
  "$module/ios/ProductJournalStorage.swift" ProductProvisionHost.swift "$work/sqlite.o" "$work/bridge.o" -o "$work/swift-provision"
"$work/swift-provision" "$work/ios-provision"

mkdir "$work/dispatch"
python3 create-product-fixtures.py "$work/dispatch" ready edited tamper hot unused inactive actors lost-ack
clang -std=gnu11 -I"$module/ios" -Wall -Wextra -Werror ProductDispatchHost.c "$work/sqlite.o" "$work/bridge.o" \
  -lsqlite3 -o "$work/dispatch-test"
"$work/dispatch-test" "$work/dispatch/"{ready,edited,tamper,hot,unused,inactive,actors,lost-ack,witness.sqlite}
test -z "$(ls -A "$work/dispatch/unused")"

mkdir "$work/purge"
purges=(blocked clean changed pending rollback unproved unused hot bad-editable apparent-empty)
python3 create-product-fixtures.py "$work/purge" "${purges[@]}"
purge_paths=()
for fixture in "${purges[@]}"; do purge_paths+=("$work/purge/$fixture"); done
clang "${cc[@]}" -Wall -Wextra -Werror -DBG018_D3_TEST -c "$module/ios/PrivateJournal.c" -o "$work/purge-bridge.o"
clang -std=gnu11 -I"$module/ios" -Wall -Wextra -Werror ProductPurgeHost.c "$work/sqlite.o" "$work/purge-bridge.o" \
  -lsqlite3 -o "$work/purge-test"
"$work/purge-test" "${purge_paths[@]}"
test -z "$(ls -A "$work/purge/unused")"

mkdir "$work/jvm"
python3 create-product-fixtures.py "$work/jvm" unused issued ready
mkdir -m 700 "$work/jvm/provision"
clang "${cc[@]}" -Wall -Wextra -Werror -I"$jdk/include" -I"$jdk/include/darwin" \
  -dynamiclib "$module/android/ProductStorageJni.c" "$work/sqlite.o" "$work/bridge.o" \
  -o "$work/libbg018_budget_journal_product.dylib"
"$jdk/bin/java" -cp "$compiler:$stdlib:$daemon:$reflect:$annotations:$coroutines" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -classpath "$stdlib:$android" -Werror -d "$work/kotlin.jar" \
  "$module/android/src/main/java/bg018/productjournal/ProductJournalStorage.kt" ProductStorageHost.kt
"$jdk/bin/java" -Djava.library.path="$work" -cp "$stdlib:$android:$work/kotlin.jar" \
  bg018.productjournal.ProductStorageHostKt "$work/jvm/unused" "$work/jvm/issued" "$work/jvm/ready" "$work/jvm/provision"
