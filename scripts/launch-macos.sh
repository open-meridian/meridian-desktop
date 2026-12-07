#!/bin/bash
# Opens a built macOS .dmg read-only, checks the app's signature (an ad-hoc one at least: Apple silicon runs no code
# whose signature does not check), launches the app from the image, and checks it is still running a few seconds
# later and that its updater is as expected. Then quits it and detaches the image.
# Usage: scripts/launch-macos.sh DMG off|on
set -euo pipefail
dmg="$1"; updates="$2"
mnt="$(mktemp -d)"; profile="$(mktemp -d)"; log="$(mktemp)"; pid=""
done_() {
  if [ -n "$pid" ]; then kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; fi
  hdiutil detach "$mnt" -force >/dev/null 2>&1 || true
  rm -rf "$profile"
}
trap done_ EXIT
hdiutil attach -nobrowse -readonly -mountpoint "$mnt" "$dmg" >/dev/null
app="$mnt/Meridian Desktop.app"
codesign --verify --deep --strict "$app"
echo "launch: the signature on $(basename "$dmg")'s app checks"
"$app/Contents/MacOS/Meridian Desktop" --user-data-dir="$profile" --use-mock-keychain >"$log" 2>&1 &
pid=$!
sleep 10
if ! kill -0 "$pid" 2>/dev/null; then
  status=0; wait "$pid" || status=$?; pid=""
  echo "launch: $(basename "$dmg") is not running 10 s after launch (exit ${status}); what it said:" >&2
  cat "$log" >&2
  exit 1
fi
cat "$log"
grep -q "^updates: ${updates}\b" "$log" || { echo "launch: the log does not say \"updates: ${updates}\"" >&2; exit 1; }
echo "launch: $(basename "$dmg") is running, updates ${updates}"
