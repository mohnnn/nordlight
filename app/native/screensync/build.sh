#!/bin/bash
# Compile the native ScreenCaptureKit screen-sync helper.
# Needs the Xcode command-line tools (`xcode-select --install`).
set -euo pipefail

cd "$(dirname "$0")"

OUT="ScreenSyncHelper"
SRC="ScreenSyncHelper.swift"

# Build a universal binary when possible so the packaged app runs on both
# Apple Silicon and Intel; fall back to the host arch if a target is missing.
ARCHS=(-target arm64-apple-macos12.3 -target x86_64-apple-macos12.3)

echo "Compiling $SRC → $OUT ..."
if xcrun swiftc -O -target arm64-apple-macos12.3 "$SRC" -o "${OUT}.arm64" 2>/dev/null \
   && xcrun swiftc -O -target x86_64-apple-macos12.3 "$SRC" -o "${OUT}.x86_64" 2>/dev/null; then
  lipo -create "${OUT}.arm64" "${OUT}.x86_64" -output "$OUT"
  rm -f "${OUT}.arm64" "${OUT}.x86_64"
  echo "Built universal binary: $OUT"
else
  echo "Universal build unavailable — building for the host arch only."
  xcrun swiftc -O "$SRC" -o "$OUT"
  echo "Built: $OUT"
fi

chmod +x "$OUT"
echo "Done."
