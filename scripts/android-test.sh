#!/usr/bin/env bash
# Installs the real release APK on a running emulator and runs the Maestro flows.
# Usage: bash scripts/android-test.sh [--apk file.apk] [--flows folder-or-file]
# If CLAUDE.md does not say "Phone test app uses: test data", only flows tagged read-only are run.
# Needs: Android SDK tools, a running emulator, Maestro. Exit 0 = passed, 1 = failed, 3 = NOT tested.
set -u
cd "$(dirname "$0")/.." || exit 1
apk=""; flows=".maestro"
while [ $# -gt 0 ]; do
  case "$1" in
    --apk) apk="${2:-}"; shift 2 || exit 2;;
    --flows) flows="${2:-}"; shift 2 || exit 2;;
    *) echo "Usage: bash scripts/android-test.sh [--apk file.apk] [--flows folder-or-file]"; exit 2;;
  esac
done
stop() { echo "NOT TESTED: $1"; exit 3; }

sdk="${ANDROID_HOME:-${ANDROID_SDK_ROOT:-}}"
[ -n "$sdk" ] || for d in "$HOME/Library/Android/sdk" "$HOME/Android/Sdk" "$HOME/AppData/Local/Android/Sdk"; do [ -d "$d" ] && sdk="$d" && break; done
find_tool() { # name -> path, looking in PATH and then the newest build-tools
  local f; command -v "$1" 2>/dev/null && return
  for f in "$1" "$1.exe" "$1.bat"; do
    f="$(ls -d "$sdk/platform-tools/$f" "$sdk/emulator/$f" "$sdk"/build-tools/*/"$f" 2>/dev/null | sort -V | tail -n 1)"
    [ -n "$f" ] && { echo "$f"; return; }
  done
}
adb="$(find_tool adb)"; aapt="$(find_tool aapt2)"; [ -n "$aapt" ] || aapt="$(find_tool aapt)"
signer="$(find_tool apksigner)"; align="$(find_tool zipalign)"
[ -n "$adb" ] || stop "adb was not found. Install Android Studio, or set ANDROID_HOME to the SDK folder."
command -v maestro >/dev/null 2>&1 || stop "Maestro is not installed (see README-START-HERE.md)."
[ -e "$flows" ] || stop "no flows at $flows."

phone="$(bash scripts/state.sh data)"; tags=""
case "$phone" in
  *phone=test*) echo "Data: test data, so real saves are allowed.";;
  *) echo "Data: LIVE (or not stated in CLAUDE.md). Running only flows tagged read-only. Real saves are NOT CHECKED."
     grep -rlE '^[[:space:]]*(tags:.*[^a-z-]read-only([^a-z-]|$)|-[[:space:]]*["'"'"']?read-only["'"'"']?[[:space:]]*$)' --include='*.yaml' --include='*.yml' "$flows" >/dev/null 2>&1 || stop "no flow in $flows is tagged read-only, and the app may use live data."
     tags="--include-tags=read-only";;
esac

# Emulators only, never a personal phone.
device="$("$adb" devices | tr -d '\r' | awk '$1 ~ /^emulator-/ && $2 == "device" {print $1; exit}')"
if [ -z "$device" ]; then
  emu="$(find_tool emulator)"; avd="$([ -n "$emu" ] && "$emu" -list-avds 2>/dev/null | grep -v '^INFO' | tr -d '\r' | head -n 1)"
  stop "no emulator is running. Start one in Android Studio${avd:+, or run: \"$emu\" -avd $avd}"
fi

if [ -z "$apk" ]; then
  apk="$(find . \( -name node_modules -o -name .git -o -name reports \) -prune -o -type f -path '*/build/*' -name '*release*.apk' -print 2>/dev/null | while IFS= read -r f; do printf '%s\t%s\n' "$(date -r "$f" +%s)" "$f"; done | sort -rn | head -n 1 | cut -f2-)"
  [ -n "$apk" ] || stop "no release APK found. Run: bash scripts/check.sh full   (or pass --apk file.apk)"
fi
[ -f "$apk" ] || stop "$apk does not exist."
echo "APK: $apk (built $(date -r "$apk" '+%F %H:%M'))"
case "$apk" in *debug*) echo "WARNING: this is a debug build. Shrinking and obfuscation problems will not show.";; esac
newer="$(git ls-files -- '*.kt' '*.java' '*.gradle' '*.kts' '*.dart' '*.ts' '*.tsx' '*.js' '*.jsx' 2>/dev/null | while IFS= read -r f; do [ "$f" -nt "$apk" ] && echo "$f" && break; done)"
[ -n "$newer" ] && echo "WARNING: code changed after this APK was built ($newer). Build again to test the current code."

mkdir -p reports/android
if [ -n "$signer" ] && ! "$signer" verify "$apk" >/dev/null 2>&1; then
  key="$HOME/.android/debug.keystore"
  [ -n "$align" ] && [ -f "$key" ] || stop "the APK is not signed, and there is no debug key to sign a test copy with. Run any debug build once to create it."
  "$align" -f 4 "$apk" reports/android/aligned.apk >/dev/null && "$signer" sign --ks "$key" --ks-pass pass:android --out reports/android/test-copy.apk reports/android/aligned.apk || stop "could not sign a test copy."
  apk="reports/android/test-copy.apk"; echo "Signed a test copy with the debug key. Do not publish it. Sign-in services tied to your real key may refuse it."
fi

app="${APP_ID:-}"
if [ -z "$app" ] && [ -n "$aapt" ]; then app="$("$aapt" dump badging "$apk" 2>/dev/null | sed -n "s/^package: name='\([^']*\)'.*/\1/p" | head -n 1)"; fi
[ -n "$app" ] || stop "could not read the app ID. Run again with: APP_ID=com.example.app bash scripts/android-test.sh"

if ! result="$("$adb" -s "$device" install -r "$apk" 2>&1)"; then
  echo "$result" | tail -n 3
  case "$result" in *UPDATE_INCOMPATIBLE*|*VERSION_DOWNGRADE*) stop "another copy of $app is on the emulator. Remove it there (this deletes its test data), then run again.";; *) stop "the APK could not be installed.";; esac
fi
"$adb" -s "$device" logcat -b crash -c >/dev/null 2>&1
echo "Testing $app on $device with $flows"
maestro --device "$device" test -e APP_ID="$app" $tags "$flows" > reports/android/maestro.log 2>&1 < /dev/null; code=$?
tail -n 25 reports/android/maestro.log | cut -c1-200
"$adb" -s "$device" logcat -b crash -d > reports/android/crash.log 2>/dev/null
if grep -qF "$app" reports/android/crash.log; then
  echo "CRASH (full log: reports/android/crash.log)"; grep -E 'FATAL|Process:|Exception|Error|Caused by|signal ' reports/android/crash.log | head -n 12 | cut -c1-200; code=1
fi
if [ "$code" = 0 ]; then echo "RESULT: passed"; else echo "RESULT: failed (full log: reports/android/maestro.log)"; exit 1; fi
