import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Quaternion, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { ANIMATION_PATHS } from '../src/game/assets/manifest';
import { COURT } from '../src/game/court/constants';
import { config } from '../src/game/data/gameConfig';
import { createDunkGrip } from '../src/game/entities/dunkGrip';
import { createHandContactPose } from '../src/game/entities/handContactPose';
import { createImportedDefense, SHAQ_DEFENSE_CLIP } from '../src/game/entities/importedDefense';
import { loadCharacter } from './helpers/loadCharacter';

const rim = new Vector3(COURT.BASKET_X, COURT.RIM_Y, 0);
const r = config.ball.radius;

async function setup() {
  const active = await loadCharacter('shaq');
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'CPUDunk', loadTexture: async () => new Texture() }));
  const bytes = await readFile(`public/${ANIMATION_PATHS.shaq.defense}`);
  const source = await loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
  const defense = createImportedDefense(active.model, source.scene, source.animations);
  const hands = createHandContactPose(active.model, 'shaq');
  const grip = createDunkGrip(hands.arms);
  // He hangs in front of the rim, facing it: the grip point toward the court, he 0.3 m further.
  const toward = new Vector3(1, 0, 0);
  active.model.position.set(rim.x + 0.2 + 0.3, COURT.RIM_Y - 2.6, 0);
  active.model.rotation.y = Math.atan2(-toward.x, -toward.z);
  active.model.updateWorldMatrix(true, true);
  return { active, source, defense, hands, grip, toward };
}

const palmOf = (arm: { socket: { getWorldPosition(v: Vector3): Vector3 } }) =>
  arm.socket.getWorldPosition(new Vector3());

test('hanging from the rim after a dunk, his arms are the stance’s filmed hands-up frame and his palms hook the rim’s front edge a ball’s width apart', async (t) => {
  const { active, source, defense, hands, grip, toward } = await setup();
  t.after(active.dispose);
  defense.poseFrame('overhead', 1);
  active.model.updateWorldMatrix(true, true);
  // Both collarbones keep the filmed frame: only the arm, forearm and hand go to the rim.
  const clip = source.animations.find((c) => c.name === SHAQ_DEFENSE_CLIP)!;
  assert.ok(clip);
  const collars = ['LeftShoulder', 'RightShoulder'].map((name) =>
    active.bones[name].quaternion.clone(),
  );
  const gripPoint = rim.clone().addScaledVector(toward, 0.2);
  grip.aim(1, new Vector3(), rim, gripPoint, toward);
  const { x, z } = active.model.position;
  active.model.position.y = grip.hangHeight(active.model.position.clone(), x, z);
  active.model.updateWorldMatrix(true, true);
  grip.solve(1);
  active.model.updateWorldMatrix(true, true);
  for (const [i, name] of ['LeftShoulder', 'RightShoulder'].entries())
    assert.ok(active.bones[name].quaternion.angleTo(collars[i]) < 1e-6, `${name} as filmed`);
  const palms = hands.arms.map(palmOf);
  for (const [i, palm] of palms.entries()) {
    const goal = grip.goals[i].target;
    assert.ok(palm.distanceTo(goal) < 0.02, `palm ${i}: ${palm.distanceTo(goal).toFixed(3)} m off`);
    // On the ring's front edge, on top of the tube.
    const out = Math.hypot(palm.x - rim.x, palm.z - rim.z);
    assert.ok(Math.abs(out - COURT.RIM_RADIUS) < 0.025, `palm ${i} ${out.toFixed(3)} m out`);
    assert.ok(palm.x > rim.x, 'on the near side of the ring');
    assert.ok(Math.abs(palm.y - (rim.y + COURT.RIM_TUBE)) < 0.025, `palm ${i} at ${palm.y}`);
    // Palm down on the rim, the fingers over it into the ring.
    const normal = new Vector3(0, 0, 1).applyQuaternion(
      hands.arms[i].socket.getWorldQuaternion(new Quaternion()),
    );
    assert.ok(normal.y < -0.6, `palm ${i} faces ${normal.y.toFixed(2)} down`);
  }
  // A ball's width apart, the left hand on his left.
  const apart = palms[0].distanceTo(palms[1]);
  assert.ok(Math.abs(apart - 2 * r) < 0.04, `${apart.toFixed(3)} m apart`);
  assert.ok(palms[0].z > palms[1].z, 'left hand on his left (facing −x, his left is +z)');
});

test('going up for a dunk, his palms hold the ball on its two sides, the ball between them', async (t) => {
  const { active, defense, hands, grip, toward } = await setup();
  t.after(active.dispose);
  defense.poseFrame('overhead', 1);
  active.model.updateWorldMatrix(true, true);
  // The ball up in front of his shoulders, where it rises to the rim.
  const shoulders = hands.arms
    .map((arm) => arm.upper.getWorldPosition(new Vector3()))
    .reduce((sum, v) => sum.add(v), new Vector3())
    .multiplyScalar(0.5);
  const ball = shoulders
    .clone()
    .addScaledVector(toward, -0.25)
    .add(new Vector3(0, 0.55, 0));
  grip.aim(0, ball, rim, rim.clone().addScaledVector(toward, 0.2), toward);
  grip.solve(1);
  active.model.updateWorldMatrix(true, true);
  const palms = hands.arms.map(palmOf);
  for (const [i, palm] of palms.entries()) {
    const goal = grip.goals[i].target;
    assert.ok(palm.distanceTo(goal) < 0.02, `palm ${i}: ${palm.distanceTo(goal).toFixed(3)} m off`);
    assert.ok(Math.abs(palm.distanceTo(ball) - r) < 0.02, `palm ${i} on the ball`);
  }
  // On opposite sides of it.
  const a = palms[0].clone().sub(ball),
    b = palms[1].clone().sub(ball);
  assert.ok(a.dot(b) < -0.8 * r * r, 'the ball between his palms');
});
