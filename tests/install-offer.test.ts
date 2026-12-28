import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { PauseMenu } from '../src/components/game-ui/PauseMenu.tsx';
import {
  installApp,
  installOffered,
  subscribeInstallOffer,
  watchInstallOffer,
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
