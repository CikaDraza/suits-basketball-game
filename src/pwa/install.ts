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
