import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { COURT } from '../src/game/court/constants';
import { config, level, type Legend } from '../src/game/data/gameConfig';
import { duel, hoopOnScreen, opponentOnScreen } from '../src/game/entities/Duel';
import { useGameStore } from '../src/game/state/gameStore';
import type { SkillVector } from '../src/game/input/skillGesture';
import { stickShotDirection, type StickShotDirection } from '../src/game/input/stickShot';
import { GREEN_END, GREEN_START } from '../src/game/simulation/shotMotion';
import {
  classicArms,
  createMoveSample,
  moveRate,
  moveTiming,
  sampleMove,
} from '../src/game/simulation/shotMoves';
import type { Fighter, ShotKind } from '../src/game/simulation/types';
import { torsoGap } from '../src/game/physics/bodyShape';
import { connectPads, court, dt, input, restY, worldToStick } from './helpers/court';

const rim = { x: level.hoop.x, z: level.hoop.z };
/** Ticks for a held stick to count as a shot, for the shot button to count as held, and for
 * the meter to reach the green. */
const HOLD = Math.ceil(config.shots.stickHold / dt) + 2;
const PRESS = Math.ceil(config.shots.minHold / dt) + 1;
const GREEN = Math.ceil(GREEN_START / dt) + 2;
const distanceToRim = (p: { x: number; z: number }) => Math.hypot(p.x - rim.x, p.z - rim.z);
const rimHeading = (p: Fighter) => Math.atan2(rim.x - p.x, rim.z - p.z);
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const degrees = (angle: number) => ((angle * 180) / Math.PI).toFixed(1);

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

/**
 * Shaq (or `legend`) from `at`, the ball in `hand` (+1 the left), dribbling on a held sprint
 * toward the rim; `sprint: false` dribbles him there at a walk.
 */
async function drive(
  t: TestContext,
  at: { x: number; z: number },
  {
    hand = -1,
    legend = 'shaq',
    sprint = true,
  }: { hand?: 1 | -1; legend?: Legend; sprint?: boolean } = {},
) {
  const harness = await court(t, true);
  const p = harness.setup(legend, 'live');
  // The opponent stands out of the way.
  harness.opponent!.setTranslation({ x: 12, y: restY, z: 6 }, true);
  harness.player.setTranslation({ x: at.x, y: restY, z: at.z }, true);
  harness.step(30);
  // A touch stick starts at its centre; the hand button puts the ball on the floor in that hand.
  input().setSkillAxis(0, 0, 'down');
  input().setAction(hand > 0 ? 'handLeft' : 'handRight', true);
  harness.step(1);
  input().setAction(hand > 0 ? 'handLeft' : 'handRight', false);
  const dx = rim.x - p.x,
    dz = rim.z - p.z,
    length = Math.hypot(dx, dz);
  const stick = worldToStick(dx / length, dz / length);
  input().setAxis(stick.x, stick.z);
  input().setAction('sprint', sprint);
  for (let tick = 0; tick < 60 && !(p.handling === 'dribble' && p.sprinting === sprint); tick++)
    harness.step(1);
  assert.equal(p.handling, 'dribble', 'dribbling');
  assert.equal(p.sprinting, sprint);
  assert.equal(duel.ballControl.hand, hand);
  const hold = (side: StickShotDirection) => {
    const vector = stickFor(p, side);
    input().setSkillAxis(vector.x, vector.z, 'change');
  };
  const letGo = () => input().setSkillAxis(0, 0, 'up');
  return { ...harness, p, hold, letGo };
}

/** The move's first step plays out with the ball in the recording's hands; then the meter. */
function twoSteps(
  { p, ball, step }: Awaited<ReturnType<typeof drive>>,
  kind: ShotKind,
  clip: string,
) {
  assert.equal(p.shotKind, kind);
  assert.equal(p.move?.clip, clip);
  assert.equal(p.move?.phase, 'steps');
  assert.equal(p.handling, 'hold');
  assert.equal(p.charge, 0);
  const from = { x: p.x, z: p.z, rim: distanceToRim(p) };
  const sample = createMoveSample();
  let ticks = 0;
  for (; ticks < 60 && p.move?.phase === 'steps'; ticks++) {
    step(1);
    assert.equal(p.charge, 0, 'no meter during the steps');
    assert.equal(p.sprinting, false);
    if (ticks * dt > config.ballControl.transitionTime && p.move) {
      // Gathered from the dribble: the ball is where the recording's hands hold it.
      sampleMove(p.move.clip, p.move.time, sample);
      const gap = Math.abs(ball.translation().y - sample.ball.y);
      assert.ok(gap < 0.02, `${clip}: ball ${gap.toFixed(3)} m off the filmed hands`);
    }
  }
  const timing = moveTiming(p.move!.clip);
  assert.equal(p.move?.phase, 'raise');
  assert.equal(p.move?.time, timing.start);
  // The steps took the recording's seconds, on the move's own clock: free of the defender,
  // half as fast again.
  const steps =
    (timing.start - timing.from) /
    (config.animation.moves.layup.rate * config.animation.moves.openPace);
  const took = p.move!.elapsed;
  assert.ok(Math.abs(took - steps) < 2 * dt, `${took} s of steps`);
  // Played a quarter faster than filmed, the meter takes over late in his first step.
  assert.ok(Math.hypot(p.x - from.x, p.z - from.z) > 0.08, 'his first step carries him');
  assert.ok(distanceToRim(p) < from.rim, 'toward the rim');
}

for (const hand of [-1, 1] as const) {
  const side = hand > 0 ? 'Left' : 'Right';
  test(`off a sprint in the paint the shot button is the ${side.toLowerCase()}-hand layup: two steps, then the meter`, async (t) => {
    const play = await drive(t, { x: 4.9, z: 0.6 }, { hand });
    const { p, ball, step } = play;
    input().setAction('actionA', true);
    step(1);
    assert.equal(play.p.move, null, 'a tap stays a tap');
    step(PRESS);
    assert.equal(classicArms(p.shotKind), false);
    twoSteps(play, 'layup', `layup${side}`);
    const before = ball.translation().y;
    step(GREEN);
    assert.ok(p.charge >= GREEN_START);
    assert.ok(ball.translation().y > before + 0.5, 'up to the forehead with the meter');
    input().setAction('actionA', false);
    step(1);
    assert.equal(duel.shots, 1);
    assert.equal(duel.fakes, 0);
    assert.equal(duel.ballState, 'shot');
    assert.equal(duel.flight.dunk, false);
    assert.equal(p.move?.phase, 'release');
    for (let tick = 0; tick < 60 && p.move; tick++) step(1);
    assert.equal(p.move, null);
    assert.equal(p.shotKind, 'layup');
  });
}

test('off a sprint outside the paint the two steps go into the classic shot', async (t) => {
  for (const hand of [-1, 1] as const) {
    const play = await drive(t, { x: 7.2, z: -0.8 }, { hand });
    const { p, step } = play;
    input().setAction('actionA', true);
    step(1 + PRESS);
    twoSteps(play, 'layupJumper', `layupJumper${hand > 0 ? 'Left' : 'Right'}`);
    // The classic shot's arms rise with the meter over the two steps (Character's shot layer).
    assert.ok(classicArms(p.shotKind));
    step(GREEN);
    input().setAction('actionA', false);
    step(1);
    assert.equal(duel.shots, 1);
    assert.equal(duel.flight.dunk, false);
    assert.ok(distanceToRim(p) > config.shots.hookRange);
    assert.equal(duel.flight.arc, config.shots.arcHeight);
    input().flush();
  }
});

