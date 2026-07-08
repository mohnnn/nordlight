#!/bin/bash
# Generate the Nor Light app icon: icon.png (1024) + icon.icns for the bundle.
set -euo pipefail
cd "$(dirname "$0")"

xcrun swiftc -O make-icon.swift -o make-icon
./make-icon icon.png
rm -f make-icon

rm -rf icon.iconset
mkdir -p icon.iconset
for sz in 16 32 128 256 512; do
  sips -z $sz $sz icon.png --out "icon.iconset/icon_${sz}x${sz}.png" >/dev/null
  sips -z $((sz*2)) $((sz*2)) icon.png --out "icon.iconset/icon_${sz}x${sz}@2x.png" >/dev/null
done
iconutil -c icns icon.iconset -o icon.icns
rm -rf icon.iconset
echo "Built icon.png + icon.icns"
