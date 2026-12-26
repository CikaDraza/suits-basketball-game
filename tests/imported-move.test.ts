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
import { createPalmSocket } from '../src/game/entities/palmSockets';
import {
  createMoveSample,
  moveFloor,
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
  time,
  phase: 'raise',
  start: time,
  x: 0,
  z: 0,
  frame: 0,
  turn: 0,
  turnTime: 0,
  elapsed: 0,
});

test('the left hook is the right hook in a mirror, and every shot meets the green at the forehead', () => {
  const right = moveData.moves.hookRight.frames,
    left = moveData.moves.hookLeft.frames;
  assert.equal(right.length, left.length);
  for (let i = 0; i < right.length; i += moveData.stride) {
    // Turn, sideways travel and the ball's side are mirrored; the rest is the same.
    assert.ok(Math.abs(left[i] + right[i]) < 1e-3, `yaw at frame ${i / moveData.stride}`);
    assert.ok(Math.abs(left[i + 1] + right[i + 1]) < 1e-3, 'travel to his left');
    assert.ok(Math.abs(left[i + 2] - right[i + 2]) < 1e-3, 'travel ahead');
    assert.ok(Math.abs(left[i + 3] - right[i + 3]) < 1e-3, 'hips height');
    assert.ok(Math.abs(left[i + 4] + right[i + 4]) < 0.02, 'ball to his left');
    assert.ok(Math.abs(left[i + 5] - right[i + 5]) < 0.02, 'ball height');
    assert.ok(Math.abs(left[i + 6] - right[i + 6]) < 0.02, 'ball ahead');
  }
  const forehead = config.player.shaq.height - config.ball.foreheadOffset;
  const sample = createMoveSample();
  for (const clip of ['hookRight', 'hookLeft', 'floater'] as const) {
    const timing = moveTiming(clip);
    sampleMove(clip, timing.start + GREEN_START, sample);
    const height = sample.ball.y - moveFloor(clip);
    assert.ok(Math.abs(height - forehead) < 0.005, `${clip}: ${height} m at the green`);
    sampleMove(clip, timing.start, sample);
    assert.ok(sample.ball.y < forehead - 0.3, `${clip} starts with the ball low`);
    // Higher at the set point than at the green: the meter keeps lifting it.
    sampleMove(clip, timing.set, sample);
    assert.ok(sample.ball.y > forehead + 0.3, `${clip} at the set point`);
  }
  // The step-back's two steps take him back, away from where he faced.
  const steps = moveTiming('stepBack');
  sampleMove('stepBack', steps.start, sample);
  const from = { left: sample.left, ahead: sample.ahead };
  sampleMove('stepBack', steps.end, sample);
  assert.ok(sample.ahead - from.ahead < -0.2, `${sample.ahead - from.ahead} m ahead`);
});

test('a filmed move plays on Shaq’s whole body: hips turned and kept by the capsule, the ball in his hands', async (t) => {
  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const hook = await recording(ANIMATION_PATHS.shaq.hook);
  const floater = await recording(ANIMATION_PATHS.shaq.floater);
  assert.deepEqual(
    [...hook.animations, ...floater.animations].map((clip) => clip.name).sort(),
    [...SHAQ_MOVE_CLIPS].sort(),
  );
  const hips = active.bones.Hips;
  const restInverse = hips.quaternion.clone().invert();
  const restPosition = hips.position.clone();
  const layer = createImportedMove(active.model, [hook, floater]);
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
