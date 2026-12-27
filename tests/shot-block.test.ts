import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { config, level } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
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
 * release (null: never). Runs until the ball has come down somewhere.
 */
async function jumpShot(
  t: TestContext,
  jump: number | null,
  { from = 5, gap = 1, aside = 0 }: { from?: number; gap?: number; aside?: number } = {},
) {
  const [, pad] = connectPads(t);
  const h = await court(t, true);
  const p = h.setup('shaq', 'live');
  const o = duel.players[1];
  h.player.setTranslation({ x: rim.x + from, y: restY, z: 0.2 }, true);
  h.opponent!.setTranslation({ x: rim.x + from - gap, y: restY, z: 0.2 + aside }, true);
  h.step(40);
  const jumpAt = jump === null ? -1 : RELEASE + Math.round(jump / dt);
  const shots = duel.shots;
  input().setAction('actionA', true);
  let flight: typeof duel.flight | null = null;
  let swat: { x: number; y: number; z: number } | null = null;
  for (let tick = 0; tick < RELEASE + 90; tick++) {
    if (tick === RELEASE) input().setAction('actionA', false);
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
  const handsUp = config.shots.contestPenalty * config.player.shaq.accuracy;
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
