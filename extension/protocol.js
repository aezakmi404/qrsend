import * as LT from "./lt.js";

const T_HEADER = 0;

const T_DATA = 1;

const T_FOUNTAIN = 2;

const MODE = {
  TEXT: 0,
  E2EE: 1,
  KEY: 2
};

const ID_LEN = 8;

const LIMITS = {
  maxTransport: 4294967295,
  maxKeyCard: 4096,
  minChunk: 47,
  maxChunk: 2e3,
  minFountainBlocks: 8,
  expectOverhead: 1.1,
  headerEvery: 16,
  lossWindow: 48
};

const MAX_TRANSPORT = LIMITS.maxTransport;

const HEADER_BASE = 7 + 1 + 2 + 4 + 4 + 32 + 4;

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf, end = buf.length) {
  let c = 4294967295;
  for (let i = 0; i < end; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ c >>> 8;
  return (c ^ 4294967295) >>> 0;
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
}

function bytesEqual(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function packContainer(meta, data) {
  const m = (new TextEncoder).encode(JSON.stringify(meta));
  if (m.length > 65535) throw new Error("meta too long");
  const out = new Uint8Array(2 + m.length + data.length);
  new DataView(out.buffer).setUint16(0, m.length, false);
  out.set(m, 2);
  out.set(data, 2 + m.length);
  return out;
}

function unpackContainer(buf) {
  if (buf.length < 2) throw new Error("bad container");
  const mlen = new DataView(buf.buffer, buf.byteOffset, buf.byteLength).getUint16(0, false);
  if (2 + mlen > buf.length) throw new Error("bad container");
  let meta = {};
  try {
    meta = JSON.parse(new TextDecoder("utf-8", {
      fatal: true
    }).decode(buf.subarray(2, 2 + mlen)));
  } catch {
    meta = {};
  }
  if (typeof meta !== "object" || meta === null || Array.isArray(meta)) meta = {};
  return {
    meta: meta,
    data: buf.subarray(2 + mlen)
  };
}

function putPrefix(v, type, sid) {
  v.setUint8(0, 70);
  v.setUint8(1, 50);
  v.setUint8(2, type);
  v.setUint32(3, sid, false);
}

function seal(buf) {
  new DataView(buf.buffer).setUint32(buf.length - 4, crc32(buf, buf.length - 4), false);
  return buf;
}

const headerLen = mode => HEADER_BASE + (mode === MODE.E2EE ? ID_LEN : 0);

function buildHeader({sid: sid, mode: mode = MODE.TEXT, chunkSize: chunkSize, totalSize: totalSize, totalChunks: totalChunks, sha: sha, keyId: keyId = null}) {
  if (mode === MODE.E2EE && (!keyId || keyId.length !== ID_LEN)) throw new Error("keyId required");
  const b = new Uint8Array(headerLen(mode));
  const v = new DataView(b.buffer);
  putPrefix(v, T_HEADER, sid);
  v.setUint8(7, mode);
  v.setUint16(8, chunkSize, false);
  v.setUint32(10, totalSize, false);
  v.setUint32(14, totalChunks, false);
  b.set(sha, 18);
  if (mode === MODE.E2EE) b.set(keyId, 50);
  return seal(b);
}

function buildData(sid, index, payload) {
  const b = new Uint8Array(7 + 4 + payload.length + 4);
  const v = new DataView(b.buffer);
  putPrefix(v, T_DATA, sid);
  v.setUint32(7, index, false);
  b.set(payload, 11);
  return seal(b);
}

function buildFountain(sid, n, payload) {
  const b = new Uint8Array(7 + 4 + payload.length + 4);
  const v = new DataView(b.buffer);
  putPrefix(v, T_FOUNTAIN, sid);
  v.setUint32(7, n, false);
  b.set(payload, 11);
  return seal(b);
}

function parseFrame(b) {
  if (!(b instanceof Uint8Array) || b.length < 15 || b.length > 4096) return {
    kind: "foreign"
  };
  if (b[0] !== 70 || b[1] !== 50) return {
    kind: "foreign"
  };
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (crc32(b, b.length - 4) !== v.getUint32(b.length - 4, false)) return {
    kind: "corrupt"
  };
  const sid = v.getUint32(3, false);
  const type = b[2];
  if (type === T_DATA) {
    return {
      kind: "data",
      sid: sid,
      index: v.getUint32(7, false),
      payload: b.subarray(11, b.length - 4)
    };
  }
  if (type === T_FOUNTAIN) {
    return {
      kind: "fountain",
      sid: sid,
      n: v.getUint32(7, false),
      payload: b.subarray(11, b.length - 4)
    };
  }
  if (type === T_HEADER) {
    const mode = b[7];
    if (mode !== MODE.TEXT && mode !== MODE.E2EE && mode !== MODE.KEY) return {
      kind: "invalid"
    };
    if (b.length !== headerLen(mode)) return {
      kind: "invalid"
    };
    const chunkSize = v.getUint16(8, false);
    const totalSize = v.getUint32(10, false);
    const totalChunks = v.getUint32(14, false);
    if (chunkSize < LIMITS.minChunk || chunkSize > LIMITS.maxChunk) return {
      kind: "invalid"
    };
    const maxSize = mode === MODE.KEY ? LIMITS.maxKeyCard : MAX_TRANSPORT;
    if (totalSize < 1 || totalSize > maxSize) return {
      kind: "invalid"
    };
    if (totalChunks !== Math.ceil(totalSize / chunkSize)) return {
      kind: "invalid"
    };
    return {
      kind: "header",
      sid: sid,
      mode: mode,
      chunkSize: chunkSize,
      totalSize: totalSize,
      totalChunks: totalChunks,
      sha: b.slice(18, 50),
      keyId: mode === MODE.E2EE ? b.slice(50, 50 + ID_LEN) : null
    };
  }
  return {
    kind: "invalid"
  };
}

class SenderSession {
  constructor(transport, sha, chunkSize, {mode: mode = MODE.TEXT, keyId: keyId = null, fountain: fountain = false} = {}) {
    if (chunkSize < LIMITS.minChunk || chunkSize > LIMITS.maxChunk) throw new Error("bad chunk size");
    if (transport.length < 1 || transport.length > (mode === MODE.KEY ? LIMITS.maxKeyCard : MAX_TRANSPORT)) throw new Error("bad size");
    this.transport = transport;
    this.chunkSize = chunkSize;
    this.mode = mode;
    this.totalChunks = Math.ceil(transport.length / chunkSize);
    this.fountain = !!fountain && mode !== MODE.KEY && this.totalChunks >= LIMITS.minFountainBlocks;
    this.reseed();
    this.sid = crypto.getRandomValues(new Uint32Array(1))[0];
    this.header = buildHeader({
      sid: this.sid,
      mode: mode,
      chunkSize: chunkSize,
      totalSize: transport.length,
      totalChunks: this.totalChunks,
      sha: sha,
      keyId: keyId
    });
    const per = LIMITS.headerEvery;
    this.slotCount = this.totalChunks + Math.ceil(this.totalChunks / per);
  }
  reseed() {
    this.salt = this.fountain ? crypto.getRandomValues(new Uint32Array(1))[0] : 0;
  }
  get maxFrameLen() {
    if (this.maxLen === undefined) {
      this.maxLen = Math.max(this.header.length, this.frameAtSlot(1, 0).bytes.length, this.frameAtSlot(this.slotCount - 1, 0).bytes.length);
    }
    return this.maxLen;
  }
  block(i) {
    const s = i * this.chunkSize, e = Math.min(s + this.chunkSize, this.transport.length);
    if (e - s === this.chunkSize) return this.transport.subarray(s, e);
    const out = new Uint8Array(this.chunkSize);
    out.set(this.transport.subarray(s, e));
    return out;
  }
  symbolFrame(lap, i) {
    const n = this.salt + lap * this.totalChunks + i >>> 0;
    return buildFountain(this.sid, n, LT.encodeSymbol(this.totalChunks, n, this.chunkSize, k => this.block(k)));
  }
  dataFrame(i) {
    const s = i * this.chunkSize;
    return buildData(this.sid, i, this.transport.subarray(s, Math.min(s + this.chunkSize, this.transport.length)));
  }
  frameAtSlot(slot, lap = 0) {
    const per = LIMITS.headerEvery;
    const block = Math.floor(slot / (per + 1));
    const within = slot % (per + 1);
    if (within === 0) return {
      kind: "header",
      index: -1,
      bytes: this.header
    };
    const index = block * per + within - 1;
    return {
      kind: "data",
      index: index,
      bytes: this.fountain ? this.symbolFrame(lap, index) : this.dataFrame(index)
    };
  }
}

class Assembler {
  constructor() {
    this.buf = null;
    this.reset();
  }
  reset() {
    if (this.buf) this.buf.fill(0);
    this.header = null;
    this.buf = null;
    this.have = null;
    this.count = 0;
    this.dec = null;
    this.seen = null;
    this.fountain = false;
    this.stats = {
      corrupt: 0,
      foreign: 0,
      dup: 0,
      syms: 0,
      loss: null
    };
    this.win = {
      first: 0,
      min: 0,
      max: 0,
      cnt: 0
    };
  }
  noteSymbol(n) {
    const w = this.win;
    if (w.cnt === 0) {
      w.first = n;
      w.min = w.max = 0;
    } else {
      const o = n - w.first | 0;
      if (o < w.min) w.min = o;
      if (o > w.max) w.max = o;
    }
    if (++w.cnt < LIMITS.lossWindow) return;
    const span = w.max - w.min + 1;
    w.cnt = 0;
    if (span > LIMITS.lossWindow * 64) return;
    const l = Math.min(1, Math.max(0, 1 - LIMITS.lossWindow / span));
    this.stats.loss = this.stats.loss === null ? l : this.stats.loss * .6 + l * .4;
  }
  get total() {
    return this.header ? this.header.totalChunks : 0;
  }
  get complete() {
    return !!this.header && this.count === this.header.totalChunks;
  }
  get progress() {
    if (!this.header) return 0;
    const K = this.header.totalChunks, direct = this.count / K;
    return this.fountain ? Math.max(direct, Math.min(.99, this.stats.syms / (LIMITS.expectOverhead * K))) : direct;
  }
  adopt(h) {
    this.reset();
    this.header = h;
    this.buf = new Uint8Array(h.totalSize);
    this.have = new Uint8Array(h.totalChunks);
    this.dec = new LT.Decoder(h.totalChunks, h.chunkSize, this.buf, this.have, () => {
      this.count++;
    });
    this.seen = new Set;
  }
  accept(bytes) {
    const f = parseFrame(bytes);
    if (f.kind === "foreign") {
      this.stats.foreign++;
      return f;
    }
    if (f.kind === "corrupt") {
      this.stats.corrupt++;
      return f;
    }
    if (f.kind === "invalid") return f;
    if (f.kind === "fountain") {
      if (!this.header) return {
        kind: "early"
      };
      const h2 = this.header;
      if (f.sid !== h2.sid) return {
        kind: "wrong"
      };
      if (f.payload.length !== h2.chunkSize) return {
        kind: "invalid"
      };
      if (this.complete || this.seen.has(f.n)) {
        this.stats.dup++;
        return {
          kind: "dup"
        };
      }
      this.seen.add(f.n);
      this.fountain = true;
      this.stats.syms++;
      this.noteSymbol(f.n);
      this.dec.add(f.n, f.payload);
      return this.complete ? {
        kind: "complete",
        index: -1
      } : {
        kind: "chunk",
        index: -1
      };
    }
    if (f.kind === "header") {
      if (!this.header) {
        try {
          this.adopt(f);
        } catch {
          this.reset();
          return {
            kind: "nomem",
            header: f
          };
        }
        return {
          kind: "header",
          header: f
        };
      }
      if (f.sid === this.header.sid) return {
        kind: "same-header"
      };
      return {
        kind: "other",
        header: f
      };
    }
    if (!this.header) return {
      kind: "early"
    };
    const h = this.header;
    if (f.sid !== h.sid) return {
      kind: "wrong"
    };
    if (f.index >= h.totalChunks) return {
      kind: "invalid"
    };
    const expect = f.index === h.totalChunks - 1 ? h.totalSize - f.index * h.chunkSize : h.chunkSize;
    if (f.payload.length !== expect) return {
      kind: "invalid"
    };
    if (this.have[f.index]) {
      this.stats.dup++;
      return {
        kind: "dup"
      };
    }
    this.dec.learn(f.index, f.payload);
    return this.complete ? {
      kind: "complete",
      index: f.index
    } : {
      kind: "chunk",
      index: f.index
    };
  }
  async verify() {
    return bytesEqual(await sha256(this.buf), this.header.sha);
  }
  static parseContainer(plain) {
    const {meta: meta, data: data} = unpackContainer(plain);
    const compressed = meta.z === "dr";
    if (compressed) {
      if (!Number.isInteger(meta.s) || meta.s < 0) throw new Error("bad container");
    } else if (typeof meta.s === "number" && meta.s !== data.length) throw new Error("size mismatch");
    return {
      compressed: compressed,
      size: typeof meta.s === "number" ? meta.s : data.length,
      mime: typeof meta.t === "string" ? meta.t.slice(0, 100) : "",
      kind: meta.k === "file" ? "file" : "text",
      name: typeof meta.n === "string" ? meta.n : "",
      data: data
    };
  }
}

function formatId(id) {
  return Array.from(id, x => x.toString(16).padStart(2, "0")).join("").toUpperCase().replace(/(.{4})(?=.)/g, "$1-");
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;

function sanitizeFileName(raw, fallback = "file") {
  let s = String(raw ?? "").normalize("NFC");
  s = s.split(/[\\/]/).pop();
  s = s.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "");
  s = s.replace(/[<>:"|?*\\]/g, "_");
  s = s.replace(/^[\s.]+|[\s.]+$/g, "");
  if (!s) return fallback;
  const dot = s.lastIndexOf(".");
  let base = dot > 0 ? s.slice(0, dot) : s, ext = dot > 0 ? s.slice(dot) : "";
  if (RESERVED.test(base)) base = "_" + base;
  if (ext.length > 16) ext = ext.slice(0, 16);
  const room = Math.max(1, 120 - ext.length);
  if (Array.from(base).length > room) base = Array.from(base).slice(0, room).join("");
  return base + ext;
}

const canCompress = () => typeof CompressionStream === "function" && typeof DecompressionStream === "function";

async function pump(stream, limit) {
  const reader = stream.getReader(), parts = [];
  let total = 0;
  for (;;) {
    const {done: done, value: value} = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      reader.cancel().catch(() => {});
      throw new Error("size mismatch");
    }
    parts.push(value);
  }
  const out = new Uint8Array(total);
  let o = 0;
  for (const x of parts) {
    out.set(x, o);
    o += x.length;
  }
  return out;
}

async function deflate(data) {
  if (!canCompress() || data.length < 64) return null;
  try {
    const out = await pump(new Blob([ data ]).stream().pipeThrough(new CompressionStream("deflate-raw")), data.length);
    return out.length < data.length * .97 ? out : null;
  } catch {
    return null;
  }
}

async function inflate(data, expected) {
  if (!canCompress()) throw new Error("decompression unsupported");
  const out = await pump(new Blob([ data ]).stream().pipeThrough(new DecompressionStream("deflate-raw")), expected);
  if (out.length !== expected) throw new Error("size mismatch");
  return out;
}

export { Assembler, ID_LEN, LIMITS, MODE, SenderSession, T_DATA, T_FOUNTAIN, T_HEADER, buildData, buildFountain, buildHeader, bytesEqual, canCompress, crc32, deflate, formatId, inflate, packContainer, parseFrame, sanitizeFileName, sha256, unpackContainer };