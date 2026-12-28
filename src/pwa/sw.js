// SUITS. service worker: the game installed on the phone's home screen.
//
// The build writes `self.__SUITS_BUILD__` in front of this file (src/pwa/buildPlugin.ts): the
// files of that build, its page first, and every file of public/. Nothing else is handled.
//
// - The page asks the network first, so a deploy is there at the next launch. Offline, or with
//   no answer within 4 s, the page kept with this build opens.
// - The build's code carries a hash in its name: it is kept with the build and read from the
//   phone.
// - Models, clips and pictures stay on the phone across builds. Each time the game asks for one,
//   the server is only asked whether its copy changed: a 304 downloads nothing, and a changed
//   file is downloaded and played at once. Offline, or with no answer within 3 s, the phone's
//   copy plays.
// - Google Fonts are kept, so that the menu keeps its letters offline.

const BUILD = self.__SUITS_BUILD__ ?? { version: 'dev', shell: [], files: [] };
const SHELL = `suits-shell-${BUILD.version}`;
const MEDIA = 'suits-media';
const FONTS = 'suits-fonts';
const PAGE_WAIT_MS = 4000;
const MEDIA_WAIT_MS = 3000;
const FONT_CSS = 'https://fonts.googleapis.com';
const FONT_FILES = 'https://fonts.gstatic.com';

const scope = new URL('./', self.location.href);
const page = scope.href;
const shell = new Set(BUILD.shell.map((path) => new URL(path, scope).href));
const files = new Set(BUILD.files.map((path) => new URL(path, scope).pathname));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL)
      .then((cache) => cache.addAll([...shell]))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const current = new Set([SHELL, MEDIA, FONTS]);
      for (const name of await caches.keys())
        if (name.startsWith('suits-') && !current.has(name)) await caches.delete(name);
      // A model or picture taken out of public/ leaves the phone too.
      const media = await caches.open(MEDIA);
      for (const request of await media.keys())
        if (!files.has(new URL(request.url).pathname)) await media.delete(request);
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET' || request.headers.has('range')) return;
  // DevTools sends these; answering them from here would fail.
  if (request.cache === 'only-if-cached' && request.mode !== 'same-origin') return;
  const url = new URL(request.url);
  if (url.origin === scope.origin) {
    if (request.mode === 'navigate') event.respondWith(openPage(event));
    else if (shell.has(url.href)) event.respondWith(kept(event, SHELL));
    else if (files.has(url.pathname)) event.respondWith(checked(event));
  } else if (url.origin === FONT_FILES) event.respondWith(kept(event, FONTS));
  else if (url.origin === FONT_CSS) event.respondWith(fresh(event, FONTS));
});

/** The network's page; offline, or without an answer in time, the page kept with this build. */
function openPage(event) {
  return firstOf(fetch(event.request), PAGE_WAIT_MS, async () =>
    (await caches.open(SHELL)).match(page),
  );
}

/** The phone's copy; the first time, the network's answer, kept for the next time. */
async function kept(event, name) {
  const cache = await caches.open(name);
  return (await cache.match(event.request, { ignoreVary: true })) ?? fetchAndKeep(event, cache);
}

/** The phone's copy while the server's is the same; a changed file is downloaded and kept. */
async function checked(event) {
  const { request } = event;
  const cache = await caches.open(MEDIA);
  const copy = await cache.match(request, { ignoreVary: true });
  if (!copy) return fetchAndKeep(event, cache);
  // Only the question has a deadline: a changed file, once answered, downloads at any speed.
  const ask = new AbortController();
  const timer = setTimeout(() => ask.abort(), MEDIA_WAIT_MS);
  let answer;
  try {
    // no-store: the server's own 304 comes back here, not the browser cache's copy.
    answer = await fetch(request.url, {
      headers: validators(copy),
      cache: 'no-store',
      signal: ask.signal,
    });
  } catch {
    return copy;
  } finally {
    clearTimeout(timer);
  }
  if (answer.status !== 200) return copy;
  event.waitUntil(cache.put(request, answer.clone()));
  return answer;
}

/** The network's answer, kept for offline; offline, or without an answer in time, the kept one. */
function fresh(event, name) {
  const network = fetch(event.request);
  event.waitUntil(
    network
      // Copied at once, before the page starts reading the answer.
      .then((response) => (storable(response) ? response.clone() : null))
      .then(async (response) => {
        if (response) await (await caches.open(name)).put(event.request, response);
      })
      .catch(() => undefined),
  );
  return firstOf(network, PAGE_WAIT_MS, async () => (await caches.open(name)).match(event.request));
}

async function fetchAndKeep(event, cache) {
  const response = await fetch(event.request);
  if (storable(response)) event.waitUntil(cache.put(event.request, response.clone()));
  return response;
}

/** The network's answer when it comes within `wait` ms; otherwise the kept copy, if any. */
async function firstOf(network, wait, copy) {
  try {
    return await within(network, wait);
  } catch {
    return (await copy()) ?? network;
  }
}

function within(promise, wait) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('no answer in time')), wait);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

function storable(response) {
  return response.status === 200 || response.type === 'opaque';
}

function validators(copy) {
  const headers = new Headers();
  const etag = copy.headers.get('etag');
  const modified = copy.headers.get('last-modified');
  if (etag) headers.set('if-none-match', etag);
  if (modified) headers.set('if-modified-since', modified);
  return headers;
}
