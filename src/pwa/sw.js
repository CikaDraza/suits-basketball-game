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
const offline = (BUILD.offline ?? []).map((path) => new URL(path, scope).href);
const files = new Set(BUILD.files.map((path) => new URL(path, scope).pathname));

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL).then(async (cache) => {
      await cache.addAll([...shell]);
      if (!(await validShell(cache))) throw new Error('Invalid game build');
    }),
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
    if (request.mode === 'navigate') {
      if (url.pathname === scope.pathname || url.pathname === scope.pathname + 'index.html')
        event.respondWith(openPage(event));
    } else if (shell.has(url.href)) event.respondWith(kept(event, SHELL));
    else if (files.has(url.pathname)) event.respondWith(checked(event));
  } else if (url.origin === FONT_FILES) event.respondWith(kept(event, FONTS));
  else if (url.origin === FONT_CSS) event.respondWith(fresh(event, FONTS));
});

/** The network's page; offline, or without an answer in time, the page kept with this build. */
function openPage(event) {
  const network = fetch(event.request);
  const fallback = async () => (await caches.open(SHELL)).match(page);
  return firstOf(network, PAGE_WAIT_MS, fallback).then(async (response) =>
    response.status >= 500 ? ((await fallback()) ?? response) : response,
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
  const saved = await cache.match(request, { ignoreVary: true });
  const copy = validMedia(saved) ? saved : null;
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
  if (answer.status === 401 || answer.status === 403 || answer.redirected) return answer;
  if (answer.status !== 200) return copy;
  if (!validMedia(answer)) return copy;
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
  if (storable(response) && (response.type === 'opaque' || validMedia(response)))
    event.waitUntil(cache.put(event.request, response.clone()));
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

function validMedia(response) {
  return (
    response?.status === 200 &&
    !response.redirected &&
    !/text\/html|application\/xhtml/i.test(response.headers.get('content-type') || '')
  );
}

async function validShell(cache) {
  for (const url of shell) {
    const response = await cache.match(url, { ignoreVary: true });
    if (!response?.ok || response.redirected) return false;
    if (url !== page && !validMedia(response)) return false;
  }
  return true;
}

// Only the build decides which same-origin files to save. Never fetch URLs supplied by a client.
async function checkGame(save) {
  if (!offline.length || !offline.every((url) => files.has(new URL(url).pathname))) return 'error';
  if (!(await validShell(await caches.open(SHELL)))) return 'reload';
  const media = await caches.open(MEDIA);
  for (const url of offline) {
    if (validMedia(await media.match(url, { ignoreVary: true }))) continue;
    if (!save) return 'missing';
    const response = await fetch(url, { cache: 'force-cache' });
    if (!validMedia(response)) return 'missing';
    await media.put(url, response);
  }
  return 'ready';
}

let saving;
self.addEventListener('message', (event) => {
  const port = event.ports?.[0];
  if (!port || event.data?.type !== 'suits-offline') return;
  event.waitUntil(
    (async () => {
      try {
        const entry = event.data.entry;
        if (!shell.has(entry)) return port.postMessage('reload');
        if (event.data.save && !saving)
          saving = checkGame(true).finally(() => {
            saving = undefined;
          });
        const status = await (saving || checkGame(false));
        port.postMessage(status === 'ready' && event.data.save ? await checkGame(false) : status);
      } catch {
        port.postMessage('error');
      }
    })(),
  );
});
