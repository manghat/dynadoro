/// <reference lib="webworker" />
// The service worker: the app opens with no network, from the last version that was fetched whole. It never touches
// the sync API. It lives at the old app's address, so people who had that one get this.
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst } from "workbox-strategies";
declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: { url: string; revision: string | null }[] };

const OLD = "dynadoro-v1", INBOX = "dynadoro-inbox", scope = new URL(self.registration.scope).pathname;
cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
// Share target: the shared text stays on the device, where a GET would have put it in an address sent to the server.
registerRoute(({ url }) => url.pathname === `${scope}share`, async ({ request }) => {
  const f = await request.formData(), text = ["title", "text", "url"].map((k) => String(f.get(k) ?? ""));
  await (await caches.open(INBOX)).put(`${scope}inbox`, new Response(JSON.stringify(text)));
  return Response.redirect(`${scope}?shared`, 303);
}, "POST");
registerRoute(new NavigationRoute(createHandlerBoundToURL("index.html"), { allowlist: [new RegExp(`^${scope}`)] }));
// Sounds and the big typeface are kept once they've been used. (Media elements ask for parts of a file; those pass by.)
registerRoute(({ url, sameOrigin, request }) => sameOrigin && !request.headers.has("range") && (url.pathname.startsWith(`${scope}sounds/`) || url.pathname.startsWith(`${scope}fonts/`)), new CacheFirst({ cacheName: "dynadoro-media" }));

self.addEventListener("install", (e) => {
  // The app this replaces has no parts to lose: take over from it at once.
  e.waitUntil(caches.has(OLD).then((old) => (old ? self.skipWaiting() : undefined)));
});
self.addEventListener("activate", (e) => { e.waitUntil(caches.delete(OLD).then((old) => (old ? self.clients.claim() : undefined))); });
self.addEventListener("message", (e) => { if (e.data === "skip-waiting") void self.skipWaiting(); });
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const open = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((c) => new URL(c.url).pathname.startsWith(scope));
    const c = open.find((x) => x.visibilityState === "visible") ?? open[0];
    if (!c) { await self.clients.openWindow(scope); return; }
    await c.focus(); c.postMessage("go-to-run");
  })());
});
