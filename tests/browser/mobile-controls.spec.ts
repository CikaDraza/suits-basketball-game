import { expect, test, type Locator, type Page } from '@playwright/test';
import { config } from '../../src/game/data/gameConfig';
import type { Fighter } from '../../src/game/simulation/types';
import { bootGame } from './helpers';

test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
test.setTimeout(60_000);

const ls = (page: Page) => page.getByLabel('Movement joystick');
const rs = (page: Page) => page.getByLabel('Right stick (RS)');
const l1 = (page: Page) => page.getByRole('button', { name: /^L1:/ });
const r1 = (page: Page) => page.getByRole('button', { name: /^R1:/ });
const button = (page: Page, face: string) =>
  page.getByRole('button', { name: new RegExp(`^${face}:`) });
const snapshot = (page: Page) => page.evaluate(() => window.__TEST__!.getState());
const fighter = async (page: Page) => (await snapshot(page)).player as Fighter;
const readInput = (page: Page) =>
  page.evaluate(
    () =>
      window.__TEST__!.getState().input as {
        actionB: boolean;
        chargeStance: boolean;
        sprint: boolean;
        moveX: number;
        skill: { x: number; z: number };
        skillTouchActive: boolean;
      },
  );

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  expect(bounds, `${locator} bounds`).not.toBeNull();
  return bounds!;
}

async function center(locator: Locator, id: number) {
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2, id };
}

async function measureMovement(page: Page, settle: number, duration: number) {
  return page.evaluate(
    async ({ settle, duration }) => {
      const seam = window.__TEST__!;
      const sample = () => {
        const state = seam.getState();
        return { time: state.time as number, player: state.player as Fighter };
      };
      const sampleAfter = async (target: number) => {
        let current = sample();
        while (current.time < target) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
          current = sample();
        }
        return current;
      };
      const start = await sampleAfter(sample().time + settle);
      const end = await sampleAfter(start.time + duration);
      const gait = seam.getLocomotion!(0);
      return {
        speed:
          Math.hypot(end.player.x - start.player.x, end.player.z - start.player.z) /
          (end.time - start.time),
        target: Math.hypot(end.player.moveVX, end.player.moveVZ),
        sprinting: end.player.sprinting,
        posture: gait?.posture,
        importedWalkWeight: gait?.importedWalk?.weight,
      };
    },
    { settle, duration },
  );
}

function expectSeparate(a: Awaited<ReturnType<typeof box>>, b: typeof a) {
  expect(
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y,
  ).toBe(true);
}

