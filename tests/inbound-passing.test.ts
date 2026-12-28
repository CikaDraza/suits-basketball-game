import assert from 'node:assert/strict';
import test from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { config, level } from '../src/game/data/gameConfig';
import { COURT, HOOP } from '../src/game/court/constants';
import { PLAYER_COLLISION_GROUPS } from '../src/game/physics/ballCollision';
import { inboundCatchTarget, protectedBallTarget } from '../src/game/simulation/ballHandling';
import { createInboundPassController } from '../src/game/simulation/inboundPassController';
import { createDuelState } from '../src/game/simulation/runtime';
import {
  ballisticVelocity,
  crossesDefenderReach,
  planInboundPass,
  type PassCall,
} from '../src/game/simulation/tacticalPass';

const court = {
  ...level.bounds,
  basket: level.hoop,
  boardX: COURT.BOARD_X,
  boardHalfWidth: HOOP.BOARD_W / 2,
};
const gravity = { x: 0, y: config.physics.gravity[1], z: 0 };
const settings = config.inbound.passing;
// The ball waits on the floor at the spot; the inbounder throws it from overhead.
const source = { ...level.inbound, y: settings.releaseHeight };
const receiver = { x: 5, y: 0.92, z: 1.5 };
const hands = { ...receiver, y: 1.45 };
const openDefender = { x: 3, y: 0.92, z: -1 };
const frontingDefender = { x: 5.05, y: 0.92, z: 3.4 };
const plan = (target = receiver, palms = hands, guard = openDefender) =>
  planInboundPass(
    source,
    target,
    palms,
    guard,
    config.player.chuck.height,
    gravity,
    court,
    settings,
  );

test('open inbound targets the exact live 3D hands and derives its velocity from that point', () => {
  for (const palms of [hands, { x: 8.1, y: 1.8, z: -2.2 }, { x: 3.1, y: 1.3, z: 3.7 }]) {
    const pass = plan({ ...palms, y: 0.92 }, palms)!;
    assert.equal(pass.type, 'chest');
    assert.deepEqual(pass.target, palms);
    for (const axis of ['x', 'y', 'z'] as const) {
      const destination =
        pass.source[axis] +
        pass.velocity[axis] * pass.duration +
        0.5 * gravity[axis] * pass.duration ** 2;
      assert.ok(Math.abs(destination - palms[axis]) < 1e-10);
    }
  }
  assert.notEqual(
    plan()!.velocity.x,
    plan({ x: 8, y: 0.92, z: 0 }, { x: 8, y: 1.45, z: 0 })!.velocity.x,
  );
});

test('close fronting selects a high lob, while basket-side defense keeps an open lane chest-high', () => {
  const lob = plan(receiver, hands, frontingDefender)!;
  assert.equal(lob.type, 'lob');
  assert.equal(lob.risky, false);
  assert.ok(lob.apex > config.player.chuck.height + settings.lobClearance);
  assert.ok(lob.apex > plan()!.apex + 1);
  assert.deepEqual(lob.aim, hands);
  assert.equal(plan(receiver, hands, { x: 2.8, y: 0.92, z: 0.7 })!.type, 'chest');
  assert.equal(
    plan(receiver, hands, { x: 5.2, y: 0.92, z: 5.8 })!.type,
    'chest',
    'A distant lane defender is not close fronting.',
  );
  assert.equal(lob.overSpotGuard, false);
});

/** A defender parked at the ball: on the line in front of it, beside it, a step inside. */
const spotGuards = [
  { x: source.x, y: 0.92, z: level.bounds.maxZ },
  { x: 6.4, y: 0.92, z: 7.2 },
  { x: 4.4, y: 0.92, z: 6.8 },
];

