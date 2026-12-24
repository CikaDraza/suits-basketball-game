import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { rightStickDebug } from '../src/game/input/rightStickDebug';
import { chestTarget, forearmContacts } from '../src/game/simulation/defensivePush';
import { connectPads, court, distance, dt, input, restY } from './helpers/court';

const hands = config.defense.hands;

/** Shaq faces a Chuck who stands with the ball, `gap` metres in front of him or behind his back. */
async function duelAt(t: TestContext, gap: number, behind = false) {
  connectPads(t); // a second player who does nothing, so the CPU cannot walk away
  const court1v1 = await court(t, true);
  const { player, setup, step } = court1v1,
    opponent = court1v1.opponent!;
  const p = setup('shaq', 'live');
  const o = duel.players[1];
  duel.owner = 1;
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
  const flickTwice = () => {
    for (const held of [true, false, true, false]) {
      stick(held);
      run(0.06);
    }
  };
  input().setSkillAxis(0, 0, 'down');
  step(2);
  return { p, o, opponent, place, run, stick, flickTwice };
}

test('a stick held next to the opponent pushes once per filmed repeat, weaker than the shove', async (t) => {
  const { p, o, opponent, run, stick } = await duelAt(t, 0.9);
  const hits: number[] = [];
  const start = opponent.translation();
  stick(true);
  run(hands.forearmCycle + hands.forearmContactEnd, 0, () => {
    if (duel.forearmPushes > hits.length) hits.push(duel.time - p.forearmSince!);
  });
  assert.equal(p.defenseHands, 'forearm');
  assert.equal(duel.defensePushes, 0);
  assert.equal(hits.length, 2);
  assert.ok(Math.abs(hits[0] - hands.forearmContactTime) < 2 * dt, `first push at ${hits[0]}`);
  assert.ok(Math.abs(hits[1] - hits[0] - hands.forearmCycle) < 2 * dt);
  assert.ok(o.nudgedAt > 0, 'his upper body rocks');
  assert.ok(o.staggerUntil < duel.time, 'but he keeps his feet and his controls');
  const nudged = distance(start, opponent.translation()) / hits.length;
  stick(false);
  run(0.1);
  assert.equal(p.forearmSince, null);

  const shoved = await duelAt(t, 0.9);
  const from = shoved.opponent.translation();
  shoved.flickTwice();
  shoved.run(hands.pushDuration);
  assert.equal(duel.defensePushes, 1);
  assert.equal(duel.forearmPushes, 0, 'two quick flicks never add a forearm push');
  const thrown = distance(from, shoved.opponent.translation());
  assert.ok(nudged > 0.08 && nudged < thrown * 0.6, `forearm ${nudged} m, shove ${thrown} m`);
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
  const { p, place, run, stick } = await duelAt(t, 0.9);
  for (const held of [true, false, true]) {
    stick(held);
    run(0.06);
  }
  const shovedAt = p.defensePushAt;
  assert.ok(duel.time - shovedAt < hands.pushDuration);
  run(hands.pushDuration - 0.1);
  assert.equal(p.forearmSince, null, 'the shove finishes first');
  assert.equal(p.defenseHands, 'up');
  place(0.9);
  run(0.2);
  assert.equal(p.defenseHands, 'forearm');
  assert.ok(p.forearmSince! >= shovedAt + hands.pushDuration - dt);
});

test('shoved in the back he stumbles on the way he was facing', async (t) => {
  const { o, opponent, run, flickTwice } = await duelAt(t, 0.9, true);
  const facing = o.angle,
    start = opponent.translation();
  flickTwice();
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
