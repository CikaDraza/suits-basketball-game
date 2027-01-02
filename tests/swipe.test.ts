import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { Quaternion, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ANIMATION_PATHS } from '../src/game/assets/manifest';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { createHandContactPose } from '../src/game/entities/handContactPose';
import { createImportedDefense } from '../src/game/entities/importedDefense';
import { createSwipeArm } from '../src/game/entities/swipeArm';
import { createDefaultProfile } from '../src/game/input/controlBindings';
import type { Fighter } from '../src/game/simulation/types';
import { connectPads, court, dt, input, restY, worldToStick } from './helpers/court';
import { loadCharacter } from './helpers/loadCharacter';

const swipe = config.defense.swipe;

/** A seed whose first draws of the duel's random numbers `wanted` accept, in turn. */
function seedFor(...wanted: ((draw: number) => boolean)[]) {
  for (let seed = 1; ; seed++) {
    let next = seed;
    if (
      wanted.every((accepts) => {
        next = (Math.imul(1664525, next) + 1013904223) >>> 0;
        return accepts(next / 4294967296);
      })
    )
      return seed;
  }
}
/** The draws that knock the ball away for good, and that only tip it back to its man. */
const away = (draw: number) => draw >= swipe.keepChance;
const tip = (draw: number) => draw < swipe.keepChance;

/**
 * Shaq guards Chuck, who has the ball `gap` metres in front of him (or with his back to him):
 * held at the chest, dribbled on the spot in `hand`, or, by a second player, going up for a shot.
 */
async function guard(
  t: TestContext,
  handling: 'hold' | 'dribble' | 'shot',
  { gap = 0.85, behind = false, hand = 1 } = {},
) {
  const pads = handling === 'shot' ? connectPads(t) : null;
  const court1v1 = await court(t, true);
  const { player, setup, step } = court1v1,
    opponent = court1v1.opponent!;
  const p = setup('shaq', 'live');
  const o = duel.players[1];
  duel.owner = 1;
  o.handling = handling === 'dribble' ? 'dribble' : 'hold';
  o.hand = hand;
  opponent.setTranslation({ x: 7, y: restY, z: 0 }, true);
  player.setTranslation({ x: 7, y: restY, z: -5 }, true);
  step(60); // he turns to the rim and stands
  const side = o.angle + (behind ? Math.PI : 0);
  const { x, z } = opponent.translation();
  player.setTranslation(
    { x: x + Math.sin(side) * gap, y: restY, z: z + Math.cos(side) * gap },
    true,
  );
  p.angle = side + Math.PI;
  step(10);
  if (pads) {
    // The second player holds the shot button: the ball goes up and the meter fills.
    const shoot = createDefaultProfile().offense.gamepad.ACTION_A;
    assert.ok(shoot?.kind === 'button');
    pads[1].buttons[shoot.index] = { pressed: true, value: 1 };
    step(10);
    assert.ok(o.charge > 0, 'Chuck is going up for the shot');
  }
  /** Steps until `done`, at most `seconds`; whether it came. */
  const until = (done: () => boolean, seconds = 2) => {
    for (let tick = 0; tick < Math.round(seconds / dt) && !done(); tick++) step(1);
    return done();
  };
  /** The swipes he starts in `seconds`, by hand, holding the button. */
  const swipes = (seconds: number, each?: () => void) => {
    const hands: number[] = [];
    let last: Fighter['swipe'] = p.swipe;
    for (let tick = 0; tick < Math.round(seconds / dt); tick++) {
      each?.();
      step(1);
      if (p.swipe && p.swipe !== last) hands.push(p.swipe.hand);
      last = p.swipe;
    }
    return hands;
  };
  assert.equal(duel.owner, 1);
  return { p, o, opponent, step, until, swipes };
}

test('the first swipe at a dribble only finds it: the second, at the same hand and spot, knocks it loose', async (t) => {
  const { p, until } = await guard(t, 'dribble');
  assert.equal(duel.ballControl.mode, 'dribble');
  const steals = duel.steals;
  const knock = seedFor(away);
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe !== null));
  const first = p.swipe!;
  assert.ok(until(() => first.hit));
  assert.equal(duel.owner, 1, 'the first swipe does not take it');
  assert.ok(p.swipeMark, 'it marks the hand and the spot');
  assert.ok(
    until(() => {
      duel.seed = knock;
      return p.swipe !== first && p.swipe !== null && p.swipe.hit;
    }),
  );
  assert.equal(duel.steals, steals + 1, 'the second one does');
  assert.notEqual(duel.owner, 1);
});

