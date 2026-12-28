import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { torsoContact, torsoGap } from '../src/game/physics/bodyShape';
import { movementRequests } from '../src/game/entities/locomotionDebug';
import { connectPads, court, distance, dt, input, restY, worldToStick } from './helpers/court';

const { radius } = config.physics;
const skin = config.defense.hands.bodyContactSkin;
const ticks = (seconds: number) => Math.round(seconds / dt);

/**
 * Shaq with the ball at `from`, dribbling on the spot, and Chuck at `chuck` facing him: upright,
 * or set in his low stance on the second player's L1.
 */
async function meet(
  t: TestContext,
  from: { x: number; z: number },
  chuck: { x: number; z: number },
  stance: boolean,
) {
  const [, pad] = connectPads(t);
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  const o = duel.players[1];
  p.handling = 'dribble';
  player.setTranslation({ ...from, y: restY }, true);
  opponent!.setTranslation({ ...chuck, y: restY }, true);
  o.angle = Math.atan2(from.x - chuck.x, from.z - chuck.z);
  step(5);
  if (stance) {
    pad.buttons[4] = { pressed: true, value: 1 };
    step(2);
    pad.buttons[4] = { pressed: false, value: 0 };
    step(20);
    assert.equal(o.mode, 'post', 'Chuck is down in his stance');
  }
  const gap = () =>
    torsoGap(
      { ...player.translation(), angle: p.angle, legend: 'shaq' },
      { ...opponent!.translation(), angle: o.angle, legend: 'chuck' },
    );
  /** Shaq's stick, in world terms. */
  const drive = (x: number, z: number) => {
    const stick = worldToStick(x, z);
    input().setAxis(stick.x, stick.z);
  };
  return { p, o, player, opponent: opponent!, step, gap, drive };
}

test('a sprint is no bump while there is still air between the bodies: it waits for them to touch', async (t) => {
  // Away from the rim: Chuck has not closed Shaq's way to it, so he is not set against him.
  const { o, opponent, step, gap, drive } = await meet(t, { x: 4.6, z: 0 }, { x: 7, z: 0 }, false);
  const start = opponent.translation();
  input().setAction('sprint', true);
  drive(1, 0);
  let bumpedAt: number | null = null;
  for (let tick = 0; tick < ticks(2) && bumpedAt === null; tick++) {
    const before = gap(),
      bumps = duel.bumps;
    if (before > skin + 0.05)
      assert.ok(distance(opponent.translation(), start) < 0.001, `Chuck moved ${before} m away`);
    step(1);
    if (duel.bumps > bumps) bumpedAt = before;
  }
  assert.ok(bumpedAt !== null, 'the bodies met');
  assert.ok(bumpedAt <= skin + 0.05, `bumped ${bumpedAt.toFixed(3)} m apart`);
  // Chuck was not set: he takes the bump, rocked the way it goes.
  assert.ok(duel.time - o.nudgedAt < 0.05);
  assert.ok(Math.cos(o.nudgeYaw - Math.PI / 2) > 0.99, 'rocked back the way Shaq drove');
});

test('a sprint straight into a set defender’s chest is stopped: the driver takes the weight, the defender gives a short step', async (t) => {
  const { p, player, opponent, step, gap, drive } = await meet(
    t,
    { x: 7, z: 0 },
    { x: 4.6, z: 0 },
    true,
  );
  input().setAction('sprint', true);
  drive(-1, 0);
  const bumps = duel.bumps;
  let speed = 0;
  for (let tick = 0; tick < ticks(2) && gap() > 0.002; tick++) {
    step(1);
    speed = Math.max(speed, -player.linvel().x);
  }
  assert.ok(speed > 2, `he came in at ${speed.toFixed(2)} m/s`);
  const met = opponent.translation();
  step(ticks(0.1));
  assert.equal(duel.bumps, bumps + 1);
  assert.ok(duel.time - p.nudgedAt < 0.15, 'Shaq is rocked');
  assert.ok(Math.cos(p.nudgeYaw - Math.PI / 2) > 0.99, 'back the way he came');
  step(ticks(0.4));
  // Leaning on him now: he gets no further than a set defender gives.
  const leaning = opponent.translation();
  for (let tick = 0; tick < ticks(1.5); tick++) {
    step(1);
    assert.ok(
      -player.linvel().x <= config.defense.hands.pressureApproachSpeed + 0.05,
      `driving on at ${-player.linvel().x}`,
    );
    assert.ok(gap() < skin, 'still on him');
  }
  assert.equal(duel.bumps, bumps + 1, 'one bump for one drive');
  const step1 = distance(leaning, met),
    given = distance(opponent.translation(), met);
  assert.ok(step1 > 0.03 && step1 < 0.3, `a short step: ${step1.toFixed(2)} m`);
  assert.ok(given < 1, `the set defender gave ${given.toFixed(2)} m in 2 s`);
});

