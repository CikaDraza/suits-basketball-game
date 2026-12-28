import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { torsoGap } from '../src/game/physics/bodyShape';
import { movementRequests } from '../src/game/entities/locomotionDebug';
import { useControlSettingsStore } from '../src/game/state/controlSettingsStore';
import { rightStickDebug } from '../src/game/input/rightStickDebug';
import { GREEN_END } from '../src/game/simulation/shotMotion';
import {
  close,
  connectPads,
  court,
  distance,
  dt,
  input,
  restY,
  worldToStick,
} from './helpers/court';

/** The shot button held past the green: a late release still goes up, without a green bonus.
 * Let go before the green it would only be a shot fake. */
const LATE_SHOT = Math.ceil((GREEN_END + 0.1) / dt);
/** Dribbling on the spot, a press waits out the jab's tap window before it moves him. */
const JAB_WAIT = Math.floor(config.handling.jabTapWindow / dt) + 1;

test('full Sprint drains by actual court travel, falls back at zero and recovers after release', async (t) => {
  const { player, setup, step } = await court(t);
  const { minZ, maxZ } = level.bounds;
  for (const legend of ['shaq', 'chuck'] as const) {
    const p = setup(legend, 'movement');
    player.setTranslation({ x: 7, y: restY, z: minZ }, true);
    input().setAction('sprint', true);
    step(Math.ceil(2.7 / dt));
    close(p.energy, config.player.energyMax);
    const direction = worldToStick(0, 1);
    input().setAxis(direction.x, direction.z);
    const start = player.translation();
    let ticks = 0;
    for (; ticks < 180 && p.energy > 0; ticks++) {
      const previous = p.energy;
      step(1);
      assert.ok(p.energy <= previous && p.energy >= 0);
      assert.ok(p.sprinting);
    }
    const traveled = distance(start, player.translation());
    assert.equal(p.energy, 0);
    close(traveled, config.movement.sprintDistance, 0.13);
    assert.ok(traveled < maxZ - minZ);
    t.diagnostic(
      `${legend} exhausted after ${traveled.toFixed(2)} m in ${(ticks * dt).toFixed(2)} s`,
    );
    step(24);
    assert.equal(p.sprinting, false);
    const { x, z } = movementRequests[0]!.worldVelocity;
    // Out of breath he walks as fast as ever: only the sprint is gone.
    close(Math.hypot(x, z), config.player[legend].speed);
    assert.equal(p.energy, 0);

    input().setAxis(0, 0);
    step(60);
    close(p.energy, config.player.recovery);
    assert.equal(p.sprinting, false);
    input().setAxis(-direction.x, -direction.z);
    step(10);
    assert.equal(p.sprinting, true);
    assert.ok(p.energy < config.player.recovery);
  }
});

test('walking keeps its normal drain and a blocked or stationary sprint burns no travel energy', async (t) => {
  const { player, setup, step } = await court(t);
  const p = setup('shaq', 'movement');
  const direction = worldToStick(0, 1);
  input().setAxis(direction.x, direction.z);
  step(30);
  close(p.energy, config.player.energyMax - 30 * dt * config.player.moveDrain);
  input().setAxis(0, 0);
  input().setAction('sprint', true);
  step(1);
  close(
    p.energy,
    config.player.energyMax - 30 * dt * config.player.moveDrain + dt * config.player.recovery,
  );
  step(30);
  close(p.energy, config.player.energyMax);
  player.setTranslation({ x: 7, y: restY, z: level.bounds.maxZ }, true);
  input().setAxis(direction.x, direction.z);
  step(120);
  close(p.energy, config.player.energyMax, 0.02);

  player.setTranslation({ x: 7, y: restY, z: 0 }, true);
  input().setAxis(direction.x * 0.3, direction.z * 0.3);
  const start = player.translation();
  const energy = p.energy;
  step(30);
  assert.ok(p.sprinting);
  const burn =
    (distance(start, player.translation()) * config.player.energyMax) /
    config.movement.sprintDistance;
  assert.ok(burn > 3);
  close(p.energy, energy - burn, 0.02);
});

test('opponent pickup after shooting from post allows upright walk and sprint away from a nearby handler', async (t) => {
  const { ball, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  opponent!.setTranslation({ x: 8.6, y: restY, z: 0.5 }, true);
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  assert.equal(p.mode, 'post');
  input().setAction('actionA', true);
  step(LATE_SHOT);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.ballState, 'shot');
  assert.equal(duel.owner, -1);
  assert.equal(p.mode, 'shoot');
  assert.equal(duel.flight.made, false);
  step(85);
  assert.equal(duel.ballState, 'loose');
  // Put the live rebound in the opponent's reach and let the normal pickup run.
  ball.setTranslation({ x: 9.25, y: 0.28, z: 0.5 }, true);
  ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
  for (let tick = 0; tick < 40 && duel.owner < 0; tick++) step(1);
  assert.equal(duel.owner, 1);
  assert.ok(duel.players[1].x - p.x < config.defense.guardRange);
  assert.equal(p.mode, 'idle');

  const away = worldToStick(-1, 0);
  input().setAxis(away.x, away.z);
  step(1);
  close(movementRequests[0]!.worldVelocity.x, -config.player.shaq.speed);
  // Between the handler and the rim he walks back to it at full pace, his chest on the man.
  const handler = duel.players[1];
  close(movementRequests[0]!.requestedYaw, Math.atan2(handler.x - p.x, handler.z - p.z));
  assert.equal(p.sprinting, false);
  input().setAction('sprint', true);
  step(1);
  assert.equal(p.mode, 'idle');
  assert.equal(p.sprinting, true);
  close(movementRequests[0]!.worldVelocity.x, -config.player.shaq.speed * 2.25);
  // Sprinting he runs face first.
  close(movementRequests[0]!.requestedYaw, -Math.PI / 2);
});

