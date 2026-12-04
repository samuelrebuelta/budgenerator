#!/bin/bash
set -euo pipefail

if [[ $# != 1 ]]; then
  echo 'usage: verify-native-off.sh /path/to/Android/sdk' >&2
  exit 2
fi
module=$(cd "$(dirname "$0")/.." && pwd -P)
mobile=$(cd "$module/../.." && pwd -P)
sdk=$(cd "$1" && pwd -P)
ndk="$sdk/ndk/27.1.12297006"
tools="$sdk/cmake/3.22.1/bin"
bin="$ndk/toolchains/llvm/prebuilt/darwin-x86_64/bin"
work=$(mktemp -d "${TMPDIR:-/tmp}/bg018-off-link.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
vendor="$mobile/node_modules/expo-sqlite/vendor/sqlite3"

assert_private_names() {
  local symbols=$1
  grep -E '[[:space:]]_?bg018p_exsqlite3_open_v2$' "$symbols"
  if grep -E '[[:space:]]_?(exsqlite3_|sqlite3_|qa_probe|bg018_test_)' "$symbols"; then
    echo 'unprefixed, test or QA symbols in private engine' >&2
    return 1
  fi
}

echo 'Android arm64 API 24, module CMake target (local source, not a precompiled AAR)'
"$tools/cmake" -S "$module/android" -B "$work/android" -G Ninja \
  -DCMAKE_MAKE_PROGRAM="$tools/ninja" -DCMAKE_TOOLCHAIN_FILE="$ndk/build/cmake/android.toolchain.cmake" \
  -DANDROID_ABI=arm64-v8a -DANDROID_PLATFORM=android-24
"$tools/cmake" --build "$work/android"
android="$work/android/libbg018_budget_journal_product.so"
file "$android"
"$bin/llvm-nm" --defined-only "$android" > "$work/android-symbols"
grep -E '[[:space:]]bg018p_exsqlite3_open_v2$' "$work/android-symbols"
if grep -E '[[:space:]](qa_probe|bg018_test_|bg018_provision_checkpoint|bg018_d3_checkpoint|bg018_admission_before_receipt)' "$work/android-symbols"; then exit 1; fi
exports=$("$bin/llvm-nm" --dynamic --defined-only --format=posix "$android" | awk '{print $1}' | LC_ALL=C sort)
if [[ "$exports" != $'Java_bg018_productjournal_ProductJournalStorage_nativeAdmitOrdinaryBudget\nJava_bg018_productjournal_ProductJournalStorage_nativeProvision\nJava_bg018_productjournal_ProductJournalStorage_nativeStorage' ]]; then
  echo 'unexpected Android exports' >&2
  exit 1
fi
"$bin/llvm-readelf" -d "$android" | grep NEEDED
if "$bin/llvm-readelf" -d "$android" | grep -Ei 'NEEDED.*(sqlite|expo)'; then exit 1; fi
android_objects="$work/android/CMakeFiles/bg018_budget_journal_product.dir"
private=$(find "$android_objects" -name PrivateSQLite.c.o)
bridge=$(find "$android_objects" -name PrivateJournal.c.o)
jni=$(find "$android_objects" -name ProductStorageJni.c.o)
"$bin/llvm-nm" -g --defined-only "$private" > "$work/android-object-globals"
assert_private_names "$work/android-object-globals"
"$bin/aarch64-linux-android24-clang" -std=gnu11 -fPIC -fvisibility=hidden -c "$vendor/sqlite3.c" -o "$work/android-stock.o"
"$bin/aarch64-linux-android24-clang" -shared -Wl,--no-undefined,-Map,"$work/android-combined.map" \
  "$private" "$bridge" "$jni" "$work/android-stock.o" -lm -o "$work/android-combined.so"
"$bin/llvm-nm" --defined-only "$work/android-combined.so" | grep -E ' (bg018p_)?exsqlite3_open_v2$'

echo 'iPhoneOS arm64 16.4, declared pod script phase and exact C wrappers'
pod ipc spec "$module/ios/BgBudgetJournalProduct.podspec" > "$work/spec.json"
node -e 'process.stdout.write(require(process.argv[1]).script_phases.script)' "$work/spec.json" > "$work/phase.sh"
PODS_TARGET_SRCROOT="$module/ios" DERIVED_FILE_DIR="$work/ios" sh "$work/phase.sh"
swiftc -parse "$module/ios/BgBudgetJournalProductModule.swift"
swift_flags=(-swift-version 6 -target arm64-apple-ios16.4 -sdk "$(xcrun --sdk iphoneos --show-sdk-path)"
  -module-cache-path "$work/swift-cache" -Xcc -fmodule-map-file="$module/ios/ProductStorage.modulemap")
cc=(xcrun --sdk iphoneos clang -target arm64-apple-ios16.4 -isysroot "$(xcrun --sdk iphoneos --show-sdk-path)")
flags=(-std=gnu11 -fvisibility=hidden -Werror=unguarded-availability)
"${cc[@]}" "${flags[@]}" -I"$work/ios/bg018-private" -c "$module/ios/PrivateSQLite.c" -o "$work/ios-private.o"
"${cc[@]}" "${flags[@]}" -I"$work/ios/bg018-private" -c "$module/ios/PrivateJournal.c" -o "$work/ios-bridge.o"
xcrun --sdk iphoneos nm -gU "$work/ios-private.o" > "$work/ios-symbols"
assert_private_names "$work/ios-symbols"
"${cc[@]}" -std=gnu11 -Werror=unguarded-availability -DSQLITE_ENABLE_LOCKING_STYLE=0 -c "$vendor/sqlite3.c" -o "$work/ios-stock.o"
SDKROOT="$(xcrun --sdk iphoneos --show-sdk-path)" swiftc "${swift_flags[@]}" -emit-library -module-name BgBudgetJournalProduct -Xlinker -map -Xlinker "$work/ios-combined.map" \
  "$module/ios/ProductJournalStorage.swift" "$work/ios-private.o" "$work/ios-bridge.o" "$work/ios-stock.o" \
  -o "$work/ios-combined.dylib"
grep -E 'ProductJournalStorage|bg018_storage' "$work/ios-combined.map" | head -8 || true
xcrun --sdk iphoneos nm -U "$work/ios-combined.dylib" > "$work/ios-typed-symbols"
grep -E '[[:space:]]_bg018_storage$' "$work/ios-typed-symbols"
grep -E '[[:space:]]_bg018_provision$' "$work/ios-typed-symbols"
grep -E '[[:space:]]_bg018_admit_ordinary_budget$' "$work/ios-typed-symbols"
if grep -E 'bg018_((provision|d3)_checkpoint|admission_before_receipt)' "$work/ios-typed-symbols"; then exit 1; fi
xcrun swift-demangle < "$work/ios-typed-symbols" > "$work/ios-demangled"
grep -m1 'ProductJournalStorage.*compareAndSetEditable' "$work/ios-demangled"
grep -m1 'ProductJournalStorage\.provision(' "$work/ios-demangled"
xcrun --sdk iphoneos vtool -show-build "$work/ios-combined.dylib" | grep -E 'platform|minos|sdk'
xcrun --sdk iphoneos nm -U "$work/ios-combined.dylib" | grep -E ' _(bg018p_)?exsqlite3_open_v2$'
if xcrun --sdk iphoneos nm -gUj "$work/ios-combined.dylib" | grep -E '^_?(bg018|qa_probe)'; then exit 1; fi
if xcrun --sdk iphoneos otool -L "$work/ios-combined.dylib" | grep -Ei 'libsqlite|Expo'; then exit 1; fi

echo 'Patched amalgamation hashes (generated by the module on both targets)'
shasum -a 256 "$work/android/bg018-private/sqlite3.c" "$work/ios/bg018-private/sqlite3.c"
shasum -a 256 "$android" "$work/android-combined.so" "$work/android-combined.map" \
  "$work/ios-combined.dylib" "$work/ios-combined.map"
echo 'PASS: isolated cross-link with stock SQLite on both targets; no mobile runtime'
