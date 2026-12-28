import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel, opponentOnScreen } from '../src/game/entities/Duel';
import { useHarnessStore } from '../src/game/state/harnessStore';
import { GREEN_END, GREEN_START } from '../src/game/simulation/shotMotion';
import { connectPads, court, dt, input, restY, worldToStick } from './helpers/court';

const rim = { x: level.hoop.x, z: level.hoop.z };
const jumpBlock = config.shots.jumpBlock;
/** Ticks from the shot button's press to a release in the middle of the green. */
const RELEASE = Math.ceil((GREEN_START + GREEN_END) / 2 / dt);

/**
 * Shaq `from` the rim with the ball, Chuck (a second player on a pad) `gap` in front of him on
 * the line to the rim, or `aside` off it. Shaq goes up for a standing jump shot and lets go in
 * the middle of the green; Chuck's jump button goes down for a tick `jump` seconds from that
 * release (null: never). With `hands` Chuck's right stick raises both hands over his head (`up`)
 * or stretches one arm out to the side (`wide`): from before the shot, or `raise` seconds before
 * the release. With `cpu` Chuck is the computer. Runs until the ball has come down somewhere.
 */
async function jumpShot(
  t: TestContext,
  jump: number | null,
  {
    from = 5,
    gap = 1,
    aside = 0,
    hands,
    raise,
    cpu = false,
  }: {
    from?: number;
    gap?: number;
    aside?: number;
    hands?: 'up' | 'wide';
    raise?: number;
    cpu?: boolean;
  } = {},
) {
  const [, pad] = connectPads(t);
  const h = await court(t, true);
  const p = h.setup('shaq', 'live');
  const o = duel.players[1];
  h.player.setTranslation({ x: rim.x + from, y: restY, z: 0.2 }, true);
  h.opponent!.setTranslation({ x: rim.x + from - gap, y: restY, z: 0.2 + aside }, true);
  o.angle = Math.atan2(gap, -aside);
  h.step(40);
  if (cpu) {
    const previous = useHarnessStore.getState().testMode;
    useHarnessStore.getState().setTestMode(false);
    t.after(() => useHarnessStore.getState().setTestMode(previous));
  }
  const raiseHands = () => {
    const toward = opponentOnScreen(1)!;
    const l = Math.hypot(toward.x, toward.z);
    const v =
      hands === 'up'
        ? { x: -toward.x / l, z: -toward.z / l }
        : { x: -toward.z / l, z: toward.x / l };
    pad.axes.splice(2, 2, v.x, -v.z);
  };
  if (hands && raise === undefined) {
    raiseHands();
    h.step(20);
    assert.equal(o.defenseHands === 'up', hands === 'up', `his hands ${o.defenseHands}`);
  }
  const raiseAt = hands && raise !== undefined ? RELEASE - Math.round(raise / dt) : -1;
  const jumpAt = jump === null ? -1 : RELEASE + Math.round(jump / dt);
  const shots = duel.shots;
  input().setAction('actionA', true);
  let flight: typeof duel.flight | null = null;
  let swat: { x: number; y: number; z: number } | null = null;
  for (let tick = 0; tick < RELEASE + 90; tick++) {
    if (tick === RELEASE) input().setAction('actionA', false);
    if (tick === raiseAt) raiseHands();
    pad.buttons[3] = { pressed: tick === jumpAt, value: tick === jumpAt ? 1 : 0 };
    const state = duel.ballState;
    h.step(1);
    if (!flight && duel.shots > shots) flight = { ...duel.flight };
    if (state === 'shot' && duel.ballState === 'loose' && duel.blocks > 0 && !swat) {
      const v = h.ball.linvel();
      swat = { x: v.x, y: v.y, z: v.z };
    }
  }
  input().flush();
  pad.axes.fill(0);
  assert.ok(flight, 'the shot went up');
  return { p, o, flight, swat };
}

