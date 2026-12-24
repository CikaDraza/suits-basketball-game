import { writeFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { bootGame } from './helpers';
import type { CharacterPoseSnapshot } from '../../src/game/harness/characterPose';
import type { LocomotionSnapshot } from '../../src/game/entities/locomotionDebug';

test.use({ viewport: { width: 960, height: 540 } });

test('production Free Movement: keyboard walk → Q defense sequence → pause/resume → overhead hold → walk', async ({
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
  await expect
    .poll(async () => (await locomotion()).importedDefense?.phase, { timeout: 15000 })
    .toBe('hold');
  const held = await page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!);
  expect((await locomotion()).importedDefense!.armOwner).toBe('imported-defense');
  expect(held.joints.LeftHand.y).toBeGreaterThan(held.joints.Head.y);
  expect(held.joints.RightHand.y).toBeGreaterThan(held.joints.Head.y);
  expect(held.defensiveArms.every((arm) => arm.weight === 0)).toBe(true);
  await page.screenshot({ path: info.outputPath('03-held-high.png') });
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
    await page.screenshot({ path: info.outputPath('04-return-to-walk.png') });
  } finally {
    await page.keyboard.up('d');
  }
  expect((await page.evaluate(() => window.__TEST__!.getState())).renderedCharacters).toEqual([0]);
  await writeFile(
    info.outputPath('sequence.json'),
    JSON.stringify({ samples, held, errors }, null, 2),
  );
  expect(errors).toEqual([]);
});

test('defense yields to explicit hands, possession/post-up and reset; Chuck uses the same low ready hands', async ({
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
  await expect
    .poll(() => page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!.defensiveArms[0].weight))
    .toBeGreaterThan(0.95);
  expect((await defense())?.armOwner).toBe('defensive-arm-ik');
  await page.waitForTimeout(600);
  const ready = await page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!);
  expect(ready.joints.LeftHand.y).toBeLessThan(ready.joints.LeftArm.y - 0.1);
  expect(ready.joints.RightHand.y).toBeLessThan(ready.joints.RightArm.y - 0.1);
  await page.screenshot({ path: info.outputPath('neutral-keeps-ready.png') });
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
  expect(await defense()).toBeUndefined();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const arms = window.__TEST__!.getCharacterPose!(0)?.defensiveArms;
        return (
          arms?.length === 2 &&
          arms.every(
            (arm) => arm.mode === 'ready' && arm.weight > 0.95 && arm.wrist.y < arm.elbow.y - 0.15,
          )
        );
      }),
    )
    .toBe(true);
});