test('an intercepted inbound immediately clears the former receiver’s offensive post', async (t) => {
  const [, p2Pad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq');
  player.setTranslation({ x: 5, y: restY, z: 1.5 }, true);
  opponent!.setTranslation({ x: 2, y: restY, z: -2 }, true);
  input().setAction('actionB', true);
  step(1);
  assert.equal(p.mode, 'post');
  step(Math.ceil(config.inbound.positionTime / dt));
  input().setAction('inbound', true);
  step(1);
  assert.equal(duel.ballState, 'pass');
  assert.equal(p.mode, 'post');

  opponent!.setTranslation({ x: 5.1, y: restY, z: 4 }, true);
  p2Pad.buttons[2] = { pressed: true, value: 1 };
  for (let tick = 0; tick < 30 && duel.ballState === 'pass'; tick++) step(1);
  assert.equal(duel.inboundPass?.outcome, 'intercepted');
  assert.equal(duel.owner, 1);
  assert.equal(p.mode, 'idle');
});

test('in his stance sprint never stands a defender up: toward the man or back off him he keeps it at its pace, and only the stance button ends it', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1;
  const here = player.translation();
  opponent!.setTranslation(
    { x: here.x + 2 * config.physics.radius + 0.03, y: restY, z: here.z },
    true,
  );
  input().setAction('sprint', true);
  input().setAction('actionB', true);
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  const toward = worldToStick(1, 0);
  for (const [way, name] of [
    [1, 'toward him'],
    [-1, 'back off him'],
  ] as const) {
    input().setAxis(toward.x * way, toward.z * way);
    for (let tick = 0; tick < 20; tick++) {
      step(1);
      assert.equal(p.mode, 'post', `${name}: still in his stance`);
      assert.equal(p.sprinting, false, `${name}: no sprint out of it`);
      assert.equal(p.sliding, false, `${name}: no slide either`);
    }
  }
  const { x, z } = movementRequests[0]!.worldVelocity;
  close(Math.hypot(x, z), config.player.shaq.speed * config.player.postSpeed);
  assert.ok(x < 0, 'backing off');
  // Letting go of the press that put him in it keeps the stance; a press in it ends it.
  input().setAction('actionB', false);
  step(1);
  assert.equal(p.mode, 'post');
  input().setAction('actionB', true);
  step(1);
  assert.equal(p.mode, 'post');
  input().setAction('actionB', false);
  step(1);
  assert.equal(p.mode, 'idle');
  step(1);
  assert.equal(p.sprinting, true, 'up out of it, the held sprint runs him');
  close(
    movementRequests[0]!.worldVelocity.x,
    -config.player.shaq.speed * config.movement.sprintMultiplier,
  );
});

test('in his stance, sliding on R1 across, back and forward is one entry into it: only a new press of the stance button is a new one', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1;
  duel.ballState = 'held';
  player.setTranslation({ x: 7, y: restY, z: -1 }, true);
  opponent!.setTranslation({ x: 8.4, y: restY, z: 0 }, true);
  step(2);
  const before = p.stanceEntry;
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  step(1);
  assert.equal(p.mode, 'post');
  const entry = p.stanceEntry;
  assert.ok(entry > before, 'the press is an entry into the stance');
  input().setAction('sprint', true);
  for (const [x, z] of [
    [0, 1],
    [0, -1],
    [-1, 0],
    [1, 0],
    [0, 1],
  ] as const) {
    const stick = worldToStick(x, z);
    input().setAxis(stick.x, stick.z);
    for (let tick = 0; tick < 24; tick++) {
      step(1);
      assert.equal(p.mode, 'post');
      assert.equal(p.stanceEntry, entry, 'moving in it never enters it again');
    }
  }
  input().setAction('sprint', false);
  input().setAxis(0, 0);
  // Out with a press, and in with the next one: a new entry.
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  step(2);
  assert.equal(p.mode, 'idle');
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  step(1);
  assert.equal(p.mode, 'post');
  assert.ok(p.stanceEntry > entry);
});

