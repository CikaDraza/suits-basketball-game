import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { rightStickDebug } from '../src/game/input/rightStickDebug';
import { chestTarget, forearmContacts } from '../src/game/simulation/defensivePush';
import { connectPads, court, distance, dt, input, restY, worldToStick } from './helpers/court';

const hands = config.defense.hands;

/** Shaq faces a Chuck who stands with the ball, `gap` metres in front of him or behind his back. */
async function duelAt(t: TestContext, gap: number, behind = false, inbound = false) {
  const [, pad] = connectPads(t); // a second player who does nothing, so the CPU cannot walk away
  const court1v1 = await court(t, true);
  const { player, setup, step } = court1v1,
    opponent = court1v1.opponent!;
  const p = setup('shaq', inbound ? undefined : 'live');
  const o = duel.players[1];
  if (!inbound) duel.owner = 1;
  opponent.setTranslation({ x: 7, y: restY, z: 0 }, true);
  player.setTranslation({ x: 7, y: restY, z: -5 }, true);
  step(60); // he turns to the rim and stands
  const side = o.angle + (behind ? Math.PI : 0);
  const place = (distance: number) => {
    const { x, z } = opponent.translation();
    player.setTranslation(
      { x: x + Math.sin(side) * distance, y: restY, z: z + Math.cos(side) * distance },
      true,
    );
  };
  place(gap);
  p.angle = side + Math.PI;
  t.after(() => forearmContacts.fill(null));
  /** The renderer measures the arms in the game; here they reach the chest or stop `short`. */
  const run = (seconds: number, short = 0, each?: () => void) => {
    for (let tick = 0; tick < Math.round(seconds / dt); tick++) {
      const from = player.translation();
      const wrist = chestTarget({ ...o, ...opponent.translation() }, from, -short, {
        x: 0,
        y: 0,
        z: 0,
      });
      const mode = duel.time - p.defensePushAt < hands.pushDuration ? 'push' : p.defenseHands;
      forearmContacts[0] =
        mode === 'push' || mode === 'forearm'
          ? {
              time: duel.time,
              actor: { ...from, y: from.y - restY, angle: p.angle },
              mode,
              arms: [{ elbow: wrist, wrist }],
            }
          : null;
      step(1);
      each?.();
    }
  };
  const stick = (held: boolean) => {
    const { x, z } = held ? rightStickDebug[0]!.screenForward : { x: 0, z: 0 };
    input().setSkillAxis(x, z, held ? 'change' : 'up');
  };
  /** The stance button held while sprint is pressed twice: one two-hand shove. */
  const shove = () => {
    input().setAction('actionB', true);
    run(0.03);
    for (const held of [true, false, true, false]) {
      input().setAction('sprint', held);
      run(0.06);
    }
    input().setAction('actionB', false);
  };
  input().setSkillAxis(0, 0, 'down');
  step(2);
  /** Chuck's stick (the second pad), in world terms. */
  const drive = (x: number, z: number) => {
    const s = worldToStick(x, z);
    pad.axes[0] = s.x;
    pad.axes[1] = -s.z;
  };
  return { p, o, player, opponent, place, run, stick, shove, drive };
}

test('a stick held next to the opponent pushes once per filmed repeat, weaker than the shove', async (t) => {
  const { p, o, opponent, place, run, stick } = await duelAt(t, 0.9);
  const hits: number[] = [];
  let pushedOff = 0;
  stick(true);
  // Each push puts him out of reach: Shaq steps up after him for the next.
  for (const repeat of [0, 1]) {
    const start = opponent.translation();
    run(repeat === 0 ? hands.forearmContactEnd : hands.forearmCycle, 0, () => {
      if (duel.forearmPushes > hits.length) hits.push(duel.time - p.forearmSince!);
    });
    pushedOff = Math.max(pushedOff, distance(start, opponent.translation()));
    place(0.9);
  }
  assert.equal(p.defenseHands, 'forearm');
  assert.equal(duel.defensePushes, 0);
  assert.equal(hits.length, 2);
  assert.ok(Math.abs(hits[0] - hands.forearmContactTime) < 2 * dt, `first push at ${hits[0]}`);
  assert.ok(Math.abs(hits[1] - hits[0] - hands.forearmCycle) < 2 * dt);
  assert.ok(o.nudgedAt > 0, 'his upper body rocks');
  assert.ok(o.staggerUntil < duel.time, 'but he keeps his feet and his controls');
  const nudged = pushedOff;
  stick(false);
  run(0.1);
  assert.equal(p.forearmSince, null);

  const shoved = await duelAt(t, 0.9);
  const from = shoved.opponent.translation();
  shoved.shove();
  shoved.run(hands.pushDuration + hands.pushRecovery + 0.5);
  assert.equal(duel.defensePushes, 1);
  assert.equal(duel.forearmPushes, 0, 'the shove adds no forearm push');
  const thrown = distance(from, shoved.opponent.translation());
  // A repeat leans him off all the while the forearm touches, but stays well short of a shove.
  assert.ok(nudged > 0.25 && nudged < thrown * 0.7, `forearm ${nudged} m, shove ${thrown} m`);
});

