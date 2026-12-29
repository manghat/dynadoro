// The server's store on Redis, for hosting where there's no disk that lasts (Vercel). It talks to Upstash's REST
// API with fetch: a command is a JSON array, the answer is { result }. Same shape as the file store in server.mjs.
import { randomBytes } from 'node:crypto';

// The record is written by hand, fields in the order `peek` reads: data, version, owner (links only), used.
const SWAP = `
local tail = redis.call('GETRANGE', KEYS[1], -200, -1)
local version, owner = 0, ''
if tail == '' then
  if ARGV[5] ~= '1' then return {'gone'} end
  if ARGV[2] ~= '0' then return {'gone'} end
else
  version, owner = string.match(tail, '"version":(%d+),("owner":"[%w_-]*",)"used":%d+}$')
  if not version then version = string.match(tail, '"version":(%d+),"used":%d+}$'); owner = '' end
  if not version then return {'odd'} end
end
if tonumber(version) ~= tonumber(ARGV[2]) then return {'stale', version} end
local nextVersion = string.format('%d', tonumber(version) + 1)
local record = '{"data":"' .. ARGV[1] .. '","version":' .. nextVersion .. ',' .. owner .. '"used":' .. ARGV[3] .. '}'
if ARGV[4] == '0' then redis.call('SET', KEYS[1], record) else redis.call('SET', KEYS[1], record, 'PX', ARGV[4]) end
return {'ok', nextVersion}`;
// Writes only the 13 digits of `used` and the expiry, in one step, so it can't put back older words.
const TOUCH = `
local tail = redis.call('GETRANGE', KEYS[1], -200, -1)
if tail == '' then return 'gone' end
local digits = string.match(tail, '"version":%d+,"used":(%d+)}$') or string.match(tail, '"version":%d+,"owner":"[%w_-]*","used":(%d+)}$')
if not digits or #digits ~= #ARGV[1] then return 'odd' end
redis.call('SETRANGE', KEYS[1], redis.call('STRLEN', KEYS[1]) - 1 - #digits, ARGV[1])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 'ok'`;

export function redisStore(url, token, prefix = 'dyna') {
  async function cmd(...args) {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(args) });
    const out = await res.json();
    if (!res.ok || out.error) throw new Error(`redis: ${out.error || res.status}`);
    return out.result;
  }
  const at = (kind, key) => `${prefix}:${kind}:${key}`;
  return {
    async get(kind, key) { const v = await cmd('GET', at(kind, key)); return v == null ? null : JSON.parse(v); },
    // Just the version, last use and (links) owner of a blob, for "anything new?" checks: they come after `data`, so the record's
    // tail has them. Read from the record itself, never a second key, so no writer can leave the two out of step.
    // (Upstash bills a script as one command plus one per call in it, so a script wouldn't be cheaper.)
    async peek(kind, key) {
      const m = /"version":(\d+),(?:"owner":"([\w-]*)",)?"used":(\d+)\}$/.exec((await cmd('GETRANGE', at(kind, key), -200, -1)) || '');
      return m && { version: +m[1], owner: m[2], used: +m[3] };
    },
    // `ttl` (ms) lets Redis throw old records out by itself, so there's nothing to sweep.
    put: (kind, key, value, ttl) => cmd('SET', at(kind, key), JSON.stringify(value), ...(ttl ? ['PX', ttl] : [])),
    del: (kind, key) => cmd('DEL', at(kind, key)),
    async list(kind) {
      const head = at(kind, ''), keys = new Set(); let cursor = '0';
      do { const [next, found] = await cmd('SCAN', cursor, 'MATCH', `${head}*`, 'COUNT', 500); cursor = String(next); found.forEach((k) => keys.add(k.slice(head.length))); } while (cursor !== '0');
      return [...keys];
    },
    // Replace a blob if it's still at `version`, in one step: the record's tail is checked and the new record set by a
    // script (3 commands, where lock, read, write, unlock is 6). → the version it's at now, null if there's no record
    // (one is made for `create`), or undefined if the record's shape is unknown (use the lock).
    async swap(kind, key, data, version, ttl, create) {
      const r = await cmd('EVAL', SWAP, 1, at(kind, key), data, version, Date.now(), ttl || 0, create ? 1 : 0);
      return r[0] === 'gone' ? null : r[0] === 'odd' ? undefined : { ok: r[0] === 'ok', version: +r[1] };
    },
    // Note that a link was used just now. False if the record's shape is unknown (use the lock, as `swap` does then).
    async touch(kind, key, ttl) { return (await cmd('EVAL', TOUCH, 1, at(kind, key), Date.now(), ttl)) !== 'odd'; },
    // Many function instances run at once, so the lock lives in Redis. It expires, in case one dies holding it.
    async lock(key, fn) {
      const name = `${prefix}:lock:${key}`, mine = randomBytes(12).toString('hex');
      for (let i = 0; !(await cmd('SET', name, mine, 'NX', 'PX', 10000)); i++) {
        if (i > 100) throw Object.assign(new Error('busy, try again'), { status: 503 });
        await new Promise((ok) => setTimeout(ok, 30 + Math.random() * 40));
      }
      try { return await fn(); }
      finally { await cmd('EVAL', "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) end return 0", 1, name, mine); }
    },
    // How many times `key` has been hit in the current window of `per` ms, counted across instances.
    async hit(key, per) {
      // The window is part of the name, so a count whose expiry never got set can't lock anyone out.
      const name = `${prefix}:hits:${key}:${Math.floor(Date.now() / per)}`, n = await cmd('INCR', name);
      if (n === 1) await cmd('PEXPIRE', name, per);
      return n;
    },
  };
}
