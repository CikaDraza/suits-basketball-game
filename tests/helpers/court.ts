import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { config, type Legend } from '../../src/game/data/gameConfig';
import {
  afterDuelPhysicsStep,
  bodies,
  duel,
  resetDuel,
  sampleDuelSkillInput,
  tickDuel,
} from '../../src/game/entities/Duel';
import { PLAYER_COLLISION_GROUPS } from '../../src/game/physics/ballCollision';
import {
  NO_COLLISION_GROUPS,
  TORSO_COLLISION_GROUPS,
  torsoShape,
} from '../../src/game/physics/bodyShape';
import { createMovementTransform } from '../../src/game/simulation/coordinates';
import { useGameStore } from '../../src/game/state/gameStore';
import { useHarnessStore } from '../../src/game/state/harnessStore';
import { useInputStore } from '../../src/game/state/inputStore';
import { useSceneStore } from '../../src/game/state/sceneStore';

const initialized = RAPIER.init();
export const dt = 1 / config.physics.timestep;
/**
 * The touch sticks are timed by performance.now, which in the game moves on with the court.
 * Here it moves a tick at a time too, so a press held for some ticks lasts that long.
 */
const clocks = new WeakMap<TestContext, { now: number }>();
function courtClock(t: TestContext) {
  let clock = clocks.get(t);
  if (!clock) {
    const started = { now: performance.now() };
    t.mock.method(performance, 'now', () => started.now);
    clocks.set(t, (clock = started));
  }
  return clock;
}
export const restY = config.physics.halfHeight + config.physics.radius;
export const { worldToStick } = createMovementTransform(config.camera.inputAngle);
export const input = () => useInputStore.getState();

/** The real simulation on a physical floor, without a renderer. */
export async function court(t: TestContext, withOpponent = false) {
  await initialized;
  const clock = courtClock(t);
  const world = new RAPIER.World({ x: 0, y: config.physics.gravity[1], z: 0 });
  world.timestep = dt;
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(16, 0.2, 14)
      .setTranslation(7, -0.2, 0)
      .setFriction(config.physics.floorFriction),
  );
  /** The arena's player: capsule first, then the torso and the guard of a ball held in front. */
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
    const shape = torsoShape(legend);
    const torso = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(shape.halfX, shape.halfY, shape.halfZ, shape.round)
        .setTranslation(0, shape.centerY, 0)
        .setDensity(0)
        .setFriction(0)
        .setCollisionGroups(TORSO_COLLISION_GROUPS),
      body,
    );
    const guard = world.createCollider(
      RAPIER.ColliderDesc.ball(config.ball.radius)
        .setDensity(0)
        .setFriction(0)
        .setCollisionGroups(NO_COLLISION_GROUPS),
      body,
    );
    return { body, torso, guard };
  }
  const shaq = spawn('shaq');
  const chuck = withOpponent ? spawn('chuck') : null;
  const player = shaq.body;
  const opponent = chuck?.body ?? null;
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
  const previousReady = useSceneStore.getState().ready;
  useHarnessStore.getState().setTestMode(true);
  // Without a renderer the scene counts as drawn, so the simulation runs.
  useSceneStore.setState({ ready: true });
  bodies.players[0] = player;
  bodies.players[1] = opponent;
  bodies.torsos[0] = shaq.torso;
  bodies.torsos[1] = chuck?.torso ?? null;
  bodies.ballGuards[0] = shaq.guard;
  bodies.ballGuards[1] = chuck?.guard ?? null;
  bodies.ball = ball;
  t.after(() => {
    bodies.players[0] = null;
    bodies.players[1] = null;
    bodies.torsos[0] = bodies.torsos[1] = null;
    bodies.ballGuards[0] = bodies.ballGuards[1] = null;
    bodies.ball = null;
    useGameStore.setState(previousGame);
    useHarnessStore.getState().setTestMode(previousTestMode);
    useSceneStore.setState({ ready: previousReady });
    input().flush();
    world.free();
  });

  function step(ticks: number) {
    for (let tick = 0; tick < ticks; tick++) {
      sampleDuelSkillInput();
      tickDuel(dt);
      world.step();
      afterDuelPhysicsStep(world);
      clock.now += dt * 1000;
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

  return { player, opponent, ball, setup, step, world };
}

export function close(actual: number, expected: number, tolerance = 0.001) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${actual} should equal ${expected}`);
}

export function distance(a: { x: number; z: number }, b: typeof a) {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

/** Two idle gamepads; a second one hands the opponent to a second player instead of the CPU. */
export function connectPads(t: TestContext) {
  const pad = (index: number) => ({
    connected: true,
    index,
    id: `test-${index}`,
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 10 }, () => ({ pressed: false, value: 0 })),
  });
  const p1Pad = pad(0);
  const p2Pad = pad(1);
  const previousPads = Object.getOwnPropertyDescriptor(navigator, 'getGamepads');
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => [p1Pad, p2Pad],
  });
  t.after(() => {
    if (previousPads) Object.defineProperty(navigator, 'getGamepads', previousPads);
    else Reflect.deleteProperty(navigator, 'getGamepads');
  });
  return [p1Pad, p2Pad] as const;
}