test('phone controls fit in landscape and portrait pauses and hides the controls', async ({
  page,
}, info) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await bootGame(page);
  await expect(page.getByRole('button', { name: /^Jump:/ })).toHaveCount(0);
  await expect(rs(page)).toHaveText('');
  const faces = ['Square', 'Triangle', 'Circle', 'Cross'].map((face) => button(page, face));
  const look = [ls(page), rs(page), l1(page), r1(page), ...faces];
  for (const [width, height] of [
    [480, 320],
    [568, 320],
    [667, 375],
    [844, 390],
  ]) {
    await page.setViewportSize({ width, height });
    const bounds = await Promise.all(look.map(box));
    const [left, right, stance, bumper, square, triangle] = bounds;
    expect(right.width).toEqual(left.width);
    expect(right.height).toEqual(left.height);
    expect(Math.abs(left.y + left.height - right.y - right.height)).toBeLessThan(1);
    expect(right.x + right.width).toBeLessThan(square.x);
    expect(stance.y + stance.height).toBeLessThan(left.y);
    expect(bumper.y + bumper.height).toBeLessThan(triangle.y);
    expect(bumper.width).toBeGreaterThan(bumper.height);
    expect(stance.width).toBeGreaterThan(stance.height);
    expectSeparate(stance, await box(page.locator('.court-heading')));
    const hud = await Promise.all([
      box(page.getByRole('button', { name: 'Pause', exact: true })),
      box(page.locator('.bottom-info')),
    ]);
    expectSeparate(hud[0], await box(page.locator('.hud-header')));
    for (const [index, control] of bounds.entries()) {
      expect(control.x).toBeGreaterThanOrEqual(0);
      expect(control.y).toBeGreaterThanOrEqual(0);
      expect(control.x + control.width).toBeLessThanOrEqual(width);
      expect(control.y + control.height).toBeLessThanOrEqual(height);
      for (const other of hud) expectSeparate(control, other);
      // The existing round face buttons share a few pixels of bounding-box corners.
      if (index < 4) for (const other of bounds.slice(index + 1)) expectSeparate(control, other);
    }
    await page.screenshot({ path: info.outputPath(`touch-landscape-${width}.png`) });
  }
  await page.evaluate(() => window.__TEST__!.reset(42, 'inbound'));
  const inbound = page.getByRole('button', { name: 'Pass inbound' });
  await expect(inbound).toBeVisible({ timeout: 25_000 });
  const inboundBox = await box(inbound);
  for (const control of look) expectSeparate(inboundBox, await box(control));
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('.rotate-device')).toBeVisible();
  await expect.poll(async () => (await snapshot(page)).screen).toBe('paused');
  await expect(rs(page)).toHaveCount(0);
  await page.screenshot({ path: info.outputPath('touch-portrait.png') });
  await page.setViewportSize({ width: 844, height: 390 });
  await expect(page.locator('.rotate-device')).toHaveCount(0);
  await page.getByRole('button', { name: /^BACK TO BUSINESS/ }).tap();
  await expect(rs(page)).toBeVisible();
  expect(errors).toEqual([]);
});

test('pause and control settings remain readable in short landscape and on desktop', async ({
  page,
}) => {
  await bootGame(page);
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  const resume = page.getByRole('button', { name: /^BACK TO BUSINESS/ });
  const controls = page.getByRole('button', { name: 'CONTROLS / KONTROLE' });
  const main = page.locator('.pause-panel');
  const panel = page.locator('.controls-panel');
  const action = (name: string) => page.locator(`[data-control-action="${name}"]`);
  const touchMap = page.getByLabel('Mobilna dugmad');
  for (const [width, height] of [
    [480, 320],
    [844, 390],
    [1280, 720],
  ]) {
    await page.setViewportSize({ width, height });
    await pause.tap();
    for (const item of [
      main.getByRole('heading', { name: /BUSINESS BREAK/ }),
      main.locator('.matchup'),
      resume,
      main.locator('.panel-actions'),
      main.locator('.brand-footer'),
    ])
      await expect(item).toBeInViewport({ ratio: 1 });
    await controls.tap();
    await expect(panel.getByRole('heading', { name: 'KONTROLE.' })).toBeInViewport({ ratio: 1 });
    await page.getByRole('tab', { name: 'Mobile', exact: true }).tap();
    await expect(action('ACTION_B')).toBeInViewport({ ratio: 1 });
    const [list, map] = await Promise.all([
      box(page.getByLabel('Mapiranje akcija')),
      box(touchMap),
    ]);
    expect(list.x + list.width).toBeLessThan(map.x);
    expect(map.x + map.width).toBeLessThanOrEqual(width);
    await action('PAUSE').tap();
    await expect(touchMap).toBeInViewport({ ratio: 1 });
    await expect(touchMap.getByRole('button')).toHaveCount(6);
    await expect(touchMap.getByRole('button', { name: 'Dodeli L1' })).toBeEnabled();
    const reset = panel.getByRole('button', { name: 'VRATI PODRAZUMEVANO' });
    await reset.scrollIntoViewIfNeeded();
    await expect(reset).toBeInViewport({ ratio: 1 });
    await panel.getByRole('button', { name: '← NAZAD' }).tap();
    await resume.tap();
  }
});