test('a defender parked at the ball gets a big lob over him, never a chest pass through him', () => {
  const ordinaryLob = plan(receiver, hands, frontingDefender)!;
  for (const guard of spotGuards) {
    assert.ok(Math.hypot(guard.x - source.x, guard.z - source.z) <= settings.spotGuardRadius);
    for (const palms of [hands, { x: 9.5, y: 1.4, z: 6.6 }, { x: 3.1, y: 1.3, z: 3.7 }]) {
      const lob = plan({ ...palms, y: 0.92 }, palms, guard)!;
      assert.equal(lob.type, 'lob');
      assert.equal(lob.overSpotGuard, true);
      assert.equal(lob.risky, false);
      assert.deepEqual(lob.aim, palms, 'The big lob still goes to the hands.');
      assert.ok(Math.abs(lob.apex - (Math.max(source.y, palms.y) + settings.spotLobRise)) < 1e-9);
      assert.ok(lob.apex > ordinaryLob.apex + 0.5);
    }
    // Deep paint stays a risky lob off the glass, so the rule cannot hand out free dunks.
    const deep = plan({ x: 1.6, y: 0.92, z: 0 }, { x: 1.6, y: 1.45, z: 0 }, guard)!;
    assert.equal(deep.risky, true);
    assert.equal(deep.overSpotGuard, true);
    assert.ok(deep.aim.x < COURT.BOARD_X);
  }
  const outside = plan(receiver, hands, {
    x: source.x,
    y: 0.92,
    z: source.z - settings.spotGuardRadius - 0.1,
  })!;
  assert.equal(outside.type, 'chest', 'One step off the spot the lane is open again.');
  assert.equal(outside.overSpotGuard, false);
});

test('only a denied lob in deep paint loses precision toward the physical backboard', () => {
  assert.ok(
    settings.deepPaintRadius >= config.shots.dunkRange,
    'The protected lob area must cover every instant-dunk position.',
  );
  const deep = { x: 1.6, y: 0.92, z: 0 };
  const guard = { x: 2.32, y: 0.92, z: 1.57 };
  const lob = plan(deep, { ...deep, y: 1.45 }, guard)!;
  assert.equal(lob.type, 'lob');
  assert.equal(lob.risky, true);
  assert.deepEqual(lob.target, { ...deep, y: 1.45 });
  assert.ok(lob.aim.x < COURT.BOARD_X);
  assert.ok(lob.aim.y >= HOOP.BOARD_BOTTOM && lob.aim.y <= HOOP.BOARD_BOTTOM + HOOP.BOARD_H);
  assert.equal(plan(deep, { ...deep, y: 1.45 }, { x: 0.5, y: 0.92, z: -1 })!.type, 'chest');
  assert.equal(plan({ x: 4, y: 0.92, z: 8 }, { x: 4, y: 1.45, z: 8 }), null);
});

test('3D sweeps detect a timed crossing between endpoints and reject a ball above reach', () => {
  const from = { x: 0, y: 1.6, z: 0 },
    to = { x: 10, y: 1.6, z: 0 };
  const previous = { x: 5, y: 0.92, z: -1 },
    current = { ...previous, z: 1 };
  assert.equal(crossesDefenderReach(from, to, previous, current, 0.35, 2.3, 0.7), true);
  assert.equal(
    crossesDefenderReach({ ...from, y: 4 }, { ...to, y: 4 }, previous, current, 0.35, 2.3, 0.7),
    false,
  );
  assert.equal(
    crossesDefenderReach(from, to, { ...previous, z: -2 }, { ...current, z: -1.8 }, 0.35, 2.3, 0.7),
    false,
  );
  assert.deepEqual(ballisticVelocity(from, { x: 1, y: 1.6, z: 0 }, 0.5, gravity), {
    x: 2,
    y: 4,
    z: 0,
  });
});

/** Palms of the side and raised-hand poses, measured on the rigs in local space. */
const measuredPalms = {
  shaq: { left: { x: 0.93, y: 1.79 }, right: { x: -0.96, y: 1.78 }, up: 2.54 },
  chuck: { left: { x: 0.84, y: 1.65 }, right: { x: -0.87, y: 1.64 }, up: 2.33 },
} as const;
const zero = () => ({ x: 0, y: 0, z: 0 });
/** Rapier keeps body positions in 32-bit floats. */
const near = (actual: { x: number; y: number; z: number }, expected: typeof actual) =>
  assert.ok(
    Math.hypot(actual.x - expected.x, actual.y - expected.y, actual.z - expected.z) < 1e-5,
    `${JSON.stringify(actual)} should equal ${JSON.stringify(expected)}`,
  );

