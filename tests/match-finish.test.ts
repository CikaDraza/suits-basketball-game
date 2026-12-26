import assert from 'node:assert/strict';
import test from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { useGameStore } from '../src/game/state/gameStore';
import { close, court, dt } from './helpers/court';

/** A made shot from `shooter`, one point short of the win, about to drop through the rim. */
function winningShot(shooter: 0 | 1) {
  duel.score[shooter] = config.score.winTarget - 1;
  duel.owner = -1;
  duel.ballState = 'shot';
  const { x, y, z } = level.hoop;
  Object.assign(duel.flight, {
    sx: x + 2,
    sy: 2.4,
    sz: z,
    tx: x,
    ty: y,
    tz: z,
    t: 0,
    duration: 0.05,
    made: true,
    points: 1,
    shooter,
    dunk: false,
  });
}

for (const [shooter, screen] of [
  [0, 'win'],
  [1, 'gameover'],
] as const)
  test(`the winning basket plays on without an inbound, then the ${screen} screen`, async (t) => {
    const { setup, step } = await court(t, true);
    setup('shaq', 'live');
    winningShot(shooter);
    for (let tick = 0; tick < 30 && duel.score[shooter] < config.score.winTarget; tick++) step(1);
    assert.equal(duel.score[shooter], config.score.winTarget);
    assert.equal(useGameStore.getState().screen, 'playing', 'the final basket is seen');
    let ticks = 0;
    while (useGameStore.getState().screen === 'playing' && ticks < 3 / dt) {
      step(1);
      ticks++;
      assert.notEqual(duel.ballState, 'inbound', 'no sideline ball and no inbound countdown');
    }
    close(ticks * dt, config.score.finishDelay, 2 * dt);
    assert.equal(useGameStore.getState().screen, screen);
    assert.equal(useGameStore.getState().finalScore, duel.score[0]);
  });
