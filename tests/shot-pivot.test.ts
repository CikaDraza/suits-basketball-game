import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { useHarnessStore } from '../src/game/state/harnessStore';
import type { Fighter } from '../src/game/simulation/types';
import { GREEN_START } from '../src/game/simulation/shotMotion';
import { court, dt, input, restY } from './helpers/court';

const shots = config.shots;
const pivot = shots.pivot;
const rim = level.hoop;
/** Signed turn from where he faces to the rim: positive toward his left. */
const turnToRim = (p: Fighter) => {
  const turn = Math.atan2(rim.x - p.x, rim.z - p.z) - p.angle;
  return Math.atan2(Math.sin(turn), Math.cos(turn));
};

const pivotOf = (p: Fighter) => p.shotPivot;

/** Shaq with the ball in the post, his back to the rim, `side` metres off its line. */
async function postUp(t: TestContext, side = 0.8) {
  const { player, setup, step } = await court(t);
  const p = setup('shaq', 'live');
  assert.equal(duel.owner, 0);
  assert.equal(duel.ballState, 'held');
  player.setTranslation({ x: rim.x + 2.3, y: restY, z: side }, true);
  p.mode = 'post';
  step(60);
  assert.ok(Math.abs(turnToRim(p)) > 0.9 * Math.PI, 'his back is to the rim');
  return { p, step };
}

test('a shot held with the rim behind him pivots on one planted foot, then the meter starts', async (t) => {
  const { p, step } = await postUp(t);
  const start = Math.abs(turnToRim(p));
  input().setAction('actionA', true);
  step(Math.floor(shots.minHold / dt) - 1);
  assert.equal(p.shotPivot, null, 'a tap’s worth of hold turns nothing yet');
  assert.equal(p.charge, 0);
  step(2);
  // Read through a call: the assertion above narrowed the field to null for the type checker.
  const started = pivotOf(p);
  assert.ok(started, 'held on, he turns');
  const spot = { ...started };
  const from = { x: p.x, z: p.z };
  assert.equal(p.mode, 'idle', 'out of the post');
  assert.equal(p.handling, 'hold');
  // The turn takes the short way: toward his left foot when the rim is over his left shoulder.
  assert.equal(spot.foot, spot.direction > 0 ? 0 : 1);
  let ticks = 0,
    drift = 0;
  while (p.shotPivot && ticks < 120) {
    step(1);
    ticks++;
    assert.equal(p.charge, 0, 'the meter waits for him to face the rim');
    assert.equal(duel.ballState, 'held');
    // The body circles the planted shoe one foot-offset away from it.
    drift = Math.max(drift, Math.abs(Math.hypot(p.x - spot.x, p.z - spot.z) - pivot.footOffset));
  }
  t.diagnostic(
    `turned ${((start * 180) / Math.PI).toFixed(0)}° in ${(ticks * dt).toFixed(2)} s, body ±${drift.toFixed(3)} m off the circle`,
  );
  assert.equal(p.shotPivot, null);
  assert.ok(ticks * dt <= start / pivot.turnRate + 2 * dt);
  assert.ok(drift < 0.06);
  // Round the planted shoe: the body crosses the chord of the turn, it does not spin in place.
  const chord = 2 * pivot.footOffset * Math.sin(start / 2);
  const moved = Math.hypot(p.x - from.x, p.z - from.z);
  assert.ok(
    Math.abs(moved - chord) < 0.06,
    `moved ${moved.toFixed(3)} m, chord ${chord.toFixed(3)} m`,
  );
  assert.ok(Math.abs(turnToRim(p)) < 0.3, `${turnToRim(p)} rad off the rim after the pivot`);
  // Facing the rim the meter fills, and he stays turned to it.
  step(Math.round(GREEN_START / dt) + 1);
  assert.ok(p.charge >= GREEN_START);
  assert.ok(Math.abs(turnToRim(p)) < 0.1, 'square to the rim at the green');
  step(Math.round((shots.perfectTime - p.charge) / dt));
  const shotsBefore = duel.shots;
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.shots, shotsBefore + 1);
  assert.equal(duel.ballState, 'shot');
  assert.equal(p.mode, 'shoot');
});

