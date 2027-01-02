import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { bootGame, giveOpponentBall } from './helpers';
import { config } from '../../src/game/data/gameConfig';

declare global {
  interface Window {
    __gameplayP2Buttons: number[];
    __gameplayPad: { axes: number[]; buttons: number[] };
  }
}

test.use({ viewport: { width: 1100, height: 650 } });
const debug = (page: Page, slot: 0 | 1 = 0) =>
  page.evaluate((slot) => window.__TEST__!.getGameplayDebug!(slot), slot);
const command = async (page: Page, action: string, slot: 0 | 1 = 0) =>
  (await debug(page, slot)).commands.find((row) => row.action === action);

async function installPad(page: Page) {
  await page.addInitScript(() => {
    window.__gameplayPad = { axes: [0, 0, 0, 0], buttons: [] };
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          id: 'Stick dial controller',
          index: 0,
          connected: true,
          mapping: 'standard',
          timestamp: performance.now(),
          axes: [...window.__gameplayPad.axes],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: window.__gameplayPad.buttons.includes(i),
            value: Number(window.__gameplayPad.buttons.includes(i)),
            touched: false,
          })),
        },
      ],
    });
  });
}

test('keyboard walk and Q show independent request, decision, measured execution and live imported clips without an RS', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(response.url());
  });
  await page.goto('./?gameplayDebug');
  await page.waitForFunction(() => window.__TEST__?.ready && !!window.__TEST__.getGameplayDebug);
  await expect(page.getByRole('heading', { name: 'SUITS GAMEPLAY DEBUG' })).toBeVisible();
  await page.getByRole('button', { name: /Gameplay Debug/ }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'TRAINING', exact: true }).click();
  await page.getByRole('button', { name: /START TRAINING/ }).click();
  await page.waitForFunction(
    () =>
      window.__TEST__!.getEntities().length === 3 &&
      (window.__TEST__!.getState().time as number) > 0.2,
  );
  await page.bringToFront();
  await page.locator('canvas').click({ position: { x: 10, y: 10 } });
  await page.keyboard.down('d');
  try {
    await expect
      .poll(async () => (await command(page, 'move'))?.execution?.data.evidence)
      .toBe('measured-body-travel');
    await expect.poll(async () => !!(await command(page, 'move'))?.observation).toBe(true);
    await page.getByRole('button', { name: /Gameplay Debug/ }).click();
    await expect(page.getByTestId('gameplay-walk-clip')).toContainText('Retarget');
    // The recorded walk swings the arms too, so it is named as their owner.
    await expect
      .poll(async () => (await debug(page)).animation?.layers)
      .toMatchObject({
        legs: expect.stringMatching(/^imported-walk:/),
        arms: expect.stringMatching(/^imported-walk:/),
      });
    await page.getByRole('heading', { name: 'BODY', exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: info.outputPath('walk-debug.png') });
  } finally {
    await writeFile(
      info.outputPath('movement-state.json'),
      JSON.stringify(
        await page.evaluate(() => ({
          state: window.__TEST__!.getState(),
          debug: window.__TEST__!.getGameplayDebug!(0),
        })),
        null,
        2,
      ),
    );
    await page.keyboard.up('d');
  }
  await page.keyboard.press('q');
  await expect
    .poll(async () => (await command(page, 'stance_or_special'))?.decision?.stage)
    .toBe('accepted');
  await expect
    .poll(async () => !!(await command(page, 'stance_or_special'))?.observation)
    .toBe(true);
  await expect(page.getByTestId('gameplay-defense-clip')).toContainText(
    'SHAQ_DEFENSE_SEQUENCE_V01',
  );
  await expect(page.getByTestId('gameplay-torso')).toContainText('imported-defense');
  const row = page.getByTestId('gameplay-command').filter({ hasText: 'stance_or_special' }).first();
  await row.locator('summary').first().click();
  await expect(row).toContainText('accepted');
  await expect(row).toContainText('Gameplay effect');
  await row.scrollIntoViewIfNeeded();
  await page.screenshot({ path: info.outputPath('stance-command.png') });
  await page.getByRole('button', { name: 'RS DETAILS', exact: true }).click();
  await expect(page.getByText('Waiting for an input frame…')).toHaveCount(0);
  await page.getByRole('button', { name: 'GAMEPLAY', exact: true }).click();
  await page.setViewportSize({ width: 812, height: 375 });
  await page.getByRole('button', { name: 'Square: shoot / contest' }).hover();
  await page.mouse.down();
  try {
    await expect.poll(async () => !!(await command(page, 'contest'))?.execution).toBe(true);
  } finally {
    await page.mouse.up();
  }
  // A contest keeps the manual low stance; only its raised arms end with the button.
  await expect
    .poll(async () => {
      const animation = (await debug(page)).animation;
      return [animation?.mode, animation?.defense];
    })
    .toEqual(['post', 'ready']);
  await page.screenshot({ path: info.outputPath('phone-debug.png') });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await writeFile(
    info.outputPath('gameplay-debug.json'),
    JSON.stringify(await debug(page), null, 2),
  );
  expect(errors).toEqual([]);
});

