// The sync server as a Vercel function (docs/SYNC.md, server/README.md). vercel.json sends every /api/* address
// here, with the rest of the path in `route`. Data lives in Redis: the Upstash integration sets the variables.
import { createApp } from '../server/server.mjs';
import { redisStore } from '../server/redis.mjs';

let app;
function start() {
  const env = process.env;
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL, token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) throw new Error('no Redis: add the Upstash integration to this project');
  const host = env.VERCEL_ENV === 'production' ? env.VERCEL_PROJECT_PRODUCTION_URL : env.VERCEL_URL;
  return createApp({
    store: redisStore(url, token, env.VERCEL_ENV === 'production' ? 'dyna' : 'dyna-preview'),
    PUBLIC_URL: env.PUBLIC_URL || `https://${host}`,
    TRUST_PROXY: '1', // Vercel puts the real address in x-forwarded-for itself
  });
}

export default async function handler(req, res) {
  try { app = app || (await start()); }
  catch (e) {
    console.error(e);
    res.writeHead(503, { 'content-type': 'application/json', 'access-control-allow-origin': '*' });
    return res.end('{"error":"sync isn’t set up on this server yet"}');
  }
  const u = new URL(req.url, 'http://x'), route = u.searchParams.get('route');
  if (route !== null) { u.searchParams.delete('route'); req.url = `/api/${route}${u.search}`; }
  return app.handler(req, res);
}
