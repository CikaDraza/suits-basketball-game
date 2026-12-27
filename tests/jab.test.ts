import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test, { type TestContext } from 'node:test';
import { Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ANIMATION_PATHS } from '../src/game/assets/manifest';
import { config } from '../src/game/data/gameConfig';
import moveData from '../src/game/data/shaq-moves.json' with { type: 'json' };
import { duel } from '../src/game/entities/Duel';
import { createImportedJab } from '../src/game/entities/importedJab';
import { jabFoot, jabOffsets, jabReach, type JabOffsets } from '../src/game/simulation/jabStep';
import type { Fighter } from '../src/game/simulation/types';
import { close, court, distance, dt, input, worldToStick } from './helpers/court';
import { loadCharacter } from './helpers/loadCharacter';

const H = config.handling;
/** Ticks a quick flick stays out: under the tap window. */
const FLICK = Math.max(1, Math.floor(H.jabTapWindow / dt) - 2);
/** Ticks a press is held past the tap window. */
const PAST = Math.ceil(H.jabTapWindow / dt) + 3;
/** Ticks a jab plays, out and back. */
const JAB = Math.ceil(H.jabDuration / dt) + 1;
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const LEFT = 1,
  RIGHT = -1;
/** Flicked ahead, back, to his left or right: the foot that steps out. */
const FLICKS = [
  { name: 'ahead', ahead: 1, left: 0, foot: RIGHT },
  { name: 'back', ahead: -1, left: 0, foot: RIGHT },
  { name: 'to his left', ahead: 0, left: 1, foot: LEFT },
  { name: 'to his right', ahead: 0, left: -1, foot: RIGHT },
] as const;

/** Where `point` is from his body, ahead along his facing and to his left (m). */
function local(p: Fighter, body: { x: number; z: number }, point: { x: number; z: number }) {
  const dx = point.x - body.x,
    dz = point.z - body.z,
    sin = Math.sin(p.angle),
    cos = Math.cos(p.angle);
  return { ahead: dx * sin + dz * cos, left: dx * cos - dz * sin };
}

/** Shaq on the court with the ball. A flick lasts as many ticks as it is held. */
async function withBall(t: TestContext, dribbling: boolean) {
  const harness = await court(t);
  const tick = harness.step;
  const p = harness.setup('shaq', 'live');
  tick(5);
  assert.equal(duel.owner, 0);
  assert.equal(p.handling, 'hold');
  /** The stick toward a direction in his own frame. */
  const stick = (ahead: number, left: number) => {
    const sin = Math.sin(p.angle),
      cos = Math.cos(p.angle);
    return worldToStick(ahead * sin + left * cos, ahead * cos - left * sin);
  };
  const press = (ahead: number, left: number) => {
    const s = stick(ahead, left);
    input().setAxis(s.x, s.z);
  };
  const letGo = () => input().setAxis(0, 0);
  /** Out and back before the tap window ends; the release is told on the next tick. */
  const flick = (ahead: number, left: number, ticks = FLICK) => {
    press(ahead, left);
    tick(ticks);
    letGo();
    tick(1);
  };
  if (dribbling) {
    // Held past the window he puts the ball down and goes; let go, he stops, still dribbling.
    press(1, 0);
    tick(PAST + 12);
    letGo();
    tick(60);
    assert.equal(p.handling, 'dribble');
    assert.ok(Math.hypot(p.moveVX, p.moveVZ) < 0.05, 'stopped');
  }
  return { ...harness, p, tick, press, letGo, flick };
}

test('the jab’s reach goes out and back, and its offsets are the recording’s, mirrored for the left foot', () => {
  assert.equal(jabReach(0), 0);
  assert.equal(jabReach(H.jabDuration), 0);
  close(jabReach(H.jabDuration / 2), 1);
  close(jabReach(H.jabDuration * 0.25), jabReach(H.jabDuration * 0.75));

  const frames = moveData.jab.frames,
    stride = moveData.jab.stride,
    last = frames.length - stride;
  const right = jabOffsets(1, RIGHT, {} as JabOffsets),
    left = jabOffsets(1, LEFT, {} as JabOffsets),
    start = jabOffsets(0, RIGHT, {} as JabOffsets);
  for (const value of Object.values(start)) close(value, 0);
  // Down ahead: the stepping foot out about 0.4 m, his hips carried a quarter metre.
  close(right.footAhead, frames[last + 3]);
  close(right.hipsAhead, frames[last + 1]);
  assert.ok(right.footAhead > 0.35, `${right.footAhead}`);
  assert.ok(right.hipsAhead > 0.15 && right.hipsAhead < right.footAhead, `${right.hipsAhead}`);
  close(left.footAhead, right.footAhead);
  close(left.hipsAhead, right.hipsAhead);
  close(left.footLeft, -right.footLeft);
  close(left.hipsLeft, -right.hipsLeft);
});