test('low on a man backing into him, R1 still slides him across at the slide’s pace: he can cut the man off', async (t) => {
  const [, pad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  const o = duel.players[1];
  duel.owner = 1;
  duel.ballState = 'held';
  o.handling = 'dribble';
  // Chuck's back on Shaq's chest, a hair inside the skin the torsos touch at.
  const { torso } = config.physics;
  const touch =
    torso.shaq.halfDepth + torso.chuck.halfDepth + config.defense.hands.bodyContactSkin / 2;
  player.setTranslation({ x: 5, y: restY, z: 0 }, true);
  opponent!.setTranslation({ x: 5 + touch, y: restY, z: 0 }, true);
  p.angle = Math.PI / 2;
  o.angle = Math.PI / 2;
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  // Chuck backs into him.
  const back = worldToStick(-1, 0);
  pad.axes[0] = back.x;
  pad.axes[1] = -back.z;
  step(JAB_WAIT + 5);
  assert.ok(o.moveVX < -config.player.minMove, 'Chuck is backing in');
  input().setAction('sprint', true);
  const across = worldToStick(0, 1);
  input().setAxis(across.x, across.z);
  step(12);
  assert.equal(p.mode, 'post');
  assert.equal(p.sliding, true, 'the slide works on a man pressing into him');
  const { x, z } = movementRequests[0]!.worldVelocity;
  close(
    z,
    config.player.shaq.speed *
      config.player.postSpeed *
      config.defense.lateralSprint.speedMultiplier,
    0.01,
  );
  assert.ok(Math.abs(x) < 0.05);
});

test('lateral Sprint targets 2.5× low-stance speed and doubles its per-second drain', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  const measure = (side: number, magnitude: number, boost: boolean) => {
    const p = setup('shaq', 'live');
    duel.owner = 1;
    player.setTranslation({ x: 7, y: restY, z: -2 }, true);
    opponent!.setTranslation({ x: 7, y: restY, z: 4 }, true);
    input().setAction('actionB', true);
    step(1);
    input().setAction('actionB', false);
    input().setAction('sprint', boost);
    const stick = worldToStick(side, 0);
    input().setAxis(stick.x * magnitude, stick.z * magnitude);
    step(27);
    p.energy = 80;
    const energy = p.energy;
    let travel = 0;
    for (let tick = 0; tick < 8; tick++) {
      const previous = player.translation();
      step(1);
      travel += distance(previous, player.translation());
    }
    assert.equal(p.mode, 'post');
    assert.equal(p.sliding, boost);
    assert.equal(p.sprinting, false);
    close(movementRequests[0]!.requestedYaw, Math.atan2(7 - p.x, 4 - p.z));
    const { x, z } = movementRequests[0]!.worldVelocity;
    // His chest stays on the man, but the slide goes where the stick points, not round him.
    close(z, 0);
    assert.equal(Math.sign(x), side);
    return { travel, targetSpeed: Math.hypot(x, z), energyUsed: energy - p.energy };
  };
  for (const [side, magnitude] of [
    [-1, 1],
    [1, 0.75],
    [1, 0.3],
  ] as const) {
    const normal = measure(side, magnitude, false);
    const boost = measure(side, magnitude, true);
    close(normal.targetSpeed, config.player.shaq.speed * config.player.postSpeed * magnitude);
    close(boost.targetSpeed / normal.targetSpeed, 2.5);
    // The solver removes a small absolute amount of speed through floor friction.
    close(boost.travel / normal.travel, 2.5, magnitude > 0.5 ? 0.12 : 0.22);
    if (magnitude > config.player.drainThreshold) {
      close(normal.energyUsed / (8 * dt), 19);
      close(boost.energyUsed / normal.energyUsed, 2);
    } else {
      close(normal.energyUsed / (8 * dt), -config.player.slowRecovery);
      close(boost.energyUsed, normal.energyUsed);
    }
  }
  const p = duel.players[0];
  p.energy = 38 * dt;
  const stick = worldToStick(1, 0);
  input().setAxis(stick.x, stick.z);
  step(1);
  close(p.energy, 0);
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.sliding, false);
  assert.equal(p.sprintExhausted, true);
});

