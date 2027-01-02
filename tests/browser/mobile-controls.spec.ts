import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test';
import { config, level } from '../../src/game/data/gameConfig';
import { createDefaultProfile } from '../../src/game/input/controlBindings';
import { createMovementTransform } from '../../src/game/simulation/coordinates';
import type { Fighter } from '../../src/game/simulation/types';
import { bootGame } from './helpers';

test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
test.setTimeout(60_000);
test.beforeEach(async ({ page }) => {
  await page.route(/^https:\/\/fonts\.(googleapis|gstatic)\.com\//, (route) => route.abort());
});

const ls = (page: Page) => page.getByLabel('Movement joystick');
const rs = (page: Page) => page.getByLabel('Right stick (RS)');
const l1 = (page: Page) => page.getByRole('button', { name: /^L1:/ });
const r1 = (page: Page) => page.getByRole('button', { name: /^R1:/ });
const sprintName = (slot: string) => `${slot}: sprint (hold or double tap to lock)`;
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
        sprintLatchedControl: string | null;
        actionA: boolean;
        jump: boolean;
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

/**
 * Shaq's arms once RS has taken them from his stance clip: filmed frames, both spread out to
 * the sides or both overhead. Read from the frames he holds and from his real joints.
 */
const stanceArms = (page: Page) =>
  page.evaluate(() => {
    const seam = window.__TEST__!;
    const frames = seam.getLocomotion!(0)?.importedDefense?.arms ?? [];
    const joints = seam.getCharacterPose!(0)?.joints;
    if (!joints) return null;
    const { LeftHand: l, RightHand: r, LeftArm: ls, RightArm: rs, Head: head } = joints;
    return {
      poses: frames.map((arm) => (arm.weight === 1 ? arm.pose : null)),
      overhead: l.y > head.y && r.y > head.y,
      spread: Math.hypot(l.x - r.x, l.z - r.z) > 2.5 * Math.hypot(ls.x - rs.x, ls.z - rs.z),
    };
  });

async function center(locator: Locator, id: number) {
  const { x, y, width, height } = await box(locator);
  return { x: x + width / 2, y: y + height / 2, id };
}

async function giveOpponentBall(page: Page) {
  await page.evaluate(async () => {
    const seam = window.__TEST__!;
    await seam.reset(42, 'inbound-cpu');
    seam.teleport('opponent', [5, 0.95, 1.5]);
    seam.teleport('player', [2, 0.95, -2]);
  });
  await expect
    .poll(async () => (await snapshot(page)).inbound, { timeout: 18_000 })
    .toMatchObject({ stage: 'pass', owner: 1 });
  await page.evaluate(() => window.__TEST__!.requestInboundPass!(1));
  await expect.poll(() => snapshot(page)).toMatchObject({ ball: { owner: 1, state: 'held' } });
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
  // The pass is called on the touch ✕ itself, which pulses red; there is no separate button.
  const inbound = page.getByRole('button', { name: 'Cross: pass inbound' });
  await expect(inbound).toBeVisible({ timeout: 25_000 });
  await expect(inbound).toHaveClass(/touch-inbound-pulse/);
  await expect(page.locator('.inbound-prompt')).toHaveCount(0);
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

test('landscape brand fits over L1 and mobile pause portraits retain their card and name geometry', async ({
  page,
}, info) => {
  // Resizing is part of this layout test. Chromium cannot resize a fullscreen window.
  await page.addInitScript(() =>
    Object.defineProperty(document, 'fullscreenEnabled', { value: false }),
  );
  await bootGame(page);
  await page.evaluate(() => {
    window.__PAUSED__ = true;
  });
  const client = await page.context().newCDPSession(page);
  const heading = page.locator('.court-heading');
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  const panel = page.locator('.pause-panel');
  try {
    for (const [width, height, safeLeft, safeTop] of [
      [866, 390, 45, 14],
      [640, 288, 0, 0],
      [568, 256, 0, 0],
    ]) {
      await page.setViewportSize({ width, height });
      await client.send('Emulation.setSafeAreaInsetsOverride', {
        insets: {
          left: safeLeft,
          top: safeTop,
          right: 0,
          bottom: 0,
          leftMax: safeLeft,
          topMax: safeTop,
          rightMax: 0,
          bottomMax: 0,
        },
      });
      const [brand, scoreboard, l1Box] = await Promise.all([
        box(heading),
        box(page.locator('.hud-header')),
        box(l1(page)),
      ]);
      expect(brand.x).toBeGreaterThanOrEqual(safeLeft);
      expect(Math.abs(brand.x - Math.max(l1Box.x, safeLeft))).toBeLessThan(1);
      expect(brand.y).toBeGreaterThanOrEqual(scoreboard.y + scoreboard.height);
      // The brand hangs 10 px under the scoreboard (3 px when browser bars squeeze the screen).
      expect(brand.y - scoreboard.y - scoreboard.height).toBeCloseTo(height > 300 ? 10 : 3, 0);
      expect(brand.y + brand.height).toBeLessThanOrEqual(l1Box.y);
      await expect(heading.locator('span').first()).toHaveText('THE LAST DANCE');
      await expect(heading.getByRole('heading')).toHaveText('SUITS.');
      await expect(heading.locator('p')).toHaveText('ALL BUSINESS. NO FOULS.');
      const quote = heading.locator('.trash-talk');
      const quoteBox = await box(quote);
      expect(quoteBox.x).toBeCloseTo(brand.x, 0);
      expect(quoteBox.y + quoteBox.height).toBeLessThanOrEqual(l1Box.y);
      // Trash talk grows down from the name: the name keeps its place with or without a line.
      const title = heading.getByRole('heading');
      const titleTop = (await box(title)).y;
      await quote.evaluate((el) => {
        el.style.display = 'none';
      });
      expect((await box(title)).y).toBeCloseTo(titleTop, 0);
      await quote.evaluate((el) => el.style.removeProperty('display'));
      await page.screenshot({ path: info.outputPath(`brand-${width}x${height}.png`) });
    }
    for (const [width, height] of [
      [866, 390],
      [480, 320],
    ]) {
      await page.setViewportSize({ width, height });
      await pause.tap();
      await expect(panel.locator('.brand-footer')).toBeInViewport({ ratio: 1 });
      expect(await panel.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(
        1,
      );
      const portraits = panel.locator('.roster-card');
      await expect(portraits).toHaveCount(4);
      for (const card of await portraits.all()) {
        const image = card.locator('img');
        const name = card.locator('strong');
        const [cardBox, imageBox, nameBox] = await Promise.all([box(card), box(image), box(name)]);
        expect(imageBox.y).toBeGreaterThan(cardBox.y);
        expect(await name.evaluate((el) => getComputedStyle(el).zIndex)).toBe('1');
        await image.evaluate((el) => {
          el.style.transform = 'none';
        });
        const unshifted = await box(image);
        expect(imageBox).toMatchObject({
          x: unshifted.x,
          width: unshifted.width,
          height: unshifted.height,
        });
        expect(imageBox.y - unshifted.y).toBeCloseTo(8);
        expect(await box(card)).toEqual(cardBox);
        expect(await box(name)).toEqual(nameBox);
        await image.evaluate((el) => el.style.removeProperty('transform'));
      }
      await page.screenshot({ path: info.outputPath(`portraits-${width}x${height}.png`) });
      await panel.getByRole('button', { name: /^BACK TO BUSINESS/ }).tap();
    }
  } finally {
    await client.detach();
  }
});

test.describe('desktop HUD and roster', () => {
  test.use({ viewport: { width: 1280, height: 720 }, isMobile: false, hasTouch: false });
  test('keeps desktop brand coordinates and unshifted pause portraits', async ({ page }) => {
    await bootGame(page);
    const brand = await box(page.locator('.court-heading'));
    expect(brand.x).toBeCloseTo(1280 * 0.04, 0);
    expect(brand.y).toBe(135);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    for (const portrait of await page.locator('.pause-panel .roster-card img').all())
      expect(await portrait.evaluate((el) => getComputedStyle(el).transform)).toBe('none');
  });
});

test('pause and control settings remain readable in short landscape and on desktop', async ({
  page,
}) => {
  // Resizing is part of this layout test. Chromium cannot resize a fullscreen window.
  await page.addInitScript(() =>
    Object.defineProperty(document, 'fullscreenEnabled', { value: false }),
  );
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
  await expect(action('SPRINT')).toHaveCount(1);
  await page.getByRole('tab', { name: 'Mobile', exact: true }).tap();
  await expect(binding('ACTION_B')).toHaveText('L1 / △');
  await expect(binding('SPRINT')).toHaveText('R1');
  await expect(page.locator('[data-control-action^="SKILL_"]')).toHaveCount(0);
  await expect(assign('L1')).toHaveAccessibleDescription('Stav / zagrađivanje');
  await expect(assign('R1')).toHaveAccessibleDescription(/^Trčanje/);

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
  await expect(button(page, 'Circle')).toHaveAccessibleName(sprintName('Circle'));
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
  await expect(l1(page)).toHaveAccessibleName(sprintName('L1'));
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

test('single holds on default R1 and a saved Sprint remap change live movement', async ({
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
    const sprintButton = page.getByRole('button', { name: sprintName(slot) });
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
      const run = await measureMovement(page, 0.75, 0.2);
      expect(run).toMatchObject({ sprinting: true, posture: 'upright', importedWalkWeight: 0 });
      await send('touchEnd', sprint);
      await expect.poll(() => readInput(page)).toMatchObject({ moveX: 1, sprint: false });
      const walk = await measureMovement(page, 0.75, 0.2);
      expect(walk.sprinting).toBe(false);
      expect(run.target / walk.target).toBeCloseTo(config.movement.sprintMultiplier, 6);
      expect(run.speed / walk.speed).toBeCloseTo(config.movement.sprintMultiplier, 1);
      await send('touchCancel');
      expect((await measureMovement(page, 0.75, 0.2)).speed).toBeLessThan(0.01);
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

const tapPhaseSeconds = 0.04;
const doubleTapStart = () => (Date.now() - 200) / 1_000;

async function shortSprintTap(
  client: CDPSession,
  timestamp: number,
  sprint: Awaited<ReturnType<typeof center>>,
  ...held: (typeof sprint)[]
) {
  // CDP timestamps use Unix seconds and keep tap timing independent of renderer delays.
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [...held, sprint],
    timestamp,
  });
  await client.send('Input.dispatchTouchEvent', {
    type: 'touchEnd',
    touchPoints: held.length ? [sprint] : [],
    timestamp: timestamp + tapPhaseSeconds,
  });
}

test('during the inbound the touch ✕ pulses red and a tap on it throws the ball in', async ({
  page,
}) => {
  await bootGame(page);
  await page.evaluate(() => window.__TEST__!.reset(42, 'inbound'));
  const inbound = page.getByRole('button', { name: 'Cross: pass inbound' });
  await expect(inbound).toBeVisible({ timeout: 25_000 });
  await expect(inbound).toHaveClass(/touch-inbound-pulse/);
  await expect(page.locator('.inbound-prompt')).toHaveCount(0);
  // A tap on a phone also goes fullscreen, so this test leaves the window size alone.
  await inbound.tap();
  await expect
    .poll(async () => ((await snapshot(page)).ball as { state: string }).state)
    .not.toBe('inbound');
  await expect(page.getByRole('button', { name: 'Cross: pass inbound' })).toHaveCount(0);
  await expect(button(page, 'Cross')).not.toHaveClass(/touch-inbound-pulse/);
});

test('holding L1, two quick R1 taps push once and never lock the run; without L1 they lock it', async ({
  page,
}) => {
  await bootGame(page);
  // The inbound receiver without the ball: he may seal and push off.
  await page.evaluate(() => window.__TEST__!.reset(42, 'inbound'));
  await expect.poll(async () => (await snapshot(page)).inbound).toMatchObject({ owner: 0 });
  const stance = await center(l1(page), 1);
  const sprint = await center(r1(page), 2);
  const client = await page.context().newCDPSession(page);
  try {
    const before = (await fighter(page)).defensePushAt;
    await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [stance] });
    await expect.poll(async () => (await fighter(page)).mode).toBe('post');
    // A real double tap takes about 0.2 s. Here every CDP round trip costs a few frames, so the
    // clock waits while both taps arrive and the next tick reads them together.
    await page.evaluate(() => {
      window.__PAUSED__ = true;
    });
    const timestamp = doubleTapStart();
    await shortSprintTap(client, timestamp, sprint, stance);
    await shortSprintTap(client, timestamp + 2 * tapPhaseSeconds, sprint, stance);
    await page.evaluate(() => {
      window.__PAUSED__ = false;
    });
    await expect.poll(async () => (await fighter(page)).defensePushAt).toBeGreaterThan(before);
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'false');
    expect((await readInput(page)).sprintLatchedControl).toBeNull();
    await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await expect.poll(() => readInput(page)).toMatchObject({ actionB: false, sprint: false });
    expect((await fighter(page)).mode).toBe('post');

    const later = doubleTapStart();
    await shortSprintTap(client, later, sprint);
    await shortSprintTap(client, later + 2 * tapPhaseSeconds, sprint);
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => readInput(page)).toMatchObject({ sprintLatchedControl: 'r1' });
  } finally {
    await client.detach();
  }
});

test('remapped Sprint latch leaves LS and RS independent and clears on cancel, blur, restart and context remap', async ({
  page,
}) => {
  const profile = createDefaultProfile();
  profile.offense.mobile.r1 = 'CHARGE_STANCE';
  profile.offense.mobile.circle = 'SPRINT';
  await page.addInitScript(
    (value) => localStorage.setItem('suits.controls.v1', value),
    JSON.stringify(profile),
  );
  await bootGame(page);
  await page.evaluate(() => {
    window.__PAUSED__ = true;
  });
  const sprintButton = page.getByRole('button', { name: sprintName('Circle') });
  const left = await center(ls(page), 1);
  const right = await center(rs(page), 2);
  const sprint = await center(sprintButton, 3);
  const leftMove = { ...left, x: left.x + 65 };
  const rightMove = { ...right, y: right.y - 36 };
  const client = await page.context().newCDPSession(page);
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    ...touchPoints: (typeof left)[]
  ) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  const lock = async (...held: (typeof left)[]) => {
    const timestamp = doubleTapStart();
    await shortSprintTap(client, timestamp, sprint, ...held);
    await shortSprintTap(client, timestamp + 2 * tapPhaseSeconds, sprint, ...held);
    await expect(sprintButton).toHaveAttribute('aria-pressed', 'true');
    await expect(sprintButton).toHaveCSS('background-color', 'rgb(165, 39, 49)');
  };
  try {
    await send('touchStart', left, right);
    await send('touchMove', leftMove, rightMove);
    await lock(leftMove, rightMove);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: true,
        sprintLatchedControl: 'circle',
        moveX: 1,
        skillTouchActive: true,
      });
    await send('touchStart', leftMove, rightMove, sprint);
    await expect(sprintButton).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => readInput(page))
      .toMatchObject({ sprint: true, moveX: 1, skillTouchActive: true });
    await send('touchEnd', sprint);
    const timestamp = doubleTapStart();
    await shortSprintTap(client, timestamp, sprint, leftMove, rightMove);
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: false,
        sprintLatchedControl: null,
        moveX: 1,
        skillTouchActive: true,
      });
    await shortSprintTap(client, timestamp + 2 * tapPhaseSeconds, sprint, leftMove, rightMove);
    await expect(sprintButton).toHaveAttribute('aria-pressed', 'true');
    await send('touchCancel');
    await expect
      .poll(() => readInput(page))
      .toMatchObject({
        sprint: false,
        sprintLatchedControl: null,
        moveX: 0,
        skillTouchActive: false,
      });

    await lock();
    await page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await expect(sprintButton).toHaveAttribute('aria-pressed', 'false');
    await lock();
    await page.evaluate(() => window.__TEST__!.reset(42, 'live'));
    await expect(sprintButton).toHaveAttribute('aria-pressed', 'false');
    await lock();
    await page.getByRole('button', { name: 'Pause', exact: true }).tap();
    await page.getByRole('button', { name: /^BACK TO BUSINESS/ }).tap();
    await expect(sprintButton).toHaveAttribute('aria-pressed', 'false');
    await lock();
    await page.evaluate(() => {
      window.__TEST__!.teleport('ball', [8, 0.3, -4]);
      window.__PAUSED__ = false;
    });
    await expect(r1(page)).toHaveAccessibleName(sprintName('R1'));
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'false');
    await expect
      .poll(() => readInput(page))
      .toMatchObject({ sprint: false, sprintLatchedControl: null });
  } finally {
    await client.detach();
  }
});

