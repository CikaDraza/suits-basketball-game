import { expect, test, type Page } from '@playwright/test';
import { config, level } from '../../src/game/data/gameConfig';
import { bootGame } from './helpers';
import type { PhysicalInboundPass } from '../../src/game/simulation/types';

test.setTimeout(60_000);
const snapshot = (page: Page) => page.evaluate(() => window.__TEST__!.getState());
const flight = (page: Page) =>
  page.evaluate(() => window.__TEST__!.getState().inboundPass as PhysicalInboundPass | null);

async function prepare(
  page: Page,
  receiver: [number, number, number],
  defender: [number, number, number],
  owner: 0 | 1 = 0,
) {
  await bootGame(page);
  await page.bringToFront();
  await page.locator('canvas').click({ position: { x: 10, y: 10 } });
  await page.evaluate(
    async ({ receiver, defender, owner }) => {
      await window.__TEST__!.reset(42, owner === 0 ? 'inbound' : 'inbound-cpu');
      window.__TEST__!.teleport(owner === 0 ? 'player' : 'opponent', receiver);
      window.__TEST__!.teleport(owner === 0 ? 'opponent' : 'player', defender);
    },
    { receiver, defender, owner },
  );
  await expect.poll(async () => (await snapshot(page)).inbound).toMatchObject({ stage: 'pass' });
}

declare global {
  interface Window {
    __inboundAxes: number[];
  }
}
/** A pad whose right stick the test holds, to show a hand for the inbound. */
async function installPad(page: Page) {
  await page.addInitScript(() => {
    window.__inboundAxes = [0, 0, 0, 0];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          id: 'inbound call test pad',
          index: 0,
          connected: true,
          mapping: 'standard',
          timestamp: performance.now(),
          axes: [...window.__inboundAxes],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, touched: false, value: 0 })),
        },
      ],
    });
  });
}

async function request(page: Page, owner: 0 | 1 = 0) {
  await page.evaluate((slot) => window.__TEST__!.requestInboundPass!(slot), owner);
  await expect.poll(() => flight(page)).not.toBeNull();
}

test('inbound still waits 5+5, then violates to the same left sideline; early E is not queued into the window', async ({
  page,
}) => {
  await bootGame(page);
  await page.bringToFront();
  await page.locator('canvas').click({ position: { x: 10, y: 10 } });
  await page.evaluate(() => window.__TEST__!.reset(42, 'inbound'));
  await page.keyboard.press('e');
  await expect.poll(async () => (await snapshot(page)).inbound).toMatchObject({ stage: 'pass' });
  expect((await snapshot(page)).passes).toBe(0);
  await expect.poll(async () => (await snapshot(page)).violations).toBe(1);
  const state = await snapshot(page);
  expect(state.inbound).toMatchObject({ stage: 'position', owner: 1 });
  expect(state.time).toBeGreaterThanOrEqual(10);
  const ball = state.ball as { x: number; y: number; z: number; state: string };
  expect(ball.state).toBe('inbound');
  expect(ball.x).toBeCloseTo(5.2, 5);
  // parked on the floor at the spot
  expect(ball.y).toBeCloseTo(0.13, 5);
  expect(ball.z).toBeCloseTo(7.85, 5);
});

test('an open lane uses a physical chest pass aimed at current hands after the receiver changes position', async ({
  page,
}, info) => {
  await prepare(page, [5, 0.95, 1.5], [2, 0.95, -2]);
  // Move after the five-second positioning stage: the aim must not be a cached spawn/angle.
  await page.evaluate(() => window.__TEST__!.teleport('player', [7, 0.95, 1]));
  await page.keyboard.press('q');
  expect((await snapshot(page)).passes).toBe(0);
  await page.keyboard.press('e');
  await expect.poll(() => flight(page)).not.toBeNull();
  const pass = (await flight(page))!;
  expect(pass.type).toBe('chest');
  expect(pass.risky).toBe(false);
  expect(pass.target.x).toBeGreaterThan(6);
  expect(pass.velocity.z).toBeLessThan(0);
  // The imaginary inbounder holds it up over his head behind the line.
  expect(pass.source).toEqual({ x: 5.2, y: 2.3, z: 7.85 });
  await expect.poll(async () => (await flight(page))?.outcome).toBe('caught');
  const state = await snapshot(page);
  // Catch is published after physics; the low-frequency HUD can still describe
  // the previous tick. Assert gameplay immediately and HUD convergence separately.
  expect(state.ball).toMatchObject({ owner: 0, state: 'held' });
  expect((state.player as { handling: string }).handling).toBe('hold');
  await expect.poll(async () => (await snapshot(page)).owner).toBe(0);
  await page.screenshot({ path: info.outputPath('chest-caught.png') });
});