test('a moving handler can rotate a held slide through reversal and simultaneous RS', async (t) => {
  const [, pad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1;
  duel.players[1].handling = 'dribble';
  player.setTranslation({ x: 7, y: restY, z: -2 }, true);
  opponent!.setTranslation({ x: 7, y: restY, z: 2.5 }, true);
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  const right = worldToStick(1, 0);
  input().setAxis(right.x, right.z);
  input().setAction('sprint', true);
  pad.axes[0] = -right.x;
  pad.axes[1] = right.z;
  step(JAB_WAIT + 49);
  const facing = () => movementRequests[0]!.requestedYaw;
  assert.ok(opponent!.translation().x < 5.5, `handler x = ${opponent!.translation().x}`);
  assert.ok(player.translation().x > 9, `defender x = ${player.translation().x}`);
  assert.ok(
    Math.abs(Math.cos(facing())) < config.defense.lateralSprint.exitSideRatio,
    `yaw = ${facing()}`,
  );
  assert.equal(p.mode, 'post');
  assert.equal(p.sliding, true);

  input().setAxis(-right.x, -right.z);
  input().setSkillAxis(0, 0, 'down');
  step(1);
  const forward = rightStickDebug[0]!.screenForward;
  input().setSkillAxis(forward.x, forward.z, 'change');
  const slightlyOffReverse = worldToStick(-1, 0.08);
  input().setAxis(slightlyOffReverse.x, slightlyOffReverse.z);
  step(22);
  assert.equal(p.mode, 'post');
  assert.equal(p.sliding, true);
  assert.equal(p.defenseHands, 'up');
  // Reversed, the slide goes back the way the stick points: his chest stays on the handler, and
  // that no longer curls the slide round him.
  const asked = movementRequests[0]!.worldVelocity;
  close(Math.atan2(asked.z, -asked.x), Math.atan2(0.08, 1));
  const reverse = player.linvel();
  assert.ok(reverse.x < -1, `reverse velocity x = ${reverse.x}`);
  assert.ok(reverse.z > -0.05, `reverse velocity z = ${reverse.z}`);

  input().setSkillAxis(0, 0, 'up');
  // Straight back off the man the slide ends, but not the stance: he backs off in it.
  const retreat = worldToStick(-Math.sin(facing()), -Math.cos(facing()));
  input().setAxis(retreat.x, retreat.z);
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  assert.equal(p.sliding, false);
});

test('leaned on or not, R1 does not stand a low defender up: he stays in his stance at the man', async (t) => {
  const [, pad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1;
  duel.players[1].handling = 'dribble';
  // Chest to chest, a hair inside the skin the torsos touch at.
  const { torso } = config.physics;
  const gap =
    torso.shaq.halfDepth + torso.chuck.halfDepth + config.defense.hands.bodyContactSkin / 2;
  const placeAtContact = () => {
    player.setTranslation({ x: level.bounds.minX, y: restY, z: 0 }, true);
    opponent!.setTranslation({ x: level.bounds.minX + gap, y: restY, z: 0 }, true);
    p.angle = Math.PI / 2;
    duel.players[1].angle = -Math.PI / 2;
  };
  placeAtContact();
  input().setAction('actionB', true);
  step(1);
  const away = worldToStick(-1, 0);
  pad.axes[0] = away.x;
  pad.axes[1] = -away.z;
  step(JAB_WAIT + 5);
  const apart = () =>
    torsoGap(
      { ...player.translation(), angle: p.angle, legend: 'shaq' },
      { ...opponent!.translation(), angle: duel.players[1].angle, legend: 'chuck' },
    );
  assert.ok(duel.players[1].moveVX < -config.player.minMove);
  // He leans on him: a walk into him is no bump, but it presses.
  assert.ok(apart() <= config.defense.hands.bodyContactSkin, `${apart().toFixed(3)} m apart`);
  input().setAxis(away.x, away.z);
  input().setAction('sprint', true);
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  pad.axes.fill(0);
  step(30);
  // Still right there, and still low: only the stance button stands him up.
  assert.ok(apart() < config.physics.contactPadding, `${apart().toFixed(3)} m apart`);
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
});

test('physical Sprint routes default and custom holds, releases and disconnects by pad slot', async (t) => {
  const [p1Pad, p2Pad] = connectPads(t);
  const settings = useControlSettingsStore.getState();
  t.after(() => useControlSettingsStore.setState(settings));
  settings.resetBindings();
  settings.bindPad('defense', 'SPRINT', { kind: 'button', index: 7 });
  const { player, opponent, setup, step } = await court(t, true);
  const p1 = setup('shaq', 'live');
  p1.handling = 'dribble';
  const p2 = duel.players[1];
  opponent!.setTranslation({ x: 10, y: restY, z: 0.5 }, true);
  const move = worldToStick(0, 1);
  const press = (pad: typeof p1Pad, button: number, pressed = true) => {
    pad.buttons[button] = { pressed, value: Number(pressed) };
  };
  press(p2Pad, 7);
  step(1);
  assert.equal(duel.p2Human, true);
  assert.equal(p2.sprinting, false);
  for (const pad of [p1Pad, p2Pad]) pad.axes.splice(0, 2, move.x, -move.z);
  press(p1Pad, 5);
  const start = [player.translation(), opponent!.translation()];
  // Dribbling on the spot, his press first waits the tap window: let go in time it is a jab.
  step(JAB_WAIT + 16);
  assert.equal(p1.sprinting, true);
  assert.equal(p2.sprinting, true);
  assert.ok(player.translation().z > start[0].z + 0.4);
  assert.ok(opponent!.translation().z > start[1].z + 0.4);

  input().setAction('sprint', true);
  press(p1Pad, 5, false);
  press(p2Pad, 7, false);
  press(p2Pad, 5);
  step(1);
  assert.equal(p1.sprinting, true);
  assert.equal(p2.sprinting, false);
  input().setAction('sprint', false);
  step(1);
  assert.equal(p1.sprinting, false);
  press(p2Pad, 7);
  step(1);
  assert.equal(p2.sprinting, true);
  p2Pad.connected = false;
  step(1);
  assert.equal(duel.p2Human, false);
  assert.equal(p2.sprinting, false);
});

test('standard gamepad X contests while a low defender can still move and use RS', async (t) => {
  const [pad, shooterPad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1;
  opponent!.setTranslation({ x: p.x, y: restY, z: p.z + 4 }, true);
  pad.buttons[4] = { pressed: true, value: 1 };
  step(1);
  pad.buttons[4] = { pressed: false, value: 0 };
  pad.buttons[2] = { pressed: true, value: 1 };
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.stanceContest, true);
  const start = player.translation();
  const move = worldToStick(1, 0);
  pad.axes.splice(0, 2, move.x, -move.z);
  const forward = rightStickDebug[0]!.screenForward;
  pad.axes.splice(2, 2, forward.x, -forward.z);
  step(20);
  assert.ok(player.translation().x > start.x + 0.3);
  assert.equal(p.mode, 'post');
  assert.equal(p.stanceContest, true);
  assert.equal(p.defenseHands, 'up');
  assert.equal(duel.shots, 0);

  pad.axes.fill(0);
  step(20);
  assert.equal(p.defenseHands, 'none');
  // Shaq stands in Chuck's way to the rim, two metres in front of him.
  opponent!.setTranslation({ x: p.x + 2, y: restY, z: p.z }, true);
  shooterPad.buttons[2] = { pressed: true, value: 1 };
  step(LATE_SHOT);
  shooterPad.buttons[2] = { pressed: false, value: 0 };
  step(1);
  assert.equal(duel.flight.shooter, 1);
  assert.match(duel.message, /contest/i);

  pad.buttons[2] = { pressed: false, value: 0 };
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.stanceContest, false);
  assert.equal(p.defenseHands, 'none');
  assert.equal(duel.shots, 1);
});

test('a defender in low stance steers, sprints and contests the pickup after an actual miss', async (t) => {
  const [, p2Pad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1; // Start the possession with the shooter. Use the normal shot and rebound path.
  player.setTranslation({ x: 10.4, y: restY, z: 0.5 }, true);
  opponent!.setTranslation({ x: 12.5, y: restY, z: 0.5 }, true);
  const towardRim = worldToStick(-1, 0);
  input().setAction('actionB', true);
  step(20);
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  assert.ok(Math.sin(p.angle) > 0.95);
  input().setSkillAxis(0, 0, 'down');
  step(1);
  const contest = rightStickDebug[0]!.screenForward;
  input().setSkillAxis(contest.x, contest.z, 'change');
  step(1);
  assert.equal(p.mode, 'post');
  assert.equal(p.defenseHands, 'up');
  p2Pad.buttons[2] = { pressed: true, value: 1 };
  step(LATE_SHOT);
  p2Pad.buttons[2] = { pressed: false, value: 0 };
  step(1);
  assert.equal(duel.ballState, 'shot');
  assert.equal(duel.flight.shooter, 1);
  assert.equal(duel.flight.made, false);
  assert.match(duel.message, /Contested!/);
  input().setSkillAxis(0, 0, 'up');
  input().setAxis(towardRim.x, towardRim.z);
  for (let tick = 0; tick < 100 && duel.ballState === 'shot'; tick++) step(1);
  assert.equal(duel.ballState, 'loose');
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  const before = p.angle;
  input().setAction('sprint', true);
  step(1);
  assert.equal(p.mode, 'idle');
  assert.equal(p.sprinting, true);
  assert.notEqual(p.angle, before);
  assert.ok(Math.abs(p.angle - before) < 0.8);
  assert.equal(input().actionB, true);
  assert.equal(input().sprint, true);
  close(input().moveX, towardRim.x);
  close(input().moveZ, towardRim.z);
  assert.equal(duel.pickups, 0);
  step(12);
  assert.ok(p.moveVX < -config.player.shaq.speed);

  const away = worldToStick(1, 0);
  input().setAxis(away.x, away.z);
  step(26);
  assert.ok(
    Math.sin(p.angle) > 0.95,
    JSON.stringify({
      angle: p.angle,
      mode: p.mode,
      ball: duel.ballState,
      x: p.x,
      movement: movementRequests[0],
    }),
  );
  assert.ok(p.moveVX > config.player.shaq.speed);
  input().setSkillAxis(0, 0, 'down');
  step(1);
  const rsForward = rightStickDebug[0]!.screenForward;
  input().setSkillAxis(-rsForward.x, -rsForward.z, 'change');
  step(1);
  assert.equal(p.defenseHands, 'up', 'RS away from the man raises both hands');
  assert.equal(p.sprinting, true);
  input().setSkillAxis(0, 0, 'up');
  step(1);
  // The stance button is still held: sprint pressed twice more is the two-hand push.
  for (let press = 0; press < 2; press++) {
    input().setAction('sprint', false);
    step(1);
    input().setAction('sprint', true);
    step(1);
  }
  assert.ok(duel.time - p.defensePushAt < config.defense.hands.pushContactTime);
  assert.equal(p.sprinting, true);
  assert.equal(duel.defensePushes, 0);

  input().setAction('actionB', false);
  input().setAxis(0, 0);
  step(25);
  const still = player.translation();
  const aimed = movementRequests[0]!.requestedYaw;
  assert.ok(Math.cos(p.angle - aimed) > 0.98);
  step(6);
  close(distance(player.translation(), still), 0);
  assert.equal(duel.pickups, 0);

  input().setAction('actionA', true);
  step(1);
  // The button contests, but leaves his body to the stick as it was.
  assert.equal(p.mode, 'idle');
  assert.equal(p.stanceContest, true);
  for (let tick = 0; tick < 150 && duel.owner < 0; tick++) {
    const here = player.translation();
    const steer = worldToStick(duel.ball.x - here.x, duel.ball.z - here.z);
    input().setAxis(steer.x, steer.z);
    step(1);
  }
  assert.equal(duel.owner, 0);
  assert.equal(duel.pickups, 1);
  assert.equal(p.handling, 'hold');
  assert.equal(input().sprint, true);
});

test('held Sprint changes real settled displacement by 2.25× and follows the existing direction', async (t) => {
  const { player, setup, step } = await court(t);
  for (const legend of ['shaq', 'chuck'] as const) {
    const measure = (sprint: boolean) => {
      setup(legend, 'movement');
      input().setAction('sprint', sprint);
      const direction = worldToStick(1, 0);
      input().setAxis(direction.x, direction.z);
      step(30);
      const start = player.translation();
      step(18);
      const end = player.translation();
      close(end.z, start.z);
      assert.ok(end.x > start.x);
      const { moveVX, moveVZ } = duel.players[0];
      return { distance: end.x - start.x, target: Math.hypot(moveVX, moveVZ) };
    };
    const walk = measure(false);
    const sprint = measure(true);
    close(sprint.target / walk.target, 2.25, 1e-12);
    // The existing floor friction removes a small absolute speed per physics tick.
    const displacementRatio = sprint.distance / walk.distance;
    close(displacementRatio, 2.25, 0.05);
    t.diagnostic(`${legend} settled Rapier displacement ratio: ${displacementRatio.toFixed(4)}×`);

    input().setAction('sprint', false);
    step(24);
    const start = player.translation();
    step(12);
    close((player.translation().x - start.x) / 12, walk.distance / 18);

    input().setAction('sprint', true);
    input().setAxis(0, 0);
    step(30);
    const stopped = player.translation();
    step(30);
    close(distance(player.translation(), stopped), 0);
    assert.equal(duel.players[0].sprinting, false);
  }
});

test('the shot lets a held Sprint go; pressed again, it and manual steering recover an actual missed-shot rebound', async (t) => {
  const { player, setup, step } = await court(t);
  const fighter = setup('shaq', 'live');
  const start = player.translation();
  input().setAction('sprint', true);
  input().setAction('actionA', true);
  step(LATE_SHOT);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.shots, 1);
  assert.equal(duel.ballState, 'shot');
  assert.equal(duel.flight.made, false);
  step(85);
  assert.equal(duel.ballState, 'loose');
  assert.equal(duel.pickups, 0);
  assert.equal(duel.owner, -1);
  close(distance(player.translation(), start), 0);
  // The shot let Sprint go (the phone's lock with it): pressed again, it runs him to the ball.
  assert.equal(input().sprint, false, 'the shot let Sprint go');
  input().setAction('sprint', true);

  let ran = false;
  for (let tick = 0; tick < 90 && duel.owner < 0; tick++) {
    const here = player.translation();
    const direction = worldToStick(duel.ball.x - here.x, duel.ball.z - here.z);
    input().setAxis(direction.x, direction.z);
    step(1);
    ran ||=
      fighter.sprinting && Math.hypot(fighter.moveVX, fighter.moveVZ) > config.player.shaq.speed;
  }
  assert.equal(ran, true);
  assert.equal(duel.owner, 0);
  assert.equal(duel.pickups, 1);
  assert.equal(fighter.handling, 'hold');
});

test('Sprint runs at the inbound and respects triple threat, shot, jump, defensive charge and input flush', async (t) => {
  const { player, setup, step } = await court(t);
  const direction = worldToStick(1, 0);
  const move = () => input().setAxis(direction.x, direction.z);
  const speed = () => Math.hypot(duel.players[0].moveVX, duel.players[0].moveVZ);
  const walk = config.player.shaq.speed;

  let fighter = setup('shaq');
  input().setAction('sprint', true);
  move();
  step(30);
  assert.equal(duel.ballState, 'inbound');
  assert.equal(fighter.sprinting, true);
  close(speed(), walk * config.movement.sprintMultiplier);

  fighter = setup('shaq', 'live');
  input().setAction('sprint', true);
  move();
  step(1);
  assert.equal(fighter.handling, 'hold');
  close(speed(), 0);
  input().setAxis(0, 0);
  step(1);
  assert.equal(duel.jabs, 1);
  assert.equal(fighter.sprinting, false);
  input().setAction('actionB', true);
  input().setAction('handLeft', true);
  move();
  // He turns his back to the rim on one foot first, then walks in the post.
  step(30 + Math.ceil(Math.PI / config.shots.pivot.turnRate / dt));
  assert.equal(fighter.mode, 'post');
  assert.equal(fighter.handling, 'dribble');
  assert.equal(fighter.sprinting, false);
  close(speed(), walk * config.player.postSpeed);
  // His back is to the rim in the post: the held shot first turns him on the pivot foot.
  input().setAction('actionA', true);
  step(Math.ceil(config.shots.minHold / dt) + 1);
  assert.ok(fighter.shotPivot);
  assert.equal(fighter.charge, 0);
  assert.equal(fighter.sprinting, false);
  for (let tick = 0; tick < 60 && fighter.shotPivot; tick++) step(1);
  assert.equal(fighter.shotPivot, null);
  step(LATE_SHOT);
  assert.ok(fighter.charge > config.shots.minHold);
  assert.equal(fighter.sprinting, false);
  // Squared up with the ball gathered, he shoots from the spot.
  assert.ok(speed() < 0.05, `${speed()} m/s`);
  input().setAction('actionA', false);
  step(1);
  assert.equal(fighter.mode, 'shoot');
  assert.equal(duel.shots, 1);
  assert.equal(fighter.sprinting, false);

  fighter = setup('shaq', 'movement');
  input().setAction('sprint', true);
  input().setAction('jump', true);
  move();
  step(24);
  assert.equal(fighter.jump.phase, 'airborne');
  assert.equal(fighter.sprinting, false);
  close(speed(), walk);
  step(40);
  assert.equal(fighter.jump.phase, 'grounded');
  assert.equal(fighter.sprinting, true);
  input().flush();
  step(30);
  const stopped = player.translation();
  step(12);
  close(distance(player.translation(), stopped), 0);
  assert.equal(fighter.sprinting, false);

  fighter = setup('shaq', 'movement');
  input().setAction('sprint', true);
  move();
  step(30);
  input().setAction('chargeStance', true);
  step(4);
  assert.equal(fighter.chargeStance, true);
  assert.equal(fighter.sprinting, false);
  close(speed(), 0);
  input().setAction('chargeStance', false);
  step(1);
  input().setAction('chargeStance', true);
  step(12);
  assert.equal(fighter.mode, 'down');
  assert.equal(fighter.sprinting, false);
  close(speed(), 0);
});

test('out of breath he only loses the sprint: walking with the ball and without it he never stumbles, slows or fumbles', async (t) => {
  const { player, setup, step } = await court(t);
  const p = setup('shaq', 'live');
  input().setAction('handRight', true);
  step(1);
  input().setAction('handRight', false);
  const directions = [worldToStick(0, 1), worldToStick(0, -1)];
  let turns = 0;
  for (let tick = 0; tick < Math.ceil(10 / dt); tick++) {
    p.energy = 0;
    // Back and forth across the court, dribbling all the way.
    if (tick % Math.ceil(2 / dt) === 0) {
      const way = directions[turns++ % 2];
      input().setAxis(way.x, way.z);
    }
    input().setAction('sprint', tick % 2 === 0);
    step(1);
    assert.notEqual(p.mode, 'stun', `stunned at ${(tick * dt).toFixed(2)} s`);
    assert.equal(duel.owner, 0, `lost the ball at ${(tick * dt).toFixed(2)} s`);
    assert.equal(p.sprinting, false);
  }
  assert.equal(duel.fumbles, 0);
  input().setAction('sprint', false);
  const at = player.translation();
  step(30);
  const { x, z } = movementRequests[0]!.worldVelocity;
  close(Math.hypot(x, z), config.player.shaq.speed, 1e-6);
  assert.ok(distance(at, player.translation()) > 0.5, 'and walks on at his pace');
});

const seconds = (time: number) => Math.round(time / dt);
const toward = (from: { x: number; z: number }, to: { x: number; z: number }) =>
  Math.atan2(to.x - from.x, to.z - from.z);
const turnBetween = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));
const DEGREE = Math.PI / 180;

