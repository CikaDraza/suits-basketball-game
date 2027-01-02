import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level, type Legend } from '../src/game/data/gameConfig';
import { duel, hoopOnScreen } from '../src/game/entities/Duel';
import { resolveSkillFrame, type SkillVector } from '../src/game/input/skillGesture';
import {
  createStickShot,
  stickShotDirection,
  type StickShotDirection,
} from '../src/game/input/stickShot';
import { FAKE_DURATION, GREEN_START } from '../src/game/simulation/shotMotion';
import type { Fighter } from '../src/game/simulation/types';
import { PerspectiveCamera, Vector3 } from 'three';
import { createDefaultProfile } from '../src/game/input/controlBindings';
import { getSprintReleaseVersion, useInputStore } from '../src/game/state/inputStore';
import { connectPads, court, dt, input, restY, worldToStick } from './helpers/court';

const yaw = config.camera.inputAngle;
const rise = config.camera.height - config.camera.target[1];
const pitch = rise / Math.hypot(config.camera.horizontalDistance, rise);
const rim = { x: level.hoop.x, z: level.hoop.z };
const NEUTRAL = { x: 0, z: 0 };
/** Ticks for a held stick to count as a shot, and for the meter to reach the green. */
const HOLD = Math.ceil(config.shots.stickHold / dt) + 2;
const GREEN = Math.ceil(GREEN_START / dt) + 2;

/** The right stick toward, away from or beside the hoop, as the screen shows it from him. */
function stickFor(p: Fighter, side: StickShotDirection): SkillVector {
  const ahead = hoopOnScreen(p);
  const length = Math.hypot(ahead.x, ahead.z);
  const x = ahead.x / length,
    z = ahead.z / length;
  const vector =
    side === 'toward'
      ? { x, z }
      : side === 'back'
        ? { x: -x, z: -z }
        : side === 'left'
          ? { x: -z, z: x }
          : { x: z, z: -x };
  assert.equal(stickShotDirection(vector, ahead), side);
  return vector;
}
const distanceToRim = (p: Fighter) => Math.hypot(p.x - rim.x, p.z - rim.z);

test('the stick reads against the hoop on screen: toward it, away from it, its left and right', () => {
  for (const angle of [0, 0.9, -1.4, Math.PI / 2, 2.8, -Math.PI + 0.2]) {
    const x = Math.cos(angle),
      z = Math.sin(angle);
    const ahead = { x: x * 2.5, z: z * 2.5 };
    assert.equal(stickShotDirection({ x, z }, ahead), 'toward');
    assert.equal(stickShotDirection({ x: -x, z: -z }, ahead), 'back');
    assert.equal(stickShotDirection({ x: -z, z: x }, ahead), 'left');
    assert.equal(stickShotDirection({ x: z, z: -x }, ahead), 'right');
  }
});

test('the hoop is read up in the air, where the eye sees it from him: from the top of the key the stick straight right is its right, never away from it', () => {
  const p = { x: rim.x + 4.5, z: 0.3, legend: 'shaq' } as Fighter;
  const ahead = hoopOnScreen(p);
  assert.equal(stickShotDirection({ x: 0, z: 1 }, ahead), 'toward');
  assert.equal(stickShotDirection({ x: 1, z: 0 }, ahead), 'right');
  assert.equal(stickShotDirection({ x: -1, z: 0 }, ahead), 'left');
  assert.equal(stickShotDirection({ x: 0, z: -1 }, ahead), 'back');
  // The camera that draws the court sees it the same way.
  const camera = new PerspectiveCamera(30, 844 / 390, 0.5, 200);
  const [tx, ty, tz] = config.camera.target,
    [px, , pz] = config.camera.position;
  const flat = new Vector3(px - tx, 0, pz - tz).normalize();
  camera.position
    .set(tx, 0, tz)
    .addScaledVector(flat, config.camera.horizontalDistance)
    .setY(config.camera.height);
  camera.lookAt(tx, ty, tz);
  camera.updateMatrixWorld(true);
  camera.updateProjectionMatrix();
  const seen = hoopOnScreen(p, camera);
  const off = Math.acos(
    (seen.x * ahead.x + seen.z * ahead.z) /
      Math.hypot(seen.x, seen.z) /
      Math.hypot(ahead.x, ahead.z),
  );
  assert.ok(off < 0.1, `${((off * 180) / Math.PI).toFixed(1)}° from the camera's view`);
  // The floor under the hoop, as the stick was read before, is far more to his left on screen:
  // the stick straight right was away from it.
  const floor = resolveSkillFrame(
    { x: 1, z: 0 },
    Math.atan2(rim.x - p.x, rim.z - p.z),
    yaw,
    pitch,
  )!.screenForward;
  assert.equal(stickShotDirection({ x: 1, z: 0 }, floor), 'back');
});