test('off a sprint the right stick takes the layup; held away from the rim outside the paint, the running floater in the ball’s hand', async (t) => {
  for (const hand of [-1, 1] as const) {
    const side = hand > 0 ? 'Left' : 'Right';
    const floater = await drive(t, { x: 7.2, z: 0.4 }, { hand });
    floater.hold('back');
    floater.step(HOLD);
    assert.equal(floater.p.shotInput, 'stick');
    twoSteps(
      floater,
      'runningFloater',
      `runningFloater${duel.ballControl.hand > 0 ? 'Left' : 'Right'}`,
    );
    floater.step(GREEN);
    floater.letGo();
    floater.step(1);
    assert.equal(duel.shots, 1);
    assert.equal(duel.flight.dunk, false);
    assert.equal(duel.flight.arc, config.shots.floaterArc);
    input().flush();

    const layup = await drive(t, { x: 5.2, z: -0.5 }, { hand });
    layup.hold('toward');
    layup.step(HOLD);
    assert.equal(layup.p.shotKind, 'layup', side);
    assert.equal(layup.p.layupSide, 0, 'straight in');
    assert.equal(layup.p.move?.phase, 'steps');
    input().flush();

    // The stick began to hold outside the paint: still the running floater once the sprint has
    // carried him over the free-throw line.
    const line = await drive(t, { x: 6.15, z: 0.4 }, { hand });
    assert.ok(line.p.x > COURT.KEY_DEPTH, `${line.p.x} m: outside the paint`);
    line.hold('back');
    line.step(HOLD);
    assert.ok(line.p.x < COURT.KEY_DEPTH, `${line.p.x} m: in the paint by now`);
    assert.equal(line.p.shotKind, 'runningFloater', side);
    input().flush();

    // Held away from the rim from inside the paint: the floater, no steps first.
    const inside = await drive(t, { x: 4.9, z: 0.6 }, { hand });
    inside.hold('back');
    inside.step(HOLD);
    assert.equal(inside.p.shotKind, 'floater', side);
    assert.equal(inside.p.move?.clip, 'floater');
    assert.equal(inside.p.move?.phase, 'raise');
    input().flush();
  }
});

test('let go during the two steps, he finishes them and stops with the ball', async (t) => {
  const { p, step } = await drive(t, { x: 4.9, z: 0.6 });
  input().setAction('actionA', true);
  step(1 + PRESS + 3);
  assert.equal(p.move?.phase, 'steps');
  input().setAction('actionA', false);
  // The stick too: still held when the steps end, it would dribble him on.
  input().setAxis(0, 0);
  step(1);
  assert.equal(p.shotInput, null);
  for (let tick = 0; tick < 60 && p.move; tick++) step(1);
  assert.equal(p.move, null);
  step(GREEN);
  assert.equal(duel.shots, 0);
  assert.equal(duel.fakes, 0);
  assert.equal(duel.ballState, 'held');
  assert.equal(duel.owner, 0);
  assert.equal(p.handling, 'hold');
  assert.equal(p.charge, 0);
});

test('near the rim the sprint still dunks; at a walk or with the rim behind it is the classic shot', async (t) => {
  // Inside the dunk range the shot button stays the classic shot, and that is the dunk.
  const dunk = await drive(t, { x: 2.9, z: 0.3 });
  assert.ok(distanceToRim(dunk.p) < config.shots.dunkRange);
  input().setAction('actionA', true);
  dunk.step(1 + PRESS);
  assert.equal(dunk.p.shotKind, 'jumper');
  assert.equal(dunk.p.move, null);
  dunk.step(GREEN);
  input().setAction('actionA', false);
  dunk.step(1);
  assert.equal(duel.dunks, 1);
  input().flush();

  // Dribbling at a walk: the classic shot.
  const walk = await drive(t, { x: 4.9, z: 0.6 }, { sprint: false });
  input().setAction('actionA', true);
  walk.step(1 + PRESS);
  assert.equal(walk.p.shotKind, 'jumper');
  assert.equal(walk.p.move, null);
  assert.ok(walk.p.charge > 0);
  input().flush();

  // Chuck uses the same two steps.
  const chuck = await drive(t, { x: 4.9, z: 0.6 }, { legend: 'chuck' });
  input().setAction('actionA', true);
  chuck.step(1 + PRESS);
  assert.equal(chuck.p.shotKind, 'layup');
  assert.ok(chuck.p.move?.clip.startsWith('layup'));
  input().flush();

  // Sprinting away from the rim: no layup behind his back.
  const away = await drive(t, { x: 4.9, z: 0.6 });
  const back = worldToStick(1, 0);
  input().setAxis(back.x, back.z);
  const off = () => rimHeading(away.p) - away.p.angle;
  for (
    let tick = 0;
    tick < 60 && Math.abs(Math.atan2(Math.sin(off()), Math.cos(off()))) < 2;
    tick++
  )
    away.step(1);
  input().setAction('actionA', true);
  away.step(1 + PRESS);
  assert.equal(away.p.shotKind, 'jumper');
  assert.equal(away.p.move, null);
});

/**
 * Shaq at `at` with the ball, backing down in the post (his back to the rim) on a locked sprint,
 * the left stick let go.
 */
async function post(t: TestContext, at: { x: number; z: number }, { sprint = true } = {}) {
  const harness = await court(t, true);
  const p = harness.setup('shaq', 'live');
  harness.opponent!.setTranslation({ x: 12, y: restY, z: 6 }, true);
  harness.player.setTranslation({ x: at.x, y: restY, z: at.z }, true);
  harness.step(30);
  input().setSkillAxis(0, 0, 'down');
  input().setAction('actionB', true);
  harness.step(1);
  input().setAction('actionB', false);
  for (
    let tick = 0;
    tick < 60 && (p.shotPivot || Math.abs(wrap(rimHeading(p) - p.angle)) < 3);
    tick++
  )
    harness.step(1);
  assert.equal(p.mode, 'post');
  assert.ok(Math.abs(wrap(rimHeading(p) - p.angle)) > 2.5, 'his back to the rim');
  // The turn into the post circles his planted foot: back on the spot the test asks for.
  harness.player.setTranslation({ x: at.x, y: restY, z: at.z }, true);
  harness.step(2);
  input().setAction('sprint', sprint);
  harness.step(2);
  const hold = (side: StickShotDirection) => {
    const vector = stickFor(p, side);
    input().setSkillAxis(vector.x, vector.z, 'change');
  };
  const letGo = () => input().setSkillAxis(0, 0, 'up');
  return { ...harness, p, hold, letGo };
}

/** Where his shoulders face on the court, from the recording at the move's second. */
function shouldersOff(p: Fighter) {
  const sample = sampleMove(p.move!.clip, p.move!.time, createMoveSample());
  return wrap(rimHeading(p) - (p.angle + sample.shoulders - sample.yaw));
}

/**
 * The stick held to the rim's `side`: two steps that way along the baseline (in front of the
 * rim, its left is +z), a quarter faster than straight in, so they play over the meter; his
 * shoulders along it until his second step is down, then through the green they face the rim
 * within 10°. Returns where he started from.
 */
