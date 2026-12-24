import { expect, type Page } from '@playwright/test';
import type { TestSeam } from '../../src/game/harness/exposeTestSeam';

// Makes the game's existing test seam available to TypeScript inside page.evaluate.
declare global {
  interface Window {
    __TEST__?: TestSeam;
    __PAUSED__?: boolean;
  }
}

export async function bootGame(page: Page): Promise<void> {
  await page.goto('./');
  await page.waitForFunction(() => {
    const seam = window.__TEST__;
    const entities = seam?.getEntities() ?? [];
    return (
      seam?.ready === true &&
      entities.length >= 3 &&
      entities.slice(0, 3).every((entity) => {
        return (entity as { position?: unknown }).position != null;
      })
    );
  });
  await page.evaluate(() => window.__TEST__!.setDebugFlag('testMode', true));
  await page.evaluate(() => window.__TEST__!.reset(42, 'live'));
  await expect(page.locator('canvas')).toBeVisible();
}

/**
 * A live duel in which the still opponent holds the ball. Stance and contact need that matchup:
 * a loose ball on the court ends the low stance and turns the defender toward the ball.
 */
export async function giveOpponentBall(page: Page, legend: 'shaq' | 'chuck'): Promise<void> {
  const state = () => page.evaluate(() => window.__TEST__!.getState());
  await page.evaluate(async (legend) => {
    const seam = window.__TEST__!;
    seam.setLegend!(0, legend);
    await seam.reset(42, 'inbound-cpu');
    seam.teleport('opponent', [5, 0.95, 1.5]);
    seam.teleport('player', [2, 0.95, -2]);
  }, legend);
  await expect
    .poll(async () => (await state()).inbound, { timeout: 18_000 })
    .toMatchObject({ stage: 'pass', owner: 1 });
  await page.evaluate(() => window.__TEST__!.requestInboundPass!(1));
  await expect.poll(state).toMatchObject({ ball: { owner: 1, state: 'held' } });
}
