import { useSyncExternalStore } from 'react';

/** Chrome's offer to install the game as an app; not in the DOM typings. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallOffer | null = null;
const listeners = new Set<() => void>();

function setOffer(next: InstallOffer | null): void {
  offer = next;
  for (const listener of listeners) listener();
}

/**
 * Called before React renders: the browser makes its offer once per page load, often before the
 * menu is open. Holding it replaces Chrome's own install bar, which would cover the touch
 * controls, with the menu's INSTALL APP button. Safari makes no such offer.
 */
export function watchInstallOffer(host: Pick<Window, 'addEventListener'> = window): void {
  host.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    setOffer(event as InstallOffer);
  });
  host.addEventListener('appinstalled', () => setOffer(null));
}

export function installOffered(): boolean {
  return offer !== null;
}

/** Opens the browser's install dialog. An offer opens it once; the button goes away at once. */
export async function installApp(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const current = offer;
  if (!current) return 'unavailable';
  setOffer(null);
  try {
    await current.prompt();
    return (await current.userChoice).outcome;
  } catch {
    return 'dismissed';
  }
}

export function subscribeInstallOffer(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useInstallOffer(): boolean {
  return useSyncExternalStore(subscribeInstallOffer, installOffered, installOffered);
}

/** How the game can be put on this phone's home screen; null once it runs from there. */
export type InstallRoute = 'prompt' | 'ios' | 'menu' | null;

export function installRoute(state: {
  readonly offered: boolean;
  readonly installed: boolean;
  readonly ios: boolean;
}): InstallRoute {
  if (state.installed) return null;
  if (state.offered) return 'prompt';
  // Safari never offers: its Share sheet does it. Elsewhere the browser's menu always can.
  return state.ios ? 'ios' : 'menu';
}

/**
 * Opened from the home screen. The game's own fullscreen in a browser tab also matches
 * `display-mode: fullscreen`, so that one counts only with no element in fullscreen.
 */
export function runningInstalled(host: Window = window): boolean {
  const mode = (name: string) => host.matchMedia?.(`(display-mode: ${name})`).matches === true;
  return (
    mode('standalone') ||
    mode('minimal-ui') ||
    (mode('fullscreen') && !host.document.fullscreenElement) ||
    (host.navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

/** iPhone and iPad, the latter also when it reports itself as a Mac with a touch screen. */
export function isIOS(host: Window = window): boolean {
  const { userAgent, platform, maxTouchPoints } = host.navigator;
  return /iPad|iPhone|iPod/.test(userAgent) || (platform === 'MacIntel' && maxTouchPoints > 1);
}