test('mobile stance and sprint remaps survive reload and use the new buttons in play', async ({
  page,
}) => {
  await bootGame(page);
  const action = (name: string) => page.locator(`[data-control-action="${name}"]`);
  const binding = (name: string) => action(name).locator('strong');
  const assign = (slot: string) =>
    page.getByRole('button', { name: `Dodeli ${slot}`, exact: true });
  await page.getByRole('button', { name: 'Pause', exact: true }).tap();
  await page.getByRole('button', { name: 'CONTROLS / KONTROLE' }).tap();
  await expect(action('SPRINT')).toHaveCount(0);
  await page.getByRole('tab', { name: 'Mobile', exact: true }).tap();
  await expect(binding('ACTION_B')).toHaveText('L1 / △');
  await expect(binding('SPRINT')).toHaveText('R1');
  await expect(page.locator('[data-control-action^="SKILL_"]')).toHaveCount(0);
  await expect(assign('L1')).toHaveAccessibleDescription('Stav / zagrađivanje');
  await expect(assign('R1')).toHaveAccessibleDescription('Trčanje');

  await action('ACTION_B').tap();
  await assign('square').tap();
  await action('SPRINT').tap();
  await page.getByRole('button', { name: 'OTKAŽI' }).tap();
  await expect(binding('SPRINT')).toHaveText('R1');
  await action('SPRINT').tap();
  await assign('circle').tap();
  await expect(binding('ACTION_B')).toHaveText('□');
  await expect(binding('SPRINT')).toHaveText('○');
  await expect(assign('R1')).toHaveAccessibleDescription(/Postavljanje za charge/);

  await page.getByRole('tab', { name: 'Defense · odbrana' }).tap();
  await expect(binding('ACTION_B')).toHaveText('L1 / △');
  await expect(binding('SPRINT')).toHaveText('R1');
  await action('SPRINT').tap();
  await assign('L1').press('Enter');
  await expect(binding('SPRINT')).toHaveText('L1');
  await expect(binding('ACTION_B')).toHaveText('R1 / △');

  // bootGame navigates back to the real game and loads the persisted profile.
  await bootGame(page);
  await expect(button(page, 'Square')).toHaveAccessibleName('Square: post stance');
  await expect(button(page, 'Circle')).toHaveAccessibleName('Circle: sprint input (hold)');
  await expect(l1(page)).toHaveAccessibleName('L1: shoot / contest');
  await expect(r1(page)).toHaveAccessibleName(/^R1: Postavljanje za charge/);
  await expect(button(page, 'Triangle')).toBeDisabled();
  await expect(rs(page)).toBeVisible();
  await button(page, 'Square').tap();
  await expect.poll(async () => (await fighter(page)).mode).toBe('post');

  await page.evaluate(() => {
    window.__PAUSED__ = true;
  });
  const sprint = await center(button(page, 'Circle'), 1);
  const oldSprint = await center(r1(page), 2);
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [oldSprint] });
    await expect.poll(() => readInput(page)).toMatchObject({ sprint: false, chargeStance: true });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    for (const type of ['touchEnd', 'touchCancel'] as const) {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [sprint] });
      await expect.poll(() => readInput(page)).toMatchObject({ sprint: true, chargeStance: false });
      await client.send('Input.dispatchTouchEvent', { type, touchPoints: [] });
      await expect.poll(() => readInput(page)).toMatchObject({ sprint: false });
    }
  } finally {
    await client.detach();
  }

  await page.evaluate(() => {
    window.__PAUSED__ = false;
  });
  await page.getByRole('button', { name: 'Pause', exact: true }).tap();
  await page.getByRole('button', { name: 'TRAINING', exact: true }).tap();
  await page.getByRole('button', { name: /1v1 PRACTICE/ }).tap();
  await page.getByRole('button', { name: 'DEFENSE', exact: true }).tap();
  await page.getByRole('button', { name: /START TRAINING/ }).tap();
  await expect
    .poll(() => snapshot(page))
    .toMatchObject({
      screen: 'playing',
      session: { kind: 'training', drill: 'one-on-one', role: 'defense' },
      inbound: { owner: 1 },
    });
  await expect(l1(page)).toHaveAccessibleName('L1: sprint input (hold)');
  await expect(r1(page)).toHaveAccessibleName('R1: low defensive stance');

  const defenseSprint = await center(l1(page), 1);
  const defenseClient = await page.context().newCDPSession(page);
  try {
    await defenseClient.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [defenseSprint],
    });
    await expect.poll(() => readInput(page)).toMatchObject({ sprint: true, actionB: false });
    await defenseClient.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => readInput(page)).toMatchObject({ sprint: false });
  } finally {
    await defenseClient.detach();
  }
  await r1(page).tap();
  await expect.poll(async () => (await fighter(page)).mode).toBe('post');
});

