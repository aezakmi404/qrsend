#!/bin/sh
set -e
root="$(cd "$(dirname "$0")/.." && pwd)"
cd "$root/vendor-src"
npm ci --silent --ignore-scripts
npx esbuild entry.js --bundle --format=esm --target=es2022 --outfile=../extension/vendor/pq.js --log-level=error
npx esbuild zxing-entry.js --bundle --format=esm --target=es2022 --outfile=../extension/vendor/zxing.js --log-level=error
node wasm-b64.mjs node_modules/zxing-wasm/dist/reader/zxing_reader.wasm ../extension/vendor/zxing-wasm.js
cp node_modules/jsqr/dist/jsQR.js ../extension/lib/jsQR.js
cp node_modules/qrcode-generator/dist/qrcode.js ../extension/lib/qrcode.js
cp node_modules/zxing-wasm/LICENSE ../licenses/zxing-wasm.txt
rm -rf node_modules
cd ../extension
sha256sum vendor/pq.js vendor/zxing.js vendor/zxing-wasm.js lib/jsQR.js lib/qrcode.js > vendor/SHA256SUMS
cat vendor/SHA256SUMS
