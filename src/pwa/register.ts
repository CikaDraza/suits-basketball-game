/**
 * Registers the service worker that lets the installed game open offline (src/pwa/sw.js).
 * Production builds only: the dev server's modules change on every save, and a kept copy would
 * hide them. Registered once the page has loaded, after the game's own first downloads.
 */
export function registerServiceWorker(
  production = Boolean(import.meta.env?.PROD),
  host: Window = window,
): void {
  // Missing over plain http, such as the dev server opened from a phone on the LAN.
  const workers = host.navigator.serviceWorker;
  if (!production || !workers) return;
  const register = () => {
    workers.register('./sw.js').catch(() => undefined);
  };
  if (host.document.readyState === 'complete') register();
  else host.addEventListener('load', register, { once: true });
}