test('walking past a shoulder the bodies only rub: no bump, he keeps going the way his stick says', async (t) => {
  // Shaq comes past Chuck, who turns to face him: close enough for the torsos to brush.
  const offset = 0.68;
  const { p, o, player, opponent, step, gap, drive } = await meet(
    t,
    { x: 7, z: offset },
    { x: 4.6, z: 0 },
    false,
  );
  drive(-1, 0);
  const bumps = duel.bumps;
  let before = 0,
    closest = Infinity;
  for (let tick = 0; tick < ticks(1.5) && player.translation().x > 5.6; tick++) {
    step(1);
    before = -player.linvel().x;
  }
  const chuck = opponent.translation();
  for (let tick = 0; tick < ticks(1.5) && player.translation().x > 3.4; tick++) {
    step(1);
    closest = Math.min(closest, gap());
  }
  assert.ok(player.translation().x <= 3.4, 'he got past');
  assert.ok(closest < skin, `the torsos met: ${closest.toFixed(3)} m apart at the closest`);
  const v = player.linvel();
  assert.ok(-v.x > 0.85 * before, `on at ${(-v.x).toFixed(2)} of ${before.toFixed(2)} m/s`);
  assert.ok(Math.abs(v.z) < 0.3 * -v.x, 'still along his stick');
  const bent = player.translation().z - offset;
  assert.ok(bent > -0.01 && bent < 0.1, `his path bent ${bent.toFixed(3)} m`);
  assert.ok(distance(opponent.translation(), chuck) < 0.25, 'Chuck only brushed');
  assert.equal(duel.bumps, bumps, 'a walk is no bump');
  assert.ok(duel.touches <= 1, 'a brush is a touch at most');
  assert.ok(p.nudgedAt < 0 && o.nudgedAt < 0, 'nobody is rocked');
});

test('walking straight into a player only leans on him: no bump, no rock, slowly pushing on', async (t) => {
  const { p, o, player, opponent, step, gap, drive } = await meet(
    t,
    { x: 7, z: 0 },
    { x: 4.6, z: 0 },
    false,
  );
  drive(-1, 0);
  for (let tick = 0; tick < ticks(2) && gap() > skin; tick++) step(1);
  assert.ok(gap() <= skin, 'the bodies met');
  step(ticks(0.4));
  const leaning = opponent.translation();
  for (let tick = 0; tick < ticks(1); tick++) {
    step(1);
    assert.ok(gap() < skin, `still on him: ${gap().toFixed(3)} m`);
    assert.ok(
      -player.linvel().x <= config.player.walkContactSpeed + 0.05,
      `leaning in at ${(-player.linvel().x).toFixed(2)} m/s`,
    );
  }
  assert.equal(duel.touches, 1, 'his walk in is marked once, as a touch');
  assert.ok(duel.event.size < 1, 'with a small flash');
  const pushed = distance(opponent.translation(), leaning);
  assert.ok(
    pushed > 0.1 && pushed < config.player.walkContactSpeed,
    `pushed on ${pushed.toFixed(2)} m`,
  );
  assert.equal(duel.bumps, 0, 'a walk is no bump');
  assert.ok(p.nudgedAt < 0 && o.nudgedAt < 0, 'nobody is rocked');
  assert.ok(duel.time >= o.staggerUntil && duel.time >= p.staggerUntil, 'nobody staggers');
});