test('a dribble knocked away is slapped down into the court past the defender on the swiping hand’s side; the stripped man is off balance and the defender comes up with it, no button needed', async (t) => {
  const { p, o, step, until } = await guard(t, 'dribble');
  const steals = duel.steals;
  const knock = seedFor(away);
  input().setAction('actionA', true);
  let hand: number | null = null;
  assert.ok(
    until(() => {
      duel.seed = knock;
      if (p.swipe) hand = p.swipe.hand;
      return duel.steals > steals;
    }, 4),
  );
  // He lets go of the button: the ball he knocked away is his to take all the same.
  input().setAction('actionA', false);
  const from = { ...duel.ball };
  const v = { x: 0, y: 0, z: 0 };
  step(1);
  v.x = duel.ball.x - from.x;
  v.y = duel.ball.y - from.y;
  v.z = duel.ball.z - from.z;
  // Toward him, and past the side of the hand that swiped (+1 his left), down at the court.
  const toward = (p.x - from.x) * v.x + (p.z - from.z) * v.z;
  const side = Math.cos(p.angle) * v.x - Math.sin(p.angle) * v.z;
  assert.ok(toward > 0, `the ball heads toward the defender (${toward})`);
  assert.equal(Math.sign(side), hand === 0 ? 1 : -1, 'on the swiping hand’s side');
  assert.ok(v.y < 0, 'slapped down');
  const speed = Math.hypot(v.x, v.z) / dt;
  assert.ok(speed > 0.9 * swipe.knockSpeed, `knocked hard: ${speed.toFixed(2)} m/s`);
  assert.equal(duel.tips, 0);
  assert.ok(o.strippedUntil > duel.time, 'the dribbler is off balance');
  // Chuck, a CPU, would take any ball in reach: off balance he cannot, and Shaq gets there.
  let chuckHadIt = false;
  assert.ok(
    until(() => {
      chuckHadIt ||= duel.owner === 1;
      return duel.owner >= 0;
    }, 2),
  );
  assert.equal(chuckHadIt, false);
  assert.equal(duel.owner, 0, 'the defender recovered it');
});

test('half the time a swipe that knocks the dribble out of his hands only tips it: the ball comes back to him, slapped into the floor, and he is off balance a moment', async (t) => {
  const { p, o, until, step } = await guard(t, 'dribble');
  const steals = duel.steals,
    tips = duel.tips;
  const keep = seedFor(tip);
  input().setAction('actionA', true);
  let at = -1;
  assert.ok(
    until(() => {
      duel.seed = keep;
      if (duel.tips > tips && at < 0) at = duel.time;
      return duel.tips > tips;
    }, 4),
  );
  input().setAction('actionA', false);
  assert.equal(duel.steals, steals, 'no steal');
  assert.equal(duel.owner, 1, 'still his');
  assert.equal(duel.ballState, 'held');
  assert.equal(o.handling, 'dribble');
  assert.ok(duel.ballControl.phase < 0.1, 'the slap starts the ball on a new bounce');
  assert.ok(o.staggerUntil > duel.time, 'off balance');
  assert.ok(o.nudgedAt === duel.time, 'his upper body thrown along the slap');
  assert.equal(p.swipeMark, null, 'the next swipe starts over');
  // He dribbles on.
  step(Math.round(1 / dt));
  assert.equal(duel.owner, 1);
  assert.equal(duel.steals, steals);
});

test('a swipe that tips a ball going up for a shot knocks the shot off him: it never goes up, and the ball is his again', async (t) => {
  const { p, o, step, until } = await guard(t, 'shot');
  const keep = seedFor((draw) => draw < swipe.shotSlapChance, tip);
  const shots = duel.shots,
    tips = duel.tips;
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe !== null));
  const slap = p.swipe!;
  while (!slap.hit) {
    duel.seed = keep;
    step(1);
  }
  assert.equal(duel.tips, tips + 1);
  assert.equal(o.charge, 0, 'the shot is knocked off him');
  assert.equal(duel.owner, 1);
  assert.equal(duel.ballState, 'held');
  step(Math.round(0.5 / dt));
  assert.equal(duel.shots, shots, 'nothing went up');
});