test('the receiver shows a hand with RS and the inbound is thrown to that hand', async ({
  page,
}, info) => {
  await installPad(page);
  await prepare(page, [6, 0.95, 3], [10, 0.95, -3]);
  const shown = await page.evaluate(async () => {
    const seam = window.__TEST__!;
    const frames = () =>
      new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    await frames();
    // A quarter turn from screen-forward raises the hand on that side
    // (stick x is axis 2, stick up is negative axis 3).
    const forward = seam.getRightStickDebug!(0)!.screenForward;
    window.__inboundAxes = [0, 0, -forward.z, -forward.x];
    await frames();
    return seam.getRightStickDebug!(0)!.selected;
  });
  try {
    expect(['left', 'right']).toContain(shown);
    await page.screenshot({ path: info.outputPath('hand-shown.png') });
    await request(page);
    expect(await flight(page)).toMatchObject({ call: shown, type: 'chest' });
    await expect.poll(async () => (await flight(page))?.outcome).toBe('caught');
    await expect.poll(async () => (await snapshot(page)).owner).toBe(0);
    await page.screenshot({ path: info.outputPath('caught-at-the-hand.png') });
  } finally {
    await page.evaluate(() => {
      window.__inboundAxes = [0, 0, 0, 0];
    });
  }
});

test('fronting defense selects a high lob over the defender into a two-hand catch', async ({
  page,
}, info) => {
  await prepare(page, [5, 0.95, 1.5], [5, 0.95, 3.4]);
  await request(page);
  expect((await flight(page))!.type).toBe('lob');
  expect((await flight(page))!.risky).toBe(false);
  expect((await flight(page))!.apex).toBeGreaterThan(3.5);
  await page.screenshot({ path: info.outputPath('lob-flight.png') });
  await expect.poll(async () => (await flight(page))?.outcome).toBe('caught');
  await expect.poll(async () => (await snapshot(page)).owner).toBe(0);
});

test('a denied lob under the hoop contacts the actual backboard/rim and does not auto-dunk', async ({
  page,
}, info) => {
  await prepare(page, [1.6, 0.95, 0], [2.32, 0.95, 1.57]);
  await request(page);
  expect((await flight(page))!.risky).toBe(true);
  await expect.poll(async () => (await flight(page))?.outcome).toBe('deflected');
  expect(['backboard', 'rim']).toContain((await flight(page))!.contact);
  const state = await snapshot(page);
  expect(state.score).toBe(0);
  expect(state.cpuScore).toBe(0);
  expect(state.dunks).toBe(0);
  await page.screenshot({ path: info.outputPath('deep-lob-rebound.png') });
});

test('R intercepts an incoming CPU pass when the player crosses its path near the receiver', async ({
  page,
}) => {
  await prepare(page, [5, 0.95, 3.2], [2, 0.95, -2], 1);
  await page.evaluate(
    ({ forward, source, gap }) => {
      const seam = window.__TEST__!;
      const receiver = seam.getState().opponent as { x: number; z: number; angle: number };
      const hands = {
        x: receiver.x + Math.sin(receiver.angle) * forward,
        z: receiver.z + Math.cos(receiver.angle) * forward,
      };
      const dx = source.x - hands.x,
        dz = source.z - hands.z,
        length = Math.hypot(dx, dz);
      // In the lane just past fronting range he gets a chest pass, and he can take it only
      // where it comes down to the receiver. R goes with the request: the same tick.
      seam.teleport('player', [hands.x + (dx / length) * gap, 0.95, hands.z + (dz / length) * gap]);
      seam.requestInboundPass!(1);
      seam.setInput({ actionA: true });
    },
    {
      forward: config.ballControl.chuck.holdForward,
      source: { ...level.inbound, y: config.inbound.passing.releaseHeight },
      gap: config.inbound.passing.denialReceiverDistance + 0.1,
    },
  );
  await expect.poll(async () => (await flight(page))?.outcome).toBe('intercepted');
  expect((await flight(page))!.type).toBe('chest');
  const state = await snapshot(page);
  expect(state.owner).toBe(0);
  expect(state.interceptions).toBe(1);
  await page.evaluate(() => window.__TEST__!.setInput({ actionA: false }));
});

