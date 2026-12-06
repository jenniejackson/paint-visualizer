/*
 * Service worker: makes the installed app open instantly and work offline.
 *
 * The build (see pwaPlugin in vite.config.ts) puts `self.__BUILD__` above this
 * file with the version and the list of files. The app's own files are saved
 * when this version installs; the large, rarely used ones (the AI engine,
 * HEIC converter) are saved the first time they're needed. AI models come
 * from Hugging Face and are cached by the AI library itself.
 *
 * A new version waits until the app says to switch (the "new version is
 * ready" Reload button), so a page never mixes files from two versions.
 */
/* global self, caches */
const { version, precache, all } = self.__BUILD__
const SHELL = `pv-shell-${version}`
const RUNTIME = 'pv-runtime'
const scope = new URL(self.registration.scope)
const abs = (p) => new URL(p, scope).href
const PRECACHE = new Set(precache.map(abs))
const KNOWN = new Set(all.map(abs))
const INDEX = abs('index.html')

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then((c) => c.addAll([...PRECACHE].map((u) => new Request(u, { cache: 'reload' })))),
  )
})

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'skip-waiting') self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith('pv-shell-') && name !== SHELL) await caches.delete(name)
    }
    // Drop saved files that no version uses any more.
    const runtime = await caches.open(RUNTIME)
    for (const req of await runtime.keys()) {
      if (!KNOWN.has(req.url)) await runtime.delete(req)
    }
    await self.clients.claim()
  })())
})

async function fromShell(url) {
  const hit = await caches.match(url, { cacheName: SHELL, ignoreSearch: true })
  return hit || fetch(url)
}

async function fromRuntime(request) {
  const cache = await caches.open(RUNTIME)
  const hit = await cache.match(request.url)
  if (hit) return hit
  const res = await fetch(request)
  if (res.ok && res.status === 200 && res.type === 'basic') await cache.put(request.url, res.clone())
  return res
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== scope.origin || !url.href.startsWith(scope.href)) return
  const clean = url.origin + url.pathname

  if (request.mode === 'navigate') {
    // The app's page (any #/room/... route); other pages (the test lab) go to the network.
    if (clean === scope.href || clean === INDEX) event.respondWith(fromShell(INDEX).catch(() => fetch(request)))
    return
  }
  if (PRECACHE.has(clean)) event.respondWith(fromShell(clean).catch(() => fetch(request)))
  else if (KNOWN.has(clean) && !request.headers.has('range')) event.respondWith(fromRuntime(request))
})