test('a dribbler who moves the ball between the swipes keeps it, until he stops again', async (t) => {
  const { p, opponent, until } = await guard(t, 'dribble', { gap: 0.75 });
  const steals = duel.steals;
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe?.hit === true));
  const first = p.swipe!;
  // Half a metre along: he takes the ball away from the hand that went for it.
  const { x, y, z } = opponent.translation();
  opponent.setTranslation({ x, y, z: z + 0.45 }, true);
  assert.ok(until(() => p.swipe !== first && p.swipe !== null && p.swipe.hit));
  const second = p.swipe!;
  assert.equal(duel.steals, steals, 'the ball moved: the second swipe only finds it again');
  assert.equal(duel.owner, 1);
  // Standing on with it there, the third swipe takes it.
  const knock = seedFor(away);
  assert.ok(
    until(() => {
      duel.seed = knock;
      return p.swipe !== second && p.swipe !== null && p.swipe.hit;
    }),
  );
  assert.equal(duel.steals, steals + 1);
});

test('a dribbler who changes hands between the swipes keeps it, and the swipe goes for the other hand with the nearer arm', async (t) => {
  const { p, o, until, step } = await guard(t, 'dribble');
  const steals = duel.steals;
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe?.hit === true));
  const first = p.swipe!;
  const mark = p.swipeMark!;
  assert.ok(mark);
  input().setAction('actionA', false);
  o.hand = -o.hand;
  assert.ok(until(() => duel.ballControl.hand === o.hand && !duel.ballControl.crossing));
  assert.ok(until(() => p.swipe === null));
  input().setAction('actionA', true);
  step(1);
  const second = p.swipe!;
  assert.ok(second && second !== first);
  assert.ok(duel.time - mark.time < swipe.markFor, 'the mark still holds');
  assert.notEqual(second.hand, first.hand, 'the nearer arm: the ball is on his other side now');
  assert.ok(until(() => second.hit));
  assert.equal(duel.steals, steals, 'another hand: the swipe only finds it');
  assert.equal(duel.owner, 1);
});

test('the swipe at a dribble takes the arm on the ball’s side of him', async (t) => {
  for (const hand of [1, -1]) {
    await t.test(`dribbling with hand ${hand}`, async (t) => {
      const { p, until } = await guard(t, 'dribble', { hand });
      input().setAction('actionA', true);
      assert.ok(until(() => p.swipe !== null));
      const ball = duel.ball;
      // His left shoulder is on his left: (cos, −sin) of the way he faces.
      const left = (ball.x - p.x) * Math.cos(p.angle) - (ball.z - p.z) * Math.sin(p.angle);
      assert.ok(Math.abs(left) > 0.05, `the ball ${left.toFixed(2)} m to one side`);
      assert.equal(p.swipe!.hand, left > 0 ? 0 : 1);
    });
  }
});

test('a ball held facing him is swiped at with the right hand, then the left, and only rarely ripped', async (t) => {
  const { swipes } = await guard(t, 'hold');
  const keep = seedFor((draw) => draw > 0.5);
  input().setAction('actionA', true);
  const hands = swipes(swipe.duration * 3 + swipe.cooldown * 2 - dt * 3, () => (duel.seed = keep));
  assert.deepEqual(hands, [1, 0, 1]);
  assert.equal(duel.owner, 1);
  assert.ok(config.ai.stealChance * config.handling.holdStealFactor < 0.1);
});

test('a swipe takes its time, and the next one waits a moment after it', async (t) => {
  const { p, step } = await guard(t, 'hold');
  const keep = seedFor((draw) => draw > 0.5);
  input().setAction('actionA', true);
  const starts: number[] = [];
  let last: Fighter['swipe'] = null;
  for (let tick = 0; tick < Math.round(3 / dt); tick++) {
    duel.seed = keep;
    step(1);
    if (p.swipe && p.swipe !== last) starts.push(duel.time);
    last = p.swipe;
  }
  assert.ok(starts.length >= 2, `${starts.length} swipes`);
  assert.ok(swipe.duration >= 1, 'a swing the eye can follow');
  for (let k = 1; k < starts.length; k++)
    assert.ok(
      starts[k] - starts[k - 1] >= swipe.duration + swipe.cooldown - 1.5 * dt,
      `${(starts[k] - starts[k - 1]).toFixed(2)} s between swipes`,
    );
});