test('Duel tracks jab, dribble, shot charge/release, rejected inbound, P2 isolation and session reset', async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    window.__gameplayP2Buttons = [];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () =>
        [0, 1].map((index) => ({
          id: `Gameplay debug controller ${index}`,
          index,
          connected: true,
          mapping: 'standard',
          timestamp: performance.now(),
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, (_, i) => ({
            pressed: index === 1 && window.__gameplayP2Buttons.includes(i),
            value: Number(index === 1 && window.__gameplayP2Buttons.includes(i)),
            touched: false,
          })),
        })),
    });
  });
  await bootGame(page);
  await page.evaluate(() => window.__TEST__!.teleport('opponent', [11, 0.95, -5]));
  await page.evaluate(() => {
    window.dispatchEvent(
      new KeyboardEvent('keydown', { code: 'ArrowUp', key: 'ArrowUp', bubbles: true }),
    );
    window.dispatchEvent(
      new KeyboardEvent('keyup', { code: 'ArrowUp', key: 'ArrowUp', bubbles: true }),
    );
  });
  await expect.poll(async () => !!(await command(page, 'jab'))?.execution).toBe(true);
  await page.keyboard.down('ArrowRight');
  try {
    await expect.poll(async () => !!(await command(page, 'dribble'))?.execution).toBe(true);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  await page.keyboard.down('Space');
  try {
    await expect.poll(async () => !!(await command(page, 'shoot_charge'))?.observation).toBe(true);
    await expect
      .poll(() =>
        page.evaluate(() => (window.__TEST__!.getState().player as { charge: number }).charge),
      )
      .toBeGreaterThanOrEqual(config.shots.perfectTime);
  } finally {
    await page.keyboard.up('Space');
  }
  await expect
    .poll(async () => (await command(page, 'shoot_release'))?.execution?.data.evidence)
    .toBe('shot-launched');
  await page.keyboard.press('e');
  await expect.poll(async () => (await command(page, 'inbound'))?.decision?.stage).toBe('rejected');
  const player = await debug(page);
  expect(player.commands.every((row) => row.slot === 0)).toBe(true);
  expect((await debug(page, 1)).commands.every((row) => row.slot === 1)).toBe(true);
  await page.evaluate(() => {
    window.__gameplayP2Buttons = [4];
  });
  try {
    await expect
      .poll(async () => (await command(page, 'stance_or_special', 1))?.execution?.data.mode)
      .toBe('post');
  } finally {
    await page.evaluate(() => {
      window.__gameplayP2Buttons = [];
    });
  }
  expect(
    (await debug(page, 0)).commands.some((row) => row.id === undefined || row.slot !== 0),
  ).toBe(false);
  await page.getByRole('button', { name: /Gameplay Debug/ }).click();
  await page.getByRole('combobox', { name: 'Player', exact: true }).selectOption('1');
  await expect(page.getByText('chuck / Duel', { exact: true })).toBeVisible();
  await writeFile(info.outputPath('duel-commands.json'), JSON.stringify(player.commands, null, 2));
  await page.evaluate(() => window.__TEST__!.reset(42, 'live'));
  expect((await debug(page)).commands.some((row) => row.action === 'shoot_release')).toBe(false);
});