test('default R1 and a saved Sprint remap change live movement only while held', async ({
  page,
}) => {
  await bootGame(page);
  const assigned = ['R1', 'Circle'] as const;
  for (const slot of assigned) {
    if (slot === 'Circle') {
      await page.getByRole('button', { name: 'Pause', exact: true }).tap();
      await page.getByRole('button', { name: 'CONTROLS / KONTROLE' }).tap();
      await page.getByRole('tab', { name: 'Mobile', exact: true }).tap();
      await page.locator('[data-control-action="SPRINT"]').tap();
      await page.getByRole('button', { name: 'Dodeli circle', exact: true }).tap();
      await bootGame(page);
    }
    const sprintButton = page.getByRole('button', { name: `${slot}: sprint input (hold)` });
    const left = await center(ls(page), 1);
    const leftMove = { ...left, x: left.x + 65 };
    const sprint = await center(sprintButton, 2);
    const bodyY = config.physics.halfHeight + config.physics.radius;
    await page.evaluate((y) => {
      const seam = window.__TEST__!;
      seam.teleport('player', [3, y, 4]);
      seam.teleport('opponent', [12, y, -6]);
      seam.setHandling!(0, 'dribble', 1);
    }, bodyY);
    const client = await page.context().newCDPSession(page);
    const send = (
      type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
      ...touchPoints: (typeof left)[]
    ) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
    try {
      await send('touchStart', sprint);
      expect(await measureMovement(page, 0.05, 0.15)).toMatchObject({ speed: 0, sprinting: false });
      await send('touchStart', sprint, left);
      await send('touchMove', sprint, leftMove);
      await expect.poll(() => readInput(page)).toMatchObject({ moveX: 1, sprint: true });
      const run = await measureMovement(page, 0.45, 0.15);
      expect(run).toMatchObject({ sprinting: true, posture: 'upright', importedWalkWeight: 0 });
      await send('touchEnd', sprint);
      await expect.poll(() => readInput(page)).toMatchObject({ moveX: 1, sprint: false });
      const walk = await measureMovement(page, 0.35, 0.15);
      expect(walk.sprinting).toBe(false);
      expect(run.target / walk.target).toBeCloseTo(2.5, 6);
      expect(run.speed / walk.speed).toBeCloseTo(2.5, 1);
      await send('touchCancel');
      expect((await measureMovement(page, 0.35, 0.15)).speed).toBeLessThan(0.01);
    } finally {
      await client.detach();
    }
  }
});

