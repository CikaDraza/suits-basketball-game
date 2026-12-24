import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/game/data/gameConfig';
import {
  describeStick,
  readMoveStick,
  readSkillStick,
} from '../src/game/diagnostics/stickDirections';
import { resolveSkillFrame } from '../src/game/input/skillGesture';
import { createMovementTransform } from '../src/game/simulation/coordinates';

const cam = config.camera;
const rise = cam.height - cam.target[1];
const camera = {
  yaw: cam.inputAngle,
  verticalScale: rise / Math.hypot(cam.horizontalDistance, rise),
};
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const angles = Array.from({ length: 24 }, (_, i) => (i * Math.PI) / 12 + 0.03);

test('LS directions describe the court direction the body is asked to travel', () => {
  const { stickToWorld } = createMovementTransform(cam.inputAngle);
  for (const facing of angles)
    for (const stickAngle of angles) {
      const stick = { x: Math.cos(stickAngle) * 0.8, z: Math.sin(stickAngle) * 0.8 };
      const world = stickToWorld(stick.x, stick.z);
      const opponentYaw = facing + 0.7;
      const reading = readMoveStick(stick, facing, opponentYaw);
      const travel = Math.atan2(world.x, world.z);
      assert.ok(Math.abs(wrap((reading.fromBody! * Math.PI) / 180 - wrap(travel - facing))) < 1e-9);
      assert.ok(
        Math.abs(wrap((reading.fromOpponent! * Math.PI) / 180 - wrap(travel - opponentYaw))) < 1e-9,
      );
    }
});

test('RS sectors equal the command sectors gameplay resolves through the rendered camera', () => {
  const sectors = { front: 'forward', behind: 'back' } as const;
  for (const facing of angles)
    for (const stickAngle of angles) {
      const stick = { x: Math.cos(stickAngle), z: Math.sin(stickAngle) };
      const frame = resolveSkillFrame(stick, facing, camera.yaw, camera.verticalScale)!;
      const expected =
        frame.kind === 'side' ? (frame.hand === 1 ? 'left' : 'right') : sectors[frame.kind];
      assert.equal(readSkillStick(stick, facing, null, camera).sector, expected);
    }
});

test('pushing either stick along the drawn opponent direction reads as toward the opponent', () => {
  for (const opponentYaw of angles) {
    const facing = opponentYaw + Math.PI / 2;
    for (const read of [
      (v: { x: number; z: number }) => readMoveStick(v, facing, opponentYaw),
      (v: { x: number; z: number }) => readSkillStick(v, facing, opponentYaw, camera),
    ]) {
      const axis = read({ x: 0, z: 0 }).opponent!;
      assert.ok(Math.abs(Math.hypot(axis.x, axis.z) - 1) < 1e-9);
      assert.match(describeStick(read(axis)), /^1\.00 .*, toward opponent$/);
      assert.match(describeStick(read({ x: -axis.x, z: -axis.z })), /, away from opponent$/);
    }
  }
});

test('a centered or sub-threshold stick is neutral and an absent opponent is never invented', () => {
  const centered = readMoveStick({ x: 0, z: 0 }, 1, null);
  assert.deepEqual(
    [centered.active, centered.sector, centered.fromBody, centered.opponent, centered.fromOpponent],
    [false, null, null, null, null],
  );
  assert.equal(describeStick(centered), 'neutral');
  assert.equal(describeStick(null), 'neutral');
  // RS below its 0.65 activation is not yet a command, even though the stick has moved.
  const partial = readSkillStick({ x: 0.5, z: 0 }, 0, null, camera);
  assert.equal(partial.active, false);
  assert.equal(describeStick(partial), 'neutral');
  assert.equal(
    describeStick(readSkillStick({ x: 0.7, z: 0 }, 0, null, camera)).includes('opponent'),
    false,
  );
});
