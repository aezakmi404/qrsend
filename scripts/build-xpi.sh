#!/bin/sh
set -e
root="$(cd "$(dirname "$0")/.." && pwd)"
version=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$root/extension/manifest.json" | head -1)
out="$root/dist/QRsend-$version.xpi"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R "$root/extension/." "$tmp/"
find "$tmp" -exec touch -d '2000-01-01 00:00:00 UTC' {} +
mkdir -p "$root/dist"
rm -f "$out"
(cd "$tmp" && find . -type f ! -name .DS_Store | LC_ALL=C sort | zip -q -X -9 -@ "$out")
(cd "$root/dist" && sha256sum "QRsend-$version.xpi" | tee "QRsend-$version.xpi.sha256")
