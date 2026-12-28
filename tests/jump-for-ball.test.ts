import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import type { Fighter } from '../src/game/simulation/types';
import { court, input, worldToStick } from './helpers/court';

const PREPARATION = Math.ceil(config.smallJump.preparation * config.physics.timestep);

async function onCourt(t: TestContext) {
  const harness = await court(t, true);
  const p = harness.setup('shaq', 'live');
  /** One press of the jump button: whether he goes for it. */
  const jump = () => {
    input().setAction('jump', true);
    harness.step(1);
    input().setAction('jump', false);
    return p.jump.decision;
  };
  /** The ball loose at `y`, away from both of them. */
  const loose = (y: number) => {
    duel.owner = -1;
    duel.ballState = 'loose';
    const at = { x: p.x + 3, y, z: p.z + 3 };
    harness.ball.setTranslation(at, true);
    harness.ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
    Object.assign(duel.ball, at);
  };
  /** Back on the floor, ready for the next press. */
  const settle = (fighter: Fighter = p) => {
    for (let tick = 0; tick < 90 && fighter.jump.phase !== 'grounded'; tick++) harness.step(1);
    harness.step(5);
    assert.equal(fighter.jump.phase, 'grounded');
  };
  return { ...harness, p, jump, loose, settle };
}

test('with the ball in his hands the jump button does nothing, held or dribbled', async (t) => {
  const { p, step, jump } = await onCourt(t);
  assert.equal(duel.owner, 0);
  assert.equal(p.handling, 'hold');
  assert.equal(jump(), 'rejected');
  step(40);
  assert.equal(p.jump.phase, 'grounded');
  input().setAction('handRight', true);
  step(1);
  input().setAction('handRight', false);
  step(20);
  assert.equal(p.handling, 'dribble');
  assert.equal(jump(), 'rejected');
  step(40);
  assert.equal(p.jump.takeoffs, 0);
});

test('without it he goes up to block its holder, at a shot or a pass in the air', async (t) => {
  const { p, step, jump, settle } = await onCourt(t);
  // Chuck has the ball: a block.
  duel.owner = 1;
  assert.equal(jump(), 'accepted');
  step(PREPARATION + 2);
  assert.equal(p.jump.takeoffs, 1);
  settle();
  for (const state of ['shot', 'pass'] as const) {
    duel.owner = -1;
    duel.ballState = state;
    // Rested from the block, he goes up again.
    p.energy = config.player.energyMax;
    assert.equal(jump(), 'accepted', state);
    settle();
  }
});

test('a block jump takes half his energy at the takeoff, and he goes up for one only with more than 90 of it', async (t) => {
  const { p, step, jump, settle } = await onCourt(t);
  duel.owner = 1;
  duel.ballState = 'held';
  assert.equal(p.energy, config.player.energyMax);
  assert.equal(jump(), 'accepted');
  assert.ok(p.energy > config.player.energyMax - 1, 'crouching, nothing spent yet');
  step(PREPARATION + 2);
  assert.equal(p.jump.takeoffs, 1);
  // Standing, he gets back a little of it every tick from there.
  const left = config.player.energyMax - config.player.blockJumpCost;
  assert.ok(
    p.energy > left - 0.5 && p.energy < left + 3,
    `off the floor he has half left: ${p.energy.toFixed(1)}`,
  );
  settle();
  assert.ok(p.energy < config.player.blockJumpEnergy);
  assert.equal(jump(), 'rejected');
  assert.equal(p.jump.reason, 'needs-fresh-legs');
  p.energy = config.player.blockJumpEnergy;
  assert.equal(jump(), 'rejected', 'exactly 90 is not more than 90');
  p.energy = config.player.blockJumpEnergy + 0.5;
  assert.equal(jump(), 'accepted');
  step(PREPARATION + 2);
  assert.equal(p.jump.takeoffs, 2);
});

test('a jump for a loose ball or a pass in the air costs no energy', async (t) => {
  const { p, step, jump, loose, settle } = await onCourt(t);
  for (const ball of ['loose', 'pass'] as const) {
    if (ball === 'loose') loose(config.ball.pickupHeight + 1);
    else {
      duel.owner = -1;
      duel.ballState = 'pass';
    }
    p.energy = 30;
    assert.equal(jump(), 'accepted', ball);
    step(PREPARATION + 2);
    assert.ok(p.energy >= 30, `${ball}: ${p.energy.toFixed(1)}`);
    settle();
  }
});

test('a loose ball he jumps for only in the air, out of a standing reach', async (t) => {
  const { p, step, jump, loose, settle } = await onCourt(t);
  // Off the rim, coming down.
  loose(config.ball.pickupHeight + 1);
  assert.equal(jump(), 'accepted');
  settle();
  // Rolling on the floor it is a pickup, not a jump.
  loose(config.ball.radius);
  assert.equal(jump(), 'rejected');
  step(20);
  assert.equal(p.jump.phase, 'grounded');
});

test('given the ball while he crouches for the takeoff, he stays down with it', async (t) => {
  const { p, step, jump, loose } = await onCourt(t);
  loose(config.ball.pickupHeight + 1);
  assert.equal(jump(), 'accepted');
  assert.equal(p.jump.phase, 'preparation');
  duel.owner = 0;
  duel.ballState = 'held';
  step(PREPARATION + 10);
  assert.equal(p.jump.takeoffs, 0);
  assert.equal(p.jump.phase, 'grounded');
});

test('on an empty tank he cannot jump, not even for a loose ball, until he has caught his breath', async (t) => {
  const { p, step, jump, loose, settle } = await onCourt(t);
  loose(2.4);
  // The last of it walked away.
  p.energy = 0.05;
  const away = worldToStick(1, 0);
  input().setAxis(away.x, away.z);
  step(5);
  input().setAxis(0, 0);
  assert.equal(p.energy, 0);
  assert.equal(p.sprintExhausted, true, 'the tank ran empty');
  assert.equal(jump(), 'rejected');
  assert.equal(p.jump.reason, 'out-of-energy');
  step(PREPARATION + 2);
  assert.equal(p.jump.takeoffs, 0);
  // Standing, his breath comes back; with enough of it he goes up again.
  while (p.sprintExhausted) step(1);
  assert.ok(p.energy >= config.player.exhaustedThreshold);
  loose(2.4);
  assert.equal(jump(), 'accepted');
  step(PREPARATION + 2);
  assert.equal(p.jump.takeoffs, 1);
  settle();
});
