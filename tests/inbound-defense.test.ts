import assert from 'node:assert/strict';
import test from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { bodies, duel, freshPassCall, resetDuel } from '../src/game/entities/Duel';
import { movementRequests } from '../src/game/entities/locomotionDebug';
import { rightStickDebug } from '../src/game/input/rightStickDebug';
import { inboundCatchTarget } from '../src/game/simulation/ballHandling';
import type { PassCall } from '../src/game/simulation/tacticalPass';
import { useHarnessStore } from '../src/game/state/harnessStore';
import { close, court, distance, dt, input, restY, worldToStick } from './helpers/court';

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

/** A quarter turn of the stick from screen-forward shows the hand on one side. */
function sideFlick(sign: 1 | -1) {
  const forward = rightStickDebug[0]!.screenForward;
  return { x: -forward.z * sign, z: forward.x * sign };
}
function flick(vector: { x: number; z: number }) {
  input().setSkillAxis(0, 0, 'down');
  input().setSkillAxis(vector.x, vector.z, 'change');
}
/** Where an inbound called to this hand meets him right now. */
function handOf(slot: number, call: PassCall) {
  const p = duel.players[slot];
  const body = bodies.players[slot]!.translation();
  return inboundCatchTarget(p.legend, body, p.angle, p.mode === 'post', call, { x: 0, y: 0, z: 0 });
}
const heading = (v: { x: number; z: number }) => Math.atan2(v.x, v.z);
const turn = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

test('the receiver points the inbound with RS: it is thrown to the hand he showed', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq');
  player.setTranslation({ x: 6, y: restY, z: 3 }, true);
  opponent!.setTranslation({ x: 10, y: restY, z: -3 }, true);
  step(Math.ceil(config.inbound.positionTime / dt) + 2);
  assert.equal(duel.inboundOwner, 0);
  assert.equal(duel.inboundStage, 'pass');

  // Each quarter turn raises the hand on that side; a released hand stays shown a moment.
  const shown: PassCall[] = [];
  for (const sign of [1, -1] as const) {
    flick(sideFlick(sign));
    step(2);
    assert.ok(p.defenseHands === 'left' || p.defenseHands === 'right', p.defenseHands);
    shown.push(p.defenseHands);
    assert.equal(freshPassCall(0), p.defenseHands);
    input().setSkillAxis(0, 0, 'up');
    step(2);
    assert.equal(p.defenseHands, 'none');
    assert.equal(freshPassCall(0), shown.at(-1));
  }
  assert.notEqual(shown[0], shown[1]);

  // Shown too long ago, it no longer calls the pass.
  step(Math.ceil((config.inbound.passing.callMemory + 0.05) / dt));
  assert.equal(freshPassCall(0), null);

  flick(sideFlick(1));
  step(2);
  input().setSkillAxis(0, 0, 'up');
  step(1);
  const call = shown[0]!;
  const hand = handOf(0, call);
  input().setAction('inbound', true);
  step(1);
  input().setAction('inbound', false);
  assert.equal(duel.ballState, 'pass');
  const pass = duel.inboundPass!;
  assert.equal(pass.call, call);
  assert.equal(pass.type, 'chest');
  assert.ok(distance(pass.target, hand) < 0.05, 'Thrown to the hand he showed.');
  assert.equal(p.passCall, null, 'The call is used up.');
  for (let tick = 0; tick < 120 && duel.ballState === 'pass'; tick++) step(1);
  assert.equal(pass.outcome, 'caught');
  assert.equal(duel.owner, 0);
});