/** Shaq without the ball at `from`, Chuck holding it at `man`: the rim is at the low x end. */
async function guardScene(
  t: TestContext,
  from: { x: number; z: number },
  man: { x: number; z: number },
) {
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1;
  duel.players[1].handling = 'hold';
  player.setTranslation({ ...from, y: restY }, true);
  opponent!.setTranslation({ ...man, y: restY }, true);
  step(2);
  const drive = (x: number, z: number) => {
    const stick = worldToStick(x, z);
    input().setAxis(stick.x, stick.z);
  };
  return { p, player, opponent: opponent!, step, drive };
}

test('upright between the man and the rim, walking back he keeps his chest on the man: no L1, still upright', async (t) => {
  const { p, player, opponent, step, drive } = await guardScene(
    t,
    { x: 5.2, z: 0.3 },
    { x: 7, z: 0 },
  );
  drive(-1, 0);
  const start = player.translation();
  step(seconds(0.35));
  assert.equal(p.mode, 'idle', 'no stance without L1');
  assert.equal(p.guarding, true);
  assert.ok(start.x - player.translation().x > 0.4, 'he walked back toward the rim');
  const chest = () => turnBetween(p.angle, toward(player.translation(), opponent.translation()));
  assert.ok(Math.abs(chest()) < 12 * DEGREE, `chest ${(chest() / DEGREE).toFixed(1)}° off the man`);
  // Along the baseline he still faces the man.
  drive(0, 1);
  step(seconds(0.3));
  assert.ok(Math.abs(chest()) < 12 * DEGREE, `walking along: ${(chest() / DEGREE).toFixed(1)}°`);
  // The stick at rest: he stays where he is, still on the man.
  drive(0, 0);
  step(seconds(0.4));
  const rest = player.translation();
  step(seconds(0.5));
  assert.ok(distance(player.translation(), rest) < 0.01, 'a neutral stick moves him nowhere');
  assert.ok(Math.abs(chest()) < 12 * DEGREE);
  // Guarding him takes nothing from his sprint: R1 runs him to the rim, face first.
  input().setAction('sprint', true);
  drive(-1, 0);
  step(seconds(0.5));
  assert.equal(p.sprinting, true);
  assert.ok(
    Math.abs(turnBetween(p.angle, -Math.PI / 2)) < 12 * DEGREE,
    'running, he faces his run',
  );
});