function alongTheBaseline(
  { p, step }: Awaited<ReturnType<typeof post>>,
  side: 'left' | 'right',
  kind: ShotKind,
) {
  const hand = side === 'left' ? 'Left' : 'Right';
  assert.equal(p.shotKind, kind);
  assert.equal(p.layupSide, side === 'left' ? 1 : -1);
  assert.equal(p.move?.clip, `${kind}${hand}`, 'that side’s hand');
  assert.notEqual(p.move?.bend, null);
  // A quarter faster than the same layup straight in.
  assert.equal(p.move!.rate, moveRate(p.move!.clip) * config.animation.moves.baseline.rate);
  assert.equal(config.animation.moves.baseline.rate, 1.25);
  const way = Math.sign(-(side === 'left' ? 1 : -1) * Math.sin(rimHeading(p)));
  const from = { x: p.x, z: p.z };
  const baseline = config.animation.moves.baseline;
  let along = 0;
  // Turned his way at the start, he does not turn to the rim before his second step is down:
  // his shoulders stay along the baseline, as twisted as the recording's.
  const facesAlong = () => {
    const move = p.move!;
    if (move.elapsed < baseline.turnTime || move.time > baseline.turnFrom) return;
    const sample = sampleMove(move.clip, move.time, createMoveSample());
    const off = wrap(p.angle + sample.shoulders - sample.yaw - (way > 0 ? 0 : Math.PI));
    assert.ok(
      Math.abs(off) <= (20 * Math.PI) / 180,
      `shoulders ${degrees(off)}° off the baseline at ${move.time.toFixed(2)} s`,
    );
    along++;
  };
  for (let tick = 0; tick < 60 && p.move?.phase === 'steps'; tick++) {
    step(1);
    facesAlong();
  }
  assert.equal(p.move?.phase, 'raise');
  let checked = 0;
  for (let tick = 0; tick < 90 && p.charge < GREEN_END - dt; tick++) {
    step(1);
    facesAlong();
    if (p.charge < GREEN_START) continue;
    const off = shouldersOff(p);
    assert.ok(Math.abs(off) <= (10 * Math.PI) / 180, `shoulders ${degrees(off)}° off the rim`);
    checked++;
  }
  assert.ok(along > 8, `${along} ticks along the baseline`);
  assert.ok(checked > 10, `${checked} ticks in the green`);
  assert.ok(Math.hypot(p.x - from.x, p.z - from.z) > 0.8, 'the two steps carried him');
  stillAlong(p, from, way);
  return from;
}

/** Where a held straight drive would go up as the dunk: close, fresh enough, the way open. */
function dunkWithin(p: Fighter) {
  const rim = level.hoop;
  return (
    Math.hypot(p.x - rim.x, p.z - rim.z) < config.shots.driveDunk.range &&
    p.energy > config.shots.dunkEnergy
  );
}

/** His steps went on along the baseline `way` from `from`, never bent toward the rim. */
function stillAlong(p: Fighter, from: { x: number; z: number }, way: number) {
  const dz = p.z - from.z,
    dx = p.x - from.x;
  assert.ok(dz * way > 0.8, `${dz.toFixed(2)} m along the baseline`);
  assert.ok(Math.abs(dx) < 0.25 * Math.abs(dz), `${dx.toFixed(2)} m off it`);
}

for (const side of ['left', 'right'] as const) {
  test(`in the post on a locked sprint, the right stick held to the rim’s ${side} takes the layup’s two steps that way along the baseline, shoulders to the rim at the green and half the arc`, async (t) => {
    const play = await post(t, { x: 3.8, z: 0.3 });
    play.hold(side);
    play.step(HOLD);
    assert.equal(play.p.shotInput, 'stick');
    const way = Math.sign(-(side === 'left' ? 1 : -1) * Math.sin(rimHeading(play.p)));
    const from = alongTheBaseline(play, side, 'layup');
    play.letGo();
    play.step(1);
    assert.equal(duel.shots, 1);
    assert.equal(duel.fakes, 0);
    assert.equal(duel.flight.dunk, false);
    assert.equal(play.p.move?.phase, 'release');
    assert.ok(distanceToRim(play.p) < config.shots.hookRange);
    assert.equal(duel.flight.arc, config.shots.hookArc * config.shots.layupArcScale);
    // Played out, he lands still square to the rim, still along the baseline.
    for (let tick = 0; tick < 60 && play.p.move; tick++) {
      assert.ok(Math.abs(shouldersOff(play.p)) <= (10 * Math.PI) / 180);
      play.step(1);
    }
    assert.equal(play.p.move, null);
    stillAlong(play.p, from, way);
  });
}

test('going along the baseline, the layup’s two steps go on the way he goes, the hand on that side of the rim, whichever side the right stick held', async (t) => {
  for (const way of [1, -1] as const) {
    // In the post, his back to the rim, the left stick takes him along the baseline.
    const play = await post(t, { x: 3.8, z: -0.3 * way });
    const stick = worldToStick(0, way);
    input().setAxis(stick.x, stick.z);
    for (let tick = 0; tick < 60 && play.p.moveVZ * way < 1; tick++) play.step(1);
    assert.ok(play.p.moveVZ * way >= config.animation.moves.baseline.alongSpeed);
    // In front of the rim its left is +z: the stick held the other way.
    const side = way > 0 ? 'left' : 'right';
    play.hold(way > 0 ? 'right' : 'left');
    play.step(HOLD);
    const from = alongTheBaseline(play, side, 'layup');
    play.letGo();
    input().setAxis(0, 0);
    play.step(1);
    assert.equal(duel.shots, 1);
    for (let tick = 0; tick < 60 && play.p.move; tick++) play.step(1);
    stillAlong(play.p, from, way);
    input().flush();
  }
});

test('from the side of the court dribbling along the baseline, a layup to the rim’s side goes on that way and shoots square to the rim', async (t) => {
  for (const way of [1, -1] as const) {
    const play = await drive(t, { x: 4.4, z: -2.6 * way });
    const stick = worldToStick(0, way);
    input().setAxis(stick.x, stick.z);
    for (let tick = 0; tick < 60 && play.p.moveVZ * way < 1.5; tick++) play.step(1);
    // Toward the middle along the baseline: in front of the rim, its left is +z.
    const side = way > 0 ? 'left' : 'right';
    play.hold(side);
    play.step(HOLD);
    assert.equal(play.p.shotInput, 'stick');
    const kind = play.p.shotKind;
    assert.ok(kind === 'layup' || kind === 'layupJumper', kind);
    alongTheBaseline(play, side, kind);
    input().flush();
  }
});

test('along the baseline from outside the paint the two steps go into the classic shot, shoulders square to the rim', async (t) => {
  for (const side of ['left', 'right'] as const) {
    const play = await post(t, { x: 6.4, z: -0.4 });
    play.hold(side);
    play.step(HOLD);
    alongTheBaseline(play, side, 'layupJumper');
    assert.ok(classicArms(play.p.shotKind));
    play.letGo();
    play.step(1);
    assert.equal(duel.shots, 1);
    // The classic shot's arc: only the layup's goes up half as high.
    const distance = distanceToRim(play.p);
    assert.equal(
      duel.flight.arc,
      distance < config.shots.hookRange ? config.shots.hookArc : config.shots.arcHeight,
    );
    input().flush();
  }
});

