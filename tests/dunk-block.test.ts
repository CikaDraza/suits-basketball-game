import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { GREEN_START } from '../src/game/simulation/shotMotion';
import { useHarnessStore } from '../src/game/state/harnessStore';
import { connectPads, court, dt, input, restY } from './helpers/court';

const rim = { x: level.hoop.x, z: level.hoop.z };
/** Ticks from the shot button's press to a release in the green: near the rim, a dunk. */
const RELEASE = Math.ceil((GREEN_START + 0.05) / dt);

/**
 * Shaq `from` the rim with the ball (a step and a half: a dunk), Chuck `gap` in front of him
 * toward it. Chuck is a second player on a pad, or with `cpu` the computer.
 */
async function dunkAt(t: TestContext, { gap = 0.65, cpu = false, from = 1.5 } = {}) {
  const [, pad] = connectPads(t);
  const h = await court(t, true);
  const p = h.setup('shaq', 'live');
  const o = duel.players[1];
  h.player.setTranslation({ x: rim.x + from, y: restY, z: 0.2 }, true);
  h.opponent!.setTranslation({ x: rim.x + from - gap, y: restY, z: 0.15 }, true);
  h.step(40);
  if (cpu) {
    const previous = useHarnessStore.getState().testMode;
    useHarnessStore.getState().setTestMode(false);
    t.after(() => useHarnessStore.getState().setTestMode(previous));
  }
  const jumpButton = pad.buttons[3]!;
  /**
   * Shaq holds the shot button and lets go in the green; Chuck's jump button goes down for a
   * tick `jump` seconds from that release (null: he never presses it). Runs until the dunk is
   * scored, blocked or missed.
   */
  const dunk = (jump: number | null) => {
    const jumpAt = jump === null ? -1 : RELEASE + Math.round(jump / dt);
    let leftFloor = false;
    input().setAction('actionA', true);
    for (let tick = 0; tick < RELEASE + 60; tick++) {
      if (tick === RELEASE) input().setAction('actionA', false);
      jumpButton.pressed = tick === jumpAt;
      jumpButton.value = tick === jumpAt ? 1 : 0;
      h.step(1);
      leftFloor ||= o.jump.phase === 'preparation' || o.jump.phase === 'airborne';
      if (tick > RELEASE && duel.ballState !== 'shot') break;
    }
    input().flush();
    return { leftFloor };
  };
  return { p, o, dunk };
}

test('a defender who goes up with the dunker meets the ball on its way up and swats it loose', async (t) => {
  const { p, dunk } = await dunkAt(t);
  dunk(-0.3);
  assert.equal(duel.dunks, 1, 'the dunk went up');
  assert.equal(duel.blocks, 1, 'and was blocked');
  assert.equal(duel.ballState, 'loose');
  assert.equal(duel.lastTouch, 1, 'the blocker touched it last');
  assert.deepEqual(duel.score, [0, 0]);
  assert.notEqual(p.mode, 'dunk', 'the dunker comes back down');
  assert.equal(duel.flight.dunk, false, 'nobody hangs on the rim');
});

test('a jump at the release is too late: the ball is above his reach and the dunk goes down', async (t) => {
  const { dunk } = await dunkAt(t);
  const { leftFloor } = dunk(0);
  assert.ok(leftFloor, 'he did jump');
  assert.equal(duel.dunks, 1);
  assert.equal(duel.blocks, 0);
});

test('a jump in time but out of reach of the ball blocks nothing', async (t) => {
  const { dunk } = await dunkAt(t, { gap: 2 });
  const { leftFloor } = dunk(-0.3);
  assert.ok(leftFloor, 'he did jump');
  assert.equal(duel.dunks, 1);
  assert.equal(duel.blocks, 0);
});

test('a defender going up contests the shot, even out of reach of the ball', async (t) => {
  // Out of the dunk range: a jump shot, released in the middle of the green.
  const alone = await dunkAt(t, { from: 3.5, gap: 1.5 });
  alone.dunk(null);
  assert.equal(duel.dunks, 0);
  assert.match(duel.message, /Green release/);
  const jumped = await dunkAt(t, { from: 3.5, gap: 1.5 });
  jumped.dunk(-0.15);
  assert.equal(duel.blocks, 0);
  assert.match(duel.message, /Heavy traffic/, 'contested by the jump');
});

test('the CPU reads a dunk coming, steps into the dunker and goes up to block it', async (t) => {
  const ai = config.ai;
  const saved = { ...ai };
  t.after(() => Object.assign(ai, saved));
  // Always going up, at a fixed point of the meter.
  Object.assign(ai, { blockChance: 1, blockEarliest: 0.35, blockLatest: 0.35 });
  const { dunk } = await dunkAt(t, { gap: 1.2, cpu: true });
  const { leftFloor } = dunk(null);
  assert.ok(leftFloor, 'the CPU jumped');
  assert.equal(duel.dunks, 1);
  assert.equal(duel.blocks, 1, 'and met the dunk');
  assert.equal(duel.ballState, 'loose');
});

test('the CPU that decides to stay down lets the dunk go', async (t) => {
  const ai = config.ai;
  const saved = { ...ai };
  t.after(() => Object.assign(ai, saved));
  Object.assign(ai, { blockChance: 0 });
  const { dunk } = await dunkAt(t, { gap: 1.2, cpu: true });
  const { leftFloor } = dunk(null);
  assert.equal(leftFloor, false, 'the CPU stayed on the floor');
  assert.equal(duel.dunks, 1);
  assert.equal(duel.blocks, 0);
});

test('the CPU without half his energy has no block in his legs: he stays down', async (t) => {
  const ai = config.ai;
  const saved = { ...ai };
  t.after(() => Object.assign(ai, saved));
  Object.assign(ai, { blockChance: 1, blockEarliest: 0.35, blockLatest: 0.35 });
  const { o, dunk } = await dunkAt(t, { gap: 1.2, cpu: true });
  // Tired, but not so tired that he rests: he still guards.
  o.energy = config.player.blockJumpEnergy - 10;
  assert.ok(o.energy > config.ai.restThreshold);
  const { leftFloor } = dunk(null);
  assert.equal(leftFloor, false, 'the CPU stayed on the floor');
  assert.equal(duel.dunks, 1);
  assert.equal(duel.blocks, 0);
});
