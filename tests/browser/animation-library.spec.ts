import { expect, test } from '@playwright/test';
import { config } from '../../src/game/data/gameConfig';
import { createMovementTransform } from '../../src/game/simulation/coordinates';
import { CONTACT_TAKES } from '../../src/game/simulation/animationEvents';
import type { Fighter } from '../../src/game/simulation/types';
import { bootGame } from './helpers';

test.use({ viewport: { width: 844, height: 390 }, hasTouch: true, isMobile: true });
for (const legend of ['shaq', 'chuck'] as const) {
  test(
    legend + ' uses the recorded bend on approach and collects a grounded ball at the marker',
    async ({ page }, info) => {
      const warnings: string[] = [];
      page.on('console', (m) => {
        if (m.text().includes('[animation]')) warnings.push(m.text());
      });
      await bootGame(page);
      await page.evaluate(async (legend) => {
        const s = window.__TEST__!;
        s.setLegend!(0, legend);
        await s.reset(42, 'live');
        s.teleport('player', [6, 0.95, 0]);
        s.teleport('opponent', [12, 0.95, -4]);
        // Let the held ball become dynamic before placing the stationary fixture.
        s.teleport('ball', [6, 0.13, 0.85]);
        const start = Number(s.getState().time);
        while (Number(s.getState().time) < start + 0.08) await new Promise(requestAnimationFrame);
        s.teleport('ball', [6, 0.13, 0.85]);
      }, legend);
      await page.waitForFunction(() => Number(window.__TEST__!.getState().time) > 0.55);
      const stick = createMovementTransform(config.camera.inputAngle).worldToStick(0, 1);
      const at = CONTACT_TAKES.pickupLooseBall.events.handBallContact!;
      const samples = await page.evaluate(
        async ({ stick, at }) => {
          const s = window.__TEST__!;
          const start = Number(s.getState().time);
          const frames = [];
          s.setInput({ moveX: stick.x, moveZ: stick.z });
          while (Number(s.getState().time) < start + 1.5) {
            await new Promise(requestAnimationFrame);
            const state = s.getState(),
              p = state.player as Fighter;
            const ball = state.ball as { x: number; y: number; z: number; owner: number };
            const contact = s.getLocomotion!(0)?.importedContact;
            const pose = s.getCharacterPose!(0)!;
            const palm = pose.hands[1].palm;
            frames.push({
              time: p.pickup?.time ?? null,
              ball,
              position: [p.x, p.z, p.angle],
              contact,
              palm,
              gap: Math.hypot(ball.x - palm.x, ball.y - palm.y, ball.z - palm.z) - 0.13,
              sole: Math.min(pose.leftSoleY, pose.rightSoleY),
              other: s.getLocomotion!(1)?.importedContact?.id,
            });
            if (p.pickup && p.pickup.time >= at) {
              window.__PAUSED__ = true;
              break;
            }
          }
          return frames;
        },
        { stick, at },
      );
      await page.screenshot({ path: info.outputPath(legend + '-pickup.png') });
      await page.evaluate(() => {
        window.__PAUSED__ = false;
        window.__TEST__!.setInput({ moveX: 0, moveZ: 0 });
      });
      await info.attach('approach', {
        body: JSON.stringify(samples),
        contentType: 'application/json',
      });
      expect(warnings).toEqual([]);
      const before = samples.filter((s) => s.time !== null && s.time < at);
      expect(before.length).toBeGreaterThan(0);
      expect(before.every((s) => s.ball.owner === -1)).toBe(true);
      expect(samples.every((s) => !s.other)).toBe(true);
      const catchFrame = samples.at(-1)!;
      expect(catchFrame.contact?.id).toBe('pickupLooseBall');
      expect(catchFrame.contact!.applied).toBeGreaterThan(35);
      expect(catchFrame.ball.owner).toBe(0);
      expect(Math.abs(catchFrame.gap)).toBeLessThan(0.045);
      expect(Math.abs(catchFrame.sole)).toBeLessThan(0.015);
      await page.waitForFunction(() => !window.__TEST__!.getLocomotion!(0)?.importedContact?.id);
    },
  );
}
