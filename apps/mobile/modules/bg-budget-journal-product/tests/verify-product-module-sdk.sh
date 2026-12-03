#!/bin/bash
set -euo pipefail

if [[ $# != 5 ]]; then
  echo 'usage: verify-product-module-sdk.sh Android-sdk JDK gradle-modules ExpoModulesCore-classes.jar iOS-XCFrameworkIntermediates' >&2
  exit 2
fi
module=$(cd "$(dirname "$0")/.." && pwd -P)
mobile=$(cd "$module/../.." && pwd -P)
android="$1/platforms/android-36/android.jar"
jdk=$2
gradle=$3
expo=$4
frameworks=$5
work=$(mktemp -d "${TMPDIR:-/tmp}/bg018-product-module-sdk.XXXXXX")
trap 'rm -rf -- "$work"' EXIT
jar() { find "$gradle/$1/$2" -name "$3" -print -quit; }
version=2.3.20
compiler=$(jar org.jetbrains.kotlin/kotlin-compiler-embeddable "$version" 'kotlin-compiler-embeddable-*.jar')
stdlib=$(jar org.jetbrains.kotlin/kotlin-stdlib "$version" 'kotlin-stdlib-*.jar')
daemon=$(jar org.jetbrains.kotlin/kotlin-daemon-embeddable "$version" 'kotlin-daemon-embeddable-*.jar')
reflect=$(jar org.jetbrains.kotlin/kotlin-reflect "$version" 'kotlin-reflect-*.jar')
annotations=$(jar org.jetbrains/annotations 23.0.0 'annotations-*.jar')
coroutines=$(jar org.jetbrains.kotlinx/kotlinx-coroutines-core-jvm 1.8.0 'kotlinx-coroutines-core-jvm-*.jar')
for dep in "$compiler" "$stdlib" "$daemon" "$reflect" "$annotations" "$coroutines" "$android" "$expo"; do test -f "$dep"; done
"$jdk/bin/java" -cp "$compiler:$stdlib:$daemon:$reflect:$annotations:$coroutines" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler \
  -no-stdlib -no-reflect -jvm-target 17 -Werror -classpath "$stdlib:$android:$expo" -d "$work/module.jar" \
  "$module/android/src/main/java/bg018/productjournal/"*.kt
"$jdk/bin/javap" -p -c -classpath "$work/module.jar" bg018.productjournal.BgBudgetJournalProductModule > "$work/android-bytecode"
awk '/private final .* productCapability\(\);/{found=1} found{print; if(/areturn/)exit}' "$work/android-bytecode" > "$work/off-bytecode"
grep 'aconst_null' "$work/off-bytecode"
shasum -a 256 "$expo" "$work/module.jar"
echo 'PASS: Kotlin module compiles against actual Expo Modules Core and Android SDK; OFF capability is null in bytecode'

sdk=$(xcrun --sdk iphoneos --show-sdk-path)
node "$module/prepare-engine.cjs" "$mobile" "$work/engine"
cc=(xcrun --sdk iphoneos clang -target arm64-apple-ios16.4 -isysroot "$sdk" -std=gnu11
  -fvisibility=hidden -Werror=unguarded-availability -I"$work/engine")
"${cc[@]}" -c "$module/ios/PrivateSQLite.c" -o "$work/sqlite.o"
"${cc[@]}" -c "$module/ios/PrivateJournal.c" -o "$work/journal.o"
SDKROOT="$sdk" swiftc -emit-library -module-name BgBudgetJournalProduct -swift-version 6 \
  -target arm64-apple-ios16.4 -sdk "$sdk" -F "$frameworks/ExpoModulesJSI" -F "$frameworks/React-Core-prebuilt" \
  -F "$frameworks/ReactNativeDependencies" -F "$frameworks/ExpoModulesCore" \
  -framework ExpoModulesCore -framework ExpoModulesJSI -Xcc -fmodule-map-file="$module/ios/ProductStorage.modulemap" \
  -module-cache-path "$work/swift-cache" "$module/ios/ProductJournalStorage.swift" \
  "$module/ios/BgBudgetJournalProductModule.swift" "$work/sqlite.o" "$work/journal.o" -o "$work/module.dylib"
xcrun --sdk iphoneos vtool -show-build "$work/module.dylib" | grep -E 'platform|minos|sdk'
xcrun --sdk iphoneos otool -L "$work/module.dylib" | grep 'ExpoModulesCore.framework'
xcrun --sdk iphoneos nm -gUj "$work/module.dylib" > "$work/visible"
if grep -E '^_bg018_|^_exsqlite3_' "$work/visible"; then exit 1; fi
shasum -a 256 "$frameworks/ExpoModulesCore/ExpoModulesCore.framework/ExpoModulesCore" \
  "$frameworks/ExpoModulesJSI/ExpoModulesJSI.framework/ExpoModulesJSI" "$work/module.dylib"
echo 'PASS: iPhoneOS module linked with actual Expo frameworks and private C engine; no runtime'
