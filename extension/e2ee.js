import { ml_kem768_x25519 as XWING } from "./vendor/pq.js";

const PK_LEN = XWING.lengths.publicKey;

const CT_LEN = XWING.lengths.cipherText;

const NONCE_LEN = 12;

const TAG_LEN = 16;

const ID_LEN = 8;

const PAD_BLOCK = 256;

const KEY_TTL_MS = 15 * 60 * 1e3;

const te = new TextEncoder;

const LABEL = te.encode("QRsend e2ee X-Wing(ML-KEM-768+X25519) HKDF-SHA256 AES-256-GCM");

const wipe = (...bufs) => {
  for (const b of bufs) if (b instanceof Uint8Array) b.fill(0);
};

async function sha256(b) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", b));
}

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

async function keyIdOf(pk) {
  if (!(pk instanceof Uint8Array) || pk.length !== PK_LEN) throw new Error("bad public key");
  return (await sha256(pk)).slice(0, ID_LEN);
}

async function aesKey(sharedSecret, keyId, usage) {
  const base = await crypto.subtle.importKey("raw", sharedSecret, "HKDF", false, [ "deriveKey" ]);
  return crypto.subtle.deriveKey({
    name: "HKDF",
    hash: "SHA-256",
    salt: new Uint8Array(0),
    info: concat(LABEL, keyId)
  }, base, {
    name: "AES-GCM",
    length: 256
  }, false, usage);
}

async function aadFor(keyId, kemCt) {
  return concat(te.encode("QRsend"), keyId, await sha256(kemCt));
}

function pad(plain) {
  const total = Math.ceil((plain.length + 1) / PAD_BLOCK) * PAD_BLOCK;
  const out = new Uint8Array(total);
  out.set(plain, 0);
  out[plain.length] = 128;
  return out;
}

function unpad(padded) {
  let i = padded.length - 1;
  while (i >= 0 && padded[i] === 0) i--;
  if (i < 0 || padded[i] !== 128) throw new Error("bad padding");
  return padded.subarray(0, i);
}

async function seal(pk, container) {
  const keyId = await keyIdOf(pk);
  const {cipherText: cipherText, sharedSecret: sharedSecret} = XWING.encapsulate(pk);
  let key;
  try {
    key = await aesKey(sharedSecret, keyId, [ "encrypt" ]);
  } finally {
    wipe(sharedSecret);
  }
  const nonce = crypto.getRandomValues(new Uint8Array(NONCE_LEN));
  const padded = pad(container);
  let body;
  try {
    body = new Uint8Array(await crypto.subtle.encrypt({
      name: "AES-GCM",
      iv: nonce,
      additionalData: await aadFor(keyId, cipherText),
      tagLength: TAG_LEN * 8
    }, key, padded));
  } finally {
    wipe(padded);
  }
  return {
    transport: concat(cipherText, nonce, body),
    keyId: keyId
  };
}

class EphemeralKey {
  #sk=null;
  constructor(sk, pk, id, onExpire) {
    this.#sk = sk;
    this.pk = pk;
    this.id = id;
    this.timer = setTimeout(() => {
      if (this.alive) {
        this.destroy();
        if (onExpire) onExpire();
      }
    }, KEY_TTL_MS);
  }
  static async create(onExpire) {
    const {secretKey: secretKey, publicKey: publicKey} = XWING.keygen();
    return new EphemeralKey(secretKey, publicKey, await keyIdOf(publicKey), onExpire);
  }
  get alive() {
    return this.#sk !== null;
  }
  async open(transport) {
    if (!this.#sk) throw new Error("key destroyed");
    if (transport.length < CT_LEN + NONCE_LEN + TAG_LEN + PAD_BLOCK) throw new Error("bad transport");
    const kemCt = transport.subarray(0, CT_LEN);
    const nonce = transport.subarray(CT_LEN, CT_LEN + NONCE_LEN);
    const body = transport.subarray(CT_LEN + NONCE_LEN);
    const shared = XWING.decapsulate(kemCt, this.#sk);
    let key;
    try {
      key = await aesKey(shared, this.id, [ "decrypt" ]);
    } finally {
      wipe(shared);
    }
    const padded = new Uint8Array(await crypto.subtle.decrypt({
      name: "AES-GCM",
      iv: nonce,
      additionalData: await aadFor(this.id, kemCt),
      tagLength: TAG_LEN * 8
    }, key, body));
    try {
      return unpad(padded).slice();
    } finally {
      wipe(padded);
    }
  }
  destroy() {
    clearTimeout(this.timer);
    if (this.#sk) {
      wipe(this.#sk);
      this.#sk = null;
    }
    wipe(this.pk);
  }
}

export { CT_LEN, EphemeralKey, ID_LEN, KEY_TTL_MS, NONCE_LEN, PAD_BLOCK, PK_LEN, TAG_LEN, keyIdOf, pad, seal, unpad, wipe };