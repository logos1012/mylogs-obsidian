// Only the empty shell is kept, so that the app can say it cannot reach the mini. Nothing of the vault is kept here.
const KEEP = "nl-shell-2";
const SHELL = ["/", "/app.js", "/app.css", "/nanum-pen.woff2"];
self.addEventListener("install", (e) => e.waitUntil(caches.open(KEEP).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener("activate", (e) => e.waitUntil(caches.keys().then((all) => Promise.all(all.filter((k) => k !== KEEP).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener("fetch", (e) => {
	const path = new URL(e.request.url).pathname;
	if (e.request.method !== "GET" || !SHELL.includes(path)) return;
	e.respondWith((async () => {
		const c = await caches.open(KEEP);
		const stop = new AbortController();
		const timer = setTimeout(() => stop.abort(), 5000);
		try {
			const r = await fetch(path, { cache: "no-cache", signal: stop.signal });
			// the address answers, the server behind it does not
			if (r.status >= 500) throw new Error("down");
			if (r.ok) await c.put(path, r.clone());
			return r;
		} catch (err) {
			const kept = await c.match(path);
			if (kept) return kept;
			throw err;
		} finally {
			clearTimeout(timer);
		}
	})());
});
