import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { config, type Legend } from '../src/game/data/gameConfig';
import { afterDuelPhysicsStep, bodies, duel, resetDuel, tickDuel } from '../src/game/entities/Duel';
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

async function court(t: TestContext) {
  await initialized;
  const world = new RAPIER.World({ x: 0, y: config.physics.gravity[1], z: 0 });
  world.timestep = dt;
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(16, 0.2, 14)
      .setTranslation(7, -0.2, 0)
      .setFriction(config.physics.floorFriction),
  );
  const player = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().lockRotations().setLinearDamping(config.physics.damping),
  );
  world.createCollider(
    RAPIER.ColliderDesc.capsule(config.physics.halfHeight, config.physics.radius)
      .setMass(config.player.shaq.mass)
      .setFriction(0)
      .setCollisionGroups(PLAYER_COLLISION_GROUPS),
    player,
  );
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
  bodies.ball = ball;
  t.after(() => {
    bodies.players[0] = null;
    bodies.ball = null;
    useGameStore.setState(previousGame);
    useHarnessStore.getState().setTestMode(previousTestMode);
    input().flush();
    world.free();
  });

  function step(ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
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

  return { player, setup, step };
}

function close(actual: number, expected: number, tolerance = 0.001) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
}

function distance(a: { x: number; z: number }, b: typeof a) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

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