test('with the man between him and the rim he goes after him face first, and R1 sprints him', async (t) => {
  const { p, step, drive } = await guardScene(t, { x: 8.2, z: 0 }, { x: 6, z: 1.2 });
  drive(-1, 0);
  step(seconds(0.3));
  assert.equal(p.guarding, false);
  assert.ok(Math.abs(turnBetween(p.angle, -Math.PI / 2)) < 8 * DEGREE, 'he faces where he goes');
  input().setAction('sprint', true);
  step(seconds(0.2));
  assert.equal(p.sprinting, true, 'R1 catches him up');
});

test('beside the man the guard stays as it was: a few centimetres never turn him round, and the turn is gradual', async (t) => {
  const { p, player, step } = await guardScene(t, { x: 5.2, z: 0 }, { x: 7, z: 0 });
  const place = (x: number, z: number) => {
    player.setTranslation({ x, y: restY, z }, true);
    step(2);
  };
  assert.equal(p.guarding, true, 'between him and the rim');
  place(7.03, 1.5);
  assert.equal(p.guarding, true, 'just level with him it holds');
  place(6.97, 1.5);
  assert.equal(p.guarding, true);
  place(7.4, 1.5);
  assert.equal(p.guarding, false, 'clearly behind him it ends');
  place(6.97, 1.5);
  assert.equal(p.guarding, false, 'level with him again it stays off');
  place(7.03, 1.5);
  assert.equal(p.guarding, false);
  // Past him again toward the rim, his chest comes round to the man step by step.
  place(5.6, 1.5);
  assert.equal(p.guarding, true);
  let widest = 0;
  for (let tick = 0; tick < seconds(0.5); tick++) {
    const before = p.angle;
    step(1);
    widest = Math.max(widest, Math.abs(turnBetween(before, p.angle)));
  }
  assert.ok(widest < Math.PI / 4, `${(widest / DEGREE).toFixed(1)}° in one step`);
});