test('a defender in the way of a standing jump shot, up in the air as the ball leaves the hands, blocks it back into the court', async (t) => {
  const { flight, swat } = await jumpShot(t, -0.4);
  assert.equal(duel.blocks, 1, 'blocked');
  assert.equal(flight.accuracy, 0);
  assert.equal(flight.blockAt, jumpBlock.swatAt);
  assert.deepEqual(duel.score, [0, 0]);
  assert.equal(duel.lastTouch, 1, 'the blocker touched it last');
  assert.ok(swat, 'swatted loose');
  // Back the way it came, away from the rim, and down at the floor.
  const back = (flight.sx - rim.x) * swat.x + (flight.sz - rim.z) * swat.z;
  assert.ok(back > 0, 'away from the rim');
  assert.ok(Math.hypot(swat.x, swat.z) > 0.9 * jumpBlock.swat, 'hard');
  assert.ok(swat.y <= 0, 'down');
  assert.match(duel.message, /REJECTED/);
});

test('a jump at the release is too late to touch the shot', async (t) => {
  const { flight: alone } = await jumpShot(t, null);
  const { flight: late } = await jumpShot(t, 0);
  assert.equal(duel.blocks, 0);
  assert.equal(late.accuracy, alone.accuracy, 'still on the floor as it left the hands');
});

test('crouching for the jump as the ball leaves the hands, he takes much more off it than hands up would', async (t) => {
  const { flight: alone } = await jumpShot(t, null);
  const { flight: crouching } = await jumpShot(t, -0.15);
  assert.equal(duel.blocks, 0, 'no block: not up yet');
  // Hands up from the floor, square in front and in time, would take a fifth of it.
  const handsUp = alone.accuracy * config.shots.contest.groundShare;
  assert.ok(
    crouching.accuracy < alone.accuracy - handsUp - 0.1,
    `${alone.accuracy.toFixed(2)} alone, ${crouching.accuracy.toFixed(2)} crouching for the jump`,
  );
});

test('up in the air but off the line to the rim, a jump only contests the shot', async (t) => {
  const { flight } = await jumpShot(t, -0.4, { gap: 0.6, aside: 1.1 });
  assert.equal(duel.blocks, 0);
  assert.ok(flight.accuracy > 0);
});

test('a defender in the way at the rim, up in the air as the layup leaves the hands on the second step, blocks it', async (t) => {
  const [, pad] = connectPads(t);
  const h = await court(t, true);
  const p = h.setup('shaq', 'live');
  const o = duel.players[1];
  h.player.setTranslation({ x: rim.x + 3.6, y: restY, z: 0.6 }, true);
  h.opponent!.setTranslation({ x: rim.x + 1, y: restY, z: 0.4 }, true);
  h.step(30);
  // Dribbling on a held sprint to the rim, the shot button: the layup's two steps.
  input().setAction('handRight', true);
  h.step(1);
  input().setAction('handRight', false);
  const dx = rim.x - p.x,
    dz = rim.z - p.z,
    length = Math.hypot(dx, dz);
  const stick = worldToStick(dx / length, dz / length);
  input().setAxis(stick.x, stick.z);
  input().setAction('sprint', true);
  for (let tick = 0; tick < 60 && !p.sprinting; tick++) h.step(1);
  assert.equal(p.sprinting, true);
  input().setAction('actionA', true);
  const middle = (GREEN_START + GREEN_END) / 2;
  let jumped = false,
    released = false;
  for (let tick = 0; tick < 240 && duel.shots === 0; tick++) {
    // Up 0.4 s before it leaves the hands (the meter runs at the layup's pace), so that he is
    // well off the floor then.
    const jumpNow: boolean =
      !jumped && p.move?.phase === 'raise' && p.charge >= middle - 0.4 * p.move.pace;
    pad.buttons[3] = { pressed: jumpNow, value: jumpNow ? 1 : 0 };
    jumped ||= jumpNow;
    if (!released && p.charge >= middle) {
      input().setAction('actionA', false);
      released = true;
    }
    h.step(1);
  }
  assert.ok(jumped && released);
  assert.equal(duel.shots, 1);
  assert.equal(duel.flight.blockAt, jumpBlock.swatAt, 'up in its way as it left the hands');
  assert.equal(o.jump.phase, 'airborne');
  h.step(20);
  assert.equal(duel.blocks, 1);
  assert.equal(duel.ballState, 'loose');
  assert.deepEqual(duel.score, [0, 0]);
});

