// Pure WebCrypto Web Push: RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256).
// Compatible byte-for-byte with server/push.mjs without requiring Node's crypto module.
import { b64uDecode, b64uEncode, utf8Encode } from "./crypto";
import { fail, HOUR } from "./types";

// ─── Minimal P-256 scalar multiplication (d * G) so a 32-byte raw PUSH_KEY converts to a WebCrypto JWK ───
const P = 0xffffffff00000001000000000000000000000000ffffffffffffffffffffffffn;
const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const GX = 0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296n;
const GY = 0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5n;

const mod = (a: bigint, m = P) => ((a % m) + m) % m;
function powMod(base: bigint, exp: bigint, m = P): bigint {
  let res = 1n, b = mod(base, m), e = exp;
  while (e > 0n) {
    if (e & 1n) res = (res * b) % m;
    b = (b * b) % m;
    e >>= 1n;
  }
  return res;
}
type JPoint = [bigint, bigint, bigint];
const INF: JPoint = [0n, 1n, 0n];

function jDouble([x1, y1, z1]: JPoint): JPoint {
  if (z1 === 0n || y1 === 0n) return INF;
  const s = mod(4n * x1 * y1 * y1);
  const m = mod(3n * (x1 - z1 * z1) * (x1 + z1 * z1)); // a = -3
  const x3 = mod(m * m - 2n * s);
  const y3 = mod(m * (s - x3) - 8n * y1 * y1 * y1 * y1);
  const z3 = mod(2n * y1 * z1);
  return [x3, y3, z3];
}

function jAdd(p1: JPoint, p2: JPoint): JPoint {
  const [x1, y1, z1] = p1, [x2, y2, z2] = p2;
  if (z1 === 0n) return p2;
  if (z2 === 0n) return p1;
  const z1z1 = mod(z1 * z1), z2z2 = mod(z2 * z2);
  const u1 = mod(x1 * z2z2), u2 = mod(x2 * z1z1);
  const s1 = mod(y1 * z2 * z2z2), s2 = mod(y2 * z1 * z1z1);
  if (u1 === u2) return s1 === s2 ? jDouble(p1) : INF;
  const h = mod(u2 - u1), r = mod(s2 - s1);
  const h2 = mod(h * h), h3 = mod(h2 * h), u1h2 = mod(u1 * h2);
  const x3 = mod(r * r - h3 - 2n * u1h2);
  const y3 = mod(r * (u1h2 - x3) - s1 * h3);
  const z3 = mod(h * z1 * z2);
  return [x3, y3, z3];
}

function bytesToBigInt(b: Uint8Array): bigint {
  let v = 0n;
  for (let i = 0; i < b.length; i++) v = (v << 8n) | BigInt(b[i]!);
  return v;
}

function bigIntToBytes32(v: bigint): Uint8Array {
  const out = new Uint8Array(32);
  let x = v;
  for (let i = 31; i >= 0; i--) {
    out[i] = Number(x & 0xffn);
    x >>= 8n;
  }
  return out;
}

export function p256PublicFromPrivate(privBytes: Uint8Array): { x: Uint8Array; y: Uint8Array; uncompressed: Uint8Array } {
  const d = bytesToBigInt(privBytes);
  if (d <= 0n || d >= N) throw new Error("invalid P-256 private scalar");
  let r: JPoint = INF;
  let q: JPoint = [GX, GY, 1n];
  let k = d;
  while (k > 0n) {
    if (k & 1n) r = jAdd(r, q);
    q = jDouble(q);
    k >>= 1n;
  }
  const zInv = powMod(r[2], P - 2n);
  const zInv2 = mod(zInv * zInv);
  const zInv3 = mod(zInv2 * zInv);
  const x = bigIntToBytes32(mod(r[0] * zInv2));
  const y = bigIntToBytes32(mod(r[1] * zInv3));
  const uncompressed = new Uint8Array(65);
  uncompressed[0] = 4;
  uncompressed.set(x, 1);
  uncompressed.set(y, 33);
  return { x, y, uncompressed };
}

function exactBytes(s: unknown, n: number): Uint8Array | null {
  if (typeof s !== "string" || !/^[\w-]+=*$/.test(s)) return null;
  try {
    const b = b64uDecode(s);
    return b.length === n ? b : null;
  } catch {
    return null;
  }
}

export interface CleanSubscription {
  endpoint: string;
  p256dh: string;
  auth: string;
}

const SERVICES = /^(fcm\.googleapis\.com|jmt17\.google\.com|updates\.push\.services\.mozilla\.com|([\w-]+\.)+notify\.windows\.com|([\w-]+\.)+push\.apple\.com)$/;

