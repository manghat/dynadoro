// The Worker as it is, on the tests' clock: they move Date.now forward, and in its own process it wouldn't know.
import worker from '../apps/edge/src/index.ts';
export * from '../apps/edge/src/index.ts';
const real = Date.now; let ahead = 0;
Date.now = () => real() + ahead;
export default { ...worker, fetch(req, env, ctx) { ahead = Number(req.headers.get('x-test-ahead')) || 0; return worker.fetch(req, env, ctx); } };