test('while he swipes he is all but rooted to the spot: the stick carries him at a quarter of his speed, and no sprint', async (t) => {
  const { p, step, until } = await guard(t, 'hold');
  const keep = seedFor((draw) => draw > 0.5);
  // Stepping off to his left, on a held sprint.
  const left = worldToStick(Math.cos(p.angle), -Math.sin(p.angle));
  input().setAxis(left.x, left.z);
  input().setAction('sprint', true);
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe !== null && p.swipe.time > 0.3));
  duel.seed = keep;
  const swiping = Math.hypot(p.moveVX, p.moveVZ);
  assert.equal(p.sprinting, false);
  assert.ok(
    swiping <= config.player.shaq.speed * swipe.moveScale + 0.01,
    `${swiping.toFixed(2)} m/s while swiping`,
  );
  // Done swiping, he goes again at his speed.
  input().setAction('actionA', false);
  assert.ok(until(() => p.swipe === null));
  step(Math.round(0.6 / dt));
  const free = Math.hypot(p.moveVX, p.moveVZ);
  assert.ok(free > 2 * swiping + 0.5, `${free.toFixed(2)} m/s after it`);
});

test('jumping out of a swipe cancels the pending hand contact', async (t) => {
  const { p, step, until } = await guard(t, 'hold');
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe !== null));
  input().setAction('actionA', false);
  input().setAction('jump', true);
  step(2);
  assert.notEqual(p.jump.phase, 'grounded');
  assert.equal(p.swipe, null);
  step(Math.ceil(swipe.hit / dt));
  assert.equal(duel.owner, 1);
});

test('the button does nothing while he holds the ball with his back to the defender outside a post-up', async (t) => {
  const { p, swipes } = await guard(t, 'hold', { behind: true });
  input().setAction('actionA', true);
  assert.deepEqual(swipes(1.5), []);
  assert.equal(p.swipe, null);
  assert.equal(duel.owner, 1);
});

test('a swipe slaps down at a ball going up for a shot and may knock it loose', async (t) => {
  const { p, o, step, until } = await guard(t, 'shot');
  const strip = seedFor((draw) => draw < swipe.shotSlapChance, away);
  const steals = duel.steals;
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe !== null));
  const slap = p.swipe!;
  assert.equal(slap.hand, 1, 'the right hand first');
  while (!slap.hit) {
    assert.ok(o.charge > 0, 'still going up');
    duel.seed = strip;
    step(1);
  }
  assert.equal(duel.steals, steals + 1);
  assert.notEqual(duel.owner, 1);
});

test('pressed as he starts up for his shot, the slap is on the ball before the CPU would let it go', async (t) => {
  const { p, o, step, until } = await guard(t, 'shot');
  const keep = seedFor((draw) => draw >= swipe.shotSlapChance);
  input().setAction('actionA', true);
  assert.ok(until(() => p.swipe !== null));
  const slap = p.swipe!,
    from = o.charge;
  while (!slap.hit) {
    duel.seed = keep;
    step(1);
  }
  // His meter fills a second a second: what it filled meanwhile is how long the slap took.
  const took = o.charge - from;
  assert.ok(took < config.ai.charge, `${took.toFixed(2)} s to the slap`);
});