test('a tap with his back to the rim neither turns him nor shoots', async (t) => {
  const { p, step } = await postUp(t);
  const angle = p.angle;
  input().setAction('actionA', true);
  step(2);
  input().setAction('actionA', false);
  step(30);
  assert.equal(p.shotPivot, null);
  assert.equal(p.charge, 0);
  assert.equal(duel.ballState, 'held');
  assert.equal(p.mode, 'post');
  assert.ok(Math.abs(p.angle - angle) < 0.05);
});

test('facing the rim the meter starts at once, and a post with the rim beside him gives way to it', async (t) => {
  const { player, setup, step } = await court(t);
  const p = setup('shaq', 'live');
  player.setTranslation({ x: rim.x + 2.3, y: restY, z: 0.8 }, true);
  step(60); // holding the ball he squares up to the rim
  assert.ok(Math.abs(turnToRim(p)) < 0.1);
  input().setAction('actionA', true);
  step(1);
  assert.equal(p.shotPivot, null);
  assert.ok(p.charge > 0);
  input().setAction('actionA', false);
  step(1);
  input().flush();
  // A post-up that has only half turned away: the meter turns him back to the rim.
  duel.ballState = 'held';
  duel.owner = 0;
  p.mode = 'post';
  p.angle = Math.atan2(rim.x - p.x, rim.z - p.z) + Math.PI / 3;
  p.charge = 0;
  input().setAction('actionA', true);
  step(1);
  assert.equal(p.shotPivot, null);
  assert.ok(p.charge > 0);
  assert.equal(p.mode, 'idle');
  step(30);
  assert.ok(Math.abs(turnToRim(p)) < 0.15, 'turned to the rim, not away from it');
});

test('the ball reaches the forehead as the meter reaches the green, for both legends', async (t) => {
  for (const legend of ['shaq', 'chuck'] as const) {
    const { player, setup, step } = await court(t);
    const p = setup(legend, 'live');
    player.setTranslation({ x: rim.x + 2.3, y: restY, z: 0.8 }, true);
    step(60);
    input().setAction('actionA', true);
    while (p.charge + dt < GREEN_START - 1e-9) step(1);
    step(1);
    const forehead =
      config.player[legend].height -
      config.ball.foreheadOffset -
      (legend === 'shaq' ? 1.1741 * config.animation.posture.uprightDrop : 0);
    t.diagnostic(
      `${legend}: charge ${p.charge.toFixed(3)}, ball ${duel.ball.y.toFixed(3)} m, forehead ${forehead.toFixed(3)} m`,
    );
    assert.ok(Math.abs(p.charge - GREEN_START) < dt);
    assert.ok(Math.abs(duel.ball.y - forehead) < 0.04, `${legend}: ${duel.ball.y}`);
    const ahead = (duel.ball.x - p.x) * Math.sin(p.angle) + (duel.ball.z - p.z) * Math.cos(p.angle);
    assert.ok(ahead > 0.05, `${legend}: the ball is ${ahead.toFixed(3)} m in front of him`);
    input().setAction('actionA', false);
    step(1);
    input().flush();
  }
});

test('the CPU posting up turns on the pivot foot too, and still lets go in the green', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq', 'live');
  const cpu = duel.players[1];
  player.setTranslation({ x: 12, y: restY, z: -6 }, true);
  opponent!.setTranslation({ x: rim.x + 2.2, y: restY, z: -0.6 }, true);
  step(1);
  duel.owner = 1;
  duel.ballState = 'held';
  duel.ballControl.owner = 1;
  cpu.handling = 'dribble';
  cpu.mode = 'post';
  cpu.angle = Math.atan2(rim.x - cpu.x, rim.z - cpu.z) + Math.PI;
  cpu.holdClock = config.ai.holdRead + 1; // long past the read after the catch
  cpu.aiClock = config.ai.shootDelay;
  // The real CPU plays the shooter (the harness restores test mode afterwards).
  useHarnessStore.getState().setTestMode(false);
  let pivoted = false,
    released = -1;
  for (let tick = 0; tick < 240 && released < 0; tick++) {
    const before = duel.shots;
    const charge = cpu.charge;
    step(1);
    if (cpu.shotPivot) {
      pivoted = true;
      assert.equal(cpu.charge, 0, 'no meter while he turns');
    }
    if (duel.shots > before) released = charge;
  }
  t.diagnostic(`CPU let go at ${released.toFixed(3)}`);
  assert.ok(pivoted, 'he turned to the rim first');
  assert.ok(Math.abs(released - config.ai.charge) < 2 * dt, `released at ${released}`);
});