test('his forearm on a driver holds him off before the chests meet; along it he slides by', async (t) => {
  const { o, player, opponent, run, stick, drive } = await duelAt(t, 0.9);
  stick(true);
  run(0.1);
  const toShaq = () => {
    const a = opponent.translation(),
      b = player.translation();
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    return { x: (b.x - a.x) / d, z: (b.z - a.z) / d };
  };
  const at = toShaq();
  drive(at.x, at.z);
  let fastest = 0;
  run(1, 0, () => {
    const v = opponent.linvel(),
      n = toShaq();
    fastest = Math.max(fastest, v.x * n.x + v.z * n.z);
  });
  assert.ok(
    fastest <= hands.pressureApproachSpeed + 0.05,
    `on the forearm he comes on at ${fastest.toFixed(2)} m/s`,
  );
  // Across the forearm, not into it: he goes by at his own pace.
  const n = toShaq();
  drive(-n.z, n.x);
  run(0.8);
  const v = opponent.linvel();
  const along = Math.abs(v.x * -n.z + v.z * n.x);
  assert.ok(along > 0.85 * config.player[o.legend].speed, `sliding by at ${along.toFixed(2)} m/s`);
});

test('a forearm that stops short of the chest moves nobody', async (t) => {
  const { p, opponent, run, stick } = await duelAt(t, 1.1);
  const start = opponent.translation();
  stick(true);
  run(hands.forearmCycle * 2, hands.forearmContactTolerance + 0.08);
  assert.equal(p.defenseHands, 'forearm');
  assert.equal(duel.forearmPushes, 0);
  assert.ok(distance(start, opponent.translation()) < 0.005);
});

test('forward raises both hands beyond reach or against a shot, and becomes a push on arrival', async (t) => {
  const { p, o, place, run, stick } = await duelAt(t, hands.forearmRange + 0.4);
  stick(true);
  run(0.3);
  assert.equal(p.defenseHands, 'up');
  place(1);
  run(0.1);
  assert.equal(p.defenseHands, 'forearm', 'the same held stick pushes once he is in reach');
  place(hands.forearmRange + 0.4);
  run(0.1);
  assert.equal(p.defenseHands, 'forearm', 'making room does not throw the hands up');
  stick(false);
  run(0.1);
  place(1);
  o.charge = 0.3;
  stick(true);
  run(0.05);
  assert.equal(p.defenseHands, 'up', 'a shot is contested with both hands');
  assert.equal(duel.forearmPushes, 0);
});

test('a stick still held after the shove starts one forearm push from its beginning', async (t) => {
  const { p, place, run, stick, shove } = await duelAt(t, 0.9);
  stick(true);
  run(0.06);
  assert.equal(p.defenseHands, 'forearm');
  shove();
  const shovedAt = p.defensePushAt;
  assert.ok(duel.time - shovedAt < hands.pushDuration);
  run(hands.pushDuration - 0.3);
  assert.equal(p.forearmSince, null, 'the shove finishes first');
  place(0.9);
  run(0.3);
  assert.equal(p.defenseHands, 'forearm');
  assert.ok(p.forearmSince! >= shovedAt + hands.pushDuration - dt);
});

test('a shove that lands throws his upper body back, then most of a metre of stumbling', async (t) => {
  const { o, opponent, run, shove } = await duelAt(t, 0.9);
  const from = opponent.translation(),
    facing = o.angle;
  shove();
  run(hands.pushDuration + hands.pushRecovery + 0.6);
  assert.equal(duel.defensePushes, 1);
  assert.ok(o.nudgedAt > 0, 'his upper body takes the hands');
  assert.ok(Math.cos(o.nudgeYaw - facing) < -0.9, 'back, the way the hands pushed');
  const thrown = distance(from, opponent.translation());
  assert.ok(thrown > 0.7 && thrown < 1.2, `thrown ${thrown.toFixed(2)} m`);
});

test('shoved in the back he stumbles on the way he was facing', async (t) => {
  const { o, opponent, run, shove } = await duelAt(t, 0.9, true);
  const facing = o.angle,
    start = opponent.translation();
  shove();
  let turned = 0;
  run(hands.pushDuration, 0, () => {
    turned = Math.max(turned, Math.abs(Math.sin((o.angle - facing) / 2)) * 2);
  });
  assert.equal(duel.defensePushes, 1);
  const { x, z } = opponent.translation();
  const ahead = (x - start.x) * Math.sin(facing) + (z - start.z) * Math.cos(facing);
  assert.ok(ahead > 0.2, `moved ${ahead} m ahead`);
  assert.ok(turned < 0.1, `turned ${turned} rad`);
});

