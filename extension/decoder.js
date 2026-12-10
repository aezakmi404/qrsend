import { prepareZXingModule, readBarcodes } from "./vendor/zxing.js";

import wasmB64 from "./vendor/zxing-wasm.js";

const FAST = {
  formats: [ "QRCode" ],
  tryHarder: false,
  tryRotate: false,
  tryInvert: false,
  tryDownscale: false,
  maxNumberOfSymbols: 4
};

const HARD = {
  formats: [ "QRCode" ],
  tryHarder: true,
  tryRotate: true,
  tryInvert: false,
  tryDownscale: true,
  maxNumberOfSymbols: 4
};

const HARD_AFTER = 6;

let ready = null;

function initWasm() {
  if (!ready) {
    ready = (async () => {
      if (typeof WebAssembly !== "object") return false;
      const bin = Uint8Array.from(atob(wasmB64), c => c.charCodeAt(0));
      await prepareZXingModule({
        overrides: {
          wasmBinary: bin
        },
        fireImmediately: true
      });
      return true;
    })().catch(() => false);
  }
  return ready;
}

function corners(p) {
  return [ p.topLeft, p.topRight, p.bottomRight, p.bottomLeft ].map(c => ({
    x: c.x,
    y: c.y
  }));
}

let shared = null;

function createDecoder() {
  if (!shared) {
    shared = initWasm().then(wasm => {
      let miss = 0;
      if (wasm) return {
        kind: "zxing",
        async decode(img) {
          const hard = miss >= HARD_AFTER && miss % 2 === 0;
          const res = await readBarcodes(img, hard ? HARD : FAST);
          const out = [];
          for (const r of res) {
            if (!r.isValid || !r.bytes || !r.bytes.length) continue;
            out.push({
              bytes: Uint8Array.from(r.bytes),
              text: r.text,
              corners: corners(r.position)
            });
          }
          miss = out.length ? 0 : miss + 1;
          return out;
        }
      };
      return {
        kind: "jsqr",
        async decode(img) {
          const c = jsQR(img.data, img.width, img.height, {
            inversionAttempts: "dontInvert"
          });
          if (!c || !c.binaryData || !c.binaryData.length) return [];
          const l = c.location;
          return [ {
            bytes: Uint8Array.from(c.binaryData),
            text: c.data,
            corners: [ l.topLeftCorner, l.topRightCorner, l.bottomRightCorner, l.bottomLeftCorner ].map(p => ({
              x: p.x,
              y: p.y
            }))
          } ];
        }
      };
    });
  }
  return shared;
}

export { createDecoder };