test('a hand pointed forward calls the inbound over the top, into both raised hands', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq');
  player.setTranslation({ x: 6, y: restY, z: 3 }, true);
  opponent!.setTranslation({ x: 10, y: restY, z: -3 }, true);
  step(Math.ceil(config.inbound.positionTime / dt) + 2);
  const forward = rightStickDebug[0]!.screenForward;
  flick(forward);
  step(2);
  assert.equal(p.defenseHands, 'up');
  input().setAction('inbound', true);
  step(1);
  input().setAction('inbound', false);
  input().setSkillAxis(0, 0, 'up');
  const pass = duel.inboundPass!;
  assert.equal(pass.call, 'up');
  assert.equal(pass.type, 'lob');
  assert.ok(pass.target.y > config.player.shaq.height, 'Caught above his head.');
  for (let tick = 0; tick < 180 && duel.ballState === 'pass'; tick++) step(1);
  assert.equal(pass.outcome, 'caught');
});

test('the CPU receiver shows the hand away from his defender before he asks for it', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq');
  resetDuel(1200, 'inbound-cpu');
  assert.equal(duel.inboundOwner, 1);
  // The real CPU plays the receiver (the harness restores test mode afterwards).
  useHarnessStore.getState().setTestMode(false);
  opponent!.setTranslation({ x: 3.6, y: restY, z: 5.45 }, true);
  player.setTranslation({ x: 9, y: restY, z: 0 }, true);
  step(Math.ceil(config.inbound.positionTime / dt) + 2);
  assert.equal(duel.inboundStage, 'pass');
  duel.aiPassAt = 1.2;
  // The human defender stands right beside him.
  const cpu = duel.players[1];
  const body = bodies.players[1]!.translation();
  const side = 1.2;
  player.setTranslation(
    { x: body.x + Math.cos(cpu.angle) * side, y: restY, z: body.z - Math.sin(cpu.angle) * side },
    true,
  );
  // Read through a function: the simulation moves the ball on, not the narrowed type.
  const ballState = (): string => duel.ballState;
  let ticks = 0;
  while (!freshPassCall(1) && ballState() === 'inbound' && ticks++ < 200) step(1);
  const call = freshPassCall(1);
  assert.ok(call === 'left' || call === 'right', `He shows a side hand, not ${call}.`);
  assert.equal(ballState(), 'inbound', 'The tell comes before the pass.');
  const defender = bodies.players[0]!.translation();
  const other = call === 'left' ? 'right' : 'left';
  assert.ok(distance(handOf(1, call), defender) > distance(handOf(1, other), defender));
  close(
    config.inbound.passWindow - duel.inboundClock,
    duel.aiPassAt - config.inbound.aiCallTell,
    2 * dt,
  );

  for (ticks = 0; ballState() === 'inbound' && ticks < 200; ticks++) step(1);
  const pass = duel.inboundPass!;
  assert.equal(pass.call, call);
  for (ticks = 0; ballState() === 'pass' && ticks < 180; ticks++) step(1);
  assert.equal(pass.outcome, 'caught');
  assert.equal(duel.owner, 1);
});

test('the CPU receiver plants his feet before he asks, so the throw stays in his hands', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq');
  resetDuel(1200, 'inbound-cpu');
  opponent!.setTranslation({ x: 5, y: restY, z: 1.5 }, true);
  player.setTranslation({ x: 2, y: restY, z: -2 }, true);
  step(Math.ceil(config.inbound.positionTime / dt) + 2);
  assert.equal(duel.inboundStage, 'pass');
  // He sets off for his spot and is due to ask for the ball while still on his way.
  duel.aiPassAt = config.inbound.passWindow - duel.inboundClock + 0.3;
  useHarnessStore.getState().setTestMode(false);
  const cpu = duel.players[1];
  const ballState = (): string => duel.ballState;
  let walked = 0;
  for (let tick = 0; ballState() === 'inbound' && tick < 200; tick++) {
    step(1);
    walked = Math.max(walked, speed(1));
  }
  assert.ok(walked > 1, `He was walking (${walked} m/s).`);
  assert.equal(ballState(), 'pass');
  assert.ok(speed(1) <= config.inbound.aiPlantSpeed, `Planted at the throw: ${speed(1)} m/s.`);
  const pass = duel.inboundPass!;
  const hands = () =>
    inboundCatchTarget(cpu.legend, bodies.players[1]!.translation(), cpu.angle, false, pass.call, {
      x: 0,
      y: 0,
      z: 0,
    });
  let drift = 0;
  for (let tick = 0; ballState() === 'pass' && tick < 180; tick++) {
    step(1);
    drift = Math.max(drift, distance(hands(), pass.target));
  }
  assert.equal(pass.outcome, 'caught');
  assert.equal(duel.owner, 1);
  assert.ok(drift < config.inbound.passing.catchRadius / 2, `Hands stayed put: ${drift} m.`);
});