test('a right stick held one way is a shot until it comes back; a flick or a stale hold is not', () => {
  const shot = createStickShot(config.shots.stickHold);
  const ahead = { x: Math.cos(0.7), z: Math.sin(0.7) };
  const sample = (vector: SkillVector, time: number, eligible = true, device = 'touch:offense') =>
    shot.sample({
      device,
      version: 1,
      vector,
      toward: ahead,
      time,
      enabled: true,
      eligible,
    });
  const toward = ahead,
    left = { x: -ahead.z, z: ahead.x };
  assert.equal(stickShotDirection(left, ahead), 'left');

  // A flick back to neutral before the hold counts is a dribble move, never a shot.
  sample(NEUTRAL, 0);
  sample(left, 0.1);
  sample(left, 0.3);
  assert.equal(shot.pending, 'left');
  sample(NEUTRAL, 0.35);
  sample(NEUTRAL, 0.6);
  assert.equal(shot.active, null);
  assert.equal(shot.pending, null);

  // Held for stickHold it is a shot, and stays one (eligible or not) until neutral.
  sample(toward, 1);
  sample(toward, 1 + config.shots.stickHold - 0.01);
  assert.equal(shot.active, null);
  sample(toward, 1 + config.shots.stickHold);
  assert.equal(shot.active, 'toward');
  sample(toward, 1.6, false);
  assert.equal(shot.active, 'toward');
  sample(NEUTRAL, 1.7);
  assert.equal(shot.active, null);

  // Swung to another side before the hold counted: that side starts its own hold.
  sample(toward, 2);
  sample(left, 2.2);
  sample(left, 2 + config.shots.stickHold);
  assert.equal(shot.active, null);
  sample(left, 2.2 + config.shots.stickHold);
  assert.equal(shot.active, 'left');
  sample(NEUTRAL, 3);

  // A stick already held when he gets the ball has to come back to neutral first.
  sample(toward, 4, false);
  sample(toward, 4.1);
  sample(toward, 5);
  assert.equal(shot.active, null);
  sample(NEUTRAL, 5.1);
  sample(toward, 5.2);
  sample(toward, 5.2 + config.shots.stickHold);
  assert.equal(shot.active, 'toward');

  // Another device starts over.
  sample(toward, 6, true, 'pad');
  assert.equal(shot.active, null);
});

async function live(t: TestContext, legend: Legend = 'shaq', at?: { x: number; z: number }) {
  const harness = await court(t, true);
  const p = harness.setup(legend, 'live');
  // The opponent stands out of the way unless a test brings him in.
  harness.opponent!.setTranslation({ x: 12, y: restY, z: 6 }, true);
  if (at) harness.player.setTranslation({ x: at.x, y: restY, z: at.z }, true);
  harness.step(30);
  // A touch stick starts at its centre.
  input().setSkillAxis(0, 0, 'down');
  harness.step(1);
  const hold = (side: StickShotDirection) => {
    const vector = stickFor(p, side);
    input().setSkillAxis(vector.x, vector.z, 'change');
  };
  const letGo = () => input().setSkillAxis(0, 0, 'up');
  return { ...harness, p, hold, letGo };
}

for (const [side, kind] of [
  ['left', 'hookLeft'],
  ['right', 'hookRight'],
] as const)
  test(`RS held to the ${side} of the rim is a ${kind}: the recording carries him, it goes up from the green`, async (t) => {
    const { p, ball, step, hold, letGo } = await live(t);
    hold(side);
    step(HOLD);
    assert.equal(p.shotKind, kind);
    assert.equal(p.shotInput, 'stick');
    assert.equal(p.move?.clip, kind);
    assert.equal(p.move?.phase, 'raise');
    assert.equal(p.handling, 'hold');
    const start = { x: p.x, z: p.z, ball: ball.translation().y };
    step(GREEN);
    assert.ok(p.charge >= GREEN_START, `${p.charge} on the meter`);
    assert.ok(Math.hypot(p.x - start.x, p.z - start.z) > 0.2, 'the filmed steps move him');
    assert.ok(ball.translation().y > start.ball + 0.4, 'the ball goes up in his hands');
    letGo();
    step(1);
    assert.equal(duel.shots, 1);
    assert.equal(duel.fakes, 0);
    assert.equal(duel.ballState, 'shot');
    assert.equal(duel.flight.dunk, false);
    assert.equal(duel.flight.arc, config.shots.hookArc);
    assert.equal(p.move?.phase, 'release');
    // The follow-through plays out and hands the body back.
    for (let tick = 0; tick < 60 && p.move; tick++) step(1);
    assert.equal(p.move, null);
    assert.equal(p.shotKind, kind);
  });