test('latched default R1 survives RS, a mapped jump and recovery, then clears on the dunk', async ({
  page,
}) => {
  const profile = createDefaultProfile();
  profile.defense.mobile.cross = 'JUMP';
  await page.addInitScript(
    (value) => localStorage.setItem('suits.controls.v1', value),
    JSON.stringify(profile),
  );
  await bootGame(page);
  await giveOpponentBall(page);
  await page.evaluate((y) => {
    const seam = window.__TEST__!;
    seam.teleport('player', [2.8, y, 0]);
    seam.teleport('opponent', [9, y, -3]);
  }, config.physics.halfHeight + config.physics.radius);
  await expect(button(page, 'Cross')).toHaveAccessibleName(/Mali skok/);
  const sprint = await center(r1(page), 1);
  const arm = await center(rs(page), 2);
  const jump = await center(button(page, 'Cross'), 3);
  const shoot = await center(button(page, 'Square'), 4);
  const client = await page.context().newCDPSession(page);
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    ...touchPoints: (typeof sprint)[]
  ) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    const timestamp = doubleTapStart();
    await shortSprintTap(client, timestamp, sprint);
    await shortSprintTap(client, timestamp + 2 * tapPhaseSeconds, sprint);
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');
    await send('touchStart', arm);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getRightStickDebug!(0)))
      .toMatchObject({ context: 'defense', device: 'Touch RS', phase: 'armed' });
    const forward = await page.evaluate(
      () => window.__TEST__!.getRightStickDebug!(0)!.screenForward,
    );
    const raisedArm = { ...arm, x: arm.x + forward.x * 45, y: arm.y - forward.z * 45 };
    await send('touchMove', raisedArm);
    await expect.poll(async () => (await fighter(page)).defenseHands).toBe('up');
    await send('touchStart', raisedArm, jump);
    await page.waitForFunction(() => {
      const p = window.__TEST__!.getState().player as Fighter;
      return p.jump.phase === 'airborne';
    });
    await send('touchEnd', jump);
    await expect.poll(async () => (await fighter(page)).jump.phase).toBe('grounded');
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');

    await send('touchEnd');
    await page.evaluate(() => window.__TEST__!.teleport('ball', [2.05, 0.13, 0]));
    const readyAt = Number((await snapshot(page)).time) + config.ball.pickupDelay;
    await page.waitForFunction((at) => Number(window.__TEST__!.getState().time) >= at, readyAt);
    const lsPoint = await center(ls(page), 5);
    const toward = createMovementTransform(config.camera.inputAngle).worldToStick(-1, 0);
    await send('touchStart', lsPoint);
    await send('touchMove', {
      ...lsPoint,
      x: lsPoint.x + toward.x * 50,
      y: lsPoint.y - toward.z * 50,
    });
    await page.waitForFunction(
      () => (window.__TEST__!.getState().player as Fighter).pickup !== null,
    );
    await send('touchEnd');
    await expect
      .poll(() => snapshot(page))
      .toMatchObject({ owner: 0, player: { handling: 'hold', pickup: null } });
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await fighter(page)).charge).toBe(0);
    await send('touchStart', shoot);
    await expect
      .poll(async () => (await fighter(page)).charge)
      .toBeGreaterThan(config.shots.perfectTime);
    await send('touchEnd', shoot);
    await expect.poll(() => snapshot(page)).toMatchObject({ dunks: 1 });
    await expect
      .poll(() => readInput(page))
      .toMatchObject({ sprint: false, sprintLatchedControl: null });
  } finally {
    await client.detach();
  }
});