test('the CPU defender reads a hand shown too long and steps in front of it', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq');
  player.setTranslation({ x: 6, y: restY, z: 4 }, true);
  opponent!.setTranslation({ x: 9, y: restY, z: 0.5 }, true);
  step(2);
  // L1: in his stance the receiver squares up to the ball.
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  step(30);
  assert.equal(p.mode, 'post');
  // From here the real CPU defends. The stick debugger, written only in test mode,
  // keeps the screen-forward of the settled stance.
  useHarnessStore.getState().setTestMode(false);
  const cpu = duel.players[1];
  const denyPoint = () => {
    const dx = level.inbound.x - p.x,
      dz = level.inbound.z - p.z,
      dl = Math.hypot(dx, dz);
    return {
      x: p.x + (dx / dl) * config.inbound.denyDistance,
      z: p.z + (dz / dl) * config.inbound.denyDistance,
    };
  };
  const readPoint = (call: PassCall) => {
    const hand = handOf(0, call);
    const dx = level.inbound.x - hand.x,
      dz = level.inbound.z - hand.z,
      dl = Math.hypot(dx, dz);
    return {
      x: hand.x + (dx / dl) * config.inbound.aiReadGap,
      z: hand.z + (dz / dl) * config.inbound.aiReadGap,
    };
  };
  const steering = () => heading(movementRequests[1]!.worldVelocity);
  const toward = (point: { x: number; z: number }) =>
    heading({ x: point.x - cpu.x, z: point.z - cpu.z });

  flick(sideFlick(1));
  step(2);
  const call = p.defenseHands as PassCall;
  assert.ok(call === 'left' || call === 'right');
  // A quick flick and pass beats him: he keeps denying the lane.
  step(Math.floor((config.inbound.aiReadDelay - 0.1) / dt));
  assert.ok(Math.abs(turn(steering(), toward(denyPoint()))) < 0.05);
  assert.ok(Math.abs(turn(steering(), toward(readPoint(call)))) > 0.1);
  // Held up longer, he reads it and goes to meet the pass there.
  step(Math.ceil(0.15 / dt));
  assert.ok(Math.abs(turn(steering(), toward(readPoint(call)))) < 0.05);
  input().setSkillAxis(0, 0, 'up');
});

test('the inbound ball waits on the floor at the spot and is thrown in from overhead', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq');
  player.setTranslation({ x: 6, y: restY, z: 3 }, true);
  opponent!.setTranslation({ x: 10, y: restY, z: -3 }, true);
  step(2);
  assert.equal(duel.ballState, 'inbound');
  assert.equal(level.inbound.y, config.ball.radius, 'resting on the parquet');
  const parked = () => {
    const ball = bodies.ball!.translation();
    assert.ok(distance(ball, level.inbound) < 1e-4 && Math.abs(ball.y - level.inbound.y) < 1e-4);
  };
  parked();
  step(Math.ceil(config.inbound.positionTime / dt) + 2);
  assert.equal(duel.inboundStage, 'pass');
  parked();
  input().setAction('inbound', true);
  step(1);
  input().setAction('inbound', false);
  assert.equal(duel.ballState, 'pass');
  assert.deepEqual(duel.inboundPass!.source, {
    x: level.inbound.x,
    y: config.inbound.passing.releaseHeight,
    z: level.inbound.z,
  });
});