test('RS held toward the rim is the classic shot, the same as the shot button', async (t) => {
  const { p, step, hold, letGo } = await live(t);
  hold('toward');
  step(HOLD);
  assert.equal(p.shotKind, 'jumper');
  assert.equal(p.move, null);
  step(GREEN);
  assert.ok(p.charge >= GREEN_START);
  letGo();
  step(1);
  assert.equal(duel.shots, 1);
  assert.equal(duel.flight.arc, config.shots.arcHeight);
});

test('RS held away from the rim outside the paint: one dribble, two steps back, then the shot', async (t) => {
  const { p, step, hold, letGo } = await live(t);
  assert.ok(p.x > 5.8, 'outside the paint');
  const before = distanceToRim(p);
  hold('back');
  step(HOLD);
  assert.equal(p.shotKind, 'stepBack');
  assert.equal(p.move?.clip, 'stepBack');
  assert.equal(p.move?.phase, 'steps');
  assert.equal(p.handling, 'dribble');
  let bounces = 0;
  for (let tick = 0; tick < 120 && p.move; tick++) {
    step(1);
    if (duel.ballControl.floorEvent) bounces++;
  }
  assert.equal(p.move, null);
  assert.equal(bounces, 1);
  assert.equal(p.shotKind, 'jumper');
  assert.equal(p.handling, 'hold');
  assert.ok(distanceToRim(p) > before + 0.15, `${distanceToRim(p) - before} m further out`);
  // Still held: the classic shot rises with the meter and goes up from the green.
  step(GREEN);
  assert.ok(p.charge >= GREEN_START);
  letGo();
  step(1);
  assert.equal(duel.shots, 1);

  // Let go during the steps, he finishes them and keeps the ball.
  const second = await live(t);
  second.hold('back');
  second.step(HOLD + 5);
  assert.equal(second.p.move?.phase, 'steps');
  second.letGo();
  for (let tick = 0; tick < 120 && second.p.move; tick++) second.step(1);
  second.step(GREEN);
  assert.equal(duel.shots, 0);
  assert.equal(duel.fakes, 0);
  assert.equal(duel.ballState, 'held');
  assert.equal(second.p.charge, 0);
});

test('RS held away from the rim in the paint is a floater: soft and high, never a dunk', async (t) => {
  const { p, step, hold, letGo } = await live(t, 'shaq', { x: 3.8, z: 0.4 });
  const before = distanceToRim(p);
  hold('back');
  step(HOLD);
  assert.equal(p.shotKind, 'floater');
  assert.equal(p.move?.clip, 'floater');
  step(GREEN);
  assert.ok(distanceToRim(p) < before - 0.3, 'the floater carries him in');
  letGo();
  step(1);
  assert.equal(duel.shots, 1);
  assert.equal(duel.flight.dunk, false);
  assert.equal(p.mode, 'shoot');
  assert.equal(duel.flight.arc, config.shots.floaterArc);
});