test('a shown hand is met out to that side at shoulder height, or above the head', () => {
  for (const legend of ['shaq', 'chuck'] as const) {
    const palms = measuredPalms[legend];
    for (const angle of [0, Math.PI / 2, -2.2]) {
      const body = { x: 6, y: config.physics.halfHeight + config.physics.radius, z: 2 };
      // Facing (sin a, cos a), so the anatomical left is (cos a, -sin a).
      const local = (point: { x: number; y: number; z: number }) => ({
        x: (point.x - body.x) * Math.cos(angle) - (point.z - body.z) * Math.sin(angle),
        y: point.y,
        z: (point.x - body.x) * Math.sin(angle) + (point.z - body.z) * Math.cos(angle),
      });
      const left = local(inboundCatchTarget(legend, body, angle, false, 'left', zero()));
      const right = local(inboundCatchTarget(legend, body, angle, false, 'right', zero()));
      const up = local(inboundCatchTarget(legend, body, angle, false, 'up', zero()));
      for (const [hand, palm] of [
        [left, palms.left],
        [right, palms.right],
      ] as const) {
        assert.ok(Math.abs(hand.x - palm.x) < 0.05, `${legend} side reach ${hand.x}`);
        assert.ok(Math.abs(hand.y - palm.y) < 0.05, `${legend} side height ${hand.y}`);
      }
      assert.ok(Math.abs(up.x) < 1e-9 && Math.abs(up.y - palms.up) < 0.05);
      assert.ok(up.y > config.player[legend].height, 'Both hands above the head.');
      assert.deepEqual(
        inboundCatchTarget(legend, body, angle, true, null, zero()),
        protectedBallTarget(legend, body, angle, true, zero()),
        'No hand shown: the ball comes to the chest as before.',
      );
    }
  }
});

test('the shown hand decides the throw: up is a lob, a side a chest pass, but over a defender at the ball always the big lob', () => {
  const height = config.player.shaq.height;
  const up = { x: receiver.x, y: height * settings.callUpHeight, z: receiver.z };
  for (const guard of [openDefender, frontingDefender, ...spotGuards]) {
    const atBall = Math.hypot(guard.x - source.x, guard.z - source.z) <= settings.spotGuardRadius;
    const call = (palms: typeof hands, shown: PassCall) =>
      planInboundPass(
        source,
        receiver,
        palms,
        guard,
        config.player.chuck.height,
        gravity,
        court,
        settings,
        shown,
      )!;
    const over = call(up, 'up');
    assert.equal(over.type, 'lob');
    assert.equal(over.call, 'up');
    assert.deepEqual(over.aim, up, 'Over the top still lands in the raised hands.');
    assert.equal(over.overSpotGuard, atBall, 'Over a defender at the ball it is the big lob.');
    assert.ok(
      Math.abs(over.apex - (up.y + (atBall ? settings.spotLobRise : settings.lobRise))) < 1e-9,
    );
    for (const side of ['left', 'right'] as const) {
      const hand = { x: receiver.x + (side === 'left' ? 0.93 : -0.96), y: 1.79, z: receiver.z };
      const thrown = call(hand, side);
      assert.equal(
        thrown.type,
        atBall ? 'lob' : 'chest',
        `${side} hand against ${JSON.stringify(guard)}`,
      );
      assert.equal(thrown.call, side);
      assert.equal(thrown.overSpotGuard, atBall);
      assert.deepEqual(thrown.target, hand);
      assert.deepEqual(thrown.aim, hand, 'Over him or not, it goes to the hand shown.');
    }
  }
  // Up into deep paint is still the risky lob off the glass: no free dunks.
  const deep = { x: 1.6, y: 0.92, z: 0 };
  const deepUp = planInboundPass(
    source,
    deep,
    { ...deep, y: 2.5 },
    openDefender,
    2,
    gravity,
    court,
    settings,
    'up',
  )!;
  assert.equal(deepUp.risky, true);
});