test('walking into a set defender’s chest he is stopped without a rock: he only leans on', async (t) => {
  const { p, o, player, opponent, step, gap, drive } = await meet(
    t,
    { x: 7, z: 0 },
    { x: 4.6, z: 0 },
    true,
  );
  drive(-1, 0);
  for (let tick = 0; tick < ticks(2) && gap() > skin; tick++) step(1);
  step(ticks(0.4));
  const met = opponent.translation();
  for (let tick = 0; tick < ticks(1); tick++) {
    step(1);
    assert.ok(
      -player.linvel().x <= config.defense.hands.pressureApproachSpeed + 0.05,
      `driving on at ${-player.linvel().x}`,
    );
    assert.ok(gap() < skin, 'still on him');
  }
  assert.ok(distance(opponent.translation(), met) < 0.5, 'the set defender gives little');
  assert.equal(duel.bumps, 0);
  assert.ok(p.nudgedAt < 0 && o.nudgedAt < 0, 'nobody is rocked');
});

test('backing into his guard, the bodies stay leaning while he presses: a new press is a new bump', async (t) => {
  const { p, player, opponent, step, gap, drive } = await meet(
    t,
    { x: 4.5, z: 0 },
    { x: 1.9, z: 4 },
    true,
  );
  // L1 with the ball: he turns his back to the rim. Then Chuck behind him, toward the rim.
  input().setAction('actionB', true);
  step(2);
  input().setAction('actionB', false);
  step(ticks(1));
  assert.equal(p.mode, 'post');
  const at = player.translation();
  opponent.setTranslation({ x: at.x - 2 * radius - 0.1, y: restY, z: at.z }, true);
  step(5);
  const bumps = duel.bumps;
  drive(-1, 0);
  step(ticks(1));
  assert.equal(duel.bumps, bumps + 1, 'his first press is a bump');
  for (let tick = 0; tick < ticks(2); tick++) {
    step(1);
    assert.ok(gap() < skin, `leaning: ${gap().toFixed(3)} m apart`);
  }
  assert.equal(duel.bumps, bumps + 1, 'steady pressure is no new bump');
  drive(0, 0);
  step(ticks(0.5));
  drive(-1, 0);
  step(ticks(0.3));
  assert.equal(duel.bumps, bumps + 2, 'the next press is');
});

/**
 * Shaq low in his stance behind Chuck, who holds the ball with his back to him, toward the rim:
 * Shaq's stick leans on him.
 */
/**
 * Shaq low in his stance behind Chuck, who holds the ball with his back to him: `offset` puts
 * Chuck that far along his shoulders off Shaq's middle. The stance assist is off unless given.
 */
async function guardPost(t: TestContext, offset = 0, assist = 0) {
  const was = config.defense.stanceAssist.strength;
  config.defense.stanceAssist.strength = assist;
  t.after(() => {
    config.defense.stanceAssist.strength = was;
  });
  const { player, opponent, setup, step } = await court(t, true);
  const p = setup('shaq', 'live');
  const o = duel.players[1];
  duel.owner = 1;
  o.handling = 'hold';
  player.setTranslation({ x: 7, y: restY, z: 0 }, true);
  opponent!.setTranslation({ x: 7 - 2 * radius - 0.05, y: restY, z: offset }, true);
  o.angle = -Math.PI / 2;
  step(2);
  input().setAction('actionB', true);
  step(1);
  input().setAction('actionB', false);
  step(1);
  assert.equal(p.mode, 'post', 'Shaq is down in his stance');
  const gap = () =>
    torsoGap(
      { ...player.translation(), angle: p.angle, legend: 'shaq' },
      { ...opponent!.translation(), angle: o.angle, legend: 'chuck' },
    );
  const drive = (x: number, z: number) => {
    const stick = worldToStick(x, z);
    input().setAxis(stick.x, stick.z);
  };
  return { p, o, player, opponent: opponent!, step, gap, drive };
}

