import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { config, level, type Legend } from '../src/game/data/gameConfig';
import {
  afterDuelPhysicsStep,
  bodies,
  duel,
  resetDuel,
  sampleDuelSkillInput,
  tickDuel,
} from '../src/game/entities/Duel';
import { movementRequests } from '../src/game/entities/locomotionDebug';
import { rightStickDebug } from '../src/game/input/rightStickDebug';
import { PLAYER_COLLISION_GROUPS } from '../src/game/physics/ballCollision';
import { createMovementTransform } from '../src/game/simulation/coordinates';
import { useGameStore } from '../src/game/state/gameStore';
import { useHarnessStore } from '../src/game/state/harnessStore';
import { useInputStore } from '../src/game/state/inputStore';

const initialized = RAPIER.init();
const dt = 1 / config.physics.timestep;
const restY = config.physics.halfHeight + config.physics.radius;
const { worldToStick } = createMovementTransform(config.camera.inputAngle);
const input = () => useInputStore.getState();

async function court(t: TestContext, withOpponent = false) {
  await initialized;
  const world = new RAPIER.World({ x: 0, y: config.physics.gravity[1], z: 0 });
  world.timestep = dt;
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(16, 0.2, 14)
      .setTranslation(7, -0.2, 0)
      .setFriction(config.physics.floorFriction),
  );
  function spawn(legend: Legend) {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().lockRotations().setLinearDamping(config.physics.damping),
    );
    world.createCollider(
      RAPIER.ColliderDesc.capsule(config.physics.halfHeight, config.physics.radius)
        .setMass(config.player[legend].mass)
        .setFriction(0)
        .setCollisionGroups(PLAYER_COLLISION_GROUPS),
      body,
    );
    return body;
  }
  const player = spawn('shaq');
  const opponent = withOpponent ? spawn('chuck') : null;
  const ball = world.createRigidBody(RAPIER.RigidBodyDesc.dynamic().setCcdEnabled(true));
  world.createCollider(
    RAPIER.ColliderDesc.ball(config.ball.radius)
      .setSensor(true)
      .setFriction(0.4)
      .setRestitution(config.physics.ballRestitution),
    ball,
  );
  const previousGame = useGameStore.getState();
  const previousTestMode = useHarnessStore.getState().testMode;
  useHarnessStore.getState().setTestMode(true);
  bodies.players[0] = player;
  bodies.players[1] = opponent;
  bodies.ball = ball;
  t.after(() => {
    bodies.players[0] = null;
    bodies.players[1] = null;
    bodies.ball = null;
    useGameStore.setState(previousGame);
    useHarnessStore.getState().setTestMode(previousTestMode);
    input().flush();
    world.free();
  });

  function step(ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
      sampleDuelSkillInput();
      tickDuel(dt);
      world.step();
      afterDuelPhysicsStep(world);
    }
  }

  function setup(legend: Legend, scenario?: 'live' | 'movement') {
    useGameStore.setState({ screen: 'playing', legends: [legend, 'chuck'] });
    useGameStore
      .getState()
      .startSession(
        scenario === 'movement' ? { kind: 'training', drill: 'movement' } : { kind: 'duel' },
      );
    resetDuel(1200, scenario);
    player.setTranslation({ x: 5.9, y: restY, z: 0.5 }, true);
    step(10);
    return duel.players[0];
  }

  return { player, opponent, setup, step };
}

function close(actual: number, expected: number, tolerance = 0.001) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
}

function distance(a: { x: number; z: number }, b: typeof a) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

test('full Sprint drains by actual court travel, falls back at zero and recovers after release', async (t) => {
  const { player, setup, step } = await court(t);
  const { minZ, maxZ } = level.bounds;
  for (const legend of ['shaq', 'chuck'] as const) {
    const p = setup(legend, 'movement');
    player.setTranslation({ x: 7, y: restY, z: minZ }, true);
    input().setAction('sprint', true);
    step(Math.ceil(config.player.fumbleInterval / dt));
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
    close(Math.hypot(x, z), config.player[legend].speed * config.player.exhaustedSpeed);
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

test('a defender holding LS + Sprint leaves low stance on an actual miss, steers and contests the pickup', async (t) => {
  const pad = (index: number) => ({
    connected: true,
    index,
    id: `test-${index}`,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 10 }, () => ({ pressed: false, value: 0 })),
  });
  const p2Pad = pad(1);
  const previousPads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => [pad(0), p2Pad],
  });
  t.after(() => {
    if (previousPads) Object.defineProperty(navigator, 'getGamepads', previousPads);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  });
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  duel.owner = 1; // Start the possession with the shooter. Use the normal shot and rebound path.
  player.setTranslation({ x: 8.5, y: restY, z: 0.5 }, true);
  opponent!.setTranslation({ x: 12.5, y: restY, z: 0.5 }, true);
  const towardRim = worldToStick(-1, 0);
  input().setAction('sprint', true);
  input().setAction('actionB', true);
  input().setAxis(towardRim.x, towardRim.z);
  step(20);
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  assert.ok(Math.sin(p.angle) > 0.95);
  p2Pad.buttons[2] = { pressed: true, value: 1 };
  step(18);
  p2Pad.buttons[2] = { pressed: false, value: 0 };
  step(1);
  assert.equal(duel.ballState, 'shot');
  assert.equal(duel.flight.shooter, 1);
  assert.equal(duel.flight.made, false);
  for (let tick = 0; tick < 100 && duel.ballState === 'shot'; tick++) step(1);
  assert.equal(duel.ballState, 'loose');
  assert.equal(p.mode, 'post');
  assert.equal(p.sprinting, false);
  const before = p.angle;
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
  assert.equal(p.defenseHands, 'brace');
  assert.equal(p.sprinting, true);
  input().setSkillAxis(0, 0, 'up');
  step(1);
  for (let flick = 0; flick < 2; flick++) {
    const forward = rightStickDebug[0]!.screenForward;
    input().setSkillAxis(forward.x, forward.z, 'down');
    step(1);
    input().setSkillAxis(0, 0, 'up');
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
  assert.equal(p.mode, 'contest');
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

test('held Sprint changes real settled displacement by 2.5× and follows the existing direction', async (t) => {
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
    close(sprint.target / walk.target, 2.5, 1e-12);
    // The existing floor friction removes a small absolute speed per physics tick.
    const displacementRatio = sprint.distance / walk.distance;
    close(displacementRatio, 2.5, 0.05);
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

test('held Sprint and manual steering recover an actual missed-shot rebound', async (t) => {
  const { player, setup, step } = await court(t);
  const fighter = setup('shaq', 'live');
  const start = player.translation();
  input().setAction('sprint', true);
  input().setAction('actionA', true);
  step(18);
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

test('Sprint respects inbound, triple threat, shot, jump, defensive charge and input flush', async (t) => {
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
  assert.equal(fighter.sprinting, false);
  close(speed(), walk);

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
  step(30);
  assert.equal(fighter.mode, 'post');
  assert.equal(fighter.handling, 'dribble');
  assert.equal(fighter.sprinting, false);
  close(speed(), walk * config.player.postSpeed);
  input().setAction('actionA', true);
  step(18);
  assert.ok(fighter.charge > config.shots.minHold);
  assert.equal(fighter.sprinting, false);
  close(speed(), walk * config.player.postSpeed * config.player.chargingSpeed);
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
