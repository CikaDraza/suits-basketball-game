import assert from 'node:assert/strict';
import test from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import type { Fighter } from '../src/game/simulation/types';
import { court, dt, input, restY } from './helpers/court';

const pivot = config.shots.pivot;
const rim = level.hoop;
/** Signed turn from where he faces to the rim: positive toward his left. */
const turnToRim = (p: Fighter) => {
  const turn = Math.atan2(rim.x - p.x, rim.z - p.z) - p.angle;
  return Math.atan2(Math.sin(turn), Math.cos(turn));
};

/** One press of L1 (the stance button). */
function pressStance(step: (ticks: number) => void) {
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
}

/** The pivot of a shot: on the foot of the side he turns toward, the body circling it. */
function pivotsRound(p: Fighter, step: (ticks: number) => void) {
  const spot = p.shotPivot;
  assert.ok(spot, 'he pivots');
  const { x, z, foot, direction } = spot;
  assert.equal(foot, direction > 0 ? 0 : 1, 'on the foot of the side he turns toward');
  let ticks = 0,
    drift = 0;
  while (p.shotPivot && ticks < 120) {
    step(1);
    ticks++;
    drift = Math.max(drift, Math.abs(Math.hypot(p.x - x, p.z - z) - pivot.footOffset));
  }
  assert.equal(p.shotPivot, null, 'the turn ends');
  assert.ok(drift < 0.06, `the body ${drift.toFixed(3)} m off the circle round the planted foot`);
  return ticks;
}

for (const handling of ['hold', 'dribble'] as const) {
  test(`L1 with the ball (${handling === 'hold' ? 'held' : 'dribbled'}) pivots him on one foot to put his back to the rim, and again to face it, as a shot turns him`, async (t) => {
    const { player, setup, step } = await court(t);
    const p = setup('shaq', 'live');
    player.setTranslation({ x: rim.x + 3, y: restY, z: 0.6 }, true);
    step(30);
    if (handling === 'dribble') {
      input().setSkillAxis(0, 0, 'down');
      input().setAction('handRight', true);
      step(1);
      input().setAction('handRight', false);
      for (let tick = 0; tick < 60 && p.handling !== 'dribble'; tick++) step(1);
    }
    assert.equal(p.handling, handling);
    p.angle = Math.atan2(rim.x - p.x, rim.z - p.z);
    step(2);
    assert.ok(Math.abs(turnToRim(p)) < 0.2, 'facing the rim');

    pressStance(step);
    assert.equal(p.mode, 'post');
    const ticks = pivotsRound(p, step);
    assert.ok(ticks * dt <= Math.PI / pivot.turnRate + 3 * dt, `${(ticks * dt).toFixed(2)} s`);
    assert.ok(Math.abs(turnToRim(p)) > Math.PI - 0.2, 'his back to the rim');
    assert.equal(p.handling, handling, 'the ball as it was');
    assert.equal(duel.owner, 0);
    step(10);
    assert.ok(Math.abs(turnToRim(p)) > Math.PI - 0.2, 'and it stays there');

    pressStance(step);
    assert.equal(p.mode, 'idle');
    pivotsRound(p, step);
    assert.ok(Math.abs(turnToRim(p)) < 0.2, 'facing the rim again');
    assert.equal(duel.shots, 0, 'no shot');
    input().flush();
  });
}

test('a shot pressed during the turn on L1 cuts it short and goes up', async (t) => {
  const { player, setup, step } = await court(t);
  const p = setup('shaq', 'live');
  player.setTranslation({ x: rim.x + 3, y: restY, z: 0.6 }, true);
  step(30);
  p.angle = Math.atan2(rim.x - p.x, rim.z - p.z);
  step(2);
  pressStance(step);
  step(3);
  assert.equal(p.shotPivot?.shot, false, 'turning on L1');
  input().setAction('actionA', true);
  step(Math.ceil(config.shots.minHold / dt) + 2);
  assert.notEqual(p.shotPivot?.shot, false, 'the turn is cut short');
  assert.equal(p.mode, 'idle', 'out of the post');
  assert.ok(p.charge > 0, 'the meter fills');
  input().setAction('actionA', false);
  input().flush();
});