test('LS, RS and the shoulders track distinct touches, release, cancel and reset', async ({
  page,
}) => {
  await bootGame(page);
  // Keep the real touch overlay mounted while isolating input ownership from physics.
  await page.evaluate(() => {
    window.__PAUSED__ = true;
  });
  const left = await center(ls(page), 1);
  const right = await center(rs(page), 2);
  const bumper = await center(r1(page), 3);
  const stance = await center(l1(page), 4);
  const triangle = await center(button(page, 'Triangle'), 5);
  const leftMove = { ...left, x: left.x + 26 };
  const rightMove = { ...right, y: right.y - 65 };
  const client = await page.context().newCDPSession(page);
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    ...touchPoints: (typeof left)[]
  ) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await send('touchStart', left, right, bumper, stance, triangle);
    await send('touchMove', leftMove, rightMove, bumper, stance, triangle);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: true,
        actionB: true,
        skillTouchActive: true,
        skill: { x: 0 },
      });
    const input = await readInput(page);
    expect(input.moveX).toBeGreaterThan(0.5);
    expect(input.skill.z).toBeGreaterThan(0.75);

    await send('touchEnd', bumper);
    await send('touchEnd', stance);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: false,
        actionB: true,
        moveX: input.moveX,
        skill: input.skill,
      });
    await send('touchEnd', triangle);
    await send('touchEnd', rightMove);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        actionB: false,
        moveX: input.moveX,
        skill: { x: 0, z: 0 },
        skillTouchActive: false,
      });
    await send('touchCancel');
    await expect.poll(() => readInput(page)).toMatchObject({ moveX: 0 });

    await send('touchStart', left, right, bumper);
    await send('touchMove', leftMove, rightMove, bumper);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({ sprint: true, skillTouchActive: true });
    await page.evaluate(() => window.__TEST__!.reset(42, 'live'));
    await send(
      'touchMove',
      { ...leftMove, x: leftMove.x - 8 },
      { ...rightMove, x: rightMove.x + 8 },
      bumper,
    );
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: false,
        moveX: 0,
        skill: { x: 0, z: 0 },
        skillTouchActive: false,
      });
    await send('touchCancel');
    await send('touchStart', right, bumper, stance);
    await send('touchMove', rightMove, bumper, stance);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({ sprint: true, actionB: true, skillTouchActive: true });
    await send('touchCancel');
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: false,
        actionB: false,
        skill: { x: 0, z: 0 },
        skillTouchActive: false,
      });
  } finally {
    await client.detach();
  }
});

test('L1 toggles both stances and RS reaches the existing offense and defense gameplay', async ({
  page,
}) => {
  await bootGame(page);
  // The reset helper waits on a timer. Wait for the physics loop to consume the reset too.
  await page.waitForFunction(() => {
    const state = window.__TEST__!.getState();
    return (state.time as number) > 0 && state.screen === 'playing' && state.owner === 0;
  });
  expect(await fighter(page)).toMatchObject({ mode: 'idle', handling: 'hold' });
  await expect(l1(page)).toHaveAccessibleName('L1: post stance');
  await l1(page).tap();
  await expect.poll(async () => (await fighter(page)).mode).toBe('post');
  await expect
    .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)?.posture))
    .toBe('post');

  const right = await center(rs(page), 1);
  const stance = await center(l1(page), 2);
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stance] });
    await expect.poll(async () => (await fighter(page)).mode).toBe('idle');
    await expect.poll(async () => (await readInput(page)).actionB).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)?.posture))
      .toBe('upright');
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(async () => (await readInput(page)).actionB).toBe(false);

    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right] });
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ ...right, x: right.x + 40 }],
    });
    await expect
      .poll(() => snapshot(page))
      .toMatchObject({
        owner: 0,
        dribbles: 1,
        player: { mode: 'idle', handling: 'dribble' },
      });
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });

    await page.evaluate(() => {
      const seam = window.__TEST__!;
      seam.teleport('player', [5, 0.95, 0]);
      seam.teleport('opponent', [8, 0.95, 0]);
      seam.teleport('ball', [8.88, 0.28, 0]);
    });
    await expect.poll(async () => (await snapshot(page)).owner).toBe(1);
    await expect(l1(page)).toHaveAccessibleName('L1: low defensive stance');
    await l1(page).tap();
    await expect.poll(async () => (await fighter(page)).mode).toBe('post');
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)))
      .toMatchObject({ posture: 'post', upper: 'guard' });
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [right] });
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getRightStickDebug!(0)))
      .toMatchObject({ context: 'defense', device: 'Touch RS', phase: 'armed' });
    const direction = await page.evaluate(
      () => window.__TEST__!.getRightStickDebug!(0)!.screenForward,
    );
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ ...right, x: right.x + direction.x * 40, y: right.y - direction.z * 40 }],
    });
    await expect.poll(async () => (await fighter(page)).defenseHands).toBe('up');
    await client.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    await expect.poll(async () => (await fighter(page)).defenseHands).toBe('none');
    await l1(page).tap();
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'idle', defenseReleased: true });
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)))
      .toMatchObject({ posture: 'upright', upper: 'relaxed' });
  } finally {
    await client.detach();
  }
});
