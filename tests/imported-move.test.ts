import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadCharacter } from './helpers/loadCharacter';
import { ANIMATION_PATHS } from '../src/game/assets/manifest';
import { config } from '../src/game/data/gameConfig';
import moveData from '../src/game/data/shaq-moves.json' with { type: 'json' };
import { createImportedMove, SHAQ_MOVE_CLIPS } from '../src/game/entities/importedMove';
import { createImportedShot } from '../src/game/entities/importedShot';
import { createPalmSocket } from '../src/game/entities/palmSockets';
import {
  createMoveSample,
  moveFloor,
  moveRate,
  moveTiming,
  sampleMove,
} from '../src/game/simulation/shotMoves';
import { GREEN_START } from '../src/game/simulation/shotMotion';
import type { MoveClip, ShotMove } from '../src/game/simulation/types';

const DT = 1 / 60;
const tuning = config.animation.moves;

async function recording(path: string) {
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'CPUMove', loadTexture: async () => new Texture() }));
  const bytes = await readFile(`public/${path}`);
  return loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
}

const playing = (clip: MoveClip, time: number): ShotMove => ({
  clip,
  rate: moveRate(clip),
  time,
  phase: 'raise',
  origin: time,
  start: time,
  x: 0,
  z: 0,
  frame: 0,
  turn: 0,
  turnTime: 0,
  elapsed: 0,
  bend: null,
  squared: false,
  pace: 1,
});

test('the left hand’s moves are the right hand’s in a mirror, and every shot meets the green at the forehead', () => {
  const pairs = [
    ['hookRight', 'hookLeft', true],
    ['layupRight', 'layupLeft', true],
    ['runningFloaterRight', 'runningFloaterLeft', true],
    // The classic shot's arms are the same for either hand: only the two steps are mirrored.
    ['layupJumperRight', 'layupJumperLeft', false],
  ] as const;
  for (const [rightClip, leftClip, ball] of pairs) {
    const right = moveData.moves[rightClip].frames,
      left = moveData.moves[leftClip].frames;
    assert.equal(right.length, left.length);
    // The mirror stands where the recording does within 2 cm (Shaq's rig is that symmetric).
    const lift = Math.abs(moveData.moves[rightClip].floor - moveData.moves[leftClip].floor);
    for (let i = 0; i < right.length; i += moveData.stride) {
      const at = `${leftClip} frame ${i / moveData.stride}`;
      // Turn, sideways travel and the ball's side are mirrored; the rest is the same.
      assert.ok(Math.abs(left[i] + right[i]) < 1e-3, `yaw, ${at}`);
      assert.ok(Math.abs(left[i + 1] + right[i + 1]) < 1e-3, `travel to his left, ${at}`);
      assert.ok(Math.abs(left[i + 2] - right[i + 2]) < 1e-3, `travel ahead, ${at}`);
      assert.ok(Math.abs(left[i + 3] - right[i + 3]) < 1e-3 + lift, `hips height, ${at}`);
      if (!ball) continue;
      // The shoulders turn the mirror way too (the classic shot's arms are not mirrored).
      const frame = i / moveData.stride;
      const shoulders = [rightClip, leftClip].map((clip) => moveData.moves[clip].shoulders[frame]);
      assert.ok(Math.abs(shoulders[0] + shoulders[1]) < 0.02, `shoulders, ${at}`);
      assert.ok(Math.abs(left[i + 4] + right[i + 4]) < 0.02, `ball to his left, ${at}`);
      assert.ok(Math.abs(left[i + 5] - right[i + 5]) < 0.02, `ball height, ${at}`);
      assert.ok(Math.abs(left[i + 6] - right[i + 6]) < 0.02, `ball ahead, ${at}`);
    }
  }
  const forehead = config.player.shaq.height - config.ball.foreheadOffset;
  const sample = createMoveSample();
  for (const clip of [
    'hookRight',
    'hookLeft',
    'floater',
    'layupRight',
    'layupLeft',
    'layupJumperRight',
    'layupJumperLeft',
    'runningFloaterRight',
    'runningFloaterLeft',
  ] as const) {
    const timing = moveTiming(clip);
    sampleMove(clip, timing.start + GREEN_START * moveRate(clip), sample);
    const height = sample.ball.y - moveFloor(clip);
    // The classic shot's arms meet the forehead on their own meter, here within 2 cm.
    const tolerance = clip.startsWith('layupJumper') ? 0.02 : 0.005;
    assert.ok(Math.abs(height - forehead) < tolerance, `${clip}: ${height} m at the green`);
    sampleMove(clip, timing.start, sample);
    assert.ok(sample.ball.y < forehead - 0.3, `${clip} starts with the ball low`);
    // Higher at the set point than at the green: the meter keeps lifting it (the classic shot's
    // arms less high than a hook's or a layup's one hand).
    sampleMove(clip, timing.set, sample);
    const above = clip.startsWith('layupJumper') ? 0.15 : 0.3;
    assert.ok(sample.ball.y > forehead + above, `${clip} at the set point`);
  }
  // The step-back's two steps take him back, away from where he faced.
  const steps = moveTiming('stepBack');
  sampleMove('stepBack', steps.from, sample);
  const from = { left: sample.left, ahead: sample.ahead };
  sampleMove('stepBack', steps.end, sample);
  assert.ok(sample.ahead - from.ahead < -0.2, `${sample.ahead - from.ahead} m ahead`);
  // A layup's first step comes before the meter, and its two steps take him in, ahead of where
  // he faced, by the green.
  for (const clip of ['layupRight', 'layupJumperLeft', 'runningFloaterRight'] as const) {
    const timing = moveTiming(clip);
    assert.equal(timing.from, tuning.layup.from);
    assert.ok(timing.start > timing.from + 0.15, `${clip} steps before the meter`);
    sampleMove(clip, timing.from, sample);
    const first = sample.ahead;
    sampleMove(clip, timing.start + GREEN_START * moveRate(clip), sample);
    assert.ok(sample.ahead - first > 0.8, `${clip}: ${sample.ahead - first} m in by the green`);
  }
});

