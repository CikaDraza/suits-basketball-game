import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { bootGame } from './helpers';
import { config } from '../../src/game/data/gameConfig';
import type { CharacterPoseSnapshot } from '../../src/game/harness/characterPose';
import type { LocomotionSnapshot } from '../../src/game/entities/locomotionDebug';

test.use({ viewport: { width: 960, height: 540 } });

/** How far apart his hands are across the court, whatever way he faces. */
const handSpan = ({ joints: { LeftHand: l, RightHand: r } }: CharacterPoseSnapshot) =>
  Math.hypot(l.x - r.x, l.z - r.z);

test('production Free Movement: keyboard walk → Q defense sequence → pause/resume → hands up → spread hold → walk', async ({
  page,
}, info) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('response', (response) => {
    if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`);
  });
  await page.goto('./');
  await page.waitForFunction(
    () => window.__TEST__?.ready && window.__TEST__.getEntities().length === 5,
  );
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'TRAINING', exact: true }).click();
  await page.getByRole('button', { name: /FREE MOVEMENT/ }).click();
  await page.getByRole('button', { name: /START TRAINING/ }).click();
  const locomotion = () => page.evaluate(() => window.__TEST__!.getLocomotion!(0)!);
  await expect.poll(async () => (await locomotion())?.importedDefense?.phase).toBe('inactive');
  await page.screenshot({ path: info.outputPath('00-before-input.png') });
  await page.keyboard.down('d');
  try {
    await expect.poll(async () => (await locomotion()).importedWalk?.weight).toBeGreaterThan(0.95);
  } finally {
    await page.keyboard.up('d');
  }
  await expect.poll(async () => (await locomotion()).moving).toBe(false);
  await page.keyboard.press('q');
  await expect.poll(async () => (await locomotion()).importedDefense?.weight).toBe(1);
  await page.screenshot({ path: info.outputPath('01-defense-entry.png') });
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  const paused = (await locomotion()).importedDefense!.time;
  await page.waitForTimeout(250);
  expect((await locomotion()).importedDefense!.time).toBe(paused);
  await page.getByRole('button', { name: /BACK TO BUSINESS/ }).click();
  await expect.poll(async () => (await locomotion()).importedDefense?.time).toBeGreaterThan(paused);
  const samples = await page.evaluate(async () => {
    const result: { pose: CharacterPoseSnapshot; locomotion: LocomotionSnapshot }[] = [];
    for (let n = 0; n < 12; n++) {
      await new Promise<void>((resolve) => setTimeout(resolve, 100));
      result.push({
        pose: window.__TEST__!.getCharacterPose!(0)!,
        locomotion: window.__TEST__!.getLocomotion!(0)!,
      });
    }
    return result;
  });
  await page.screenshot({ path: info.outputPath('02-stationary-defense.png') });
  // The clip ends with both hands up: the first frame on the way back still shows them there.
  const raised = await page.evaluate(async () => {
    const seam = window.__TEST__!;
    for (let n = 0; n < 600 && seam.getLocomotion!(0)!.importedDefense!.phase !== 'return'; n++)
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    return seam.getCharacterPose!(0)!;
  });
  expect((await locomotion()).importedDefense!.phase).toBe('return');
  expect(raised.joints.LeftHand.y).toBeGreaterThan(raised.joints.Head.y);
  expect(raised.joints.RightHand.y).toBeGreaterThan(raised.joints.Head.y);
  await page.screenshot({ path: info.outputPath('03-hands-up.png') });
  // Then he lowers them the way he raised them and holds the arms spread out to the sides.
  await expect
    .poll(async () => (await locomotion()).importedDefense?.phase, { timeout: 30_000 })
    .toBe('hold');
  const held = await page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!);
  const hold = (await locomotion()).importedDefense!;
  expect(hold.armOwner).toBe('imported-defense');
  expect(hold.time).toBeCloseTo(config.animation.importedDefense.arms.spreadTime, 5);
  expect(held.joints.LeftHand.y).toBeLessThan(raised.joints.LeftHand.y - 0.25);
  expect(held.joints.RightHand.y).toBeLessThan(raised.joints.RightHand.y - 0.25);
  expect(handSpan(held)).toBeGreaterThan(handSpan(raised) + 0.5);
  expect(held.defensiveArms.every((arm) => arm.weight === 0)).toBe(true);
  await page.screenshot({ path: info.outputPath('04-spread-hold.png') });
  for (const { pose } of samples) {
    expect(Math.min(pose.leftSoleY, pose.rightSoleY)).toBeGreaterThan(-0.01);
    expect(Math.min(pose.leftSoleY, pose.rightSoleY)).toBeLessThan(0.025);
    expect(pose.bodyY).toBeCloseTo(held.bodyY, 2);
    expect(pose.capsuleHalfHeight).toBe(held.capsuleHalfHeight);
    expect(pose.capsuleRadius).toBe(held.capsuleRadius);
  }
  await page.keyboard.down('d');
  try {
    await page.keyboard.press('q');
    await expect.poll(async () => (await locomotion()).importedDefense?.phase).toBe('inactive');
    await expect.poll(async () => (await locomotion()).importedWalk?.weight).toBeGreaterThan(0.95);
    await page.screenshot({ path: info.outputPath('05-return-to-walk.png') });
  } finally {
    await page.keyboard.up('d');
  }
  expect((await page.evaluate(() => window.__TEST__!.getState())).renderedCharacters).toEqual([0]);
  await writeFile(
    info.outputPath('sequence.json'),
    JSON.stringify({ samples, raised, held, errors }, null, 2),
  );
  expect(errors).toEqual([]);
});

test('defense yields to explicit hands, possession/post-up and reset; both players use the filmed stance', async ({
  page,
}, info) => {
  await bootGame(page);
  const snapshot = () => page.evaluate(() => window.__TEST__!.getState());
  const giveOpponentBall = async (legend: 'shaq' | 'chuck') => {
    await page.evaluate(async (legend) => {
      const seam = window.__TEST__!;
      seam.setLegend!(0, legend);
      await seam.reset(42, 'inbound-cpu');
      seam.teleport('opponent', [5, 0.95, 1.5]);
      seam.teleport('player', [2, 0.95, -2]);
    }, legend);
    await expect
      .poll(async () => (await snapshot()).inbound, { timeout: 18_000 })
      .toMatchObject({ stage: 'pass', owner: 1 });
    await page.evaluate(() => window.__TEST__!.requestInboundPass!(1));
    await expect.poll(snapshot).toMatchObject({ ball: { owner: 1, state: 'held' } });
  };
  await giveOpponentBall('shaq');
  await page.keyboard.press('q');
  const defense = () => page.evaluate(() => window.__TEST__!.getLocomotion!(0)?.importedDefense);
  await expect.poll(async () => (await defense())?.weight).toBe(1);
  await page.evaluate(() => window.__TEST__!.setDefensivePose!(0, 'left'));
  await expect
    .poll(() => page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!.defensiveArms[0].weight))
    .toBeGreaterThan(0.95);
  expect((await defense())?.phase).not.toBe('inactive');
  await page.evaluate(() => window.__TEST__!.setDefensivePose!(0, null));
  // The explicit hands took the arms from the clip; at rest both hold its filmed spread frame.
  await expect
    .poll(async () => (await defense())?.arms.map((arm) => [arm.pose, arm.weight]))
    .toEqual([
      ['spread', 1],
      ['spread', 1],
    ]);
  expect((await defense())?.armOwner).toBe('defensive-arm-ik');
  await expect
    .poll(() =>
      page.evaluate(() =>
        Math.max(...window.__TEST__!.getCharacterPose!(0)!.defensiveArms.map((arm) => arm.weight)),
      ),
    )
    .toBeLessThan(0.001);
  const ready = await page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!);
  const shoulders = Math.hypot(
    ready.joints.LeftArm.x - ready.joints.RightArm.x,
    ready.joints.LeftArm.z - ready.joints.RightArm.z,
  );
  expect(handSpan(ready)).toBeGreaterThan(shoulders * 2.5);
  expect(ready.joints.LeftHand.y).toBeLessThan(ready.joints.Head.y);
  expect(ready.joints.RightHand.y).toBeLessThan(ready.joints.Head.y);
  await page.screenshot({ path: info.outputPath('neutral-keeps-spread.png') });
  await page.evaluate(() => {
    const p = window.__TEST__!.getState().player as { x: number; z: number };
    window.__TEST__!.teleport('ball', [p.x + 0.65, 1.3, p.z]);
    // Loose-ball pickup requires a movement/action intent; an idle player does
    // not automatically collect a ball merely teleported into reach.
    window.__TEST__!.setInput({ moveX: 0.2, moveZ: 0 });
  });
  try {
    await expect.poll(() => page.evaluate(() => window.__TEST__!.getState().owner)).toBe(0);
  } finally {
    await page.evaluate(() => {
      window.__TEST__!.setInput({ moveX: 0, moveZ: 0 });
      window.__TEST__!.setHandling!(0, 'hold', 1);
    });
  }
  await expect.poll(async () => (await defense())?.phase).toBe('inactive');
  await expect
    .poll(() => page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!.hands[0].error))
    .toBeLessThan(0.025);
  await page.screenshot({ path: info.outputPath('possession-ik.png') });
  await page.evaluate(() => window.__TEST__!.reset(42, 'live'));
  await expect.poll(async () => (await defense())?.weight).toBe(0);
  await giveOpponentBall('chuck');
  await page.keyboard.press('q');
  await expect
    .poll(() => page.evaluate(() => (window.__TEST__!.getState().player as { mode: string }).mode))
    .toBe('post');
  await expect.poll(async () => (await defense())?.weight).toBe(1);
  expect((await defense())?.applied).toBeGreaterThan(30);
  await page.evaluate(() => window.__TEST__!.setDefensivePose!(0, 'left'));
  await expect.poll(async () => (await defense())?.armsOwned).toBe(true);
  await page.evaluate(() => window.__TEST__!.setDefensivePose!(0, null));
  await expect
    .poll(async () => (await defense())?.arms.map((a) => [a.pose, a.weight]))
    .toEqual([
      ['spread', 1],
      ['spread', 1],
    ]);
  const chuck = await page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!);
  expect(handSpan(chuck)).toBeGreaterThan(1.3);
});
