import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level, type Legend } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { resolveSkillFrame, type SkillVector } from '../src/game/input/skillGesture';
import { stickShotDirection, type StickShotDirection } from '../src/game/input/stickShot';
import { GREEN_START } from '../src/game/simulation/shotMotion';
import {
  classicArms,
  createMoveSample,
  moveTiming,
  sampleMove,
} from '../src/game/simulation/shotMoves';
import type { Fighter, ShotKind } from '../src/game/simulation/types';
import { court, dt, input, restY, worldToStick } from './helpers/court';

const yaw = config.camera.inputAngle;
const rise = config.camera.height - config.camera.target[1];
const pitch = rise / Math.hypot(config.camera.horizontalDistance, rise);
const rim = { x: level.hoop.x, z: level.hoop.z };
/** Ticks for a held stick to count as a shot, for the shot button to count as held, and for
 * the meter to reach the green. */
const HOLD = Math.ceil(config.shots.stickHold / dt) + 2;
const PRESS = Math.ceil(config.shots.minHold / dt) + 1;
const GREEN = Math.ceil(GREEN_START / dt) + 2;
const distanceToRim = (p: Fighter) => Math.hypot(p.x - rim.x, p.z - rim.z);
const rimHeading = (p: Fighter) => Math.atan2(rim.x - p.x, rim.z - p.z);

/** The right stick toward, away from or beside the rim, as the screen shows it. */
function stickFor(heading: number, side: StickShotDirection): SkillVector {
  const ahead = resolveSkillFrame({ x: 1, z: 0 }, heading, yaw, pitch)!.screenForward;
  const vector =
    side === 'toward'
      ? ahead
      : side === 'back'
        ? { x: -ahead.x, z: -ahead.z }
        : side === 'left'
          ? { x: -ahead.z, z: ahead.x }
          : { x: ahead.z, z: -ahead.x };
  assert.equal(stickShotDirection(vector, heading, yaw, pitch), side);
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
    const vector = stickFor(rimHeading(p), side);
    input().setSkillAxis(vector.x, vector.z, 'change');
  };
  const letGo = () => input().setSkillAxis(0, 0, 'up');
  return { ...harness, p, hold, letGo };
}

/** The move's two steps play out with the ball in the recording's hands; then the meter. */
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
  // The steps took the recording's seconds, on the move's own clock.
  const steps = (timing.start - timing.from) / config.animation.moves.layup.rate;
  const took = p.move!.elapsed;
  assert.ok(Math.abs(took - steps) < 2 * dt, `${took} s of steps`);
  assert.ok(Math.hypot(p.x - from.x, p.z - from.z) > 0.2, 'the two steps carry him');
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

test('off a sprint the right stick takes the layup; held away from the rim, the running floater in the ball’s hand', async (t) => {
  for (const hand of [-1, 1] as const) {
    const side = hand > 0 ? 'Left' : 'Right';
    const floater = await drive(t, { x: 7.2, z: 0.4 }, { hand });
    floater.hold('back');
    floater.step(HOLD);
    assert.equal(floater.p.shotInput, 'stick');
    twoSteps(
      floater,
      'layupFloater',
      `layupFloater${duel.ballControl.hand > 0 ? 'Left' : 'Right'}`,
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
    assert.equal(layup.p.move?.phase, 'steps');
    input().flush();
  }
});

test('let go during the two steps, he finishes them and stops with the ball', async (t) => {
  const { p, step } = await drive(t, { x: 4.9, z: 0.6 });
  input().setAction('actionA', true);
  step(1 + PRESS + 3);
  assert.equal(p.move?.phase, 'steps');
  input().setAction('actionA', false);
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

test('near the rim the sprint still dunks; at a walk, for Chuck or with the rim behind it is the classic shot', async (t) => {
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

  // Chuck has no filmed moves.
  const chuck = await drive(t, { x: 4.9, z: 0.6 }, { legend: 'chuck' });
  input().setAction('actionA', true);
  chuck.step(1 + PRESS);
  assert.equal(chuck.p.shotKind, 'jumper');
  assert.equal(chuck.p.move, null);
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
