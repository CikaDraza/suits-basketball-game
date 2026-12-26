import { writeFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { bootGame, giveOpponentBall } from './helpers';
import { config } from '../../src/game/data/gameConfig';
import type { PushEvidence } from '../../src/game/simulation/defensivePush';

test.use({ viewport: { width: 800, height: 450 } });

declare global {
  interface Window {
    __d1axes: number[];
  }
}
async function pad(page: Page) {
  await page.addInitScript(() => {
    window.__d1axes = [0, 0, 0, 0];
    Object.defineProperty(navigator, 'getGamepads', {
      configurable: true,
      value: () => [
        {
          id: 'DEFENSE-1 pad',
          index: 0,
          connected: true,
          mapping: 'standard',
          timestamp: performance.now(),
          axes: [...window.__d1axes],
          buttons: Array.from({ length: 16 }, () => ({ pressed: false, value: 0, touched: false })),
        },
      ],
    });
  });
}
/** RS toward a command; `away` points it away from the man, which raises both hands. */
async function rs(page: Page, action: 'left' | 'away' | 'forearm' | 'up' | 'none') {
  if (action !== 'none') {
    await page.evaluate(() => {
      window.__d1axes = [0, 0, 0, 0];
    });
    await page.waitForFunction(() => {
      const debug = window.__TEST__!.getRightStickDebug!(0);
      return (
        (window.__TEST__!.getState().time as number) > 0.1 &&
        debug?.context === 'defense' &&
        debug.eligible &&
        debug.phase === 'armed'
      );
    });
  }
  await page.evaluate((action) => {
    if (action === 'none') {
      window.__d1axes = [0, 0, 0, 0];
      return;
    }
    const seam = window.__TEST__!;
    const p = seam.getState().player as { x: number; z: number; angle: number };
    const origin = seam.project!([p.x, 1.3, p.z]);
    const tip = seam.project!([p.x + Math.sin(p.angle), 1.3, p.z + Math.cos(p.angle)]);
    const dx = tip.x - origin.x,
      dy = tip.y - origin.y,
      length = Math.hypot(dx, dy);
    const along = action === 'away' ? -1 : 1;
    window.__d1axes[2] = (action === 'left' ? dy : along * dx) / length;
    window.__d1axes[3] = (action === 'left' ? -dx : along * dy) / length;
  }, action);
  await expect
    .poll(() =>
      page.evaluate(
        () => (window.__TEST__!.getState().player as { defenseHands: string }).defenseHands,
      ),
    )
    .toBe(action === 'away' ? 'up' : action);
}

/**
 * The stance button held while sprint is pressed twice: one two-hand shove. The presses go in
 * as input edges, so they count within one tick however slowly the headless page renders.
 */
async function shove(page: Page) {
  // A session started by a click resets on its next frame, and that reset drops earlier input.
  await page.waitForFunction(() => {
    const state = window.__TEST__!.getState();
    return state.duelRevision === state.revision && (state.time as number) > 0.1;
  });
  await page.evaluate(() => {
    const seam = window.__TEST__!;
    seam.setInput({ actionB: true });
    for (let press = 0; press < 2; press++) {
      seam.setInput({ sprint: true });
      seam.setInput({ sprint: false });
    }
  });
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      ),
  );
  await page.evaluate(() => window.__TEST__!.setInput({ actionB: false }));
}