test('keyboard inbound bypass path still correlates a queued request with a real launched pass', async ({
  page,
}) => {
  await bootGame(page);
  await page.evaluate(async () => {
    await window.__TEST__!.reset(42, 'inbound');
    window.__TEST__!.teleport('player', [5, 0.95, 1.5]);
    window.__TEST__!.teleport('opponent', [2, 0.95, -2]);
  });
  await expect
    .poll(
      () => page.evaluate(() => (window.__TEST__!.getState().inbound as { stage: string })?.stage),
      { timeout: 15000 },
    )
    .toBe('pass');
  await page.keyboard.press('e');
  await expect
    .poll(async () => (await command(page, 'inbound'))?.execution?.data.evidence)
    .toBe('inbound-launch');
  expect((await command(page, 'inbound'))?.decision?.stage).toBe('accepted');
});

test('LS and RS dials follow the body and the opponent, and a recording ties controls to actions and animations', async ({
  page,
}, info) => {
  await installPad(page);
  await bootGame(page);
  await giveOpponentBall(page, 'shaq');
  const ls = page.getByTestId('stick-ls'),
    rs = page.getByTestId('stick-rs');
  const toggle = page.getByRole('button', { name: /Gameplay Debug/ });
  const release = () =>
    page.evaluate(() => {
      window.__gameplayPad = { axes: [0, 0, 0, 0], buttons: [] };
    });
  /** Turn a stick to an angle around the drawn opponent: 0 points at them, 90 to their left. */
  const aim = (stick: 'left' | 'right', degrees: number) =>
    page.evaluate(
      ([stick, degrees]) => {
        const { x, z } = window.__TEST__!.getGameplayDebug!(0).sticks[stick]!.opponent!;
        const turn = (degrees * Math.PI) / 180;
        const right = x * Math.cos(turn) - z * Math.sin(turn);
        const up = x * Math.sin(turn) + z * Math.cos(turn);
        window.__gameplayPad.axes.splice(stick === 'left' ? 0 : 2, 2, right, -up);
      },
      [stick, degrees] as const,
    );
  await toggle.click();
  await expect(ls).toHaveText('LS neutral');
  await expect(rs).toHaveText('RS neutral');
  await page.getByRole('button', { name: '● RECORD', exact: true }).click();

  await page.evaluate(() => {
    window.__gameplayPad.buttons = [4];
  });
  await expect(page.getByTestId('motion-buttons')).toHaveText('STANCE');
  await expect.poll(async () => (await debug(page)).animation?.mode).toBe('post');
  await release();
  // Stance squares up to the opponent, so body and opponent directions now agree.
  await expect
    .poll(() =>
      page.evaluate(() => {
        const { bodyForward: body, opponent } = window.__TEST__!.getGameplayDebug!(0).sticks.right!;
        return body.x * opponent!.x + body.z * opponent!.z;
      }),
    )
    .toBeGreaterThan(0.99);
  await aim('left', 90);
  await expect(ls).toHaveText(/^LS \d\.\d\d left, left of opponent$/);
  await expect(rs).toHaveText('RS neutral');
  await expect.poll(async () => !!(await command(page, 'move'))?.observation).toBe(true);
  await page.screenshot({ path: info.outputPath('ls-left.png') });
  await release();
  await expect(ls).toHaveText('LS neutral');
  for (const [degrees, words, action] of [
    [0, 'forward, toward opponent', 'defense_up'],
    [90, 'left, left of opponent', 'defense_left'],
    [-90, 'right, right of opponent', 'defense_right'],
    // Away from him (toward the basket) raises both hands, the way the stance clip ends.
    [180, 'back, away from opponent', 'defense_up'],
  ] as const) {
    await aim('right', degrees);
    await expect(rs).toHaveText(`RS 1.00 ${words}`);
    await expect.poll(async () => !!(await command(page, action))?.observation).toBe(true);
    await expect(page.getByTestId('stick-flick')).toContainText(action);
    await release();
    await expect(rs).toHaveText('RS neutral');
    await expect.poll(async () => (await command(page, action))?.finished !== null).toBe(true);
  }
  // The dials stay in view while the panel scrolls, on a desktop and on a phone.
  const row = page
    .getByTestId('gameplay-command')
    .filter({ hasText: 'back, away from opponent' })
    .first();
  for (const viewport of [
    { width: 1100, height: 650 },
    { width: 812, height: 375 },
  ]) {
    await page.setViewportSize(viewport);
    await row.scrollIntoViewIfNeeded();
    await expect(row).toBeInViewport();
    await expect(ls).toBeInViewport({ ratio: 1 });
    await expect(rs).toBeInViewport({ ratio: 1 });
    await page.screenshot({ path: info.outputPath(`dials-${viewport.width}.png`) });
  }
  await expect(row.getByTestId('command-control')).toHaveText('RS 1.00 back, away from opponent');
  // In his stance Shaq holds both arms up on the filmed frame from the end of the clip.
  await expect(row.getByTestId('command-animation')).toHaveText(
    /^\d+\.\d\d s · arms imported-defense-frames:SHAQ_DEFENSE_SEQUENCE_V01 · legs /,
  );

  const { actions, events } = await page.evaluate(() => {
    window.__TEST__!.diagnostics!.stop();
    return window.__TEST__!.diagnostics!.export();
  });
  await writeFile(info.outputPath('actions.json'), JSON.stringify(actions, null, 2));
  expect(actions.map((row) => row.action)).toEqual([
    'stance_or_special',
    'move',
    'defense_up',
    'defense_left',
    'defense_right',
    'defense_up',
  ]);
  expect(actions.every((row) => row.result === 'accepted' && row.animation)).toBe(true);
  expect(actions[0].control).toEqual({ LS: 'neutral', RS: 'neutral', buttons: ['STANCE'] });
  expect(actions[1].control!.LS).toMatch(/left, left of opponent$/);
  expect(actions[1].animation!.legs).toEqual(['procedural-gait']);
  expect(actions[5].control!.RS).toBe('1.00 back, away from opponent');
  expect(actions[5].animation).toMatchObject({
    defense: 'up',
    arms: ['imported-defense-frames:SHAQ_DEFENSE_SEQUENCE_V01'],
  });
  // A side stretches that arm on the live solver; the other one holds the filmed spread.
  expect(actions[3].animation!.arms).toContain('defensive-arm-ik');
  expect(actions[5].animation!.seconds).toBeGreaterThan(0);
  // Each stick change is one event, never one per frame.
  expect(
    events
      .filter((event) => event.type === 'input.stick' && event.slot === 0)
      .map((event) => (event.data as { stick: string }).stick),
  ).toEqual(['LS', 'LS', ...Array.from({ length: 8 }, () => 'RS')]);
});