test('mobile low-stance entry yields to LS, RS or Square and only L1 exits low stance', async ({
  page,
}) => {
  await bootGame(page);
  // The reset helper waits on a timer. Wait for the physics loop to consume the reset too.
  await page.waitForFunction(() => {
    const state = window.__TEST__!.getState();
    return (state.time as number) > 0 && state.screen === 'playing' && state.owner === 0;
  });
  // Keep the CPU outside steal range while verifying the separate offensive inputs.
  await page.evaluate(() => window.__TEST__!.teleport('opponent', [13, 0.95, -7]));
  expect(await fighter(page)).toMatchObject({ mode: 'idle', handling: 'hold' });
  await expect(l1(page)).toHaveAccessibleName('L1: post stance');
  await l1(page).tap();
  await expect.poll(async () => (await fighter(page)).mode).toBe('post');
  await expect
    .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)?.posture))
    .toBe('post');

  const right = await center(rs(page), 1);
  const stance = await center(l1(page), 2);
  const gait = () => page.evaluate(() => window.__TEST__!.getLocomotion!(0));
  const client = await page.context().newCDPSession(page);
  const send = (
    type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel',
    ...touchPoints: (typeof right)[]
  ) => client.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await send('touchStart', stance);
    await expect.poll(async () => (await fighter(page)).mode).toBe('idle');
    await expect.poll(async () => (await readInput(page)).actionB).toBe(true);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)?.posture))
      .toBe('upright');
    await send('touchEnd');
    await expect.poll(async () => (await readInput(page)).actionB).toBe(false);

    // Finish the post pivot before sending the offensive flick.
    await expect.poll(async () => (await fighter(page)).shotPivot).toBeNull();
    await send('touchStart', right);
    await page.waitForFunction(() => window.__TEST__!.getRightStickDebug!(0)?.phase === 'armed');
    await send('touchMove', { ...right, x: right.x + 45 });
    await send('touchEnd');
    await expect
      .poll(() => snapshot(page))
      .toMatchObject({
        owner: 0,
        dribbles: 1,
        player: { mode: 'idle', handling: 'dribble' },
      });

    // Give the opponent a live catch before exercising the human defense controls.
    await giveOpponentBall(page);

    // An upward touch drag sends positive stick Z to the movement transform.
    const retreat = createMovementTransform(config.camera.inputAngle).stickToWorld(0, 1);
    await page.evaluate(({ x, z }) => {
      const seam = window.__TEST__!;
      seam.teleport('opponent', [8, 0.95, 1.5]);
      seam.teleport('player', [8 + x * 2.2, 0.95, 1.5 + z * 2.2]);
    }, retreat);
    await expect(l1(page)).toHaveAccessibleName('L1: low defensive stance');
    await expect.poll(gait).toMatchObject({
      posture: 'upright',
      upper: 'relaxed',
      importedDefense: { phase: 'inactive' },
    });
    const left = await center(ls(page), 3);
    const sprint = await center(r1(page), 4);
    const away = { ...left, y: left.y - 60 };
    const toward = { ...left, y: left.y + 60 };
    await send('touchStart', left);
    await send('touchMove', away);
    await expect.poll(gait).toMatchObject({
      posture: 'upright',
      moving: true,
      movement: {
        worldVelocity: {
          x: expect.closeTo(retreat.x * config.player.shaq.speed, 2),
          z: expect.closeTo(retreat.z * config.player.shaq.speed, 2),
        },
      },
    });
    await send('touchStart', away, sprint);
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'idle', sprinting: true });
    await send('touchEnd', sprint);
    await send('touchEnd');
    await expect.poll(async () => (await gait())?.moving).toBe(false);

    await l1(page).tap();
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      upper: 'guard',
      importedDefense: { requested: true, armsOwned: false },
    });
    await send('touchStart', left);
    await send('touchMove', toward);
    // LS walks the legs on the gait; the stance keeps its shoulders and arms.
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      moving: true,
      importedDefense: {
        requested: true,
        armsOwned: false,
        armOwner: 'imported-defense',
        feetOwned: true,
        appliedLower: 0,
      },
    });
    const lsEntry = (await gait())!.importedDefense!;
    expect(lsEntry.time).toBeLessThan(lsEntry.duration);
    expect(lsEntry.phase).not.toBe('interrupted');
    await send('touchEnd');
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      moving: false,
      importedDefense: { armsOwned: false, armOwner: 'imported-defense' },
    });
    expect((await gait())!.importedDefense!.time).toBeGreaterThan(lsEntry.time);
    await l1(page).tap();
    await expect.poll(async () => (await gait())?.posture).toBe('upright');

    await l1(page).tap();
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      importedDefense: { requested: true, armsOwned: false },
    });
    await send('touchStart', right);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getRightStickDebug!(0)))
      .toMatchObject({ context: 'defense', device: 'Touch RS', phase: 'armed' });
    const direction = await page.evaluate(
      () => window.__TEST__!.getRightStickDebug!(0)!.screenForward,
    );
    await send('touchMove', {
      ...right,
      x: right.x + direction.x * 45,
      y: right.y - direction.z * 45,
    });
    await expect.poll(async () => (await fighter(page)).defenseHands).toBe('up');
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      importedDefense: { phase: 'interrupted', armOwner: 'defensive-arm-ik' },
    });
    // Both hands go up on the filmed frame from the end of his stance clip.
    await expect
      .poll(() => stanceArms(page))
      .toMatchObject({ poses: ['overhead', 'overhead'], overhead: true });
    const rsEntry = (await gait())!.importedDefense!;
    expect(rsEntry.time).toBeLessThan(rsEntry.duration);
    await send('touchEnd');
    await expect.poll(async () => (await fighter(page)).defenseHands).toBe('none');
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      importedDefense: { phase: 'interrupted', time: rsEntry.time },
    });

    await l1(page).tap();
    await expect.poll(async () => (await gait())?.posture).toBe('upright');
    await l1(page).tap();
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      importedDefense: { requested: true, armsOwned: false },
    });
    await button(page, 'Square').tap();
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      importedDefense: { phase: 'interrupted', armOwner: 'defensive-arm-ik' },
    });
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'post', stanceContest: false });

    // Put the handler within the low stance's body-pressure range.
    await page.evaluate(
      ({ retreat, gap }) => {
        const seam = window.__TEST__!;
        const player = seam.getState().player as Fighter;
        seam.teleport('opponent', [player.x - retreat.x * gap, 0.95, player.z - retreat.z * gap]);
      },
      { retreat, gap: 2 * config.physics.radius + config.physics.contactPadding / 2 },
    );
    const timestamp = doubleTapStart();
    await shortSprintTap(client, timestamp, sprint);
    await shortSprintTap(client, timestamp + 2 * tapPhaseSeconds, sprint);
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');
    expect(await fighter(page)).toMatchObject({ mode: 'post', sprinting: false });
    await send('touchStart', left);
    await send('touchMove', toward);
    await expect
      .poll(() => fighter(page))
      .toMatchObject({ mode: 'post', sprinting: false, moving: expect.closeTo(1, 2) });
    await send('touchMove', away);
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'post', sprinting: false });
    await send('touchStart', away, stance);
    await expect.poll(async () => (await readInput(page)).actionB).toBe(true);
    await page.waitForFunction(
      () => !!(window.__TEST__!.getState().player as Fighter).stanceExitPending,
    );
    await send('touchEnd', stance);
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'idle', sprinting: true });
    await expect
      .poll(gait)
      .toMatchObject({ posture: 'upright', importedDefense: { phase: 'inactive' } });
    await send('touchEnd');
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');
  } finally {
    await client.detach();
  }
});

