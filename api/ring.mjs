// Vercel Queues brings a ring here when it's due (server/push.mjs). The trigger in vercel.json makes this function
// private: only the queue can call it. That's why it isn't part of index.mjs.
import { ready } from './index.mjs';

export default async function handler(req, res) {
  return (await ready()).push.fromQueue(req, res);
}
