import { fail } from "./types";

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64uEncode(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]!);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64uDecode(str: string): Uint8Array {
  const pad = str.length % 4 === 0 ? "" : "=".repeat(4 - (str.length % 4));
  const bin = atob(str.replace(/-/g, "+").replace(/_/g, "/") + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function utf8Encode(s: string): Uint8Array {
  return enc.encode(s);
}

export function utf8Decode(b: Uint8Array): string {
  return dec.decode(b);
}

export function randomId(bytes = 16): string {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return b64uEncode(buf);
}

export async function sha256b64u(input: string | Uint8Array): Promise<string> {
  const data = typeof input === "string" ? enc.encode(input) : input;
  const hash = await crypto.subtle.digest("SHA-256", data as BufferSource);
  return b64uEncode(new Uint8Array(hash));
}

export async function hmacSha256b64u(secret: string, input: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret) as BufferSource,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(input) as BufferSource);
  return b64uEncode(new Uint8Array(sig));
}

export function timingSafeEqual(a: string, b: string): boolean {
  const x = enc.encode(String(a));
  const y = enc.encode(String(b));
  if (x.length !== y.length) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export function getBearer(req: Request): string {
  const m = /^Bearer ([\w-]+)$/.exec(req.headers.get("authorization") || "");
  return m?.[1] || "";
}

export function validateBlob(body: Record<string, unknown>, max: number): string {
  const data = body.data;
  if (typeof data !== "string" || !/^[\w-]{20,}$/.test(data)) throw fail(400, "no data");
  if (data.length > max) throw fail(413, "too big");
  return data;
}

export async function readJsonBody(req: Request, max: number): Promise<Record<string, unknown>> {
  const cl = req.headers.get("content-length");
  if (cl && Number(cl) > max + 1000) throw fail(413, "too big");
  const text = await req.text();
  if (text.length > max + 1000) throw fail(413, "too big");
  try {
    const parsed: unknown = JSON.parse(text || "{}");
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw fail(400, "not JSON");
    return parsed as Record<string, unknown>;
  } catch (e) {
    if (e instanceof Error && "status" in e) throw e;
    throw fail(400, "not JSON");
  }
}

export function clientAddress(req: Request, trustProxy?: string): string {
  if (trustProxy) {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) return xff.split(",").pop()!.trim();
  }
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-real-ip") || "local";
}

const hits = new Map<string, { n: number; until: number }>();

export function countHere(key: string, max: number, perMs: number): void {
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now > h.until) {
    if (hits.size >= 5e4) hits.clear();
    h = { n: 0, until: now + perMs };
    hits.set(key, h);
  }
  if (++h.n > max) throw fail(429, "too many requests, try again shortly");
}

export async function countD1(db: D1Database, key: string, max: number, perMs: number): Promise<void> {
  const now = Date.now();
  const bucket = Math.floor(now / perMs);
  const hashed = `${await sha256b64u(key)}:${bucket}`;
  const expiresAt = (bucket + 1) * perMs + 1000;
  const row = await db
    .prepare(
      `INSERT INTO rate_limits (key, count, expires_at) VALUES (?1, 1, ?2)
       ON CONFLICT(key) DO UPDATE SET count = count + 1
       RETURNING count`,
    )
    .bind(hashed, expiresAt)
    .first<{ count: number }>();
  if (row && row.count > max) throw fail(429, "too many requests, try again shortly");
}

export function resetRateLimitsForTest(): void {
  hits.clear();
}