test('low in his stance, leaning on the man with the ball moves him back slowly while the bodies stay together: one touch, no bump', async (t) => {
  const { o, opponent, step, gap, drive } = await guardPost(t);
  drive(-1, 0);
  for (let tick = 0; tick < ticks(1.5) && gap() > skin; tick++) step(1);
  assert.ok(gap() <= skin, 'the bodies met');
  const met = opponent.translation();
  const touches = duel.touches;
  for (let tick = 0; tick < ticks(2); tick++) {
    step(1);
    assert.ok(gap() < skin + 0.03, `leaning: ${gap().toFixed(3)} m apart`);
  }
  const pushed = met.x - opponent.translation().x;
  assert.ok(pushed > 0.35, `Chuck gave ${pushed.toFixed(2)} m in 2 s`);
  assert.ok(pushed < 1.2, `but only slowly: ${pushed.toFixed(2)} m`);
  assert.equal(duel.bumps, 0, 'a lean is no bump');
  assert.ok(duel.touches - touches <= 1, 'one press is one touch');
  assert.ok(o.nudgedAt > 0, 'Chuck felt the weight land');
});

/** Presses straight into Chuck's back until Shaq has support on him. */
function takeSupport(
  p: (typeof duel.players)[number],
  step: (ticks: number) => void,
  drive: (x: number, z: number) => void,
) {
  drive(-1, 0);
  for (let tick = 0; tick < ticks(1.5) && !p.supported; tick++) step(1);
  assert.ok(p.supported, 'leaning square on his back he has support');
}

test('low in his stance and leaning in at an angle, the side of his stick steps him along the man’s back, square on him and still leaning; nearly straight in it is all press', async (t) => {
  const { p, o, player, opponent, step, drive, gap } = await guardPost(t);
  takeSupport(p, step, drive);
  // 10 degrees off straight in: inside `support.slideAngle`, a press and nothing else.
  const start = player.translation();
  drive(-Math.cos(Math.PI / 18), Math.sin(Math.PI / 18));
  step(ticks(1));
  const slid = Math.abs(player.translation().z - start.z);
  assert.ok(slid <= 0.05, `slid ${slid.toFixed(3)} m along him in 1 s`);
  assert.ok(p.supported, 'nearly straight in is still a press');
  // Half into him, half along: he steps along his back, leaning on him the whole way.
  const from = player.translation(),
    met = opponent.translation();
  drive(-1, 1);
  for (let tick = 0; tick < ticks(0.25); tick++) {
    step(1);
    assert.ok(p.supported, 'still on his back');
    assert.ok(Math.abs(Math.sin(p.angle - o.angle)) < 0.05, 'square on his back');
    assert.ok(gap() < skin + 0.03, `leaning: ${gap().toFixed(3)} m apart`);
  }
  const along = player.translation().z - from.z;
  assert.ok(along > 0.15, `stepped ${along.toFixed(2)} m along him in 0.25 s`);
  assert.ok(opponent.translation().x < met.x, 'and his weight still moves the man back');
  // Mostly sideways he steps along him at once: the support ends, the stick has its way.
  drive(-0.2, 1);
  step(1);
  assert.equal(p.supported, false);
  const off = player.translation();
  step(ticks(0.5));
  assert.ok(player.translation().z - off.z > 0.4, 'he can still step round him');
});

for (const assist of [0, config.defense.stanceAssist.strength])
  for (const sprint of [false, true])
    for (const side of [1, -1])
      test(`a straight press ${sprint ? 'with R1 ' : ''}on a back ${side > 0 ? 'left' : 'right'} of his middle holds${assist ? ' (stance assist on)' : ''}: two seconds without sliding round the hip`, async (t) => {
        const { p, o, player, opponent, step, drive } = await guardPost(t, 0.15 * side, assist);
        if (sprint) input().setAction('sprint', true);
        takeSupport(p, step, drive);
        const start = player.translation(),
          met = opponent.translation();
        let widest = 0;
        for (let tick = 0; tick < ticks(2); tick++) {
          step(1);
          assert.ok(p.supported, 'the support holds while he presses');
          assert.equal(p.sliding, false);
          widest = Math.max(widest, Math.abs(player.translation().z - start.z));
        }
        // Measured on the court's own axis, after the physics: at most 5 cm along him.
        assert.ok(widest <= 0.05, `${widest.toFixed(3)} m along him`);
        // His chest is square on the back he leans on, and his weight moves the man back.
        assert.ok(Math.abs(Math.sin(p.angle - o.angle)) < 0.05, 'square on his back');
        const pushed = met.x - opponent.translation().x;
        assert.ok(pushed > 0.3 && pushed < 1.2, `Chuck gave ${pushed.toFixed(2)} m`);
        const offset = player.translation().z - opponent.translation().z;
        assert.ok(Math.abs(offset - (start.z - met.z)) < 0.03, `offset ${offset.toFixed(3)} m`);
      });