test('Shaq’s swiping arm goes up in the stance’s filmed hands-up frame to his head, then its palm slaps down onto the ball and on toward his waist, the other arm spread out', async (t) => {
  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'CPUSwipe', loadTexture: async () => new Texture() }));
  const bytes = await readFile(`public/${ANIMATION_PATHS.defense}`);
  const source = await loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
  const defense = createImportedDefense(active.model, source.scene, source.animations);
  const hands = createHandContactPose(active.model, 'shaq');
  const arm = createSwipeArm(hands.arms);
  const forward = new Vector3(0, 0, 1);
  // A ball held at his chest in front of him, on his left (facing +z his left is +x).
  const ball = new Vector3(0.15, 1.2, 0.6);
  const top = ball.y + config.ball.radius;
  active.reset();
  active.model.updateWorldMatrix(true, true);
  const head = active.bones.Head.getWorldPosition(new Vector3()).y,
    waist = active.bones.Hips.getWorldPosition(new Vector3()).y;
  /** The left arm's swipe `time` seconds in at the ball `at`, as the character poses it. */
  const pose = (time: number, at = ball) => {
    active.reset();
    const weight = arm.weight(time);
    defense.poseFrame('spread', weight, 1);
    defense.poseFrame('overhead', weight * arm.raised(time), 0);
    active.model.updateWorldMatrix(true, true);
    // Untouched bones keep their numbers exactly (a filmed rest pose is not quite unit length).
    const kept = ['RightArm', 'RightForeArm', 'RightHand', 'LeftShoulder'].map((name) => ({
      name,
      quaternion: active.bones[name].quaternion.toArray(),
    }));
    arm.solve(0, time, at, forward, head, waist);
    active.model.updateWorldMatrix(true, true);
    for (const { name, quaternion } of kept)
      assert.deepEqual(active.bones[name].quaternion.toArray(), quaternion, `${name} as posed`);
    const socket = hands.arms[0].socket;
    return {
      palm: socket.getWorldPosition(new Vector3()),
      down: -new Vector3(0, 0, 1).applyQuaternion(socket.getWorldQuaternion(new Quaternion())).y,
    };
  };
  const swipe = config.defense.swipe;
  assert.equal(arm.weight(swipe.slapFrom), 1);
  assert.equal(arm.weight(swipe.hit), 1);
  const up = pose(swipe.slapFrom),
    on = pose(swipe.hit);
  assert.ok(up.palm.y > top + 0.3, `up above the ball first: ${(up.palm.y - top).toFixed(2)} m`);
  assert.ok(up.palm.y > head - 0.05, `up at his head: ${(up.palm.y - head).toFixed(2)} m`);
  assert.ok(up.palm.y - on.palm.y > 0.25, `then down: ${(up.palm.y - on.palm.y).toFixed(2)} m`);
  assert.ok(on.palm.distanceTo(arm.target) < up.palm.distanceTo(arm.target) + 1e-9);
  assert.ok(Math.abs(arm.target.y - top) < 1e-9, 'onto the top of the ball');
  assert.ok(on.palm.x > 0, 'with the arm on the ball’s side');
  assert.ok(up.down > 0.9 && on.down > 0.9, 'palm down');
  // A ball raised for a shot: slapped at its height, and the palm goes on down toward his waist.
  const raised = new Vector3(0.15, 2, 0.45),
    raisedTop = raised.y + config.ball.radius;
  const slap = pose(swipe.hit, raised);
  assert.ok(Math.abs(arm.target.y - raisedTop) < 1e-9, 'onto the raised ball');
  const through = pose((swipe.hit + swipe.duration) / 2, raised);
  assert.ok(
    arm.target.y < raisedTop - (raisedTop - waist) / 2 + 1e-9,
    `halfway on toward his waist: ${arm.target.y.toFixed(2)} m`,
  );
  assert.ok(through.palm.y < slap.palm.y - 0.15, 'the palm swings on down through the ball');
  // Before and after the swipe the arm is the character's own.
  assert.equal(arm.weight(0), 0);
  assert.equal(arm.weight(swipe.duration), 0);
});

test('out of reach of the ball the button leaves his body alone: running, he keeps his speed, his way and his facing, and goes on into the swipe once in reach', async (t) => {
  const { p, opponent, step, until } = await guard(t, 'hold', { gap: 5 });
  // On a held sprint, across in front of Chuck, well out of reach.
  const across = worldToStick(1, 0);
  input().setAxis(across.x, across.z);
  input().setAction('sprint', true);
  step(Math.round(0.8 / dt));
  assert.equal(p.sprinting, true);
  const speed = Math.hypot(p.moveVX, p.moveVZ);
  input().setAction('actionA', true);
  for (let tick = 0; tick < Math.round(0.6 / dt); tick++) {
    step(1);
    const far = Math.hypot(p.x - opponent.translation().x, p.z - opponent.translation().z);
    if (far <= swipe.startReach) break;
    assert.equal(p.mode, 'idle', 'no stance or contest pose of the body');
    assert.equal(p.swipe, null, 'no swipe out of reach');
    assert.equal(p.sprinting, true, 'still running');
    assert.ok(Math.hypot(p.moveVX, p.moveVZ) > speed - 0.05, 'at his speed');
    // He faces where he runs, not round at the man with the ball.
    assert.ok(Math.sin(p.angle) > 0.97, `facing ${p.angle.toFixed(2)} rad`);
  }
  assert.equal(p.stanceContest, true, 'held, it still contests a shot');
  // Steered at Chuck, within reach the swipe goes.
  const at = worldToStick(opponent.translation().x - p.x, opponent.translation().z - p.z);
  input().setAxis(at.x, at.z);
  assert.ok(
    until(() => p.swipe !== null, 3),
    'in reach he swipes',
  );
  assert.equal(p.mode, 'idle');
});
