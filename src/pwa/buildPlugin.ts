// Build time only, from vite.config.ts: writes dist/sw.js from src/pwa/sw.js.
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { ASSET_MANIFEST, ANIMATION_PATHS } from '../game/assets/manifest.ts';
import type { Plugin } from 'vite';

export interface ServiceWorkerBuild {
  /** Names the phone's cache of this build's own files. */
  readonly version: string;
  /** This build's page ('./') and its hashed code, relative to the page. */
  readonly shell: readonly string[];
  /** Every file of public/, relative to the page: models, clips, pictures and icons. */
  readonly files: readonly string[];
  readonly offline: readonly string[];
}

/**
 * What the service worker of one build keeps. `built` are the names Vite wrote, `page` the
 * built index.html: a changed page is a new build even when its code kept its names.
 */
export function serviceWorkerBuild(
  built: readonly string[],
  publicFiles: readonly string[],
  page: string,
): ServiceWorkerBuild {
  const code = built
    .filter(
      (name) =>
        name !== 'index.html' && name !== 'sw.js' && !name.endsWith('.map') && !hidden(name),
    )
    .sort();
  const shell = ['./', ...code];
  const files = publicFiles.filter((path) => !hidden(path) && path !== 'sw.js').sort();
  const version = createHash('sha256')
    .update(page)
    .update('\0')
    .update(shell.join('\n'))
    .digest('hex')
    .slice(0, 12);
  const offline = [
    ...ASSET_MANIFEST.map((asset) => asset.path),
    ...Object.entries(ANIMATION_PATHS.shaq)
      .filter(([name]) => name !== 'pushBoth45')
      .map(([, path]) => path),
  ];
  return { version, shell, files, offline };
}

export function serviceWorkerSource(template: string, build: ServiceWorkerBuild): string {
  return `self.__SUITS_BUILD__ = ${JSON.stringify(build)};\n\n${template}`;
}

/** Every file below `dir`, as a forward-slash path relative to it. */
export function listFiles(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).split(sep).join('/'));
}

/** Dotfiles such as .gitkeep are never served to the game. */
function hidden(path: string): boolean {
  return path.split('/').some((part) => part.startsWith('.'));
}

export function serviceWorkerPlugin(): Plugin {
  let root = '';
  let publicDir = '';
  return {
    name: 'suits-service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      publicDir = config.publicDir;
    },
    writeBundle(options, bundle) {
      const outDir = options.dir ?? resolve(root, 'dist');
      const build = serviceWorkerBuild(
        Object.keys(bundle),
        publicDir ? listFiles(publicDir) : [],
        readFileSync(join(outDir, 'index.html'), 'utf8'),
      );
      const template = readFileSync(resolve(root, 'src/pwa/sw.js'), 'utf8');
      writeFileSync(join(outDir, 'sw.js'), serviceWorkerSource(template, build));
    },
  };
}