test('flicked to his left the left foot jabs; to his right, ahead or back, the right one', () => {
  for (const angle of [0, 0.7, -2.1, Math.PI]) {
    const sin = Math.sin(angle),
      cos = Math.cos(angle);
    for (const { name, ahead, left, foot } of FLICKS)
      assert.equal(
        jabFoot(angle, ahead * sin + left * cos, ahead * cos - left * sin),
        foot,
        `${name} at ${angle}`,
      );
  }
});

test('holding the ball, a quick flick in any direction jabs with that side’s foot', async (t) => {
  const { p, player, flick, tick } = await withBall(t, false);
  for (const { name, ahead, left, foot } of FLICKS) {
    const jabs = duel.jabs,
      spot = { ...player.translation() };
    flick(ahead, left);
    assert.equal(duel.jabs, jabs + 1, name);
    assert.ok(p.jab > 0, name);
    assert.equal(p.jabFoot, foot, name);
    assert.equal(p.handling, 'hold', name);
    tick(JAB);
    assert.equal(p.jab, 0, name);
    assert.equal(p.handling, 'hold', name);
    assert.ok(distance(player.translation(), spot) < 0.01, `${name}: he stays on his spot`);
  }
});

test('dribbling on the spot, a quick flick jabs without moving or turning him, and he keeps the dribble', async (t) => {
  const { p, player, flick, press, tick } = await withBall(t, true);
  for (const { name, ahead, left, foot } of FLICKS) {
    const jabs = duel.jabs,
      dribbles = duel.dribbles,
      angle = p.angle,
      spot = { ...player.translation() };
    // While it is told apart from a run, the press holds him where he is, facing as he was.
    press(ahead, left);
    tick(FLICK);
    assert.equal(p.jab, 0, name);
    assert.ok(distance(player.translation(), spot) < 0.005, `${name}: no step while it waits`);
    close(wrap(p.angle - angle), 0, 1e-6);
    flick(ahead, left, 0);
    assert.equal(duel.jabs, jabs + 1, name);
    assert.ok(p.jab > 0, name);
    assert.equal(p.jabFoot, foot, name);
    tick(JAB);
    assert.equal(p.jab, 0, name);
    assert.equal(p.handling, 'dribble', name);
    assert.equal(duel.owner, 0, name);
    assert.equal(duel.ballControl.owner, 0, name);
    assert.equal(duel.dribbles, dribbles, name);
    assert.ok(distance(player.translation(), spot) < 0.01, `${name}: he stays on his spot`);
    close(wrap(p.angle - angle), 0, 1e-6);
  }
});

test('a press held past the tap window runs him instead, and cuts a jab short', async (t) => {
  const { p, player, flick, press, letGo, tick } = await withBall(t, true);
  const jabs = duel.jabs,
    spot = { ...player.translation() };
  press(1, 0);
  tick(PAST + 30);
  assert.equal(duel.jabs, jabs);
  assert.ok(distance(player.translation(), spot) > 0.3, 'he dribbles off');
  // Still on the move, a quick flick just steers him.
  letGo();
  tick(2);
  flick(0, 1);
  assert.equal(duel.jabs, jabs, 'no jab on the move');
  tick(60);
  // Stopped again: a jab, then a press held on through it.
  flick(1, 0);
  assert.equal(duel.jabs, jabs + 1);
  const from = { ...player.translation() };
  press(1, 0);
  tick(PAST);
  assert.equal(p.jab, 0, 'the run cuts the jab short');
  tick(20);
  assert.ok(distance(player.translation(), from) > 0.2, 'and he goes');
  letGo();
});

