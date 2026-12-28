import { useSyncExternalStore } from 'react';

type State =
  'checking' | 'active' | 'unsupported' | 'error' | 'reload' | 'missing' | 'ready' | 'saving';
let state: State = 'checking';
const listeners = new Set<() => void>();
const entry = import.meta.url;
let revision = 0;
function show(next: State) {
  state = next;
  for (const listener of listeners) listener();
}

export function useOfflineStatus() {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function checkOffline(save = false, host: Window = window) {
  if (state === 'saving' && save) return;
  const controller = host.navigator.serviceWorker?.controller;
  if (!controller) return;
  const current = ++revision;
  show(save ? 'saving' : 'active');
  const { port1, port2 } = new MessageChannel();
  const finish = (status: State) => {
    clearTimeout(timer);
    port1.close();
    if (current === revision) show(status);
  };
  const timer = setTimeout(() => finish('error'), save ? 120000 : 10000);
  port1.onmessage = (event) =>
    finish(['ready', 'missing', 'reload'].includes(event.data) ? event.data : 'error');
  try {
    controller.postMessage({ type: 'suits-offline', save, entry }, [port2]);
  } catch {
    finish('error');
  }
}

/** Registration and offline game readiness are separate. A tab may still be on an older build. */
export function registerServiceWorker(
  production = Boolean(import.meta.env?.PROD),
  host: Window = window,
): void {
  const workers = host.navigator.serviceWorker;
  if (!production || !workers) {
    show('unsupported');
    return;
  }
  const check = () => checkOffline(false, host);
  workers.addEventListener?.('controllerchange', check);
  const register = () => {
    workers
      .register('./sw.js')
      .then((reg) => {
        if (workers.controller) check();
        else if (reg?.active) show('reload');
        else if (reg?.installing) {
          const installing = reg.installing;
          installing.addEventListener('statechange', () => {
            if (installing.state === 'redundant' && !workers.controller) show('error');
            if (installing.state === 'activated' && !workers.controller) show('reload');
          });
        }
      })
      .catch((error) => {
        console.warn('SUITS offline registration failed', error);
        if (workers.controller) check();
        else show('error');
      });
  };
  if (host.document.readyState === 'complete') register();
  else host.addEventListener('load', register, { once: true });
}
