# Third-party code

Hashes are in `extension/vendor/SHA256SUMS`.

| File | Upstream | Version | License |
|---|---|---|---|
| `extension/lib/jsQR.js` | [jsQR](https://www.npmjs.com/package/jsqr), `dist/jsQR.js`, unmodified | 1.4.0 | Apache-2.0 |
| `extension/lib/qrcode.js` | [qrcode-generator](https://www.npmjs.com/package/qrcode-generator), `dist/qrcode.js`, unmodified | 2.0.4 | MIT |
| `extension/vendor/zxing.js` | esbuild bundle (not minified) of `readBarcodes` and `prepareZXingModule` from [zxing-wasm](https://www.npmjs.com/package/zxing-wasm) | 3.1.8 | MIT |
| `extension/vendor/zxing-wasm.js` | `dist/reader/zxing_reader.wasm` of zxing-wasm as base64, unmodified (contains [zxing-cpp](https://github.com/zxing-cpp/zxing-cpp)) | 3.1.8 | Apache-2.0 |
| `extension/vendor/pq.js` | esbuild bundle (not minified) of `ml_kem768_x25519` from [@noble/post-quantum](https://www.npmjs.com/package/@noble/post-quantum) with `@noble/curves` and `@noble/hashes` | 0.7.1 (curves 2.4.0, hashes 2.4.0) | MIT |

License texts are in `licenses/`.

## Rebuild

    sh scripts/verify.sh

Installs the versions from `vendor-src/package-lock.json`, builds `pq.js` and `zxing.js` with esbuild 0.28.2 (`--bundle --format=esm --target=es2022`), encodes the wasm file as base64 and compares all the built files with the ones in `extension/`.

To update after bumping a version in `vendor-src/package.json`:

    sh scripts/build-vendor.sh