const initialized = RAPIER.init();
async function fixture(
  target = receiver,
  guard = openDefender,
  passing: Partial<typeof settings> = {},
  call: PassCall | null = null,
) {
  await initialized;
  const world = new RAPIER.World(gravity);
  world.timestep = 1 / config.physics.timestep;
  const floor = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  floor.userData = { kind: 'floor' };
  world.createCollider(RAPIER.ColliderDesc.cuboid(16, 0.2, 14).setTranslation(7, -0.2, 0), floor);
  const board = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  board.userData = { kind: 'hoop', part: 'backboard' };
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.02, HOOP.BOARD_H / 2, HOOP.BOARD_W / 2)
      .setTranslation(COURT.BOARD_X - 0.014, HOOP.BOARD_BOTTOM + HOOP.BOARD_H / 2, 0)
      .setRestitution(0.55),
    board,
  );
  const players = [target, guard].map((position) => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(position.x, position.y, position.z),
    );
    world.createCollider(
      RAPIER.ColliderDesc.capsule(
        config.physics.halfHeight,
        config.physics.radius,
      ).setCollisionGroups(PLAYER_COLLISION_GROUPS),
      body,
    );
    return body;
  });
  const ball = world.createRigidBody(
    RAPIER.RigidBodyDesc.kinematicPositionBased()
      .setCcdEnabled(true)
      .setTranslation(source.x, source.y, source.z),
  );
  world.createCollider(
    RAPIER.ColliderDesc.ball(config.ball.radius)
      .setSensor(true)
      .setRestitution(config.physics.ballRestitution),
    ball,
  );
  const runtime = createDuelState(['shaq', 'chuck']);
  runtime.ballState = 'inbound';
  runtime.inboundStage = 'pass';
  runtime.owner = -1;
  let caught = -1;
  const controller = createInboundPassController({
    runtime,
    bodies: { players, ball },
    config: { ...config, inbound: { ...config.inbound, passing: { ...settings, ...passing } } },
    court,
    source,
    getCatchTarget: (slot, shown) =>
      shown
        ? inboundCatchTarget(
            runtime.players[slot].legend,
            players[slot].translation(),
            0,
            false,
            shown,
            {
              x: 0,
              y: 0,
              z: 0,
            },
          )
        : { ...players[slot].translation(), y: 1.45 },
    getPassCall: (slot) => (slot === 0 ? call : null),
    onPossession: (slot, intercepted) => {
      caught = slot;
      runtime.owner = slot;
      runtime.ballState = 'held';
      if (intercepted) runtime.interceptions++;
    },
    onMessage: () => {},
    onOutOfBounds: () => {
      runtime.ballState = 'inbound';
    },
  });
  function step(count = 1) {
    for (let index = 0; index < count; index++) {
      runtime.time += world.timestep;
      world.step();
      controller.afterPhysicsStep(world);
    }
  }
  return {
    world,
    players,
    ball,
    runtime,
    controller,
    step,
    get caught() {
      return caught;
    },
  };
}

test('Rapier carries an open chest pass to the hands without per-step translation writes', async () => {
  const game = await fixture();
  try {
    game.players[0].setTranslation({ x: 7, y: 0.92, z: 1 }, true);
    assert.equal(game.controller.launch(0), true);
    assert.deepEqual(game.runtime.inboundPass!.target, { x: 7, y: 1.45, z: 1 });
    assert.equal(game.ball.collider(0).isSensor(), false);
    assert.ok(game.ball.linvel().z < 0);
    for (let step = 0; step < 120 && game.runtime.ballState === 'pass'; step++) game.step();
    assert.equal(game.caught, 0);
    assert.equal(game.runtime.inboundPass!.outcome, 'caught');
    assert.equal(game.runtime.inboundPass!.type, 'chest');
  } finally {
    game.world.free();
  }
});

test('a normal lob clears a fronting defender and remains catchable', async () => {
  const game = await fixture(receiver, frontingDefender);
  try {
    game.runtime.players[1].prevR = true;
    game.runtime.players[1].interceptUntil = 10;
    game.controller.launch(0);
    let height = 0;
    for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) {
      game.step();
      height = Math.max(height, game.ball.translation().y);
    }
    assert.ok(height > 3.5);
    assert.equal(game.runtime.inboundPass!.type, 'lob');
    assert.equal(game.runtime.inboundPass!.risky, false);
    assert.equal(game.caught, 0);
  } finally {
    game.world.free();
  }
});

const camperRules = {
  'both rules': 'cannot take the big lob with R on its way up',
  'the zone alone': 'cannot take it at the ball even without the big-lob rule',
  'no rule': 'would reach it there without the zone and the big lob',
} as const;
for (const [rules, title] of Object.entries(camperRules)) {
  test(`a defender parked at the ball ${title}`, async () => {
    // The control (no rule) shows the ball leaves the spot inside his reach.
    const game = await fixture(
      receiver,
      spotGuards[0],
      rules === 'no rule' ? { interceptZone: Infinity } : {},
    );
    try {
      const guard = game.runtime.players[1];
      guard.prevR = true;
      guard.interceptUntil = 10;
      assert.equal(game.controller.launch(0), true);
      assert.equal(game.runtime.inboundPass!.overSpotGuard, true);
      game.runtime.inboundPass!.overSpotGuard = rules === 'both rules';
      let height = 0;
      for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) {
        game.step();
        height = Math.max(height, game.ball.translation().y);
      }
      const taken = rules === 'no rule';
      assert.equal(game.caught, taken ? 1 : 0);
      assert.equal(game.runtime.interceptions, taken ? 1 : 0);
      if (!taken) {
        assert.equal(game.runtime.inboundPass!.outcome, 'caught');
        assert.ok(height > 4.3, `The big lob peaked at ${height.toFixed(2)} m.`);
      }
    } finally {
      game.world.free();
    }
  });
}