test('a filmed move plays on Shaq’s whole body: hips turned and kept by the capsule, the ball in his hands', async (t) => {
  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const hook = await recording(ANIMATION_PATHS.shaq.hook);
  const layup = await recording(ANIMATION_PATHS.shaq.layup);
  assert.deepEqual(
    [...hook.animations, ...layup.animations].map((clip) => clip.name).sort(),
    [...SHAQ_MOVE_CLIPS].sort(),
  );
  const hips = active.bones.Hips;
  const restInverse = hips.quaternion.clone().invert();
  const restPosition = hips.position.clone();
  const layer = createImportedMove(active.model, [hook, layup]);
  const palms = {
    Left: createPalmSocket(active.bones.LeftHand, 'shaq', 'Left'),
    Right: createPalmSocket(active.bones.RightHand, 'shaq', 'Right'),
  };
  const turn = new Quaternion(),
    facing = new Vector3(),
    normal = new Vector3(),
    point = new Vector3();
  const palmBall = (side: 'Left' | 'Right') => {
    normal.set(0, 0, 1).applyQuaternion(palms[side].getWorldQuaternion(turn));
    return palms[side].getWorldPosition(new Vector3()).addScaledVector(normal, config.ball.radius);
  };
  const frame = (move: ShotMove | null, reset = false) => {
    active.reset();
    layer.step(DT, move, reset);
    layer.apply();
    active.model.updateWorldMatrix(true, true);
  };
  const sample = createMoveSample();
  // Both hands hold the ball, then the shooting palm alone (scripts/prepare-shaq-moves.mjs).
  const cases = [
    { clip: 'hookRight', time: 2.6, hand: null },
    { clip: 'hookRight', time: 3.3, hand: 'Right' },
    { clip: 'hookLeft', time: 2.6, hand: null },
    { clip: 'hookLeft', time: 3.3, hand: 'Left' },
    { clip: 'floater', time: 2.7, hand: null },
    { clip: 'floater', time: 3.5, hand: 'Right' },
    { clip: 'layupRight', time: 2.3, hand: null },
    { clip: 'layupLeft', time: 2.3, hand: null },
    { clip: 'layupLeft', time: 3.5, hand: 'Left' },
    // The running floater: its two steps' arms, then the hook's in the ball's hand.
    { clip: 'runningFloaterRight', time: 2.3, hand: null },
    { clip: 'runningFloaterRight', time: 3.3, hand: 'Right' },
    { clip: 'runningFloaterLeft', time: 3.3, hand: 'Left' },
  ] as const;
  for (const { clip, time, hand } of cases) {
    frame(null, true);
    for (let f = 0; f < Math.ceil(tuning.blendIn / DT) + 1; f++) frame(playing(clip, time));
    assert.equal(layer.debug.phase, 'move');
    assert.equal(layer.debug.weight, 1);
    assert.ok(layer.ownsArms() && layer.ownsLegs());
    assert.ok(layer.debug.appliedLower >= 8, `${layer.debug.appliedLower} leg bones`);
    // The capsule carries the turn and the travel: the hips face ahead over their rest spot.
    facing.set(0, 0, 1).applyQuaternion(turn.copy(hips.quaternion).multiply(restInverse));
    assert.ok(Math.abs(Math.atan2(facing.x, facing.z)) < 1e-4, `${clip} hips turn`);
    assert.equal(hips.position.x, restPosition.x);
    assert.equal(hips.position.z, restPosition.z);
    sampleMove(clip, time, sample);
    assert.ok(Math.abs(hips.position.y - sample.hipsY) < 0.002, `${clip} hips height`);
    // The simulation's ball is where the rendered hands hold it.
    const held = hand
      ? palmBall(hand)
      : palmBall('Left').add(palmBall('Right')).multiplyScalar(0.5);
    const gap = held.distanceTo(point.set(sample.ball.x, sample.ball.y, sample.ball.z));
    assert.ok(gap < 0.01, `${clip} at ${time} s: hands and ball ${gap.toFixed(4)} m apart`);
  }

  // The two steps into the classic shot: its arms, laid over them by the classic shot's layer,
  // hold the ball where the simulation has it once the meter is at the green.
  const shot = await recording(ANIMATION_PATHS.shaq.shot);
  active.reset();
  const arms = createImportedShot(active.model, shot.scene, shot.animations);
  for (const clip of ['layupJumperRight', 'layupJumperLeft'] as const) {
    const timing = moveTiming(clip);
    frame(null, true);
    arms.step(DT, 0, false, true);
    let charge = 0;
    for (let f = 0; f <= Math.round(GREEN_START / DT); f++) {
      charge = f * DT;
      active.reset();
      layer.step(DT, playing(clip, timing.start + charge * moveRate(clip)), false);
      arms.step(DT, charge, false, false);
      layer.apply();
      arms.apply();
      active.model.updateWorldMatrix(true, true);
    }
    assert.equal(arms.debug.weight, 1);
    sampleMove(clip, timing.start + charge * moveRate(clip), sample);
    const held = palmBall('Left').add(palmBall('Right')).multiplyScalar(0.5);
    const gap = held.distanceTo(point.set(sample.ball.x, sample.ball.y, sample.ball.z));
    assert.ok(gap < 0.01, `${clip} at the green: hands and ball ${gap.toFixed(4)} m apart`);
  }
  arms.step(DT, 0, false, true);

  // The step-back's steps leave the ball to the hand IK and stand on the recording's legs.
  frame(null, true);
  for (let f = 0; f < 12; f++) frame(playing('stepBack', 2));
  assert.ok(layer.ownsLegs());
  assert.equal(layer.ownsArms(), false);

  // When the move ends, back to the game's pose over blendOut; a reset drops it at once.
  frame(null);
  assert.equal(layer.debug.phase, 'exit');
  assert.equal(layer.ownsLegs(), false);
  for (let f = 0; f < Math.ceil(tuning.blendOut / DT) + 1; f++) frame(null);
  assert.equal(layer.debug.phase, 'inactive');
  for (let f = 0; f < 5; f++) frame(playing('hookLeft', 2.8));
  frame(playing('hookLeft', 2.8), true);
  assert.equal(layer.debug.phase, 'inactive');
  assert.equal(layer.debug.weight, 0);
});