test('let go before the green is a shot fake: up with the ball and back down, nothing thrown', async (t) => {
  const { p, ball, opponent, step, hold, letGo } = await live(t);
  // A stick hook faked: the move stops and the ball comes back down to his hands.
  const resting = ball.translation().y;
  hold('left');
  step(HOLD + 12);
  assert.ok(p.charge > 0 && p.charge < GREEN_START);
  assert.ok(ball.translation().y > resting + 0.03, 'on its way up');
  letGo();
  step(1);
  assert.equal(duel.fakes, 1);
  assert.equal(duel.shots, 0);
  assert.equal(duel.ballState, 'held');
  assert.equal(duel.owner, 0);
  assert.equal(p.move, null);
  assert.equal(p.charge, 0);
  assert.equal(p.shotKind, 'jumper');
  assert.equal(p.handling, 'hold');
  // The fake goes on up to his forehead, plain to see, and straight back down.
  const fakeTicks = Math.ceil(FAKE_DURATION / dt);
  let top = 0;
  for (let tick = 0; tick < fakeTicks + 20; tick++) {
    step(1);
    top = Math.max(top, ball.translation().y);
  }
  const forehead = config.player.shaq.height - config.ball.foreheadOffset;
  assert.ok(top > resting + 0.35, `up ${(top - resting).toFixed(2)} m with the ball`);
  assert.ok(
    top > forehead - 0.25,
    `to his forehead: ${top.toFixed(2)} m of ${forehead.toFixed(2)}`,
  );
  assert.equal(p.fake, null, 'the fake is over');
  assert.ok(Math.abs(ball.translation().y - resting) < 0.01, 'back down in his hands');

  // The shot button: a tap is nothing (three make a smash), a held release before the green a
  // fake, from the green on a shot.
  input().setAction('actionA', true);
  step(3);
  input().setAction('actionA', false);
  step(30);
  assert.equal(duel.fakes, 1);
  input().setAction('actionA', true);
  step(18);
  assert.ok(p.charge >= config.shots.minHold && p.charge < GREEN_START);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.fakes, 2);
  assert.equal(duel.shots, 0);
  assert.equal(duel.ballState, 'held');

  // A defender close enough can bite on it, as on a jab, and freezes for a moment. (Presses
  // further apart than the smash's three-tap window.)
  opponent!.setTranslation({ x: p.x - 1.2, y: restY, z: p.z }, true);
  step(Math.ceil(config.player.smashTapWindow / dt) + 1);
  for (let fake = 0; fake < 5 && duel.bites === 0; fake++) {
    input().setAction('actionA', true);
    step(18);
    input().setAction('actionA', false);
    step(1);
    if (duel.bites === 0) step(40);
  }
  assert.ok(duel.bites > 0, 'the defender bit');
  assert.ok(duel.players[1].bite > 0);
  step(40);
  input().setAction('actionA', true);
  step(GREEN);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.shots, 1);
});

for (const via of ['button', 'stick'] as const)
  test(`let go early in the meter on the ${via === 'button' ? 'shot button' : 'stick toward the rim'}, the fake still shows: the ball goes up to his forehead and back down, and a step can only follow on its way down`, async (t) => {
    const { p, ball, step, hold, letGo, player } = await live(t);
    const resting = ball.translation().y;
    if (via === 'button') input().setAction('actionA', true);
    else hold('toward');
    // Early in the meter the filmed gather has hardly lifted the ball yet.
    step(via === 'button' ? 15 : HOLD + 10);
    assert.ok(p.charge >= config.shots.minHold && p.charge < 0.35, `${p.charge} on the meter`);
    assert.ok(ball.translation().y < resting + 0.1, 'hardly up yet');
    // He lets go with the left stick already on: the fake goes all the way up first.
    const away = worldToStick(1, 0);
    input().setAxis(away.x, away.z);
    if (via === 'button') input().setAction('actionA', false);
    else letGo();
    const start = { x: player.translation().x, z: player.translation().z };
    let top = 0;
    for (let tick = 0; tick < Math.ceil(config.shots.fake.up / dt) - 1; tick++) {
      step(1);
      top = Math.max(top, ball.translation().y);
      assert.equal(p.handling, 'hold', 'no dribble while the fake goes up');
    }
    assert.equal(duel.fakes, 1);
    assert.equal(duel.shots, 0);
    for (let tick = 0; tick < 4; tick++) {
      step(1);
      top = Math.max(top, ball.translation().y);
    }
    assert.ok(top > resting + 0.35, `up ${(top - resting).toFixed(2)} m with the ball`);
    // On its way down the stick takes him on: the dribble ends the fake.
    step(Math.ceil(config.shots.fake.down / dt) + 20);
    assert.equal(p.fake, null);
    assert.equal(p.handling, 'dribble');
    assert.ok(
      Math.hypot(player.translation().x - start.x, player.translation().z - start.z) > 0.2,
      'he goes',
    );
    assert.equal(duel.shots, 0);
  });

