// The server's store on Redis, for hosting where there's no disk that lasts (Vercel). It talks to Upstash's REST
// API with fetch: a command is a JSON array, the answer is { result }. Same shape as the file store in server.mjs.
import { randomBytes } from 'node:crypto';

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
    // Just the version and last use of a blob, for "anything new?" checks: they come after `data`, so the record's
    // tail has them. Read from the record itself, never a second key, so no writer can leave the two out of step.
    // (Upstash bills a script as one command plus one per call in it, so a script wouldn't be cheaper.)
    async peek(kind, key) {
      const m = /"version":(\d+),(?:"owner":"[\w-]*",)?"used":(\d+)\}$/.exec((await cmd('GETRANGE', at(kind, key), -200, -1)) || '');
      return m && { version: +m[1], used: +m[2] };
    },
    // `ttl` (ms) lets Redis throw old records out by itself, so there's nothing to sweep.
    put: (kind, key, value, ttl) => cmd('SET', at(kind, key), JSON.stringify(value), ...(ttl ? ['PX', ttl] : [])),
    del: (kind, key) => cmd('DEL', at(kind, key)),
    async list(kind) {
      const head = at(kind, ''), keys = new Set(); let cursor = '0';
      do { const [next, found] = await cmd('SCAN', cursor, 'MATCH', `${head}*`, 'COUNT', 500); cursor = String(next); found.forEach((k) => keys.add(k.slice(head.length))); } while (cursor !== '0');
      return [...keys];
    },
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