test('a defender who leaves the ball for the receiver can still take the big lob on its way down', async () => {
  const game = await fixture(receiver, spotGuards[0]);
  try {
    const guard = game.runtime.players[1];
    guard.prevR = true;
    guard.interceptUntil = 10;
    game.controller.launch(0);
    game.step(10);
    assert.ok(game.ball.linvel().y > 0, 'He gets there while the ball still climbs.');
    game.players[1].setTranslation({ x: receiver.x + 0.3, y: 0.92, z: receiver.z + 0.7 }, true);
    for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
    assert.equal(game.caught, 1);
    assert.equal(game.runtime.inboundPass!.outcome, 'intercepted');
    assert.ok(game.ball.linvel().y < 0);
  } finally {
    game.world.free();
  }
});

test('a deep-paint lob physically rebounds off the Rapier board and cannot auto-catch or score', async () => {
  const game = await fixture({ x: 1.6, y: 0.92, z: 0 }, { x: 2.32, y: 0.92, z: 1.57 });
  try {
    game.controller.launch(0);
    assert.equal(game.runtime.inboundPass!.risky, true);
    for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
    assert.equal(game.runtime.inboundPass!.contact, 'backboard');
    assert.equal(game.runtime.inboundPass!.outcome, 'deflected');
    assert.equal(game.runtime.ballState, 'loose');
    assert.ok(game.ball.linvel().x > 0, 'The contact solver must reverse the inbound X velocity.');
    assert.equal(game.caught, -1);
    assert.deepEqual(game.runtime.score, [0, 0]);
  } finally {
    game.world.free();
  }
});

for (const attempt of ['timed', 'none', 'expired'] as const) {
  test(`a defender crossing near the receiver ${attempt === 'timed' ? 'intercepts with R' : 'cannot intercept with ' + attempt + ' R'}`, async () => {
    const game = await fixture();
    try {
      game.controller.launch(0);
      game.players[1].setTranslation({ x: 5.1, y: 0.92, z: 3.3 }, true);
      // R as the ball comes in, never, or long before it.
      while (game.runtime.ballState === 'pass' && game.ball.translation().z > 4.3) game.step();
      assert.equal(game.runtime.ballState, 'pass');
      game.runtime.players[1].prevR = attempt !== 'none';
      game.runtime.players[1].interceptUntil =
        attempt === 'timed'
          ? game.runtime.time + settings.interceptWindow
          : game.runtime.time - 0.01;
      for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
      assert.equal(game.caught, attempt === 'timed' ? 1 : 0);
      assert.equal(game.runtime.interceptions, attempt === 'timed' ? 1 : 0);
    } finally {
      game.world.free();
    }
  });
}

for (const call of ['left', 'right', 'up'] as const) {
  test(`a pass to the shown ${call} hand flies there over a fronting defender and is caught there`, async () => {
    const game = await fixture(receiver, frontingDefender, {}, call);
    try {
      assert.equal(game.controller.launch(0), true);
      const flight = game.runtime.inboundPass!;
      const hand = inboundCatchTarget('shaq', receiver, 0, false, call, zero());
      assert.equal(flight.call, call);
      assert.equal(flight.type, call === 'up' ? 'lob' : 'chest');
      near(flight.target, hand);
      for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
      assert.equal(game.caught, 0);
      assert.equal(flight.outcome, 'caught');
      const ball = game.ball.translation();
      assert.ok(
        Math.hypot(ball.x - hand.x, ball.y - hand.y, ball.z - hand.z) < 0.5,
        `Caught at the ${call} hand.`,
      );
    } finally {
      game.world.free();
    }
  });
}

