const GEN_BLOCKS = 2048;

const C = .1, DELTA = .5;

function genLayout(K) {
  const G = Math.max(1, Math.ceil(K / GEN_BLOCKS)), base = Math.floor(K / G), rem = K % G;
  return {
    G: G,
    size: g => base + (g < rem ? 1 : 0),
    start: g => g * base + Math.min(g, rem)
  };
}

const distCache = new Map;

function dist(k) {
  let d = distCache.get(k);
  if (d) return d;
  const cdf = new Float64Array(k);
  if (k === 1) cdf[0] = 1; else {
    const R = Math.max(1, Math.round(C * Math.log(k / DELTA) * Math.sqrt(k)));
    const spike = Math.min(k, Math.max(1, Math.floor(k / R)));
    const w = new Float64Array(k);
    for (let i = 1; i <= k; i++) {
      let rho = i === 1 ? 1 / k : 1 / (i * (i - 1));
      let tau = 0;
      if (i < spike) tau = R / (i * k); else if (i === spike) tau = R * Math.round(Math.log(R / DELTA) * 1e3) / 1e3 / k;
      w[i - 1] = rho + tau;
    }
    let sum = 0;
    for (let i = 0; i < k; i++) sum += w[i];
    let acc = 0;
    for (let i = 0; i < k; i++) {
      acc += w[i] / sum;
      cdf[i] = acc;
    }
    cdf[k - 1] = 1;
  }
  d = {
    cdf: cdf
  };
  distCache.set(k, d);
  return d;
}

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = a + 1831565813 >>> 0;
    let t = Math.imul(a ^ a >>> 15, 1 | a);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return (t ^ t >>> 14) >>> 0;
  };
}

function symbolBlocks(k, g, j) {
  const next = rng((Math.imul(j + 1, 2654435761) ^ Math.imul(g + 1, 2246822507)) >>> 0);
  next();
  next();
  const {cdf: cdf} = dist(k);
  const u = next() / 4294967296;
  let lo = 0, hi = k - 1;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    if (cdf[mid] >= u) hi = mid; else lo = mid + 1;
  }
  const deg = lo + 1;
  if (deg >= k) return Array.from({
    length: k
  }, (_, i) => i);
  const set = new Set;
  while (set.size < deg) set.add(next() % k);
  return Array.from(set);
}

function encodeSymbol(K, n, chunk, getBlock) {
  const L = genLayout(K), g = n % L.G, j = Math.floor(n / L.G);
  const out = new Uint8Array(chunk);
  for (const b of symbolBlocks(L.size(g), g, j)) {
    const blk = getBlock(L.start(g) + b);
    for (let x = 0; x < chunk; x++) out[x] ^= blk[x];
  }
  return out;
}

class Decoder {
  constructor(K, chunk, store, have, onBlock) {
    this.K = K;
    this.chunk = chunk;
    this.store = store;
    this.have = have;
    this.onBlock = onBlock;
    this.L = genLayout(K);
    this.pend = new Map;
    this.syms = 0;
  }
  block(i) {
    return this.store.subarray(i * this.chunk, Math.min((i + 1) * this.chunk, this.store.length));
  }
  learn(i, bytes) {
    const queue = [ [ i, bytes ] ];
    while (queue.length) {
      const [bi, data] = queue.pop();
      if (this.have[bi]) continue;
      const blk = this.block(bi);
      if (data) blk.set(data.length > blk.length ? data.subarray(0, blk.length) : data);
      this.have[bi] = 1;
      this.onBlock(bi);
      const list = this.pend.get(bi);
      if (!list) continue;
      this.pend.delete(bi);
      for (const s of list) {
        if (s.dead) continue;
        for (let x = 0; x < blk.length; x++) s.data[x] ^= blk[x];
        s.left--;
        if (s.left === 1) {
          s.dead = true;
          const only = s.blocks.find(b => !this.have[b] && b !== bi);
          if (only !== void 0) queue.push([ only, s.data ]);
        } else if (s.left === 0) s.dead = true;
      }
    }
  }
  add(n, payload) {
    const g = n % this.L.G, j = Math.floor(n / this.L.G), st = this.L.start(g);
    const blocks = symbolBlocks(this.L.size(g), g, j).map(b => st + b);
    const data = payload.slice();
    const unknown = [];
    for (const b of blocks) {
      if (this.have[b]) {
        const blk = this.block(b);
        for (let x = 0; x < blk.length; x++) data[x] ^= blk[x];
      } else unknown.push(b);
    }
    this.syms++;
    if (unknown.length === 0) return;
    if (unknown.length === 1) {
      this.learn(unknown[0], data);
      return;
    }
    const s = {
      data: data,
      blocks: unknown,
      left: unknown.length,
      dead: false
    };
    for (const b of unknown) {
      let l = this.pend.get(b);
      if (!l) this.pend.set(b, l = []);
      l.push(s);
    }
  }
}

export { Decoder, GEN_BLOCKS, encodeSymbol, genLayout, symbolBlocks };