test('a layup plays a quarter faster than filmed, and free of the defender half as fast again: its two steps, the meter after them and the follow-through, the green still at his forehead', async (t) => {
  assert.equal(config.animation.moves.openPace, 1.5);
  const pace = config.animation.moves.openPace;
  for (const kind of ['layup', 'layupJumper', 'runningFloater'] as const) {
    assert.equal(config.animation.moves[kind].rate, 1.25);
    assert.equal(config.animation.moves[kind].releaseRate, 1.25);
  }
  for (const at of [
    { x: 4.9, z: 0.6 },
    { x: 7.4, z: 0.6 },
  ]) {
    const play = await drive(t, at);
    input().setAction('actionA', true);
    play.step(1 + PRESS);
    const move = play.p.move!;
    assert.ok(move, 'two steps in');
    const timing = moveTiming(move.clip);
    const rate = moveRate(move.clip);
    assert.equal(rate, 1.25);
    for (let tick = 0; tick < 120 && play.p.charge < GREEN_START; tick++) play.step(1);
    // From the first step to the ball at his forehead, the recording's seconds over 1.25 × 1.5.
    const green = timing.start + GREEN_START * rate;
    assert.ok(
      Math.abs(move.time - green) <= rate * pace * dt + 1e-9,
      `${move.time} s at the green`,
    );
    const filmed = (green - timing.from) / (rate * pace);
    assert.ok(
      Math.abs(move.elapsed - filmed) <= 2 * dt,
      `${move.elapsed.toFixed(3)} s to the green, filmed ${(green - timing.from).toFixed(3)} s`,
    );
    input().setAction('actionA', false);
    play.step(1);
    assert.equal(duel.shots, 1);
    assert.equal(move.phase, 'release');
    const before = move.time;
    play.step(1);
    assert.ok(Math.abs(move.time - before - rate * pace * dt) < 1e-9, 'the follow-through as fast');
    input().flush();
  }
});

test('the straight-in layup off the button goes up half as high as before', async (t) => {
  const play = await drive(t, { x: 4.9, z: 0.6 });
  input().setAction('actionA', true);
  play.step(1 + PRESS);
  twoSteps(play, 'layup', 'layupRight');
  play.step(GREEN);
  input().setAction('actionA', false);
  play.step(1);
  assert.equal(duel.shots, 1);
  const distance = distanceToRim(play.p);
  const full = distance < config.shots.hookRange ? config.shots.hookArc : config.shots.arcHeight;
  assert.equal(duel.flight.arc, full * config.shots.layupArcScale);
  assert.equal(config.shots.layupArcScale, 0.5);
});

test('without the sprint the stick held beside the rim in the post is still the hook', async (t) => {
  const play = await post(t, { x: 3.8, z: 0.3 }, { sprint: false });
  play.hold('left');
  play.step(HOLD);
  assert.equal(play.p.shotKind, 'hookLeft');
  assert.equal(play.p.layupSide, 0);
  assert.equal(play.p.move?.clip, 'hookLeft');
});