for (const assist of [0, config.defense.stanceAssist.strength])
  test(`stepping into the stance near the man ${assist ? 'with' : 'without'} the assist: a neutral stick stays put${assist ? ', and a small error in the approach is taken out for a moment' : ', and the approach goes where the stick points'}`, async (t) => {
    const was = config.defense.stanceAssist.strength;
    config.defense.stanceAssist.strength = assist;
    t.after(() => {
      config.defense.stanceAssist.strength = was;
    });
    const { p, player, opponent, step, drive } = await guardScene(
      t,
      { x: 8.4, z: 0 },
      { x: 7, z: 0 },
    );
    const stance = () => {
      input().setAction('actionB', true);
      step(1);
      input().setAction('actionB', false);
    };
    stance();
    assert.equal(p.mode, 'post');
    const still = player.translation();
    step(seconds(0.3));
    assert.ok(distance(player.translation(), still) < 0.005, 'no stick, no step');
    // Up again, then in again coming at him 5° off.
    stance();
    step(2);
    assert.equal(p.mode, 'idle');
    const bearing = toward(player.translation(), opponent.translation());
    const off = bearing + 5 * DEGREE;
    drive(Math.sin(off), Math.cos(off));
    step(3);
    stance();
    const window = Math.floor(config.defense.stanceAssist.duration / dt);
    for (let tick = 0; tick < window - 1; tick++) {
      const { x, z } = movementRequests[0]!.worldVelocity;
      const heading = Math.atan2(x, z);
      const man = toward(player.translation(), opponent.translation());
      if (assist) close(turnBetween(heading, man), 0, 0.01);
      else close(turnBetween(heading, off), 0, 0.001);
      step(1);
    }
    step(seconds(0.1));
    // After its moment the stick has its own way again.
    const { x, z } = movementRequests[0]!.worldVelocity;
    close(turnBetween(Math.atan2(x, z), off), 0, 0.001);
    assert.equal(p.mode, 'post');
  });