for (const legend of ['shaq', 'chuck'] as const) {
  test(`${legend}: a repeated push inside cooldown stays rejected while the earlier motion finishes`, async ({
    page,
  }, info) => {
    await pad(page);
    await bootGame(page);
    await page.evaluate((legend) => window.__TEST__!.setLegend!(0, legend), legend);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'TRAINING', exact: true }).click();
    await page.getByRole('button', { name: /FREE MOVEMENT/ }).click();
    await page.getByRole('button', { name: /START TRAINING/ }).click();
    await page.waitForFunction(() => window.__TEST__!.getLocomotion!(0));
    await shove(page);
    await shove(page);
    await page.waitForTimeout(900);
    const debug = await page.evaluate(() => window.__TEST__!.getGameplayDebug!(0));
    await writeFile(info.outputPath('cooldown.json'), JSON.stringify(debug, null, 2));
    const pushes = debug.commands.filter((r) => r.action === 'defense_push');
    expect(pushes.some((r) => r.execution)).toBe(true);
    const rejected = pushes.find((r) => r.decision?.reason === 'push-cooldown');
    expect(rejected).toBeDefined();
    expect(rejected!.execution).toBeNull();
    expect(rejected!.observation).toBeNull();
    expect((await page.evaluate(() => window.__TEST__!.getState())).defensePushes).toBe(0);
  });

  test(`${legend}: a push can animate inside capsule range without contact, then applies once at measured forearm reach`, async ({
    page,
  }, info) => {
    test.setTimeout(60_000);
    await pad(page);
    await bootGame(page);
    await giveOpponentBall(page, legend);
    await page.evaluate(() => {
      window.__TEST__!.teleport('player', [6, 0.95, 0]);
      window.__TEST__!.teleport('opponent', [6, 0.95, 1.25]);
      window.__TEST__!.setFacing!(0, 0);
      window.__TEST__!.diagnostics!.start();
    });
    await page.waitForFunction(() => window.__TEST__!.getLocomotion!(0));
    const push = () =>
      page.evaluate(() => {
        const physics = window.__TEST__!.getGameplayDebug!(0).physics as {
          players: { push: PushEvidence | null }[];
        } | null;
        return physics?.players[0].push;
      });
    await shove(page);
    await page.waitForTimeout(1000);
    await expect.poll(async () => (await push())?.animationPerformed).toBe(true);
    const missed = await push();
    expect(missed!.withinRange).toBe(true);
    expect(missed!.contactEstablished).toBe(false);
    expect(missed!.impulseApplied).toBe(false);
    expect((await page.evaluate(() => window.__TEST__!.getState())).defensePushes).toBe(0);
    await rs(page, 'none');
    await page.evaluate(() => {
      window.__TEST__!.teleport('opponent', [6, 0.95, 0.85]);
      window.__TEST__!.setFacing!(0, 0);
    });
    await page.waitForTimeout(700);
    const firstStepCount = await page.evaluate(() => window.__TEST__!.getLocomotion!(1)!.steps);
    await shove(page);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(1)!.steps))
      .toBeGreaterThan(firstStepCount);
    await writeFile(
      info.outputPath('contact-attempt.json'),
      JSON.stringify(
        await page.evaluate(() => ({
          pose: window.__TEST__!.getCharacterPose!(0),
          gait: window.__TEST__!.getLocomotion!(0),
          recording: window.__TEST__!.diagnostics!.export(),
        })),
        null,
        2,
      ),
    );
    await expect.poll(() => page.evaluate(() => window.__TEST__!.getState().defensePushes)).toBe(1);
    await page.waitForTimeout(900);
    const hit = await push();
    expect(hit!.contactEstablished).toBe(true);
    expect(hit!.impulseApplied).toBe(true);
    expect(hit!.displacement).toBeGreaterThan(0.1);
    expect((await page.evaluate(() => window.__TEST__!.getState())).defensePushes).toBe(1);
    await writeFile(
      info.outputPath('push-evidence.json'),
      JSON.stringify(
        {
          missed,
          hit,
          recording: await page.evaluate(() => window.__TEST__!.diagnostics!.export()),
        },
        null,
        2,
      ),
    );
    await page.screenshot({ path: info.outputPath('after-controlled-shove.png') });
  });
  test(`${legend}: a held forward stick nudges a near opponent with one forearm, and from afar raises both hands`, async ({
    page,
  }, info) => {
    test.setTimeout(60_000);
    await pad(page);
    await bootGame(page);
    await giveOpponentBall(page, legend);
    const place = (z: number) =>
      page.evaluate((z) => {
        window.__TEST__!.teleport('player', [6, 0.95, 0]);
        window.__TEST__!.teleport('opponent', [6, 0.95, z]);
        window.__TEST__!.setFacing!(0, 0);
      }, z);
    /** Every rendered frame of the next seconds of play. */
    const watch = (seconds: number) =>
      page.evaluate(async (seconds) => {
        const seam = window.__TEST__!,
          out = [];
        const until = (seam.getState().time as number) + seconds;
        while ((seam.getState().time as number) < until) {
          const state = seam.getState(),
            gait = seam.getLocomotion!(0)!;
          out.push({
            hands: (state.player as { defenseHands: string }).defenseHands,
            opponent: (state.opponent as { z: number }).z,
            nudges: state.forearmPushes as number,
            clip: gait.importedPush ? { ...gait.importedPush } : null,
            slide: Math.max(0, ...gait.feet.filter((f) => f.planted).map((f) => f.slidingSpeed)),
          });
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        return out;
      }, seconds);

    await place(1.6);
    await rs(page, 'up');
    const afar = await watch(1);
    expect(afar.every((f) => f.hands === 'up' && f.nudges === 0 && !f.clip?.weight)).toBe(true);
    expect(Math.abs(afar.at(-1)!.opponent - afar[0].opponent)).toBeLessThan(0.02);
    await rs(page, 'none');

    await place(0.95);
    await page.evaluate(() => window.__TEST__!.diagnostics!.start());
    await rs(page, 'forearm');
    const near = await watch(1.2);
    await page.screenshot({ path: info.outputPath('forearm-push.png') });
    await writeFile(info.outputPath('forearm-push.json'), JSON.stringify({ afar, near }, null, 2));
    expect(near.every((f) => f.hands === 'forearm')).toBe(true);
    expect(near.at(-1)!.nudges).toBe(1);
    // Weaker than the two-hand shove, which moves the same opponent about 0.4 m.
    const moved = near.at(-1)!.opponent - near[0].opponent;
    expect(moved).toBeGreaterThan(0.08);
    expect(moved).toBeLessThan(0.3);
    expect(Math.max(...near.map((f) => f.slide))).toBeLessThan(0.2);

    await rs(page, 'none');
    await expect
      .poll(() =>
        page.evaluate(() => window.__TEST__!.getLocomotion!(0)!.importedPush?.weight ?? 0),
      )
      .toBe(0);
    // Shaq plays the recording; Chuck has none yet and keeps the solved arms.
    const actions = await page.evaluate(() => window.__TEST__!.diagnostics!.export().actions);
    expect(actions.find((row) => row.action === 'defense_forearm')).toMatchObject({
      result: 'accepted',
      animation: {
        defense: 'forearm',
        arms: [
          legend === 'shaq' ? 'imported-push:SHAQ_PUSH_FOREARM_RIGHT_V01' : 'defensive-arm-ik',
        ],
      },
    });
    expect((await page.evaluate(() => window.__TEST__!.getState())).defensePushes).toBe(0);
  });
  test(`${legend}: Free Movement shows all Push phases without inventing contact`, async ({
    page,
  }, info) => {
    test.setTimeout(75_000);
    await pad(page);
    await bootGame(page);
    await page.evaluate(async (legend) => {
      window.__TEST__!.setLegend!(0, legend);
      await window.__TEST__!.reset(42, 'live');
    }, legend);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'TRAINING', exact: true }).click();
    await page.getByRole('button', { name: /FREE MOVEMENT/ }).click();
    await page.getByRole('button', { name: /START TRAINING/ }).click();
    await page.waitForFunction(() => window.__TEST__!.getLocomotion!(0));
    await page.evaluate(() => window.__TEST__!.diagnostics!.start());
    await shove(page);
    const phases = await page.evaluate(async () => {
      const seam = window.__TEST__!,
        result = [];
      const until = (seam.getState().time as number) + 1.2;
      while ((seam.getState().time as number) < until) {
        result.push({ time: seam.getState().time, gait: seam.getLocomotion!(0)! });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return result;
    });
    expect(phases.some((s) => s.gait.contact?.phase === 'preparation')).toBe(true);
    expect(phases.some((s) => s.gait.contact?.phase === 'extension')).toBe(true);
    expect(phases.some((s) => s.gait.contact?.phase === 'recovery')).toBe(true);
    expect((await page.evaluate(() => window.__TEST__!.getState())).defensePushes).toBe(0);
    await writeFile(
      info.outputPath('contact-evidence.json'),
      JSON.stringify(
        {
          phases,
          recording: await page.evaluate(() => window.__TEST__!.diagnostics!.export()),
        },
        null,
        2,
      ),
    );
  });
  test(`${legend}: stance faces front, sides, rear and diagonal opponents through camera changes and lateral movement`, async ({
    page,
  }, info) => {
    test.setTimeout(90_000);
    await bootGame(page);
    await giveOpponentBall(page, legend);
    await page.evaluate(() => {
      window.__TEST__!.teleport('player', [6, 0.95, 0]);
      window.__TEST__!.teleport('opponent', [6, 0.95, 2]);
    });
    await page.waitForFunction(() => window.__TEST__!.getLocomotion!(0) != null);
    await page.keyboard.press('q');
    const samples = [];
    for (const [dx, dz] of [
      [0, 2],
      [2, 0],
      [-2, 0],
      [0, -2],
      [1.4, 1.4],
    ]) {
      await page.evaluate(
        ([dx, dz]) => {
          window.__TEST__!.teleport('opponent', [6 + dx, 0.95, dz]);
        },
        [dx, dz],
      );
      await expect
        .poll(() =>
          page.evaluate(() => {
            const g = window.__TEST__!.getLocomotion!(0)?.movement;
            if (!g) return Infinity;
            return Math.abs(
              Math.atan2(
                Math.sin(g.requestedYaw - g.actualYaw),
                Math.cos(g.requestedYaw - g.actualYaw),
              ),
            );
          }),
        )
        .toBeLessThan(0.04);
      await page.waitForTimeout(500);
      const snapshot = await page.evaluate(() => ({
        gait: window.__TEST__!.getLocomotion!(0)!,
        pose: window.__TEST__!.getCharacterPose!(0)!,
      }));
      expect(snapshot.pose.bodyY).toBeLessThan(0.95);
      expect(Math.min(snapshot.pose.leftSoleY, snapshot.pose.rightSoleY)).toBeGreaterThan(-0.012);
      expect(Math.min(snapshot.pose.leftSoleY, snapshot.pose.rightSoleY)).toBeLessThan(0.03);
      samples.push(snapshot);
    }
    for (const view of ['front', 'side', 'rear'] as const) {
      await page.evaluate((view) => window.__TEST__!.inspectCharacter!(view), view);
      await page.waitForTimeout(250);
      const g = await page.evaluate(() => window.__TEST__!.getLocomotion!(0)!.movement!);
      expect(
        Math.abs(
          Math.atan2(
            Math.sin(g.requestedYaw - Math.PI / 4),
            Math.cos(g.requestedYaw - Math.PI / 4),
          ),
        ),
      ).toBeLessThan(0.04);
      await page.screenshot({ path: info.outputPath(`stance-${view}.png`) });
    }
    await page.evaluate(() => window.__TEST__!.inspectCharacter!(null));
    const moving = await page.evaluate(async (inputAngle) => {
      const seam = window.__TEST__!,
        result = [];
      for (let frame = 0; frame < 45; frame++) {
        const state = seam.getState(),
          p = state.player as { x: number; z: number },
          o = state.opponent as { x: number; z: number };
        const yaw = Math.atan2(o.x - p.x, o.z - p.z);
        const dx = Math.cos(yaw) * 0.6,
          dz = -Math.sin(yaw) * 0.6;
        seam.setInput({
          moveX: dx * Math.cos(inputAngle) - dz * Math.sin(inputAngle),
          moveZ: -(dx * Math.sin(inputAngle) + dz * Math.cos(inputAngle)),
        });
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        result.push({ x: p.x, z: p.z, gait: seam.getLocomotion!(0)! });
      }
      seam.setInput({ moveX: 0, moveZ: 0 });
      return result;
    }, config.camera.inputAngle);
    expect(
      Math.hypot(moving.at(-1)!.x - moving[0].x, moving.at(-1)!.z - moving[0].z),
    ).toBeGreaterThan(0.1);
    expect(moving.some((s) => s.gait.locomotion === 'strafe')).toBe(true);
    const gaitFeet = moving.flatMap((s) => s.gait.feet.filter((f) => f.planted));
    expect(Math.max(...gaitFeet.map((f) => f.slidingSpeed))).toBeLessThan(0.2);
    await writeFile(
      info.outputPath('rotation-evidence.json'),
      JSON.stringify({ samples, moving }, null, 2),
    );
  });
  test(`${legend}: real RS ownership, neutral ready and Q exit restore natural movement`, async ({
    page,
  }, info) => {
    test.setTimeout(60_000);
    await pad(page);
    await bootGame(page);
    await page.evaluate(async (legend) => {
      window.__TEST__!.setLegend!(0, legend);
      await window.__TEST__!.reset(42, 'live');
    }, legend);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'TRAINING', exact: true }).click();
    await page.getByRole('button', { name: /FREE MOVEMENT/ }).click();
    await page.getByRole('button', { name: /START TRAINING/ }).click();
    await page.evaluate(() => window.__TEST__!.diagnostics!.start());
    await page.keyboard.press('q');
    await page.waitForTimeout(600);
    await rs(page, 'left');
    await page.waitForTimeout(500);
    await rs(page, 'none');
    await page.waitForTimeout(800);
    const ready = await page.evaluate(() => ({
      pose: window.__TEST__!.getCharacterPose!(0)!,
      gait: window.__TEST__!.getLocomotion!(0)!,
    }));
    if (legend === 'shaq') {
      // Shaq's arms hold the spread frame of his filmed stance; the solvers let them go.
      expect(ready.gait.importedDefense!.armOwner).toBe('defensive-arm-ik');
      expect(ready.gait.importedDefense!.arms.map((arm) => [arm.pose, arm.weight])).toEqual([
        ['spread', 1],
        ['spread', 1],
      ]);
      for (const arm of ready.pose.defensiveArms) expect(arm.weight).toBeLessThan(0.05);
    } else
      for (const arm of ready.pose.defensiveArms) {
        expect(arm.weight).toBeGreaterThan(0.95);
        expect(arm.wrist.y).toBeLessThan(arm.shoulder.y - 0.1);
      }
    await page.screenshot({ path: info.outputPath('ready-after-neutral.png') });
    if (legend === 'shaq') {
      await page.waitForFunction(
        () => (window.__TEST__!.getState().player as { jump: { grounded: boolean } }).jump.grounded,
      );
      await page.keyboard.press('f');
      await page.waitForFunction(
        () =>
          (window.__TEST__!.getState().player as { jump: { takeoffs: number } }).jump.takeoffs ===
          1,
      );
      await page.waitForFunction(
        () =>
          (window.__TEST__!.getState().player as { jump: { phase: string } }).jump.phase ===
          'grounded',
      );
      const afterJump = await page.evaluate(
        () => window.__TEST__!.getLocomotion!(0)!.importedDefense!,
      );
      expect(afterJump.armsOwned).toBe(true);
      expect(afterJump.armOwner).toBe('defensive-arm-ik');
    }
    await page.keyboard.press('q');
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)!.upper))
      .toBe('relaxed');
    await page.keyboard.down('d');
    try {
      await expect
        .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)!.moving))
        .toBe(true);
      if (legend === 'shaq') {
        await expect
          .poll(() =>
            page.evaluate(() => window.__TEST__!.getLocomotion!(0)!.importedWalk!.appliedArms),
          )
          .toBe(8);
      }
      await expect
        .poll(() =>
          page.evaluate(() => window.__TEST__!.getCharacterPose!(0)!.defensiveArms[0].weight),
        )
        .toBe(0);
      await page.screenshot({ path: info.outputPath('natural-walk.png') });
    } finally {
      await page.keyboard.up('d');
    }
    if (legend === 'shaq') {
      await page.keyboard.press('q');
      await expect
        .poll(() =>
          page.evaluate(() => window.__TEST__!.getLocomotion!(0)!.importedDefense!.armsOwned),
        )
        .toBe(false);
    }
    await writeFile(
      info.outputPath('stance-evidence.json'),
      JSON.stringify(
        { ready, recording: await page.evaluate(() => window.__TEST__!.diagnostics!.export()) },
        null,
        2,
      ),
    );
  });
}