test('supported, the stick at rest or the swipe alone moves him nowhere, and nothing pulls him onto the man', async (t) => {
  const { p, player, step, drive } = await guardPost(t, 0.15);
  takeSupport(p, step, drive);
  step(ticks(0.5));
  drive(0, 0);
  // Only the brake of the press he was in carries on.
  step(ticks(0.3));
  const still = player.translation();
  step(ticks(1));
  assert.ok(distance(player.translation(), still) < 0.02, 'resting he stays');
  input().setAction('actionA', true);
  step(ticks(0.5));
  input().setAction('actionA', false);
  step(ticks(0.3));
  assert.ok(
    Math.abs(player.translation().z - still.z) < 0.02,
    `the swipe moved him ${(player.translation().z - still.z).toFixed(3)} m along him`,
  );
});

for (const sprint of [false, true])
  test(`supported, when the man steps away ${sprint ? 'with R1 held ' : ''}he goes on the way he pressed: he does not turn after him`, async (t) => {
    const { p, o, player, opponent, step, drive } = await guardPost(t);
    if (sprint) input().setAction('sprint', true);
    takeSupport(p, step, drive);
    step(ticks(0.3));
    const start = player.translation();
    // Chuck steps off to his side, out of the lean.
    o.vz = 4;
    let lost = false;
    for (let tick = 0; tick < ticks(0.8); tick++) {
      step(1);
      lost ||= !p.supported;
      assert.ok(
        Math.abs(player.translation().z - start.z) < 0.05,
        `followed him ${(player.translation().z - start.z).toFixed(3)} m`,
      );
    }
    assert.ok(lost, 'his support went with the man');
    assert.ok(opponent.translation().z - start.z > 0.5, 'Chuck got away');
    assert.ok(player.translation().x < start.x - 0.3, 'he carried on the way he pressed');
  });

for (const sprint of [false, true])
  test(`low between the man and the rim, with the man backing in at his shoulder, a step across the man’s way to the rim keeps its pace along him${sprint ? ' and R1 slides it' : ''}: he can still cut him off`, async (t) => {
    const { player, opponent, setup, step } = await court(t, true);
    const p = setup('shaq', 'live');
    const o = duel.players[1];
    duel.owner = 1;
    // Chuck backs in, his back to the rim, and has got as far as Shaq's shoulder.
    o.handling = 'dribble';
    o.mode = 'post';
    player.setTranslation({ x: 6, y: restY, z: 0 }, true);
    opponent!.setTranslation({ x: 6.45, y: restY, z: 0.5 }, true);
    o.angle = Math.PI / 2;
    step(2);
    input().setAction('actionB', true);
    step(1);
    input().setAction('actionB', false);
    step(1);
    assert.equal(p.mode, 'post', 'Shaq is down in his stance');
    const contact = torsoContact(
      { ...player.translation(), angle: p.angle, legend: 'shaq' },
      { ...opponent!.translation(), angle: o.angle, legend: 'chuck' },
    );
    assert.ok(contact.gap <= skin, `touching: ${contact.gap.toFixed(3)} m apart`);
    if (sprint) input().setAction('sprint', true);
    // Straight across Chuck's way to the rim, to his side: much of it goes into him.
    const across = worldToStick(0, 1);
    input().setAxis(across.x, across.z);
    step(1);
    assert.equal(p.sliding, sprint, sprint ? 'R1 slides him across' : 'no slide without R1');
    const pace =
      config.player.shaq.speed *
      config.player.postSpeed *
      (sprint ? config.defense.lateralSprint.speedMultiplier : 1);
    const { x, z } = movementRequests[0]!.worldVelocity;
    // Into him only at a lean's pace, the rest along him: most of the pace still goes across.
    assert.ok(z > 0.55 * pace, `across ${z.toFixed(2)} of ${pace.toFixed(2)} m/s`);
    assert.ok(
      x * contact.nx + z * contact.nz <= config.defense.hands.pressureApproachSpeed + 0.01,
      'into him no faster than a lean',
    );
  });