const groundShare = config.shots.contest.groundShare;

test('both hands up over his head, square in front and in time, take a fifth off the open shot; an arm out wide, a man well wide of the line or behind the shooter take nothing', async (t) => {
  const { flight: wide } = await jumpShot(t, null, { gap: 1.5, hands: 'wide' });
  const { flight: up } = await jumpShot(t, null, { gap: 1.5, hands: 'up' });
  assert.ok(
    Math.abs(up.accuracy / wide.accuracy - (1 - groundShare)) < 1e-6,
    `${wide.accuracy.toFixed(3)} arm out, ${up.accuracy.toFixed(3)} hands up`,
  );
  // Close to him but off to the side of his line to the rim: hands up are no defense.
  const { flight: side } = await jumpShot(t, null, { gap: 0.6, aside: 1.7, hands: 'up' });
  assert.equal(side.accuracy, wide.accuracy, 'well wide of the line');
  // Behind him, however close.
  const { flight: behind } = await jumpShot(t, null, { gap: -1, hands: 'up' });
  assert.equal(behind.accuracy, wide.accuracy, 'behind the shooter');
});

test('hands raised a moment before the ball leaves take only part of it; raised as it goes, nothing', async (t) => {
  const { flight: wide } = await jumpShot(t, null, { gap: 1.5, hands: 'wide' });
  const { flight: late } = await jumpShot(t, null, { gap: 1.5, hands: 'up', raise: 0.1 });
  const ratio = late.accuracy / wide.accuracy;
  assert.ok(ratio > 1 - groundShare + 0.05 && ratio < 1 - 0.05, `late: ${ratio.toFixed(3)}`);
  const { flight: tooLate } = await jumpShot(t, null, { gap: 1.5, hands: 'up', raise: 0 });
  assert.equal(tooLate.accuracy, wide.accuracy, 'up as it left the hands');
});

test('one defense counts once: going up with his hands up takes as much as the jump alone, and more than hands up from the floor', async (t) => {
  const { flight: jumpUp } = await jumpShot(t, -0.15, { gap: 1.5, hands: 'up' });
  const { flight: jumpWide } = await jumpShot(t, -0.15, { gap: 1.5, hands: 'wide' });
  assert.equal(duel.blocks, 0, 'not up yet: no block');
  assert.equal(jumpUp.accuracy, jumpWide.accuracy);
  const { flight: floor } = await jumpShot(t, null, { gap: 1.5, hands: 'up' });
  assert.ok(jumpUp.accuracy < floor.accuracy, 'the jump takes more');
});

test('the CPU guarding in front, his hands up as the meter runs, is measured the same way: a fifth off the shot', async (t) => {
  const ai = config.ai;
  const saved = { ...ai };
  t.after(() => Object.assign(ai, saved));
  Object.assign(ai, { blockChance: 0 });
  const { flight: alone } = await jumpShot(t, null, { gap: 1.5 });
  const { flight: cpu, o } = await jumpShot(t, null, { gap: 1.5, cpu: true });
  assert.equal(o.jump.phase, 'grounded', 'he stayed down');
  assert.ok(
    Math.abs(cpu.accuracy / alone.accuracy - (1 - groundShare)) < 0.01,
    `${alone.accuracy.toFixed(3)} alone, ${cpu.accuracy.toFixed(3)} against the CPU`,
  );
});
