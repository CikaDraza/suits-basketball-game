import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { InstallCard } from '../src/components/game-ui/InstallBanner.tsx';
import { PauseMenu } from '../src/components/game-ui/PauseMenu.tsx';
import {
  deviceHelp,
  installApp,
  installOffered,
  installRoute,
  isIOS,
  runningInstalled,
  subscribeInstallOffer,
  watchInstallOffer,
  type InstallRoute,
} from '../src/pwa/install.ts';

/** A browser tab: the events Chrome fires at the page. */
function tab() {
  const listeners = new Map<string, (event: Event) => void>();
  watchInstallOffer({
    addEventListener: (type: string, listener: (event: Event) => void) =>
      listeners.set(type, listener),
  } as Pick<Window, 'addEventListener'>);
  return (type: string, event: Event = new Event(type)) => listeners.get(type)!(event);
}

/** Chrome's offer, answered in its dialog with `outcome`, or failing to open. */
function offer(outcome: 'accepted' | 'dismissed' | 'fails') {
  const event = Object.assign(new Event('beforeinstallprompt', { cancelable: true }), {
    prompted: 0,
    prompt: async () => {
      event.prompted++;
      if (outcome === 'fails') throw new DOMException('not allowed', 'NotAllowedError');
    },
    userChoice: Promise.resolve({ outcome: outcome === 'fails' ? 'dismissed' : outcome }),
  });
  return event;
}

const menu = () => renderToStaticMarkup(createElement(PauseMenu));

test("Chrome's install offer waits for the menu's button instead of Chrome's own bar", async () => {
  const fire = tab();
  let changes = 0;
  const unsubscribe = subscribeInstallOffer(() => changes++);
  assert.doesNotMatch(menu(), /INSTALL APP/, 'no offer, no button');

  const chrome = offer('accepted');
  fire('beforeinstallprompt', chrome);
  assert.ok(chrome.defaultPrevented, "Chrome's bar would cover the touch controls");
  assert.ok(installOffered());
  assert.equal(changes, 1);
  assert.match(menu(), /<button type="button" class="install-button">INSTALL APP<\/button>/);

  const answer = installApp();
  assert.equal(installOffered(), false, 'the button goes away on the tap');
  assert.equal(await answer, 'accepted');
  assert.equal(chrome.prompted, 1);
  assert.equal(await installApp(), 'unavailable', 'an offer opens the dialog only once');
  assert.equal(chrome.prompted, 1);
  assert.doesNotMatch(menu(), /INSTALL APP/);
  unsubscribe();
});

test('dismissed, the button waits for the next offer; installed, it never comes back', async () => {
  const fire = tab();
  fire('beforeinstallprompt', offer('dismissed'));
  assert.equal(await installApp(), 'dismissed');
  assert.equal(installOffered(), false);

  fire('beforeinstallprompt', offer('accepted'));
  assert.ok(installOffered(), 'Chrome offers again');
  fire('appinstalled');
  assert.equal(installOffered(), false, "installed from Chrome's own menu");
  assert.doesNotMatch(menu(), /INSTALL APP/);
});

test('a dialog that cannot open leaves the menu working', async () => {
  const fire = tab();
  const chrome = offer('fails');
  fire('beforeinstallprompt', chrome);
  assert.equal(await installApp(), 'dismissed');
  assert.equal(chrome.prompted, 1);
  assert.equal(installOffered(), false);
});

test('the rotate screen shows how to install: a button where Chrome offers it, the way elsewhere', () => {
  assert.equal(installRoute({ offered: true, installed: false, ios: false }), 'prompt');
  assert.equal(installRoute({ offered: false, installed: false, ios: true }), 'ios');
  assert.equal(installRoute({ offered: false, installed: false, ios: false }), 'menu');
  assert.equal(installRoute({ offered: true, installed: true, ios: false }), null, 'installed');
  const card = (route: InstallRoute) =>
    renderToStaticMarkup(createElement(InstallCard, { route, onInstall: () => undefined }));
  assert.match(card('prompt'), /INSTALL SUITS\..*<button type="button">INSTALL<\/button>/);
  assert.match(card('ios'), /Share → Add to Home Screen/);
  assert.doesNotMatch(card('ios'), /<button/, 'Safari has no install dialog to open');
  assert.match(card('menu'), /Look for Install or Add to Home screen/);
  assert.equal(card(null), '');
});

test("opened from the home screen it counts as installed; the game's own fullscreen in a tab does not", () => {
  const host = (modes: string[], fullscreenElement: object | null = null, standalone?: boolean) =>
    ({
      matchMedia: (query: string) => ({
        matches: modes.some((mode) => query === `(display-mode: ${mode})`),
      }),
      document: { fullscreenElement },
      navigator: { standalone },
    }) as unknown as Window;
  assert.equal(runningInstalled(host(['fullscreen'])), true, 'launched from its icon');
  assert.equal(runningInstalled(host(['standalone'])), true);
  assert.equal(runningInstalled(host(['fullscreen'], {})), false, 'a tab gone fullscreen on a tap');
  assert.equal(runningInstalled(host([], null, true)), true, 'from the iPhone home screen');
  assert.equal(runningInstalled(host(['browser'])), false);
  const phone = (userAgent: string, platform = '', maxTouchPoints = 0) =>
    ({ navigator: { userAgent, platform, maxTouchPoints } }) as unknown as Window;
  assert.equal(isIOS(phone('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')), true);
  assert.equal(isIOS(phone('Mozilla/5.0 (Macintosh)', 'MacIntel', 5)), true, 'an iPad as a Mac');
  assert.equal(isIOS(phone('Mozilla/5.0 (Linux; Android 15)', 'Linux armv8l', 5)), false);
});

test('device hints select help only, and a real install offer wins', () => {
  const route = (agent: string, ios = false, offered = false) =>
    installRoute({
      offered,
      installed: false,
      ios,
      userAgent: 'Mozilla/5.0 (Linux; Android 15) ' + agent,
    });
  assert.equal(route('Firefox/150.0'), 'firefox');
  assert.equal(route('Chrome/134.0 SamsungBrowser/28.0'), 'samsung');
  assert.equal(route('Chrome/134.0 EdgA/130.0'), 'edge');
  assert.equal(route('Chrome/134.0'), 'chrome');
  assert.equal(route('Chrome/134.0 MiuiBrowser/16'), 'menu');
  assert.equal(route('Firefox/150.0', true), 'ios');
  assert.equal(route('Chrome/134.0; wv)'), 'embedded');
  assert.equal(route('Chrome/134.0 SamsungBrowser/28.0', false, true), 'prompt');
  const card = renderToStaticMarkup(
    createElement(InstallCard, { route: 'firefox', onInstall: () => {} }),
  );
  assert.match(card, /More → Add app to Home screen/);
  assert.doesNotMatch(card, /<button/);
});

test('platform instructions are conditional and never require a hardware identifier', () => {
  assert.match(deviceHelp('Android Redmi Note 14 Pro'), /shortcuts permission/);
  assert.doesNotMatch(deviceHelp('iPhone'), /Xiaomi/);
  assert.equal(
    installRoute({
      installed: false,
      offered: false,
      ios: false,
      userAgent: 'Macintosh Version/18.0 Safari/605',
    }),
    'mac',
  );
});