/** How far ahead of him the ball gets with no jab, and in a jab flicked to his right. */
async function ballReach(t: TestContext, dribbling: boolean) {
  const { p, player, ball, flick, tick } = await withBall(t, dribbling);
  const lead = () => local(p, player.translation(), ball.translation()).ahead;
  // His hand's own reach over a whole bounce, with no jab.
  let before = -Infinity;
  for (let i = 0; i < 40; i++) {
    tick(1);
    before = Math.max(before, lead());
  }
  flick(0, -1);
  let peak = -Infinity,
    step = 0;
  for (let i = 0; i < JAB; i++) {
    const offsets = jabOffsets(jabReach(p.jab), p.jabFoot, {} as JabOffsets);
    step = Math.max(step, dribbling ? offsets.footAhead : offsets.hipsAhead);
    peak = Math.max(peak, lead());
    tick(1);
  }
  return { before, peak, step };
}

test('a held ball goes out with his hips', async (t) => {
  const { before, peak, step } = await ballReach(t, false);
  assert.ok(step > 0.2, `${step}`);
  close(peak - before, step, 0.03);
});

test('a dribbled ball bounces ahead of the stepping foot', async (t) => {
  const { before, peak, step } = await ballReach(t, true);
  assert.ok(step > 0.35, `${step}`);
  assert.ok(peak > before + step * 0.5, `${peak} from ${before}, step ${step}`);
});

async function recording(path: string) {
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'CPUJab', loadTexture: async () => new Texture() }));
  const bytes = await readFile(`public/${path}`);
  return loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
}

test('Shaq’s filmed jab steps one foot out ahead and back while the other one stays down', async (t) => {
  const shaq = await loadCharacter('shaq');
  t.after(() => shaq.dispose());
  const layup = await recording(ANIMATION_PATHS.shaq.layup);
  const at = (bone: string) => shaq.bones[bone].getWorldPosition(new Vector3());
  shaq.reset();
  const rest = { LeftFoot: at('LeftFoot'), RightFoot: at('RightFoot'), Hips: at('Hips') };
  const DT = 1 / 60;

  // Nothing to show: his pose is the game's.
  const layer = createImportedJab(shaq.model, [layup]);
  layer.step(DT, 0, RIGHT, false);
  layer.apply();
  shaq.model.updateMatrixWorld(true);
  assert.equal(layer.debug.applied, 0);
  for (const bone of ['LeftFoot', 'RightFoot', 'Hips'] as const)
    close(at(bone).distanceTo(rest[bone]), 0, 1e-6);

  // The model faces +z; his left is +x.
  const out: Record<number, Vector3> = {};
  for (const foot of [RIGHT, LEFT]) {
    layer.step(DT, 0, foot, true);
    shaq.reset();
    layer.step(DT, 1, foot, false);
    assert.equal(layer.debug.side, foot > 0 ? 'left' : 'right');
    layer.apply();
    shaq.model.updateMatrixWorld(true);
    assert.ok(layer.debug.applied > 0);
    const stepping = foot > 0 ? 'LeftFoot' : 'RightFoot',
      pivot = foot > 0 ? 'RightFoot' : 'LeftFoot';
    out[foot] = at(stepping).sub(rest[stepping]);
    const still = at(pivot).sub(rest[pivot]),
      hips = at('Hips').sub(rest.Hips);
    assert.ok(out[foot].z > 0.3, `the ${stepping} goes ahead: ${out[foot].z}`);
    assert.ok(Math.hypot(still.x, still.z) < 0.06, `the ${pivot} stays: ${still.toArray()}`);
    assert.ok(hips.z > 0.15 && hips.z < out[foot].z, `his hips follow: ${hips.z}`);
  }
  close(out[LEFT].z, out[RIGHT].z, 0.02);
  close(out[LEFT].x, -out[RIGHT].x, 0.02);

  // Back from it: the layer fades out instead of snapping.
  layer.step(DT, 0, LEFT, false);
  assert.ok(layer.debug.weight > 0 && layer.debug.weight < 1);
  layer.step(config.animation.moves.jab.blendOut, 0, LEFT, false);
  assert.equal(layer.debug.weight, 0);
  assert.equal(layer.debug.side, null);
});
