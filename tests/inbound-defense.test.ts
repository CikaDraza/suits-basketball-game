import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel, resetDuel } from '../src/game/entities/Duel';
import { movementRequests } from '../src/game/entities/locomotionDebug';
import { rightStickDebug } from '../src/game/input/rightStickDebug';
import { close, court, dt, input, restY, worldToStick } from './helpers/court';

const speed = (slot: number) => Math.hypot(duel.players[slot].moveVX, duel.players[slot].moveVZ);

test('a human inbound defender walks and sprints where he steers and squares up only from his stance', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq');
  resetDuel(1200, 'inbound-cpu');
  const p = duel.players[0];
  assert.equal(duel.ballState, 'inbound');
  assert.equal(duel.inboundOwner, 1);
  opponent!.setTranslation({ x: 6, y: restY, z: 4 }, true);
  player.setTranslation({ x: 8, y: restY, z: 2 }, true);
  step(2);

  // No stance: the chest goes where he walks, not to the receiver, and R1 runs.
  const side = worldToStick(1, 0);
  input().setAxis(side.x, side.z);
  step(30);
  assert.equal(p.mode, 'idle');
  close(movementRequests[0]!.requestedYaw, Math.PI / 2);
  close(speed(0), config.player.shaq.speed);
  input().setAction('sprint', true);
  step(30);
  assert.equal(p.sprinting, true);
  close(speed(0), config.player.shaq.speed * config.movement.sprintMultiplier);
  input().setAction('sprint', false);
  input().setAxis(0, 0);
  step(20);

  // L1 / Q: the low stance faces the receiver and keeps it through R.
  player.setTranslation({ x: 8, y: restY, z: 1 }, true);
  opponent!.setTranslation({ x: 8, y: restY, z: 3.5 }, true);
  step(2);
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  assert.equal(p.mode, 'post');
  input().setAxis(side.x, side.z);
  step(10);
  const o = duel.players[1];
  close(movementRequests[0]!.requestedYaw, Math.atan2(o.x - p.x, o.z - p.z));
  const { x, z } = movementRequests[0]!.worldVelocity;
  close(Math.hypot(x, z), config.player.shaq.speed * config.player.postSpeed);
  input().setAction('actionA', true);
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.stanceContest, true);
  assert.ok(p.interceptUntil > duel.time, 'R still opens the interception window.');
  input().setAction('actionA', false);
  step(1);
  assert.equal(p.mode, 'post');

  // R1 slides along the stance; a second L1 lets him walk free again.
  input().setAction('sprint', true);
  step(2);
  assert.equal(p.sliding, true);
  assert.equal(p.mode, 'post');
  input().setAction('sprint', false);
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  step(10);
  assert.equal(p.mode, 'idle');
  close(movementRequests[0]!.requestedYaw, Math.PI / 2);
  assert.equal(duel.inboundStage, 'position', 'The whole check fits in the positioning time.');
});

test('the CPU defender still denies the inbound by himself', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq');
  player.setTranslation({ x: 6, y: restY, z: 4 }, true);
  opponent!.setTranslation({ x: 8, y: restY, z: 2 }, true);
  step(5);
  assert.equal(duel.inboundOwner, 0);
  const cpu = duel.players[1],
    receiver = duel.players[0];
  const toX = receiver.x - cpu.x,
    toZ = receiver.z - cpu.z,
    toL = Math.hypot(toX, toZ);
  const bX = duel.ball.x - cpu.x,
    bZ = duel.ball.z - cpu.z,
    bL = Math.hypot(bX, bZ);
  const bias = config.defense.denyBallBias;
  close(
    movementRequests[1]!.requestedYaw,
    Math.atan2(toX / toL + (bX / bL) * bias, toZ / toL + (bZ / bL) * bias),
  );
});

test('the inbound receiver moves his arms on RS and hands the stick back to the dribble on the catch', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq');
  player.setTranslation({ x: 6, y: restY, z: 3 }, true);
  opponent!.setTranslation({ x: 9, y: restY, z: -2 }, true);
  input().setSkillAxis(0, 0, 'down');
  step(2);
  assert.equal(duel.inboundOwner, 0);
  const forward = rightStickDebug[0]!.screenForward;
  input().setSkillAxis(forward.x, forward.z, 'change');
  step(2);
  assert.equal(p.defenseHands, 'up');
  assert.equal(rightStickDebug[0]!.selected, 'up');
  input().setSkillAxis(0, 0, 'up');
  step(2);
  assert.equal(p.defenseHands, 'none');

  step(Math.ceil(config.inbound.positionTime / dt));
  assert.equal(duel.inboundStage, 'pass');
  input().setAction('inbound', true);
  step(1);
  input().setAction('inbound', false);
  assert.equal(duel.ballState, 'pass');
  input().setSkillAxis(forward.x, forward.z, 'change');
  for (let tick = 0; tick < 90 && duel.ballState === 'pass'; tick++) step(1);
  assert.equal(duel.owner, 0);
  step(1);
  assert.equal(p.defenseHands, 'none', 'With the ball the stick dribbles again.');
  input().setSkillAxis(0, 0, 'up');
});
