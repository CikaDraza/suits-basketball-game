import { useSyncExternalStore } from 'react';

/** Chrome's offer to install the game as an app; not in the DOM typings. */
interface InstallOffer extends Event {
  prompt(): Promise<unknown>;
  readonly userChoice: Promise<{ readonly outcome: 'accepted' | 'dismissed' }>;
}

let offer: InstallOffer | null = null;
// Fullscreen API can temporarily mask the standalone media query after the first tap.
const openedInstalled = typeof window !== 'undefined' && runningInstalled();
let installedHere = false;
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
    if (typeof (event as InstallOffer).prompt !== 'function') return;
    installedHere = false;
    event.preventDefault();
    setOffer(event as InstallOffer);
  });
  host.addEventListener('appinstalled', () => {
    installedHere = true;
    setOffer(null);
  });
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

// Platform hints only choose help text. A real browser event is required for prompt().
export type InstallRoute =
  'prompt' | 'mac' | 'ios' | 'firefox' | 'samsung' | 'chrome' | 'edge' | 'embedded' | 'menu' | null;

export function installRoute(state: {
  offered: boolean;
  installed: boolean;
  ios: boolean;
  userAgent?: string;
}): InstallRoute {
  if (state.installed) return null;
  if (state.offered) return 'prompt';
  const ua = state.userAgent ?? '';
  if (/; wv\)|FBAN\/|FBAV\/|Instagram|Line\/|TikTok/i.test(ua)) return 'embedded';
  if (state.ios) return 'ios';
  if (/Macintosh/.test(ua) && /Version\/.*Safari\//.test(ua)) return 'mac';
  if (!/Android/i.test(ua)) return 'menu';
  if (/SamsungBrowser\//i.test(ua)) return 'samsung';
  if (/Firefox\/|Fennec\//i.test(ua)) return 'firefox';
  if (/EdgA\//i.test(ua)) return 'edge';
  if (/Chrome\//i.test(ua) && !/OPR\/|MiuiBrowser|UCBrowser|YaBrowser/i.test(ua)) return 'chrome';
  return 'menu';
}

export function useInstallRoute(): InstallRoute {
  const prompted = useInstallOffer();
  const done = useSyncExternalStore(
    subscribeInstallOffer,
    () => installedHere,
    () => false,
  );
  if (typeof window === 'undefined') return prompted ? 'prompt' : null;
  return installRoute({
    offered: prompted,
    installed: done || openedInstalled || runningInstalled(),
    ios: isIOS(),
    userAgent: navigator.userAgent,
  });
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

// Android may omit the manufacturer. Never request the device model or infer permissions.
export function deviceHelp(userAgent: string) {
  if (/Redmi|Xiaomi|POCO|MiuiBrowser/i.test(userAgent))
    return 'On Xiaomi or Redmi, check the browser’s Home screen shortcuts permission if available.';
  if (/Android/i.test(userAgent))
    return 'Check whether your launcher allows shortcuts. On Xiaomi or Redmi, this may be under Other permissions.';
  return 'Check whether this browser and device allow adding web apps.';
}
