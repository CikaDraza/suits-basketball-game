import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  listFiles,
  serviceWorkerBuild,
  serviceWorkerSource,
  type ServiceWorkerBuild,
} from '../src/pwa/buildPlugin.ts';
import { registerServiceWorker } from '../src/pwa/register.ts';

const root = (path: string) => new URL(`../${path}`, import.meta.url);

function png(path: string) {
  const bytes = readFileSync(root(path));
  assert.equal(bytes.toString('latin1', 1, 4), 'PNG', path);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), colorType: bytes[25] };
}

interface ManifestIcon {
  readonly src: string;
  readonly sizes: string;
  readonly purpose?: string;
}

test('the manifest installs the game as a standalone app before requesting landscape with an icon Android can mask', () => {
  const manifest = JSON.parse(readFileSync(root('public/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.short_name, 'SUITS.');
  assert.ok(manifest.name);
  assert.equal(manifest.start_url, './');
  assert.equal(manifest.scope, './');
  assert.equal(manifest.id, './');
  assert.equal(manifest.display, 'standalone');
  assert.equal(manifest.orientation, 'any');
  assert.notEqual(manifest.prefer_related_applications, true);
  const icons: ManifestIcon[] = manifest.icons;
  for (const [sizes, purpose] of [
    ['192x192', 'any'],
    ['512x512', 'any'],
    ['512x512', 'maskable'],
  ]) {
    const icon = icons.find(
      (entry) => entry.sizes === sizes && (entry.purpose ?? 'any').split(' ').includes(purpose),
    );
    assert.ok(icon, `${purpose} ${sizes} icon`);
    const file = png(`public/${icon.src.split('?')[0]}`);
    assert.equal(`${file.width}x${file.height}`, sizes);
    // Android fills a see-through maskable icon with white: this one carries its own black.
    if (purpose === 'maskable') assert.equal(file.colorType, 2, 'RGB, no transparency');
  }
});

test('the page links the manifest with credentials, so the staging login does not refuse it', () => {
  const html = readFileSync(root('index.html'), 'utf8');
  assert.match(
    html,
    /<link rel="manifest" href="manifest\.webmanifest[^"]*" crossorigin="use-credentials" \/>/,
  );
  assert.match(html, /<link rel="apple-touch-icon" /);
  assert.match(html, /<meta name="theme-color" /);
  assert.match(html, /<meta name="apple-mobile-web-app-title" content="SUITS\." \/>/);
});

const built = ['index.html', 'index-AbC.js', 'three-XyZ.js', 'index-Q1.css', 'index-AbC.js.map'];
const publicFiles = [
  'models/shaquille_oneal.glb',
  'models/animations/shaq_hook_clean.glb',
  'icon-512.png',
  'models/.gitkeep',
];

test('a build tells its service worker its page, its hashed code and every public file', () => {
  const build = serviceWorkerBuild(built, publicFiles, '<html>v1</html>');
  assert.deepEqual(build.shell, ['./', 'index-AbC.js', 'index-Q1.css', 'three-XyZ.js']);
  assert.deepEqual(build.files, [
    'icon-512.png',
    'models/animations/shaq_hook_clean.glb',
    'models/shaquille_oneal.glb',
  ]);
  assert.match(build.version, /^[0-9a-f]{12}$/);
  assert.equal(serviceWorkerBuild(built, publicFiles, '<html>v1</html>').version, build.version);
  assert.notEqual(
    serviceWorkerBuild(built, publicFiles, '<html>v2</html>').version,
    build.version,
    'a changed page is a new build',
  );
  assert.ok(
    serviceWorkerSource('// template', build).startsWith(
      `self.__SUITS_BUILD__ = ${JSON.stringify(build)};`,
    ),
  );
  const real = listFiles(fileURLToPath(root('public')));
  for (const path of [
    'manifest.webmanifest',
    'icon-maskable-512.png',
    'models/charles_barkley.glb',
  ])
    assert.ok(real.includes(path), path);
});

// The service worker itself, run against a fake network and fake phone storage.

const SCOPE = 'https://suits.test/';
const TEMPLATE = readFileSync(root('src/pwa/sw.js'), 'utf8');
const BUILD = serviceWorkerBuild(built, publicFiles, '<html>v1</html>');
const SHAQ = `${SCOPE}models/shaquille_oneal.glb`;

type Stored = {
  readonly body: ArrayBuffer;
  readonly status: number;
  readonly headers: [string, string][];
};
/** Node cannot build a navigation Request, so a page load is this plain stand-in. */
type Navigation = { readonly url: string; readonly method: 'GET'; readonly mode: 'navigate' };
type Asked = Request | (Navigation & { readonly headers: Headers });

const keyOf = (request: Asked | string) =>
  new URL(typeof request === 'string' ? request : request.url).href;

class FakeCache {
  readonly entries = new Map<string, Stored>();
  constructor(private readonly world: World) {}
  async match(request: Asked | string) {
    const stored = this.entries.get(keyOf(request));
    return stored && new Response(stored.body, { status: stored.status, headers: stored.headers });
  }
  async put(request: Asked | string, response: Response) {
    const body = await response.arrayBuffer();
    this.entries.set(keyOf(request), {
      body,
      status: response.status,
      headers: [...response.headers],
    });
  }
  async addAll(requests: string[]) {
    for (const request of requests) {
      const response = await this.world.fetch(request);
      if (!response.ok) throw new TypeError(`addAll: ${response.status}`);
      await this.put(request, response);
    }
  }
  async keys() {
    return [...this.entries.keys()].map((url) => new Request(url));
  }
  async delete(request: Asked | string) {
    return this.entries.delete(keyOf(request));
  }
}

class World {
  network: 'online' | 'offline' | 'silent' = 'online';
  /** The server's files by address: what it answers and the tag it answers with. */
  readonly server = new Map<string, { body: string; etag: string }>();
  failure = 0;
  readonly calls: { url: string; cache?: string; ifNoneMatch: string | null; status?: number }[] =
    [];
  readonly stores = new Map<string, FakeCache>();
  readonly listeners = new Map<string, (event: unknown) => void>();
  aborted = 0;
  skipped = false;
  claimed = false;

  readonly caches = {
    open: async (name: string) => {
      if (!this.stores.has(name)) this.stores.set(name, new FakeCache(this));
      return this.stores.get(name)!;
    },
    keys: async () => [...this.stores.keys()],
    delete: async (name: string) => this.stores.delete(name),
  };

  readonly fetch = async (input: Asked | string, init?: RequestInit): Promise<Response> => {
    const url = keyOf(input);
    const headers = new Headers(init?.headers ?? (typeof input === 'string' ? {} : input.headers));
    const call = {
      url,
      cache: init?.cache,
      ifNoneMatch: headers.get('if-none-match'),
    } as World['calls'][number];
    this.calls.push(call);
    if (this.network === 'offline') throw new TypeError('Failed to fetch');
    if (this.network === 'silent')
      return new Promise((_, reject) =>
        init?.signal?.addEventListener('abort', () => {
          this.aborted++;
          reject(new DOMException('The user aborted a request.', 'AbortError'));
        }),
      );
    if (this.failure) return new Response('unavailable', { status: this.failure });
    const file = this.server.get(url);
    const response = !file
      ? new Response('missing', { status: 404 })
      : call.ifNoneMatch === file.etag
        ? new Response(null, { status: 304, headers: { etag: file.etag } })
        : new Response(file.body, {
            status: 200,
            headers: {
              etag: file.etag,
              'content-type': file.body.startsWith('<html>')
                ? 'text/html'
                : 'application/octet-stream',
            },
          });
    call.status = response.status;
    return response;
  };

  serve(path: string, body: string, etag = `"${body}"`) {
    this.server.set(new URL(path, SCOPE).href, { body, etag });
  }

  async lifecycle(type: 'install' | 'activate') {
    const lifetime: Promise<unknown>[] = [];
    this.listeners.get(type)!({ waitUntil: (promise: Promise<unknown>) => lifetime.push(promise) });
    await Promise.all(lifetime);
  }

  /** The answer the game gets, its body read as text; undefined when left to the browser. */
  async ask(request: Asked): Promise<{ status: number; text: string } | undefined> {
    let answer: Promise<Response> | undefined;
    const lifetime: Promise<unknown>[] = [];
    this.listeners.get('fetch')!({
      request,
      respondWith: (response: Promise<Response>) => (answer = Promise.resolve(response)),
      waitUntil: (promise: Promise<unknown>) => lifetime.push(promise),
    });
    if (!answer) return undefined;
    const response = await answer;
    const text = await response.text();
    await Promise.all(lifetime);
    return { status: response.status, text };
  }
}

function boot(build: ServiceWorkerBuild = BUILD): World {
  const world = new World();
  const self = {
    location: new URL('sw.js', SCOPE),
    addEventListener: (type: string, listener: (event: unknown) => void) =>
      world.listeners.set(type, listener),
    skipWaiting: async () => {
      world.skipped = true;
    },
    clients: {
      claim: async () => {
        world.claimed = true;
      },
    },
  };
  vm.runInNewContext(serviceWorkerSource(TEMPLATE, build), {
    self,
    caches: world.caches,
    fetch: world.fetch,
    Headers,
    Request,
    Response,
    URL,
    AbortController,
    // Its 3 and 4 s deadlines pass in a moment here.
    setTimeout: (callback: () => void, ms: number) => setTimeout(callback, Math.min(ms, 20)),
    clearTimeout,
  });
  world.serve('./', '<html>v1</html>');
  for (const name of BUILD.shell.slice(1)) world.serve(name, `code ${name}`);
  return world;
}

const navigation = (url: string): Asked => ({
  url,
  method: 'GET',
  mode: 'navigate',
  headers: new Headers(),
});

test('installed, the phone keeps the page and the code of its build and claims clients on activation', async () => {
  const world = boot();
  await world.lifecycle('install');
  const shell = world.stores.get(`suits-shell-${BUILD.version}`)!;
  assert.deepEqual(
    [...shell.entries.keys()].sort(),
    [SCOPE, ...BUILD.shell.slice(1).map((name) => `${SCOPE}${name}`)].sort(),
  );
  assert.equal(world.skipped, false, 'no takeover in the middle of an older game');
  await world.lifecycle('activate');
  assert.ok(world.claimed, 'the open game is served by it at once');
});

test('a new build drops the old build and the models taken out of public/, but keeps the rest', async () => {
  const world = boot();
  const kept = { body: new ArrayBuffer(4), status: 200, headers: [] };
  (await world.caches.open('suits-shell-0123456789ab')).entries.set(`${SCOPE}index-OLD.js`, kept);
  const media = await world.caches.open('suits-media');
  media.entries.set(SHAQ, kept);
  media.entries.set(`${SCOPE}models/animations/shaq_layout_clean.glb`, kept);
  await world.caches.open('another-app');
  await world.lifecycle('activate');
  assert.deepEqual((await world.caches.keys()).sort(), ['another-app', 'suits-media']);
  assert.deepEqual([...media.entries.keys()], [SHAQ]);
});

test('the page comes from the network online, and offline from the phone at any address of the game', async () => {
  const world = boot();
  await world.lifecycle('install');
  world.serve('./', '<html>v2</html>');
  assert.equal((await world.ask(navigation(SCOPE)))?.text, '<html>v2</html>', 'a new deploy');
  world.network = 'offline';
  assert.equal((await world.ask(navigation(`${SCOPE}?gameplayDebug`)))?.text, '<html>v1</html>');
  world.network = 'silent';
  assert.equal(
    (await world.ask(navigation(SCOPE)))?.text,
    '<html>v1</html>',
    'no answer within 4 s: the kept page opens',
  );
});

test("the build's code is read from the phone, without the network", async () => {
  const world = boot();
  await world.lifecycle('install');
  world.network = 'offline';
  const calls = world.calls.length;
  assert.deepEqual(await world.ask(new Request(`${SCOPE}three-XyZ.js`)), {
    status: 200,
    text: 'code three-XyZ.js',
  });
  assert.equal(world.calls.length, calls);
});

test('a model is downloaded once; then the server is only asked whether it changed', async () => {
  const world = boot();
  world.serve(SHAQ, 'shaq v1');
  assert.equal((await world.ask(new Request(SHAQ)))?.text, 'shaq v1');
  assert.ok(world.stores.get('suits-media')!.entries.has(SHAQ), 'kept on the phone');

  assert.equal((await world.ask(new Request(SHAQ)))?.text, 'shaq v1');
  const check = world.calls.at(-1)!;
  assert.equal(check.ifNoneMatch, '"shaq v1"');
  assert.equal(check.cache, 'no-store');
  assert.equal(check.status, 304, 'unchanged: nothing downloaded');
});

test('a model changed on the server is played at once and kept; offline the copy plays', async () => {
  const world = boot();
  world.serve(SHAQ, 'shaq v1');
  await world.ask(new Request(SHAQ));
  world.serve(SHAQ, 'shaq v2');
  assert.equal((await world.ask(new Request(SHAQ)))?.text, 'shaq v2', 'never the stale one');
  world.network = 'offline';
  assert.equal((await world.ask(new Request(SHAQ)))?.text, 'shaq v2');
  world.network = 'silent';
  assert.equal((await world.ask(new Request(SHAQ)))?.text, 'shaq v2', 'no answer within 3 s');
  assert.equal(world.aborted, 1, 'the unanswered question is dropped');
});

test('what is not the game itself is left to the browser', async () => {
  const world = boot();
  await world.lifecycle('install');
  for (const request of [
    new Request(`${SCOPE}api/health`),
    new Request(SHAQ, { method: 'POST', body: '{}' }),
    new Request(SHAQ, { headers: { range: 'bytes=0-99' } }),
    new Request(`${SCOPE}index-OLD.js`),
    new Request('https://cdn.example.com/lib.js'),
  ])
    assert.equal(await world.ask(request), undefined, `${request.method} ${request.url}`);
});

test('Google Fonts are kept, so the menu keeps its letters offline', async () => {
  const world = boot();
  const css = 'https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@700&display=swap';
  const font = 'https://fonts.gstatic.com/s/barlowcondensed/v12/bold.woff2';
  world.server.set(css, { body: '@font-face{}', etag: '"css"' });
  world.server.set(font, { body: 'woff2', etag: '"font"' });
  assert.equal((await world.ask(new Request(css)))?.text, '@font-face{}');
  assert.equal((await world.ask(new Request(font)))?.text, 'woff2');
  world.network = 'offline';
  assert.equal((await world.ask(new Request(css)))?.text, '@font-face{}');
  assert.equal((await world.ask(new Request(font)))?.text, 'woff2');
});

test('the service worker is registered only by a production build, once the page has loaded', () => {
  const registered: string[] = [];
  let onLoad: (() => void) | undefined;
  const host = {
    navigator: { serviceWorker: { register: async (url: string) => registered.push(url) } },
    document: { readyState: 'loading' },
    addEventListener: (type: string, listener: () => void) => {
      if (type === 'load') onLoad = listener;
    },
  };
  registerServiceWorker(false, host as unknown as Window);
  assert.equal(onLoad, undefined, 'never on the dev server');
  registerServiceWorker(true, host as unknown as Window);
  assert.deepEqual(registered, [], 'not before the page has loaded');
  onLoad!();
  assert.deepEqual(registered, ['./sw.js']);
  host.document.readyState = 'complete';
  registerServiceWorker(true, host as unknown as Window);
  assert.deepEqual(registered, ['./sw.js', './sw.js'], 'already loaded: at once');
  const plainHttp = { ...host, navigator: {} };
  registerServiceWorker(true, plainHttp as unknown as Window);
  assert.equal(registered.length, 2, 'no service workers over plain http');
});

test('a failed server uses the stored game only for game navigation, never for authorization', async () => {
  const w = boot();
  await w.lifecycle('install');
  w.failure = 503;
  assert.equal((await w.ask(navigation(SCOPE)))?.text, '<html>v1</html>');
  assert.equal(await w.ask(navigation(SCOPE + 'api/health')), undefined);
  for (const failure of [401, 403, 404]) {
    w.failure = failure;
    assert.equal((await w.ask(navigation(SCOPE)))?.status, failure);
  }
});
test('a login page cannot replace a model', async () => {
  const w = boot();
  w.serve(SHAQ, 'model');
  await w.ask(new Request(SHAQ));
  w.serve(SHAQ, '<html>login</html>');
  await w.ask(new Request(SHAQ));
  w.network = 'offline';
  assert.equal((await w.ask(new Request(SHAQ)))?.text, 'model');
});

test('active worker verifies the complete game and saves only missing assets on request', async () => {
  assert.equal(BUILD.offline.length, 12);
  assert.ok(BUILD.offline.includes('models/animations/shaq_shoot_clean.glb'));
  assert.ok(!BUILD.offline.some((p) => p.includes('archives/') || p.includes('45_clean')));
  const world = boot({ ...BUILD, offline: [publicFiles[0]] });
  await world.lifecycle('install');
  await world.lifecycle('activate');
  async function check(save = false, entry = SCOPE + built[1]) {
    let answer = '';
    let task: Promise<unknown> | undefined;
    world.listeners.get('message')!({
      data: { type: 'suits-offline', save, entry },
      ports: [
        {
          postMessage: (s: string) => {
            answer = s;
          },
        },
      ],
      waitUntil: (p: Promise<unknown>) => {
        task = p;
      },
    });
    await task;
    return answer;
  }
  assert.equal(await check(false, SCOPE + 'other-build.js'), 'reload');
  assert.equal(await check(), 'missing');
  world.serve(SHAQ, '<html>login</html>');
  assert.equal(await check(true), 'missing');
  world.serve(SHAQ, 'model');
  assert.equal(await check(true), 'ready');
  const count = world.calls.length;
  assert.equal(await check(true), 'ready');
  assert.equal(world.calls.length, count);
  world.network = 'offline';
  assert.equal((await world.ask(new Request(SHAQ)))?.text, 'model');
  await world.stores.get('suits-media')!.delete(new Request(SHAQ));
  assert.equal(await check(), 'missing');
});