test('the L1 + R1 ×2 switch plays the other recording of the two-hand shove', async ({ page }) => {
  await installPad(page);
  await bootGame(page);
  await giveOpponentBall(page, 'shaq');
  await page.getByRole('button', { name: /Gameplay Debug/ }).click();
  const takes = page.getByRole('group', { name: 'Shaq two-hand push recording' });
  const take = (degrees: string) => takes.getByRole('button', { name: `${degrees}°` });
  await expect(take('90')).toHaveAttribute('aria-pressed', 'true');
  for (const degrees of ['45', '90']) {
    await take(degrees).click();
    await expect(take(degrees)).toHaveAttribute('aria-pressed', 'true');
    const { played, shown } = await page.evaluate(async () => {
      const seam = window.__TEST__!;
      const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      const time = () => seam.getState().time as number;
      seam.teleport('player', [6, 0.95, 0]);
      seam.teleport('opponent', [6, 0.95, 0.95]);
      seam.setFacing!(0, 0);
      await frame();
      await frame();
      // The stance button (L1) held while sprint (R1) is pressed twice.
      // Submit both edges in the same simulation tick even when a GPU frame is late.
      seam.setInput({ actionB: true });
      for (let count = 0; count < 2; count++) {
        seam.setInput({ sprint: true });
        seam.setInput({ sprint: false });
      }
      await frame();
      await frame();
      seam.setInput({ actionB: false });
      const played = new Set<string>(),
        shown = new Set<string>();
      // Long enough for the whole shove and its cooldown.
      for (const until = time() + 1.6; time() < until; await frame()) {
        const push = seam.getLocomotion!(0)!.importedPush!;
        if (push.phase === 'push' && push.weight === 1) played.add(push.clip);
        const row = document.querySelector('[data-testid="gameplay-push-clip"]');
        const name = /SHAQ_PUSH_BOTH\w+/.exec(row?.textContent ?? '');
        if (name) shown.add(name[0]);
      }
      return { played: [...played], shown: [...shown] };
    });
    expect(played).toEqual([`SHAQ_PUSH_BOTH_HANDS_${degrees}_V01`]);
    expect(shown).toEqual(played);
  }
  await expect.poll(() => page.evaluate(() => window.__TEST__!.getState().defensePushes)).toBe(2);
});