/** A seed whose first draw of the duel's random numbers `wanted` accepts. */
function seedFor(wanted: (draw: number) => boolean) {
  for (let seed = 1; ; seed++)
    if (wanted(((Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)) return seed;
}

/**
 * A layup off the button driving in, its meter run up to `charge`; `guarded` puts Chuck by the
 * rim beside the layup's path, within a metre and a half of where it goes up.
 */
async function layupTo(t: TestContext, charge: number, guarded = false) {
  const play = await drive(t, { x: 4.9, z: 0.6 });
  if (guarded) play.opponent!.setTranslation({ x: rim.x + 1.2, y: restY, z: 1.6 }, true);
  input().setAction('actionA', true);
  play.step(1 + PRESS);
  assert.equal(play.p.shotKind, 'layup');
  for (let tick = 0; tick < 120 && play.p.charge < charge; tick++) play.step(1);
  return play;
}

test('an open layup at the rim has a wider green both ways: let go before the usual green it still goes up, and nearly always down', async (t) => {
  const open = config.shots.openLayup;
  const play = await layupTo(t, GREEN_START - open.early / 2);
  const { p } = play;
  assert.ok(distanceToRim(p) < open.range);
  assert.ok(Math.abs(p.greenStart - (GREEN_START - open.early)) < 1e-9, `${p.greenStart}`);
  assert.ok(Math.abs(p.greenEnd - (GREEN_END + open.late)) < 1e-9, `${p.greenEnd}`);
  // The meter on the screen shows it.
  assert.equal(useGameStore.getState().greenStart, p.greenStart);
  assert.equal(useGameStore.getState().greenEnd, p.greenEnd);
  assert.ok(p.charge < GREEN_START, 'before the usual green');
  // A draw the classic layup's accuracy would miss with: the open layup makes it.
  duel.seed = seedFor((draw) => draw > 0.8 && draw < open.accuracy);
  input().setAction('actionA', false);
  play.step(1);
  assert.equal(duel.shots, 1, 'it went up');
  assert.equal(duel.fakes, 0, 'no fake');
  assert.equal(duel.flight.made, true);
  input().flush();
});

test('with a defender close the layup keeps the usual green: let go before it, it was only a fake', async (t) => {
  const open = config.shots.openLayup;
  const play = await layupTo(t, GREEN_START - open.early / 2, true);
  assert.ok(Math.hypot(play.p.x - duel.players[1].x, play.p.z - duel.players[1].z) < open.clear);
  assert.equal(play.p.greenStart, GREEN_START);
  assert.equal(play.p.greenEnd, GREEN_END);
  input().setAction('actionA', false);
  play.step(1);
  assert.equal(duel.shots, 0);
  assert.equal(duel.fakes, 1);
  input().flush();
});

/**
 * Shaq sprints at the rim from `start` metres out and holds the right stick toward it; Chuck,
 * with `inTheWay`, stands between him and the rim. Steps until the dunk or `seconds`.
 */
/** Shaq driving in from `start` m with the right stick held toward the rim; `intoGreen` stops a
 * few ticks into the green, otherwise it holds on (up to 1.5 s) until he dunks. */
async function driveIn(t: TestContext, start: number, inTheWay = false, intoGreen = false) {
  const play = await drive(t, { x: rim.x + start, z: 0.3 });
  if (inTheWay) play.opponent!.setTranslation({ x: rim.x + 0.9, y: restY, z: 0.3 }, true);
  play.hold('toward');
  let released = false;
  for (let tick = 0; tick < Math.round(1.5 / dt) && duel.dunks === 0; tick++) {
    play.step(1);
    released ||= play.p.shotInput === null && duel.shots > 0;
    if (intoGreen && play.p.charge >= GREEN_START + 3 * dt) break;
  }
  return { ...play, released };
}

test('a drive held on toward an open rim goes up as a dunk once the meter reaches the green, no release needed', async (t) => {
  for (const start of [2.6, 3.6]) {
    const play = await driveIn(t, start);
    const { p } = play;
    assert.equal(duel.dunks, 1, `from ${start} m: the dunk`);
    assert.equal(duel.shots, 1);
    assert.equal(p.mode, 'dunk', 'up for it');
    assert.equal(p.move, null, 'the layup’s steps gave way to the dunk');
    assert.ok(p.charge === 0 && duel.ballState === 'shot');
    assert.ok(distanceToRim(p) < config.shots.driveDunk.range);
    assert.equal(duel.fakes, 0);
    // The stick is still held: it goes down, and he hangs on the rim.
    for (let tick = 0; tick < 60 && duel.ballState === 'shot'; tick++) play.step(1);
    assert.equal(duel.ballState, 'scored');
    assert.deepEqual(duel.score, [config.score.inside, 0]);
    play.letGo();
    input().flush();
  }
});

/**
 * Chuck on the second pad, `from` metres from the rim on Shaq's line to it, his chest to Shaq
 * (`behind`: a metre behind Shaq instead, trailing the drive). His right stick raises both hands
 * over his head (`up`) or stretches one arm out to the side (`wide`).
 */
function setChuck(
  play: Awaited<ReturnType<typeof drive>>,
  pad: ReturnType<typeof connectPads>[1],
  from: number,
  hands: 'up' | 'wide',
  behind = false,
) {
  const { p, step } = play;
  const o = duel.players[1];
  const dx = p.x - rim.x,
    dz = p.z - rim.z,
    length = Math.hypot(dx, dz);
  const reach = behind ? length + 1 : from;
  const at = { x: rim.x + (dx / length) * reach, z: rim.z + (dz / length) * reach };
  play.opponent!.setTranslation({ ...at, y: restY }, true);
  o.angle = Math.atan2(p.x - at.x, p.z - at.z);
  step(1);
  const toward = opponentOnScreen(1)!;
  const l = Math.hypot(toward.x, toward.z);
  const v =
    hands === 'up' ? { x: -toward.x / l, z: -toward.z / l } : { x: -toward.z / l, z: toward.x / l };
  pad.axes.splice(2, 2, v.x, -v.z);
  step(2);
  assert.equal(o.defenseHands === 'up', hands === 'up', `Chuck's hands ${o.defenseHands}`);
  return o;
}

/**
 * Shaq drives at the rim from 3.6 m, the right stick held toward it on the sprint (the two steps
 * held on into the dunk where he may), with Chuck set `from` metres from the rim, or trailing.
 * Runs until the shot has gone up and some way on.
 */
async function finishPast(
  t: TestContext,
  from: number,
  hands: 'up' | 'wide',
  { behind = false } = {},
) {
  const [, pad] = connectPads(t);
  const play = await drive(t, { x: rim.x + 3.6, z: 0.3 });
  const { p } = play;
  const o = setChuck(play, pad, from, hands, behind);
  const chuckFrom = { x: o.x, z: o.z };
  play.hold('toward');
  let closest = Infinity,
    pushed = 0,
    shot: typeof duel.flight | null = null,
    shotAt = Infinity,
    shotTime = Infinity,
    nudged = -Infinity,
    passed = false;
  // On until the shot has gone up and half a second more.
  for (let tick = 0; tick < Math.round(2.5 / dt) && tick < shotAt + 30; tick++) {
    play.step(1);
    if (duel.ballState === 'held') {
      closest = Math.min(closest, torsoGap({ ...p, legend: 'shaq' }, { ...o, legend: 'chuck' }));
      pushed = Math.max(pushed, distanceToRim(chuckFrom) - distanceToRim(o));
    }
    passed ||= duel.ballState === 'held' && distanceToRim(p) < distanceToRim(o);
    if (!shot && duel.shots > 0) {
      shot = { ...duel.flight };
      shotAt = tick;
      shotTime = duel.time;
    }
    if (o.nudgedAt > nudged) nudged = o.nudgedAt;
  }
  play.letGo();
  pad.axes.fill(0);
  input().flush();
  assert.ok(shot, 'the shot went up');
  return { ...play, o, shot, shotTime, closest, pushed, passed, nudged, chuckFrom };
}

for (const hands of ['up', 'wide'] as const)
  test(`a set man 1.55 m from the rim shuts the drive, hands ${hands}: held on, the two steps stop at his chest and the layup goes up, never the dunk`, async (t) => {
    const { p, shot, closest, pushed, passed } = await finishPast(t, 1.55, hands);
    assert.equal(duel.dunks, 0, 'no dunk through him');
    assert.equal(duel.shots, 1, 'the layup went up: he did not hang on his last step');
    assert.ok(shot.dunk === false && p.mode !== 'dunk');
    // Stopped at the chest: the bodies no more than touch, and the man holds his spot.
    assert.ok(closest > -0.05, `the steps went ${(-closest).toFixed(3)} m into his chest`);
    assert.ok(pushed < 0.06, `he was pushed ${pushed.toFixed(3)} m back toward the rim`);
    assert.equal(passed, false, 'not past him with the ball');
    // He took the weight: rocked back as he met the chest.
    assert.ok(Number.isFinite(p.nudgedAt), 'the driver rocked back on the contact');
  });

test('against a set man 1.55 m from the rim the same layup goes up a fifth worse with his hands up than with an arm out wide', async (t) => {
  const wide = await finishPast(t, 1.55, 'wide');
  const up = await finishPast(t, 1.55, 'up');
  const ratio = up.shot.accuracy / wide.shot.accuracy;
  assert.ok(
    Math.abs(ratio - (1 - config.shots.contest.groundShare)) < 0.01,
    `${wide.shot.accuracy.toFixed(3)} arm out, ${up.shot.accuracy.toFixed(3)} hands up`,
  );
});

test('a set man 1.45 m from the rim, under it, is dunked over: 0.80 with his hands up in time, 0.99 with an arm out wide, and either way the dunk rocks him back a step', async (t) => {
  for (const [hands, accuracy] of [
    [
      'up',
      config.shots.dunkAccuracy - config.shots.contestPenalty * config.shots.dunkContestMultiplier,
    ],
    ['wide', config.shots.dunkAccuracy],
  ] as const) {
    const { shot, shotTime, nudged, o, chuckFrom } = await finishPast(t, 1.45, hands);
    assert.equal(duel.dunks, 1, `hands ${hands}: the dunk`);
    assert.ok(
      Math.abs(shot.accuracy - accuracy) < 0.005,
      `hands ${hands}: ${shot.accuracy.toFixed(3)}, wanted ${accuracy.toFixed(2)}`,
    );
    assert.ok(nudged >= shotTime, `hands ${hands}: the dunk met him and rocked him`);
    const moved = Math.hypot(o.x - chuckFrom.x, o.z - chuckFrom.z);
    assert.ok(moved > 0.03 && moved < 0.4, `hands ${hands}: he gave ${moved.toFixed(2)} m`);
  }
});

test('the 1.5 m line holds steady: a man who shut the drive at 1.55 m and is shoved a little under it keeps it shut; well under the rim, the dunk goes over him', async (t) => {
  for (const [to, dunk] of [
    [1.42, false],
    [1.2, true],
  ] as const) {
    const [, pad] = connectPads(t);
    const play = await drive(t, { x: rim.x + 3.6, z: 0.3 });
    const { p } = play;
    const o = setChuck(play, pad, 1.55, 'wide');
    play.hold('toward');
    // Into the raise, the man shuts it at 1.55 m.
    for (let tick = 0; tick < 90 && p.move?.phase !== 'raise'; tick++) play.step(1);
    assert.equal(p.move?.phase, 'raise');
    assert.equal(duel.dunks, 0);
    // Then he is moved to `to` m from the rim, still on the line, still square to Shaq.
    const dx = o.x - rim.x,
      dz = o.z - rim.z,
      length = Math.hypot(dx, dz);
    play.opponent!.setTranslation(
      { x: rim.x + (dx / length) * to, y: restY, z: rim.z + (dz / length) * to },
      true,
    );
    for (let tick = 0; tick < 90 && duel.shots === 0; tick++) play.step(1);
    assert.equal(duel.shots, 1, `moved to ${to} m: it went up`);
    assert.equal(duel.dunks, dunk ? 1 : 0, `moved to ${to} m`);
    play.letGo();
    pad.axes.fill(0);
    input().flush();
  }
});

test('a guard trailing the drive with his hands up takes nothing off the dunk; an open rim is 0.99', async (t) => {
  const late = await finishPast(t, 0, 'up', { behind: true });
  assert.equal(duel.dunks, 1);
  assert.equal(late.shot.accuracy, config.shots.dunkAccuracy);
  // Open: Chuck nowhere near.
  const open = await driveIn(t, 3.6);
  assert.equal(duel.dunks, 1);
  assert.equal(duel.flight.accuracy, config.shots.dunkAccuracy);
  open.letGo();
  input().flush();
});

test('too far from the rim at the green, the drive held on stays a layup there', async (t) => {
  // No legs left for a dunk: no drive in first, the two steps at once.
  const play = await drive(t, { x: rim.x + 4.4, z: 0.3 });
  play.p.energy = config.shots.dunkEnergy;
  play.hold('toward');
  for (let tick = 0; tick < 90 && play.p.charge < GREEN_START + 3 * dt; tick++) play.step(1);
  assert.equal(duel.dunks, 0);
  assert.ok(play.p.charge >= GREEN_START);
  assert.ok(distanceToRim(play.p) >= config.shots.driveDunk.range);
  play.letGo();
  play.step(1);
  assert.equal(duel.shots, 1);
  assert.equal(duel.dunks, 0);
  input().flush();
});

for (const start of [4.4, 7.5])
  test(`a drive held at an open rim from ${start} m goes at it on the sprint first, then two steps and the dunk`, async (t) => {
    const play = await drive(t, { x: rim.x + start, z: 0.3 });
    const { p, step } = play;
    play.hold('toward');
    for (let tick = 0; tick < 60 && p.shotInput !== 'stick'; tick++) step(1);
    assert.ok(p.shotKind === 'layup' || p.shotKind === 'layupJumper', p.shotKind);
    // The left stick let go: the drive still goes at the rim.
    input().setAxis(0, 0);
    let drove = 0,
      stepsFrom = Infinity;
    for (let tick = 0; tick < Math.round(3 / dt) && duel.dunks === 0; tick++) {
      step(1);
      if (p.shotInput === 'stick' && !p.move && duel.shots === 0) {
        assert.equal(p.handling, 'dribble', 'dribbling at the rim');
        drove++;
      }
      if (p.move && stepsFrom === Infinity) stepsFrom = distanceToRim(p);
    }
    assert.ok(drove > 3, `${drove} ticks driving at the rim`);
    assert.ok(
      stepsFrom <= config.shots.driveDunk.startWithin + 0.15,
      `the two steps from ${stepsFrom.toFixed(2)} m`,
    );
    assert.equal(duel.dunks, 1, 'the dunk');
    assert.equal(duel.fakes, 0);
    play.letGo();
    input().flush();
  });

test('the way to the rim closing on the drive, the two steps go at once', async (t) => {
  const play = await drive(t, { x: rim.x + 7.5, z: 0.3 });
  const { p, step } = play;
  play.hold('toward');
  for (let tick = 0; tick < 60 && !(p.shotInput === 'stick' && distanceToRim(p) < 6); tick++)
    step(1);
  assert.equal(p.move, null, 'still driving in');
  // A defender runs back into the lane ahead of him, his back to him: he has not closed it.
  const o = duel.players[1];
  play.opponent!.setTranslation({ x: rim.x + 2.5, y: restY, z: 0.3 }, true);
  o.angle = -Math.PI / 2;
  step(2);
  assert.equal(p.move, null, 'turned away, he has not shut it: still driving in');
  // He turns to face him, set: the way is closed.
  o.angle = Math.PI / 2;
  step(2);
  assert.ok(p.move, 'the two steps right away');
  assert.ok(distanceToRim(p) > config.shots.driveDunk.startWithin);
  play.letGo();
  input().flush();
});

test('two steps straight in at the rim keep his hips square to it; up in the air the layup turns as filmed, the hand with the ball going on at the rim', async (t) => {
  const play = await drive(t, { x: 5.4, z: 0.4 });
  const { p, step } = play;
  const heading = rimHeading(p);
  input().setAction('actionA', true);
  step(PRESS);
  assert.equal(p.shotKind, 'layup');
  assert.equal(p.move?.squared, true);
  const clip = p.move!.clip;
  const forehead = moveTiming(clip).start + GREEN_START * moveRate(clip);
  const sample = createMoveSample();
  const atForehead = sampleMove(clip, forehead, createMoveSample()).yaw;
  // The ball hand's way from his hips at the end of the follow-through, on the court.
  let handOff = NaN,
    turned = 0;
  for (let tick = 0; tick < 200 && p.move; tick++) {
    if (p.move.phase === 'raise' && p.charge >= GREEN_START + 2 * dt && p.shotInput)
      input().setAction('actionA', false);
    const off = wrap(p.angle - heading);
    sampleMove(clip, p.move.time, sample);
    // On his steps square to the rim; in the air as the recording turns from the forehead on.
    const filmed = p.move.time > forehead ? sample.yaw - atForehead : 0;
    assert.ok(
      Math.abs(wrap(off - filmed)) < (2 * Math.PI) / 180,
      `${degrees(off)}° off the rim, ${degrees(filmed)}° filmed (${p.move.phase})`,
    );
    turned = Math.max(turned, Math.abs(off));
    handOff = wrap(off + Math.atan2(sample.ball.x, sample.ball.z));
    step(1);
  }
  assert.equal(p.move, null);
  assert.equal(duel.shots, 1);
  assert.ok(turned > (30 * Math.PI) / 180, `turned ${degrees(turned)}° in the air`);
  assert.ok(
    Math.abs(handOff) < (15 * Math.PI) / 180,
    `the ball hand ${degrees(handOff)}° off the rim at the end`,
  );
  input().flush();
});

for (const [kind, at, side] of [
  ['layupJumper', { x: 6.8, z: 0.6 }, 'button'],
  ['runningFloater', { x: 6.8, z: 0.6 }, 'back'],
] as const)
  test(`two steps straight in at the rim do not turn him (${kind}): his hips stay square to it from the steps to the landing`, async (t) => {
    const play = await drive(t, at);
    const { p, step } = play;
    const heading = rimHeading(p);
    if (side === 'button') {
      input().setAction('actionA', true);
      step(PRESS);
    } else {
      play.hold(side);
      step(HOLD);
    }
    assert.equal(p.shotKind, kind);
    assert.equal(p.move?.squared, true);
    let ticks = 0;
    for (; ticks < 200 && p.move; ticks++) {
      if (p.move.phase === 'raise' && p.charge >= GREEN_START + 2 * dt && p.shotInput) {
        play.letGo();
        input().setAction('actionA', false);
      }
      const off = wrap(p.angle - heading);
      assert.ok(
        Math.abs(off) < (2 * Math.PI) / 180,
        `${degrees(off)}° off the rim (${p.move.phase})`,
      );
      step(1);
    }
    assert.equal(p.move, null);
    assert.equal(duel.shots, 1);
    assert.ok(ticks > 20, `${ticks} ticks of the move`);
    input().flush();
  });

test('the left stick held into a layup only picked its way: it does not move him through the steps, the shot and the landing, and down again it runs him at once', async (t) => {
  const way = 1;
  const play = await drive(t, { x: 4.4, z: -2.6 * way });
  const { p, step } = play;
  const along = worldToStick(0, way);
  input().setAxis(along.x, along.z);
  for (let tick = 0; tick < 60 && p.moveVZ * way < 1.5; tick++) step(1);
  play.hold('left');
  step(HOLD);
  assert.ok(p.move?.bend !== null, 'two steps along the baseline');
  for (let tick = 0; tick < 90 && p.charge < GREEN_START + 2 * dt; tick++) {
    step(1);
    assert.equal(p.moving, 0, 'the held stick does not move him through the steps');
  }
  play.letGo();
  step(1);
  assert.equal(duel.shots, 1);
  for (let tick = 0; tick < 90 && p.move; tick++) {
    assert.equal(p.moving, 0, 'nor through the shot and its landing');
    step(1);
  }
  assert.equal(p.move, null);
  // Down again, the stick still held along the baseline runs him there: after the rebound.
  step(20);
  assert.ok(p.moveVZ * way > 1, `${p.moveVZ.toFixed(2)} m/s along the stick`);
  input().setAxis(0, 0);
  input().flush();
});

test('after a layup the stick still held toward the rim runs him there at once', async (t) => {
  const play = await drive(t, { x: 5.4, z: 0.4 });
  const { p, step } = play;
  input().setAction('actionA', true);
  step(PRESS);
  assert.ok(p.move, 'the two steps');
  for (let tick = 0; tick < 90 && p.charge < GREEN_START + 2 * dt; tick++) step(1);
  input().setAction('actionA', false);
  step(1);
  assert.equal(duel.shots, 1);
  for (let tick = 0; tick < 90 && p.move; tick++) step(1);
  assert.equal(p.move, null);
  step(20);
  const toRim = { x: rim.x - p.x, z: rim.z - p.z };
  const length = Math.hypot(toRim.x, toRim.z);
  const along = (p.moveVX * toRim.x + p.moveVZ * toRim.z) / length;
  assert.ok(along > 1, `${along.toFixed(2)} m/s toward the rim, without letting go`);
  input().flush();
});

test('along the baseline his turn to the rim is spread over his second step, not snapped round at the green', async (t) => {
  const play = await post(t, { x: 3.8, z: 0.3 });
  const { p, step } = play;
  play.hold('left');
  step(HOLD);
  assert.notEqual(p.move?.bend, null);
  let previous = p.angle,
    fastest = 0,
    turned = 0;
  for (let tick = 0; tick < 90 && p.charge < GREEN_START; tick++) {
    step(1);
    const turn = Math.abs(wrap(p.angle - previous));
    previous = p.angle;
    if (p.move!.elapsed > config.animation.moves.baseline.turnTime) {
      fastest = Math.max(fastest, turn);
      turned += turn;
    }
  }
  assert.ok(turned > Math.PI / 3, `${degrees(turned)}° turned to the rim`);
  assert.ok(fastest < (16 * Math.PI) / 180, `${degrees(fastest)}° in one tick`);
  play.letGo();
  input().flush();
});

test('a layup held on through its two steps does not hang on its last step: at the top of its raise it goes up by itself, and the held button does nothing more', async (t) => {
  const play = await drive(t, { x: 6.8, z: 0.6 });
  const { p, step } = play;
  input().setAction('actionA', true);
  step(PRESS);
  assert.equal(p.shotKind, 'layupJumper');
  let ticks = 0;
  for (; ticks < 120 && duel.shots === 0; ticks++) step(1);
  assert.equal(duel.shots, 1, 'it went up');
  assert.equal(duel.flight.dunk, false, 'too far out for the dunk');
  assert.ok(ticks * dt < config.shots.raiseDuration + 0.6, `${(ticks * dt).toFixed(2)} s held`);
  assert.equal(p.move?.phase, 'release', 'the follow-through plays');
  // Still held, the button neither contests nor starts anything.
  step(30);
  assert.notEqual(p.mode, 'contest');
  input().setAction('actionA', false);
  step(2);
  assert.equal(duel.shots, 1);
  assert.equal(duel.fakes, 0);
  input().flush();
});

test('a layup held on that ends within reach of an open rim goes up as the dunk', async (t) => {
  const play = await drive(t, { x: 4.9, z: 0.6 });
  const { p, step } = play;
  input().setAction('actionA', true);
  step(PRESS);
  assert.equal(p.shotKind, 'layup');
  for (let tick = 0; tick < 120 && duel.shots === 0; tick++) step(1);
  assert.equal(duel.shots, 1);
  assert.equal(duel.dunks, 1, 'the dunk');
  assert.equal(p.mode, 'dunk');
  input().setAction('actionA', false);
  input().flush();
});

for (const side of ['left', 'right'] as const)
  test(`a layup to the rim’s ${side} along the baseline held on to the end shoots at the top of its raise, never the dunk, even at an open rim`, async (t) => {
    const play = await post(t, { x: 2.9, z: 0.3 });
    const { p, step } = play;
    play.hold(side);
    let ticks = 0;
    for (; ticks < 150 && duel.shots === 0; ticks++) {
      step(1);
      if (p.shotKind === 'layup') assert.notEqual(p.layupSide, 0, 'along the baseline');
    }
    assert.equal(duel.shots, 1, 'it went up by itself');
    assert.equal(duel.dunks, 0, 'no dunk off the steps away from the rim');
    assert.notEqual(p.mode, 'dunk');
    assert.equal(duel.flight.dunk, false);
    assert.equal(duel.flight.arc, config.shots.hookArc * config.shots.layupArcScale);
    assert.ok(dunkWithin(p), 'within dunking reach of an open rim when it went up');
    assert.equal(p.move?.phase, 'release', 'his own follow-through plays');
    play.letGo();
    step(2);
    assert.equal(duel.shots, 1);
    input().flush();
  });

test('a hook held on goes up by itself at the top of its raise', async (t) => {
  const play = await post(t, { x: 3.8, z: 0.3 }, { sprint: false });
  const { p, step } = play;
  play.hold('left');
  for (let tick = 0; tick < 150 && duel.shots === 0; tick++) step(1);
  assert.equal(p.shotKind, 'hookLeft');
  assert.equal(duel.shots, 1);
  assert.equal(duel.fakes, 0);
  play.letGo();
  step(2);
  assert.equal(duel.shots, 1);
  input().flush();
});

test('leaning into the defender the two steps straight in keep the filmed pace; free of him, half as fast again', async (t) => {
  const elapsedToGreen = async (shadowed: boolean) => {
    const play = await drive(t, { x: 5.4, z: 0.4 });
    const { p, step } = play;
    input().setAction('actionA', true);
    // A defender on his hip all the way: their bodies touch.
    const shadow = () => {
      if (!shadowed) return;
      const o = duel.players[1];
      let near = 0.3,
        far = 1.5;
      for (let k = 0; k < 30; k++) {
        const side = (near + far) / 2;
        const at = { legend: o.legend, angle: o.angle, x: p.x, z: p.z + side };
        if (torsoGap(p, at) < 0.02) near = side;
        else far = side;
      }
      play.opponent!.setTranslation({ x: p.x, y: restY, z: p.z + far }, true);
    };
    for (let tick = 0; tick < PRESS + 1; tick++) {
      shadow();
      step(1);
    }
    assert.ok(p.move?.squared, 'two steps straight in');
    for (let tick = 0; tick < 120 && p.charge < GREEN_START; tick++) {
      shadow();
      step(1);
    }
    const elapsed = p.move!.elapsed,
      pace = p.move!.pace;
    input().setAction('actionA', false);
    input().flush();
    return { elapsed, pace };
  };
  const open = await elapsedToGreen(false);
  const leaning = await elapsedToGreen(true);
  assert.ok(Math.abs(open.pace - config.animation.moves.openPace) < 1e-6, `open pace ${open.pace}`);
  assert.ok(Math.abs(leaning.pace - 1) < 0.02, `pace ${leaning.pace} leaning into him`);
  const ratio = leaning.elapsed / open.elapsed;
  assert.ok(ratio > 1.35, `${ratio.toFixed(2)}× as long leaning into him`);
});

type Finish = 'layup' | 'dunk off the two steps' | 'dunk off the drive';

/**
 * Shaq sprints in with the left stick at the rim, R1 and his shot button held, and finishes as
 * `finish` says, the draw set to miss. Down on his feet with nothing left of the move, the left
 * stick he never let go of walks him at once (R1 went with the shot), and the shot button still
 * held steals nothing. Then Chuck, on the second pad, catches the rebound.
 */
async function missAndCatch(t: TestContext, finish: Finish) {
  const [, pad] = connectPads(t);
  const play = await drive(
    t,
    finish === 'layup'
      ? { x: 5.4, z: 0.4 }
      : finish === 'dunk off the drive'
        ? { x: rim.x + 2.6, z: 0.3 }
        : { x: 4.9, z: 0.6 },
  );
  const { p, ball, step } = play;
  const o = duel.players[1];
  play.opponent!.setTranslation({ x: rim.x + 2.4, y: restY, z: 2 }, true);
  if (finish === 'dunk off the drive') play.hold('toward');
  else input().setAction('actionA', true);
  for (let tick = 0; tick < 150 && duel.shots === 0; tick++) {
    duel.seed = seedFor((draw) => draw > 0.995);
    if (finish === 'layup' && p.charge >= GREEN_START + 2 * dt) input().setAction('actionA', false);
    step(1);
  }
  assert.equal(duel.shots, 1, 'it went up');
  assert.equal(duel.dunks, finish === 'layup' ? 0 : 1, finish);
  assert.equal(duel.flight.made, false, 'and missed');
  for (let tick = 0; tick < 120 && (p.move || p.mode !== 'idle' || !p.jump.grounded); tick++)
    step(1);
  assert.equal(p.move, null, 'the move is over');
  assert.equal(p.mode, 'idle');
  assert.ok(p.jump.grounded, 'down on his feet');
  step(10);
  assert.ok(Math.hypot(p.moveVX, p.moveVZ) > 1, 'the held stick walks him');
  assert.equal(p.sprinting, false, 'R1 held into the shot runs him no more');
  // He stops between Chuck and the rim a step off him, the shot button he drove in with
  // still down, and the rebound comes down to Chuck.
  input().setAxis(0, 0);
  input().setAction('sprint', false);
  for (let tick = 0; tick < 150 && duel.ballState === 'shot'; tick++) step(1);
  play.player.setTranslation({ x: o.x - 1.1, y: restY, z: o.z }, true);
  step(2);
  ball.setTranslation({ x: o.x + 0.3, y: 0.3, z: o.z }, true);
  ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
  for (let tick = 0; tick < 60 && duel.owner !== 1; tick++) step(1);
  assert.equal(duel.owner, 1, 'Chuck caught it');
  // Squared up to the rim, Chuck holds the ball out in front of Shaq, in his reach.
  step(15);
  assert.ok(Math.hypot(p.x - o.x, p.z - o.z) < config.defense.swipe.startReach);
  assert.equal(p.swipe, null, 'the shot button held from his shot steals nothing');
  return { ...play, opponent: play.opponent!, o, pad };
}

for (const finish of ['layup', 'dunk off the two steps', 'dunk off the drive'] as const)
  test(`after a missed ${finish} and the other man's catch, down again he defends on the ground at once; a block wants fresh legs`, async (t) => {
    const { p, o, pad, player, opponent, step, letGo } = await missAndCatch(t, finish);
    // He lets go of everything he held into the drive.
    input().setAxis(0, 0);
    input().setAction('sprint', false);
    input().setAction('actionA', false);
    letGo();
    step(2);
    // Between the man and the rim, a step off him, his legs too tired for a block.
    player.setTranslation({ x: o.x - 1.1, y: restY, z: o.z }, true);
    step(3);
    p.energy = config.player.blockJumpEnergy;
    input().setAction('jump', true);
    step(1);
    input().setAction('jump', false);
    step(1);
    assert.equal(p.jump.phase, 'grounded', 'no block at 90');
    assert.equal(p.jump.reason, 'needs-fresh-legs');
    // Everything on the ground still works: the stance, the hands, the swipe, the feet, the body.
    input().setAction('actionB', true);
    step(1);
    input().setAction('actionB', false);
    step(1);
    assert.equal(p.mode, 'post', 'down in his stance');
    // In the stance the stick away from the man raises both hands (toward him is the forearm).
    const toward = opponentOnScreen(0)!;
    const length = Math.hypot(toward.x, toward.z);
    input().setSkillAxis(0, 0, 'down');
    step(1);
    input().setSkillAxis(-toward.x / length, -toward.z / length, 'change');
    step(2);
    assert.equal(p.defenseHands, 'up', 'both hands up');
    input().setSkillAxis(0, 0, 'up');
    step(2);
    input().setAction('actionA', true);
    step(2);
    assert.ok(p.swipe, 'a swipe at the ball');
    input().setAction('actionA', false);
    // Swiping he is all but rooted; the swipe over, his feet are his own again.
    for (let tick = 0; tick < 90 && p.swipe; tick++) step(1);
    assert.equal(p.swipe, null);
    const side = worldToStick(0, 1);
    input().setAxis(side.x, side.z);
    const before = player.translation();
    step(30);
    const stepped = player.translation().z - before.z;
    assert.ok(stepped > 0.3, `he steps along: ${stepped.toFixed(2)} m`);
    input().setAxis(0, 0);
    step(20);
    // Chuck walks into him: the body still stops him.
    const at = opponent.translation();
    const into = worldToStick(Math.sign(player.translation().x - at.x), 0);
    pad.axes[0] = into.x;
    pad.axes[1] = -into.z;
    step(40);
    pad.axes.fill(0);
    const gap = torsoGap(
      { ...player.translation(), angle: p.angle, legend: 'shaq' },
      { ...opponent.translation(), angle: o.angle, legend: 'chuck' },
    );
    assert.ok(gap > -0.03, `${gap.toFixed(3)} m into him`);
    input().flush();
  });

test('after the miss and the catch, with fresh legs his jump in time blocks the man’s shot', async (t) => {
  const { p, pad, player, opponent, step, letGo } = await missAndCatch(t, 'dunk off the two steps');
  input().setAxis(0, 0);
  input().setAction('sprint', false);
  input().setAction('actionA', false);
  letGo();
  step(30);
  // Chuck squares up for a jump shot five metres out; Shaq a metre in front of him, rested.
  opponent.setTranslation({ x: rim.x + 5, y: restY, z: 0.2 }, true);
  player.setTranslation({ x: rim.x + 4, y: restY, z: 0.2 }, true);
  step(40);
  assert.equal(duel.owner, 1);
  p.energy = 100;
  const release = Math.ceil((GREEN_START + GREEN_END) / 2 / dt);
  const jumpAt = release - Math.round(0.4 / dt);
  const blocks = duel.blocks;
  let blocker = -1,
    legs = p.energy;
  for (let tick = 0; tick < release + 60; tick++) {
    pad.buttons[2] = { pressed: tick < release, value: tick < release ? 1 : 0 };
    input().setAction('jump', tick === jumpAt);
    step(1);
    legs = Math.min(legs, p.energy);
    if (blocker < 0 && duel.blocks > blocks) blocker = duel.lastTouch;
  }
  pad.buttons[2] = { pressed: false, value: 0 };
  input().flush();
  assert.equal(duel.blocks, blocks + 1, 'blocked');
  assert.equal(blocker, 0, 'his hand on it');
  assert.ok(legs <= 100 - config.player.blockJumpCost + 1, `the block took half his legs: ${legs}`);
});