export async function cleanSub(s: Record<string, unknown>, allowHosts?: string): Promise<CleanSubscription> {
  let u: URL;
  try {
    u = new URL(String(s.endpoint || ""));
  } catch {
    throw fail(400, "no push subscription");
  }
  const extra = allowHosts
    ? new Set(allowHosts.split(",").map((x) => x.trim().toLowerCase()).filter(Boolean))
    : null;
  const hostAllowed = SERVICES.test(u.hostname) || (extra !== null && extra.has(u.hostname.toLowerCase()));
  const protoOk = u.protocol === "https:" || (extra !== null && extra.has(u.hostname.toLowerCase()) && u.protocol === "http:");
  const portOk = !u.port || (extra !== null && extra.has(u.hostname.toLowerCase()));
  if (!protoOk || !portOk || u.username || u.password || !hostAllowed || u.href.length > 1000) {
    throw fail(400, "not a push service this server knows");
  }
  const keys = (s.keys && typeof s.keys === "object" ? s.keys : {}) as Record<string, unknown>;
  const p256dh = exactBytes(keys.p256dh, 65);
  const auth = exactBytes(keys.auth, 16);
  if (!p256dh || !auth || p256dh[0] !== 4) throw fail(400, "no push subscription");
  try {
    await crypto.subtle.importKey("raw", p256dh as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  } catch {
    throw fail(400, "no push subscription");
  }
  return { endpoint: u.href, p256dh: b64uEncode(p256dh), auth: b64uEncode(auth) };
}

function concat(...parts: Uint8Array[]): Uint8Array {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

async function hkdf(salt: Uint8Array, ikm: Uint8Array, info: Uint8Array, len: number): Promise<Uint8Array> {
  const baseKey = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
    baseKey,
    len * 8,
  );
  return new Uint8Array(bits);
}

/** RFC 8291 aes128gcm encryption. `known` fixes random parts for RFC 8291 test vector verification. */
export async function encryptWebPush(
  sub: CleanSubscription,
  text: string,
  known: { salt?: Uint8Array; key?: Uint8Array } = {},
): Promise<Uint8Array> {
  const theirs = b64uDecode(sub.p256dh);
  const auth = b64uDecode(sub.auth);
  const salt = known.salt ?? crypto.getRandomValues(new Uint8Array(16));

  const theirKey = await crypto.subtle.importKey("raw", theirs as BufferSource, { name: "ECDH", namedCurve: "P-256" }, false, []);
  let privKey: CryptoKey;
  let ours: Uint8Array;
  if (known.key) {
    const pub = p256PublicFromPrivate(known.key);
    ours = pub.uncompressed;
    privKey = await crypto.subtle.importKey(
      "jwk",
      { kty: "EC", crv: "P-256", d: b64uEncode(known.key), x: b64uEncode(pub.x), y: b64uEncode(pub.y) },
      { name: "ECDH", namedCurve: "P-256" },
      false,
      ["deriveBits"],
    );
  } else {
    const kp = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
    privKey = kp.privateKey;
    ours = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  }

  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirKey }, privKey, 256));
  const ikm = await hkdf(auth, shared, concat(utf8Encode("WebPush: info\0"), theirs, ours), 32);
  const cek = await hkdf(salt, ikm, utf8Encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, utf8Encode("Content-Encoding: nonce\0"), 12);

  const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, { name: "AES-GCM" }, false, ["encrypt"]);
  const plain = concat(utf8Encode(text), new Uint8Array([2]));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce as BufferSource }, aesKey, plain as BufferSource));

  const header = new Uint8Array(5);
  new DataView(header.buffer).setUint32(0, 4096, false);
  header[4] = ours.length;
  return concat(salt, header, ours, cipher);
}

export interface VapidSigner {
  publicKey: string;
  header(origin: string, now?: number): Promise<string>;
}

export async function createVapidSigner(key: string, contact: string): Promise<VapidSigner> {
  const d = exactBytes(key, 32);
  if (!d) throw new Error("PUSH_KEY isn't a push key: make one with `node server/push.mjs`");
  const pub = p256PublicFromPrivate(d);
  const privKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", d: key, x: b64uEncode(pub.x), y: b64uEncode(pub.y) },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const publicKey = b64uEncode(pub.uncompressed);
  const part = (x: unknown) => b64uEncode(utf8Encode(JSON.stringify(x)));
  const made = new Map<string, { until: number; value: string }>();

  return {
    publicKey,
    async header(origin: string, now = Date.now()): Promise<string> {
      let t = made.get(origin);
      if (!t || now > t.until) {
        const head = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: origin, exp: Math.floor((now + 12 * HOUR) / 1000), sub: contact })}`;
        const sig = new Uint8Array(
          await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, privKey, utf8Encode(head) as BufferSource),
        );
        t = { until: now + 10 * HOUR, value: `${head}.${b64uEncode(sig)}` };
        if (made.size > 200) made.clear();
        made.set(origin, t);
      }
      return `vapid t=${t.value}, k=${publicKey}`;
    },
  };
}