test('once the shot is away he holds only the follow-through: half a second later, the ball still in the air, R1 runs him and the jump button jumps him', async (t) => {
  const { p, step } = await live(t);
  p.energy = 100;
  input().setAction('actionA', true);
  step(GREEN + 3);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.shots, 1);
  assert.equal(p.mode, 'shoot');
  const away = worldToStick(1, 0);
  input().setAxis(away.x, away.z);
  input().setAction('sprint', true);
  step(Math.ceil(config.shots.followThrough / dt) + 2);
  assert.equal(duel.ballState, 'shot', 'the ball is still on its way');
  assert.equal(p.mode, 'idle', 'the follow-through is over');
  assert.equal(p.sprinting, true, 'R1 runs him');
  input().setAction('sprint', false);
  input().setAxis(0, 0);
  step(10);
  input().setAction('jump', true);
  step(2);
  input().setAction('jump', false);
  step(6);
  assert.notEqual(p.jump.phase, 'grounded', 'the jump button jumps him');
});

test('R1 locked on the phone as the shot goes is let go with it: the lock is off, he walks after the follow-through, and a new press runs him', async (t) => {
  const { p, step } = await live(t);
  p.energy = 100;
  // The phone's lock: the bridge holds sprint on for the R1 slot.
  input().setAction('sprint', true);
  useInputStore.setState({ sprintLatchedControl: 'r1' });
  step(2);
  const released = getSprintReleaseVersion();
  input().setAction('actionA', true);
  step(GREEN + 3);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.shots, 1);
  assert.equal(getSprintReleaseVersion(), released + 1, 'the touch bridge lets its lock go');
  assert.equal(input().sprint, false);
  assert.equal(input().sprintLatchedControl, null, 'the lock shows off');
  const away = worldToStick(1, 0);
  input().setAxis(away.x, away.z);
  step(Math.ceil(config.shots.followThrough / dt) + 2);
  assert.equal(p.mode, 'idle', 'the follow-through is over');
  assert.equal(p.sprinting, false, 'he walks');
  input().setAction('sprint', true);
  step(3);
  assert.equal(p.sprinting, true, 'a new press runs him');
});

test('R1 held on a gamepad through the shot runs him only once it is let go and pressed again; without R1 nothing is let go', async (t) => {
  const pads = connectPads(t);
  const { p, step } = await live(t);
  p.energy = 100;
  const r1 = createDefaultProfile().offense.gamepad.SPRINT;
  assert.ok(r1?.kind === 'button');
  const press = (down: boolean) => {
    pads[0].buttons[r1.index] = { pressed: down, value: down ? 1 : 0 };
  };
  const shoot = () => {
    input().setAction('actionA', true);
    step(GREEN + 3);
    input().setAction('actionA', false);
    step(1);
  };
  press(true);
  step(2);
  shoot();
  assert.equal(duel.shots, 1);
  const away = worldToStick(1, 0);
  input().setAxis(away.x, away.z);
  step(Math.ceil(config.shots.followThrough / dt) + 2);
  assert.equal(p.mode, 'idle');
  assert.equal(p.sprinting, false, 'R1 held through the shot does not run him');
  press(false);
  step(2);
  press(true);
  step(3);
  assert.equal(p.sprinting, true, 'pressed again, it runs him');
  // A shot with R1 up lets nothing go.
  press(false);
  input().setAxis(0, 0);
  step(Math.ceil(config.shots.flightDuration / dt) + 30);
  duel.owner = 0;
  duel.ballState = 'held';
  p.handling = 'hold';
  p.mode = 'idle';
  step(2);
  const released = getSprintReleaseVersion();
  shoot();
  assert.equal(duel.shots, 2);
  assert.equal(getSprintReleaseVersion(), released, 'no run, nothing to let go');
  assert.equal(p.sprintWait, false);
});

test('a short RS flick stays a dribble move, and a sustained side input uses the filmed hook on Chuck too', async (t) => {
  const { p, step, hold, letGo } = await live(t);
  const dribbles = duel.dribbles;
  hold('left');
  step(5);
  letGo();
  step(40);
  assert.equal(p.move, null);
  assert.equal(p.shotInput, null);
  assert.equal(duel.shots + duel.fakes, 0);
  assert.ok(duel.dribbles > dribbles, 'the flick is a dribble move');

  const chuck = await live(t, 'chuck');
  chuck.hold('left');
  chuck.step(HOLD + 3);
  assert.equal(chuck.p.shotKind, 'hookLeft');
  assert.equal(chuck.p.move?.clip, 'hookLeft');
  assert.ok(chuck.p.charge > 0);
});
