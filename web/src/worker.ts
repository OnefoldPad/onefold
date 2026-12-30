// The worker behind the installed app: shows pages again when there is no connection, and alerts when the page is closed. It never touches a wallet.
/// <reference lib="webworker" />
declare const KEPT: string[], VERSION: string;
type Self = {
  addEventListener(n: string, f: (e: never) => void): void; skipWaiting(): Promise<void>; location: Location;
  clients: { claim(): Promise<void>; openWindow(u: string): Promise<unknown>; matchAll(o: object): Promise<{ url: string; focus(): Promise<unknown>; navigate(u: string): Promise<unknown> }[]> };
  registration: { showNotification(t: string, o: object): Promise<void> };
};
type Later = { waitUntil(p: Promise<unknown>): void };
const me = self as unknown as Self, NAME = `onefold-${VERSION}`;

me.addEventListener("install", (e: Later) => e.waitUntil(caches.open(NAME).then((c) => c.addAll(KEPT)).then(() => me.skipWaiting())));
me.addEventListener("activate", (e: Later) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((n) => n !== NAME).map((n) => caches.delete(n)))).then(() => me.clients.claim())));
me.addEventListener("fetch", (e: Later & { request: Request; respondWith(r: Promise<Response>): void }) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== me.location.origin || url.pathname.startsWith("/api/")) return;
  if (e.request.mode === "navigate") return e.respondWith(fetch(e.request).catch(async () => (await caches.match("/offline")) ?? Response.error()));
  // files with a name made from their content never change
  if (/^\/a\//.test(url.pathname) || KEPT.includes(url.pathname))
    e.respondWith(caches.match(e.request).then(async (kept) => {
      if (kept) return kept;
      const fresh = await fetch(e.request);
      if (fresh.ok) await (await caches.open(NAME)).put(e.request, fresh.clone());
      return fresh;
    }));
});
me.addEventListener("push", (e: Later & { data: { json(): { title: string; body: string; url: string } } | null }) => {
  const m = e.data?.json();
  if (m) e.waitUntil(me.registration.showNotification(m.title, { body: m.body, icon: "/icon-192.png", badge: "/icon-192.png", tag: m.title, data: { url: m.url } }));
});
me.addEventListener("notificationclick", (e: Later & { notification: { close(): void; data?: { url?: string } } }) => {
  e.notification.close();
  // only ever a page of our own
  const to = new URL(e.notification.data?.url ?? "/alerts", me.location.origin);
  if (to.origin !== me.location.origin) return;
  e.waitUntil(me.clients.matchAll({ type: "window" }).then(async ([open]) => (open ? (await open.navigate(to.href), open.focus()) : me.clients.openWindow(to.href))));
});