test('a hand shown out over the line falls back to the chest pass', async () => {
  // Facing the inbounder at the far end line, his left hand would be off the court.
  const atLine = { x: level.bounds.maxX - 0.5, y: 0.92, z: 1.5 };
  const game = await fixture(atLine, openDefender, {}, 'left');
  try {
    assert.equal(game.controller.launch(0), true);
    assert.equal(game.runtime.inboundPass!.call, null);
    assert.equal(game.runtime.inboundPass!.type, 'chest');
    near(game.runtime.inboundPass!.target, { ...atLine, y: 1.45 });
  } finally {
    game.world.free();
  }
});

for (const read of [true, false]) {
  test(`a defender who ${read ? 'read the shown hand takes the pass there' : 'guessed the other hand cannot reach it'} with R`, async () => {
    const game = await fixture(receiver, openDefender, {}, 'left');
    try {
      game.controller.launch(0);
      // He steps in front of a hand, on the ball's side of it.
      const hand = inboundCatchTarget('shaq', receiver, 0, false, read ? 'left' : 'right', zero());
      game.players[1].setTranslation({ x: hand.x, y: 0.92, z: hand.z + 0.45 }, true);
      game.runtime.players[1].prevR = true;
      game.runtime.players[1].interceptUntil = 10;
      for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
      assert.equal(game.caught, read ? 1 : 0);
      assert.equal(game.runtime.inboundPass!.outcome, read ? 'intercepted' : 'caught');
    } finally {
      game.world.free();
    }
  });
}

test('a defender crossing the lane far from the receiver cannot cut the throw from up high', async () => {
  for (const interceptZone of [settings.interceptZone, Infinity]) {
    const game = await fixture(receiver, openDefender, { interceptZone });
    try {
      game.controller.launch(0);
      const lane = { x: 5.15, y: 0.92, z: 5.5 };
      assert.ok(Math.hypot(lane.x - receiver.x, lane.z - receiver.z) > settings.interceptZone + 1);
      game.players[1].setTranslation(lane, true);
      game.runtime.players[1].prevR = true;
      game.runtime.players[1].interceptUntil = 10;
      for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
      // The control: without the zone the same timed R takes it in the lane.
      const taken = interceptZone === Infinity;
      assert.equal(game.caught, taken ? 1 : 0);
      assert.equal(game.runtime.interceptions, taken ? 1 : 0);
    } finally {
      game.world.free();
    }
  }
});

test('a receiver cutting into dunk range after a safe lob launch cannot obtain an automatic catch', async () => {
  const game = await fixture({ x: 3.9, y: 0.92, z: 0 }, { x: 4.2, y: 0.92, z: 1.7 });
  try {
    game.controller.launch(0);
    assert.equal(game.runtime.inboundPass!.type, 'lob');
    assert.equal(game.runtime.inboundPass!.risky, false);
    // The new position is still inside catchRadius of the original target, but inside dunk range.
    game.players[0].setTranslation({ x: 3.4, y: 0.92, z: 0 }, true);
    for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) game.step();
    assert.equal(game.runtime.inboundPass!.risky, true);
    assert.notEqual(game.runtime.inboundPass!.outcome, 'caught');
    assert.equal(game.caught, -1);
    assert.deepEqual(game.runtime.score, [0, 0]);
  } finally {
    game.world.free();
  }
});

test('a hand shown beside a defender parked at the ball is thrown over him: he cannot take it there', async () => {
  // The receiver a short way in off the line, the guard on the line in front of the ball.
  const near = { x: 6.4, y: 0.92, z: 5.5 };
  for (const side of ['left', 'right'] as const) {
    const game = await fixture(near, spotGuards[0], {}, side);
    try {
      const guard = game.runtime.players[1];
      guard.prevR = true;
      guard.interceptUntil = 10;
      assert.equal(game.controller.launch(0), true);
      const pass = game.runtime.inboundPass!;
      assert.equal(pass.call, side);
      assert.equal(pass.type, 'lob', `${side}: over the man at the ball`);
      assert.equal(pass.overSpotGuard, true);
      let height = 0;
      for (let step = 0; step < 180 && game.runtime.ballState === 'pass'; step++) {
        game.step();
        height = Math.max(height, game.ball.translation().y);
      }
      assert.equal(game.runtime.interceptions, 0, `${side}: not his at the ball`);
      assert.equal(game.caught, 0, `${side}: into the hand shown`);
      assert.equal(pass.outcome, 'caught');
      assert.ok(height > 4, `${side}: the big lob peaked at ${height.toFixed(2)} m`);
    } finally {
      game.world.free();
    }
  }
});