test('mobile R1 slides in low stance with live RS, waits out an active push, and sprints on a loose ball', async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  await bootGame(page);
  await giveOpponentBall(page);

  const movement = createMovementTransform(config.camera.inputAngle);
  const retreat = movement.stickToWorld(0, 1);
  const slide = movement.stickToWorld(1, 0);
  await page.evaluate(({ x, z }) => {
    const seam = window.__TEST__!;
    seam.teleport('player', [6, 0.95, 0]);
    seam.teleport('opponent', [6 - x * 5, 0.95, -z * 5]);
  }, retreat);
  const gait = () => page.evaluate(() => window.__TEST__!.getLocomotion!(0));
  const left = await center(ls(page), 1);
  const sprint = await center(r1(page), 2);
  const right = await center(rs(page), 3);
  const stepRight = { ...left, x: left.x + 60 };
  const stepLeft = { ...left, x: left.x - 60 };
  const client = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...touchPoints: (typeof left)[]) =>
    client.send('Input.dispatchTouchEvent', { type, touchPoints });
  try {
    await expect.poll(gait).toMatchObject({ posture: 'upright', upper: 'relaxed' });
    await l1(page).tap();
    await expect.poll(gait).toMatchObject({
      posture: 'post',
      moving: false,
      importedDefense: { armOwner: 'imported-defense' },
    });
    await send('touchStart', sprint);
    await expect.poll(async () => (await readInput(page)).sprint).toBe(true);
    const pressedAt = (await gait())!.importedDefense!.time;
    await expect
      .poll(async () => (await gait())!.importedDefense!.time)
      .toBeGreaterThan(pressedAt + 0.4);
    await send('touchEnd');
    const timestamp = doubleTapStart();
    await shortSprintTap(client, timestamp, sprint);
    await shortSprintTap(client, timestamp + 2 * tapPhaseSeconds, sprint);
    await expect(r1(page)).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await readInput(page)).sprint).toBe(true);
    const latchedAt = (await gait())!.importedDefense!.time;
    await expect.poll(async () => (await gait())!.importedDefense!.time).toBeGreaterThan(latchedAt);
    expect((await gait())?.importedDefense).toMatchObject({ armOwner: 'imported-defense' });
    await r1(page).tap();
    await expect.poll(async () => (await readInput(page)).sprint).toBe(false);

    await send('touchStart', left);
    await send('touchMove', stepRight);
    const normal = await measureMovement(page, 0.4, 0.18);
    expect(normal).toMatchObject({ posture: 'post', sprinting: false });
    expect(normal.speed).toBeGreaterThan(1);
    await expect.poll(gait).toMatchObject({
      importedDefense: { armOwner: 'imported-defense', feetOwned: true },
    });

    await send('touchStart', stepRight, sprint);
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'post', sliding: true });
    const boost = await measureMovement(page, 0.4, 0.18);
    expect(boost).toMatchObject({ posture: 'post', sprinting: false });
    expect(boost.target / normal.target).toBeCloseTo(2.5, 1);
    // The solver applies floor friction and the sampled arc is measured by its chord.
    expect(boost.speed / normal.speed).toBeGreaterThan(2.3);
    expect(boost.speed / normal.speed).toBeLessThan(2.75);
    const facing = (await gait())!.movement!;
    expect(facing.requestedYaw).toBeCloseTo(
      Math.atan2(facing.opponentRelative!.x, facing.opponentRelative!.z),
      5,
    );

    await send('touchMove', stepLeft, sprint);
    await expect
      .poll(async () => {
        const velocity = (await gait())!.movement!.worldVelocity;
        return velocity.x * slide.x + velocity.z * slide.z;
      })
      .toBeLessThan(-2);
    // Sliding burns energy at twice the sprint rate, and a tired mover can stumble out of
    // the stance at random. Refill in the stance first so the RS checks below run fresh.
    await send('touchEnd');
    await expect
      .poll(async () => (await fighter(page)).energy, { timeout: 15_000 })
      .toBeGreaterThan(95);
    // The ball handler has moved meanwhile: slide across his current line, into open court.
    const { player: me, opponent: him } = (await snapshot(page)) as {
      player: Fighter;
      opponent: Fighter;
    };
    const line = Math.hypot(him.x - me.x, him.z - me.z) || 1;
    let across = { x: (him.z - me.z) / line, z: -(him.x - me.x) / line };
    const { minX, maxX, minZ, maxZ } = level.bounds;
    if (across.x * ((minX + maxX) / 2 - me.x) + across.z * ((minZ + maxZ) / 2 - me.z) < 0)
      across = { x: -across.x, z: -across.z };
    const acrossStick = movement.worldToStick(across.x, across.z);
    const sideStep = { ...left, x: left.x + acrossStick.x * 60, y: left.y - acrossStick.z * 60 };
    await send('touchStart', left);
    await send('touchMove', sideStep);
    await send('touchStart', sideStep, sprint);
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'post', sliding: true });
    await send('touchStart', sideStep, sprint, right);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getRightStickDebug!(0)))
      .toMatchObject({ context: 'defense', device: 'Touch RS', phase: 'armed' });
    const direction = await page.evaluate(
      () => window.__TEST__!.getRightStickDebug!(0)!.screenForward,
    );
    await send('touchMove', sideStep, sprint, {
      ...right,
      x: right.x + direction.x * 45,
      y: right.y - direction.z * 45,
    });
    await expect
      .poll(() => fighter(page))
      .toMatchObject({ mode: 'post', sliding: true, defenseHands: 'up' });
    await expect
      .poll(() => stanceArms(page))
      .toMatchObject({ poses: ['overhead', 'overhead'], overhead: true });
    // Let go, the arms spread out to the sides as filmed in his stance, while he slides on.
    await send('touchEnd', right);
    await expect
      .poll(() => stanceArms(page))
      .toMatchObject({ poses: ['spread', 'spread'], spread: true, overhead: false });
    expect(await fighter(page)).toMatchObject({
      mode: 'post',
      sliding: true,
      defenseHands: 'none',
    });
    await send('touchEnd');
    await expect
      .poll(() => fighter(page))
      .toMatchObject({ mode: 'post', sliding: false, moving: 0 });
    await expect.poll(gait).toMatchObject({ moving: false });
    await expect
      .poll(() => stanceArms(page))
      .toMatchObject({ poses: ['spread', 'spread'], spread: true, overhead: false });
    await page.screenshot({ path: info.outputPath('spread-stance-arms.png') });

    // The wall keeps the attacker in pushing range even when the defender requests retreat.
    const gap = 2 * config.physics.radius + config.defense.hands.bodyContactSkin / 2;
    const wall = level.bounds.minX;
    const away = movement.worldToStick(-1, 0);
    const retreatTouch = { ...left, x: left.x + away.x * 60, y: left.y - away.z * 60 };
    await page.evaluate(
      ({ wall, gap }) => {
        const seam = window.__TEST__!;
        seam.teleport('player', [wall, 0.95, 0]);
        seam.teleport('opponent', [wall + gap, 0.95, 0]);
        seam.setHandling!(1, 'dribble', 1);
        const pads = [0, 1].map((index) => ({
          id: 'Pressure fixture',
          index,
          connected: true,
          mapping: 'standard',
          axes: [0, 0, 0, 0],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0 })),
        }));
        Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => pads });
      },
      { wall, gap },
    );
    await expect
      .poll(async () => (await gait())?.movement?.opponentRelative?.x)
      .toBeCloseTo(gap, 2);
    const bumps = Number((await snapshot(page)).bumps);
    await page.evaluate(({ x, z }) => {
      const pad = navigator.getGamepads()[1]!;
      (pad.axes as number[]).splice(0, 2, x, -z);
      // Walking rubs shoulders. A bump needs an actual sprint.
      Object.assign(pad.buttons[5], { pressed: true, value: 1 });
    }, away);
    await expect.poll(async () => (await snapshot(page)).bumps).toBeGreaterThan(bumps);
    await send('touchStart', left, sprint);
    await send('touchMove', retreatTouch, sprint);
    await expect
      .poll(() => fighter(page))
      .toMatchObject({
        mode: 'post',
        moving: expect.closeTo(1, 2),
        sprinting: false,
        sliding: false,
      });
    await page.evaluate(() => {
      (navigator.getGamepads()[1]!.axes as number[]).fill(0);
      Object.assign(navigator.getGamepads()[1]!.buttons[5], { pressed: false, value: 0 });
    });
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'post', sprinting: false });
    const stanceButton = await center(l1(page), 4);
    await send('touchStart', retreatTouch, sprint, stanceButton);
    await expect.poll(async () => (await readInput(page)).actionB).toBe(true);
    await page.waitForFunction(
      () => !!(window.__TEST__!.getState().player as Fighter).stanceExitPending,
    );
    await send('touchEnd', stanceButton);
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'idle', sprinting: true });
    await send('touchEnd');

    await l1(page).tap();
    await expect.poll(() => fighter(page)).toMatchObject({ mode: 'post', sprinting: false });
    await page.evaluate(() => window.__TEST__!.teleport('ball', [4, 1, -4]));
    await expect
      .poll(() => snapshot(page))
      .toMatchObject({ ball: { owner: -1, state: 'loose' }, player: { mode: 'idle' } });
    await send('touchStart', left, sprint);
    await send('touchMove', stepRight, sprint);
    await expect
      .poll(() => fighter(page))
      .toMatchObject({ mode: 'idle', sprinting: true, sliding: false });
    await send('touchEnd');
  } finally {
    await client.detach();
  }
});