test('a defender parked at the ball cannot take the big lob over him with R', async ({
  page,
}, info) => {
  await prepare(page, [5, 0.95, 1.5], [5.2, 0.95, 7.35], 1);
  await page.evaluate(() => {
    window.__TEST__!.setInput({ actionA: true });
    window.__TEST__!.requestInboundPass!(1);
  });
  try {
    await expect.poll(() => flight(page)).not.toBeNull();
    expect(await flight(page)).toMatchObject({ type: 'lob', overSpotGuard: true, risky: false });
    expect((await flight(page))!.apex).toBeGreaterThan(4.3);
    // Above 4 m for only about half a second: watch every frame, not a slow poll.
    await page.waitForFunction(
      () => (window.__TEST__!.getState().ball as { y: number }).y > 4,
      undefined,
      { polling: 'raf', timeout: 5_000 },
    );
    await page.screenshot({ path: info.outputPath('big-lob-over-the-spot.png') });
    await expect.poll(async () => (await flight(page))?.outcome).toBe('caught');
    expect((await snapshot(page)).interceptions).toBe(0);
    await expect.poll(async () => (await snapshot(page)).owner).toBe(1);
  } finally {
    await page.evaluate(() => window.__TEST__!.setInput({ actionA: false }));
  }
});

test('the scorer keeps the left-sideline inbound, but last-touch out awards the opponent', async ({
  page,
}) => {
  await bootGame(page);
  await page.bringToFront();
  await page.locator('canvas').click({ position: { x: 10, y: 10 } });
  await page.evaluate(async () => {
    await window.__TEST__!.reset(42, 'live');
    window.__TEST__!.teleport('player', [1.6, 0.95, 0]);
    window.__TEST__!.teleport('opponent', [9, 0.95, 4]);
  });
  await page.keyboard.down('r');
  try {
    await expect
      .poll(async () => ((await snapshot(page)).player as { charge: number }).charge)
      .toBeGreaterThanOrEqual(config.shots.perfectTime);
  } finally {
    await page.keyboard.up('r');
  }
  await expect.poll(async () => (await snapshot(page)).score).toBe(1);
  // Make-it-take-it: the scorer gets the next left-sideline inbound.
  await expect.poll(async () => (await snapshot(page)).inbound).toMatchObject({ owner: 0 });
  const checkSpot = async () => {
    const ball = (await snapshot(page)).ball as { x: number; y: number; z: number; state: string };
    expect(ball.state).toBe('inbound');
    expect(ball.x).toBeCloseTo(5.2, 5);
    // parked on the floor at the spot
    expect(ball.y).toBeCloseTo(0.13, 5);
    expect(ball.z).toBeCloseTo(7.85, 5);
  };
  await checkSpot();
  await page.evaluate(async () => {
    await window.__TEST__!.reset(42, 'live');
    window.__TEST__!.teleport('ball', [15, 1, 0]);
  });
  await expect.poll(async () => (await snapshot(page)).inbound).toMatchObject({ owner: 1 });
  await checkSpot();
});

test('the autonomous CPU requests its inbound and meets the physical receiving point', async ({
  page,
}) => {
  await prepare(page, [5, 0.95, 1.5], [2, 0.95, -2], 1);
  await page.evaluate(() => window.__TEST__!.setDebugFlag('testMode', false));
  await expect.poll(() => flight(page)).not.toBeNull();
  expect((await flight(page))!.receiver).toBe(1);
  await expect.poll(async () => (await flight(page))?.outcome).toBe('caught');
  await expect.poll(async () => (await snapshot(page)).owner).toBe(1);
  await page.evaluate(() => {
    window.__TEST__!.setDebugFlag('testMode', true);
    window.__TEST__!.teleport('ball', [15, 1, 0]);
  });
  await expect.poll(async () => (await snapshot(page)).inbound).toMatchObject({ owner: 0 });
});

test('production boot and New Duel both begin at the left-sideline inbound', async ({
  page,
}, info) => {
  // Do not use bootGame: it intentionally requests the live mechanics fixture.
  await page.goto('./');
  await page.waitForFunction(
    () => window.__TEST__?.ready && window.__TEST__.getEntities().length >= 3,
  );
  await page.evaluate(() => window.__TEST__!.setDebugFlag('testMode', true));
  const expectOpening = async () => {
    await expect
      .poll(async () => (await snapshot(page)).inbound)
      .toMatchObject({ owner: 0, stage: 'position' });
    const state = await snapshot(page);
    expect(state.ball).toMatchObject({ state: 'inbound', owner: -1 });
    const ball = state.ball as { x: number; y: number; z: number };
    expect(ball.x).toBeCloseTo(5.2, 5);
    // parked on the floor at the spot
    expect(ball.y).toBeCloseTo(0.13, 5);
    expect(ball.z).toBeCloseTo(7.85, 5);
    expect(state.score).toBe(0);
    expect(state.cpuScore).toBe(0);
  };
  await expectOpening();
  await page.evaluate(() => window.__TEST__!.reset(42, 'live'));
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'NEW DUEL', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'NEW DUEL', exact: true }).click();
  await expectOpening();
  await page.screenshot({ path: info.outputPath('new-duel-inbound.png') });
});