/** Presses sprint once: down for a tap, then up. */
function tapSprint(run: (seconds: number) => void) {
  input().setAction('sprint', true);
  run(0.06);
  input().setAction('sprint', false);
  run(0.06);
}

test('the stance button held with sprint pressed twice shoves once; neither does it alone', async (t) => {
  const { p, o, run } = await duelAt(t, 0.9);
  const pushedAt = p.defensePushAt;
  tapSprint(run);
  tapSprint(run);
  assert.equal(p.defensePushAt, pushedAt, 'sprint twice without the stance button');
  input().setAction('actionB', true);
  run(0.05);
  tapSprint(run);
  run(hands.pushComboWindow);
  tapSprint(run);
  assert.equal(p.defensePushAt, pushedAt, 'presses further apart than the combo window');
  tapSprint(run);
  assert.ok(p.defensePushAt > pushedAt, 'the second quick press shoves');
  const shovedAt = p.defensePushAt;
  run(hands.pushContactEnd);
  assert.equal(duel.defensePushes, 1);
  assert.ok(o.staggerUntil > shovedAt, 'the hit breaks his step');
  input().setAction('actionB', false);
  run(0.1);
  assert.equal(p.defensePushAt, shovedAt, 'one combo, one shove');
});

test('on a phone, with no pad and RS untouched, the stance button and two sprint taps still shove', async (t) => {
  const { p, run, shove } = await duelAt(t, 0.9);
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] });
  // A new input session (a reset, an inbound) in which RS has not been touched yet.
  input().flush();
  run(0.1);
  const before = p.defensePushAt;
  shove();
  assert.ok(p.defensePushAt > before, 'the shove starts');
  run(hands.pushContactEnd);
  assert.equal(duel.defensePushes, 1, 'and lands');
});

test('holding the stance button is not the stance: a press toggles it, a hold only arms the shove', async (t) => {
  const { p, run, shove } = await duelAt(t, 2.5);
  const press = (seconds: number) => {
    input().setAction('actionB', true);
    run(seconds);
    input().setAction('actionB', false);
    run(0.05);
  };
  press(0.05);
  assert.equal(p.mode, 'post', 'a press steps into the stance');
  input().setAction('actionB', true);
  run(0.4);
  assert.equal(p.mode, 'post', 'held inside the stance he stays in it');
  input().setAction('actionB', false);
  run(0.05);
  assert.equal(p.mode, 'idle', 'let go without a shove, he stands up');
  press(0.05);
  assert.equal(p.mode, 'post');
  shove();
  run(0.05);
  assert.equal(p.mode, 'post', 'held for the shove he stays in the stance');
  assert.ok(duel.time - p.defensePushAt < hands.pushDuration);
});

test('a press and both sprint taps inside one slow frame shove from the stance and keep it', async (t) => {
  const { p, run } = await duelAt(t, 0.9);
  input().setAction('actionB', true);
  run(0.05);
  input().setAction('actionB', false);
  run(0.05);
  assert.equal(p.mode, 'post');
  const before = p.defensePushAt;
  input().setAction('actionB', true);
  for (const held of [true, false, true, false]) input().setAction('sprint', held);
  run(0.05);
  input().setAction('actionB', false);
  run(0.1);
  assert.equal(p.mode, 'post', 'the shove claimed the press, so letting go keeps the stance');
  assert.ok(p.defensePushAt > before, 'and the shove runs on');
  run(hands.pushContactEnd);
  assert.equal(duel.defensePushes, 1);
});

test('the inbound receiver without the ball seals and pushes off; a defender who slips away is missed', async (t) => {
  const { p, o, opponent, place, run, shove } = await duelAt(t, 0.9, false, true);
  assert.equal(duel.ballState, 'inbound');
  assert.equal(duel.inboundOwner, 0);
  shove();
  const shovedAt = p.defensePushAt;
  assert.ok(duel.time - shovedAt < hands.pushContactTime, 'the receiver may push off');
  assert.equal(p.mode, 'post', 'and keeps his seal');
  run(hands.pushContactEnd);
  assert.equal(duel.defensePushes, 1);
  assert.ok(o.staggerUntil > shovedAt);

  // Next time the defender is gone before the hands arrive: the shove misses.
  run(hands.pushCooldown);
  place(0.9);
  run(0.1);
  shove();
  const missedAt = p.defensePushAt;
  assert.ok(missedAt > shovedAt);
  const { x, z } = opponent.translation();
  opponent.setTranslation({ x: x + 2.5, y: restY, z }, true);
  run(hands.pushContactEnd);
  assert.equal(duel.defensePushes, 1, 'nobody was there to hit');
  assert.ok(o.staggerUntil < missedAt);
});

test('the ball carrier has nothing to push with', async (t) => {
  const { p, run, shove } = await duelAt(t, 0.9);
  duel.owner = 0;
  const pushedAt = p.defensePushAt;
  shove();
  run(0.1);
  assert.equal(p.defensePushAt, pushedAt);
  assert.equal(duel.defensePushes, 0);
});
