#!/bin/sh
set -e
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/extension"
sha256sum -c vendor/SHA256SUMS
command -v npm >/dev/null 2>&1 || { echo "npm not found: upstream rebuild skipped"; exit 0; }
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp "$root/vendor-src/package.json" "$root/vendor-src/package-lock.json" "$root/vendor-src/entry.js" "$tmp/"
cd "$tmp"
npm ci --silent --ignore-scripts
npx esbuild entry.js --bundle --format=esm --target=es2022 --outfile=pq.js --log-level=error
cmp pq.js "$root/extension/vendor/pq.js"
cmp node_modules/jsqr/dist/jsQR.js "$root/extension/lib/jsQR.js"
cmp node_modules/qrcode-generator/dist/qrcode.js "$root/extension/lib/qrcode.js"
echo "upstream rebuild: identical"
