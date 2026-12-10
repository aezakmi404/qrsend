#!/bin/sh
set -e
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/vendor-src"
npm ci --silent --ignore-scripts
npx esbuild entry.js --bundle --format=esm --target=es2022 --outfile=../extension/vendor/pq.js --log-level=error
cp node_modules/jsqr/dist/jsQR.js ../extension/lib/jsQR.js
cp node_modules/qrcode-generator/dist/qrcode.js ../extension/lib/qrcode.js
rm -rf node_modules
cd ../extension
sha256sum vendor/pq.js lib/jsQR.js lib/qrcode.js > vendor/SHA256SUMS
cat vendor/SHA256SUMS