for (const legend of ['shaq', 'chuck'] as const) {
  test(`${legend}: a diagonal approach from low stance makes contact in 1v1 Defense Practice`, async ({
    page,
  }, info) => {
    test.setTimeout(60_000);
    await pad(page);
    await bootGame(page);
    await page.evaluate((legend) => window.__TEST__!.setLegend!(0, legend), legend);
    await page.getByRole('button', { name: 'Pause', exact: true }).click();
    await page.getByRole('button', { name: 'TRAINING', exact: true }).click();
    await page.getByRole('button', { name: /1v1 PRACTICE/ }).click();
    await page.getByRole('button', { name: 'DEFENSE', exact: true }).click();
    await page.getByRole('button', { name: /START TRAINING/ }).click();
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getState().inbound))
      .toMatchObject({ owner: 1 });
    await page.evaluate(() => {
      const seam = window.__TEST__!;
      seam.teleport('opponent', [6.45, 0.95, 1.25]);
      seam.teleport('player', [6, 0.95, -0.55]);
    });
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getState().inbound), { timeout: 18_000 })
      .toMatchObject({ stage: 'pass', owner: 1 });
    await page.evaluate(() => window.__TEST__!.requestInboundPass!(1));
    await expect.poll(() => page.evaluate(() => window.__TEST__!.getState().owner)).toBe(1);
    await expect
      .poll(() => page.evaluate(() => window.__TEST__!.getLocomotion!(0)))
      .toMatchObject({ posture: 'upright', upper: 'relaxed' });
    await page.keyboard.press('q');
    await expect
      .poll(() =>
        page.evaluate(() => (window.__TEST__!.getState().player as { mode: string }).mode),
      )
      .toBe('post');
    const approach = await page.evaluate(
      async ({ inputAngle, radius }) => {
        const seam = window.__TEST__!;
        const until = (seam.getState().time as number) + 3;
        const samples = [];
        seam.diagnostics!.start();
        while ((seam.getState().time as number) < until) {
          const state = seam.getState();
          const p = state.player as { x: number; z: number };
          const o = state.opponent as { x: number; z: number };
          const dx = o.x - p.x,
            dz = o.z - p.z,
            distance = Math.hypot(dx, dz);
          samples.push({ distance, p, o, movement: seam.getLocomotion!(0)?.movement });
          if (distance < 2 * radius + 0.045) break;
          window.__d1axes[0] =
            (0.7 * (dx * Math.cos(inputAngle) - dz * Math.sin(inputAngle))) / distance;
          window.__d1axes[1] =
            (0.7 * (dx * Math.sin(inputAngle) + dz * Math.cos(inputAngle))) / distance;
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        }
        window.__d1axes = [0, 0, 0, 0];
        return samples;
      },
      { inputAngle: config.camera.inputAngle, radius: config.physics.radius },
    );
    await writeFile(info.outputPath('approach.json'), JSON.stringify(approach, null, 2));
    expect(approach[0].distance - approach.at(-1)!.distance).toBeGreaterThan(0.5);
    expect(approach.at(-1)!.distance).toBeLessThan(2 * config.physics.radius + 0.045);
    expect(await page.evaluate(() => window.__TEST__!.getState().bumps)).toBe(0);
    await shove(page);
    await expect.poll(() => page.evaluate(() => window.__TEST__!.getState().defensePushes)).toBe(1);
    await expect.poll(() => page.evaluate(() => window.__TEST__!.getState().owner)).toBe(1);
    await writeFile(
      info.outputPath('practice-contact.json'),
      JSON.stringify(
        await page.evaluate(() => ({
          event: window.__TEST__!.diagnostics!.export(),
          player: window.__TEST__!.getLocomotion!(0),
          opponent: window.__TEST__!.getLocomotion!(1),
        })),
        null,
        2,
      ),
    );
  });
}
