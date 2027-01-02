import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Quaternion, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadCharacter } from './helpers/loadCharacter';
import { ANIMATION_PATHS } from '../src/game/assets/manifest';
import { config } from '../src/game/data/gameConfig';
import { createImportedShot, SHOT_CLIP } from '../src/game/entities/importedShot';
import { createLegRig } from '../src/game/entities/legRig';
import { createPalmSocket } from '../src/game/entities/palmSockets';
import {
  GREEN_END,
  GREEN_START,
  filmedShotBall,
  releaseBonus,
  releasePrecision,
  shotClipTime,
  shotDip,
} from '../src/game/simulation/shotMotion';

const DT = 1 / 60;
const filmed = config.animation.importedShot;
const shots = config.shots;
const LOWER = [
  'Hips',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'LeftToeBase',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
  'RightToeBase',
];

async function shotRecording() {
  const loader = new GLTFLoader();
  loader.register(() => ({ name: 'CPUShot', loadTexture: async () => new Texture() }));
  const bytes = await readFile(`public/${ANIMATION_PATHS.shot}`);
  return loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
}

test('the compact shot is Shaq’s filmed clip: his upper body only, rotations only, raise → release → exit', async (t) => {
  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const source = await shotRecording();
  assert.equal(source.animations.length, 1);
  assert.equal(source.animations[0].name, SHOT_CLIP);
  const layer = createImportedShot(active.model, source.scene, source.animations);
  const lower = LOWER.map((name) => active.bones[name].quaternion.clone());
  const transforms = () =>
    Object.values(active.bones).map((b) => [...b.position.toArray(), ...b.scale.toArray()]);
  const before = transforms();
  const frame = (charge: number, released = false) => {
    active.reset();
    layer.step(DT, charge, released, false);
    layer.apply();
  };

  frame(0);
  assert.equal(layer.debug.phase, 'inactive');
  assert.equal(layer.debug.applied, 0);
  assert.equal(layer.ownsArms(), false);

  // The meter picks the frame: once blended in, the arms are the recording's at that frame.
  for (let f = 0; f < 20; f++) frame(0.3);
  assert.equal(layer.debug.phase, 'raise');
  assert.equal(layer.debug.weight, 1);
  assert.equal(layer.debug.time, shotClipTime(0.3));
  assert.ok(layer.ownsArms());
  assert.ok(layer.debug.applied > 30, `${layer.debug.applied} bones`);
  const arm = active.bones.RightArm.quaternion.clone();
  frame(GREEN_START);
  assert.ok(arm.angleTo(active.bones.RightArm.quaternion) > 0.01, 'the arms rise with the meter');
  LOWER.forEach((name, i) =>
    assert.deepEqual(active.bones[name].quaternion.toArray(), lower[i].toArray(), name),
  );
  assert.deepEqual(transforms(), before, 'positions and scales stay the model’s');

  // Letting go plays the release out at its own rate and holds the follow-through.
  frame(0, true);
  assert.equal(layer.debug.phase, 'release');
  assert.ok(layer.ownsArms());
  assert.ok(layer.debug.time > filmed.releaseFrom && layer.debug.time < filmed.releaseTime);
  for (let f = 0; f < 30; f++) frame(0, true);
  assert.equal(layer.debug.time, filmed.releaseTime);
  assert.equal(layer.debug.weight, 1);

  // Back to the game's arms over blendOut.
  frame(0);
  assert.equal(layer.debug.phase, 'exit');
  assert.equal(layer.ownsArms(), false);
  for (let f = 0; f < Math.ceil(filmed.blendOut / DT) + 1; f++) frame(0);
  assert.equal(layer.debug.phase, 'inactive');

  // A reset (teleport, new duel) drops it at once.
  for (let f = 0; f < 5; f++) frame(0.4);
  active.reset();
  layer.step(DT, 0.4, false, true);
  assert.equal(layer.debug.phase, 'inactive');
  assert.equal(layer.debug.weight, 0);
});

test('the raised ball sits between the filmed palms and reaches the forehead as the meter reaches the green', async (t) => {
  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const source = await shotRecording();
  const layer = createImportedShot(active.model, source.scene, source.animations);
  const legs = createLegRig(active.model, active.bones)!;
  const palms = [
    createPalmSocket(active.bones.LeftHand, 'shaq', 'Left'),
    createPalmSocket(active.bones.RightHand, 'shaq', 'Right'),
  ];
  const ball = new Vector3(),
    palm = new Vector3(),
    normal = new Vector3(),
    turn = new Quaternion(),
    path = { x: 0, y: 0, z: 0 };
  const hipsHeight = active.bones.Hips.getWorldPosition(new Vector3()).y;
  const drop = hipsHeight * config.animation.posture.uprightDrop;
  const forehead = config.player.shaq.height - config.ball.foreheadOffset;
  const ballAt = (charge: number) => {
    for (let f = 0; f < 20; f++) {
      active.reset();
      layer.step(DT, charge, false, false);
      layer.apply();
    }
    active.model.updateWorldMatrix(true, true);
    // His knees take the shot's dip, as Character does: the hands go down with his hips.
    legs.sink(-layer.dip());
    active.model.updateWorldMatrix(true, true);
    ball.set(0, 0, 0);
    for (const socket of palms) {
      normal.set(0, 0, 1).applyQuaternion(socket.getWorldQuaternion(turn));
      ball.add(socket.getWorldPosition(palm).addScaledVector(normal, config.ball.radius));
    }
    return ball.multiplyScalar(0.5);
  };
  for (const charge of [0.05, 0.3, GREEN_START, shots.perfectTime, GREEN_END, 1]) {
    const hands = ballAt(charge);
    assert.ok(filmedShotBall('shaq', charge, path));
    // The path in the simulation is measured from these palms (scripts/prepare-shaq-shot.mjs).
    const gap = Math.hypot(hands.x - path.x, hands.y - drop - path.y, hands.z - path.z);
    assert.ok(gap < 0.01, `charge ${charge}: palms and path ${gap.toFixed(4)} m apart`);
    // Never behind his head: the ball stays in front of him all the way up.
    assert.ok(path.z > 0.05, `charge ${charge}: ${path.z.toFixed(3)} m in front`);
    t.diagnostic(
      `charge ${charge.toFixed(2)} → clip ${shotClipTime(charge).toFixed(3)} s, ball ${path.y.toFixed(3)} m high, ${path.z.toFixed(3)} m ahead`,
    );
  }
  assert.ok(filmedShotBall('shaq', GREEN_START, path));
  // At his forehead, which the dip has taken that much down.
  const dipped = forehead - drop + shotDip('shaq', shotClipTime(GREEN_START));
  assert.ok(Math.abs(path.y - dipped) < 0.005, `${path.y} at the green`);
  assert.ok(filmedShotBall('shaq', GREEN_START - 0.05, path));
  assert.ok(path.y < dipped - 0.02, 'below the forehead before the green');
  assert.ok(filmedShotBall('shaq', shots.perfectTime, path));
  assert.ok(path.y > dipped + 0.02, 'held on up toward the set point across the green');
  assert.ok(filmedShotBall('chuck', GREEN_START, path));
  assert.ok(path.y < dipped && path.y > 1.65);
});

test('his knees bend into the shot as the recording’s: his hips go down, his shoes stay', async (t) => {
  // The recording's hips, from the gather on: down about 5 cm by the set point and the release,
  // back up as it rises onto its toes (which his shoes do not).
  assert.equal(shotDip('shaq', filmed.gatherTime), 0);
  for (const time of [filmed.setTime, filmed.releaseFrom]) {
    const dip = shotDip('shaq', time);
    assert.ok(dip < -0.04 && dip > -0.07, `${dip} m at ${time} s`);
  }
  assert.equal(shotDip('shaq', filmed.releaseTime), 0);
  for (let time = 0; time <= 3; time += 0.05) assert.ok(shotDip('shaq', time) <= 0);
  assert.ok(shotDip('chuck', filmed.setTime) < -0.035);

  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const source = await shotRecording();
  const layer = createImportedShot(active.model, source.scene, source.animations);
  const legs = createLegRig(active.model, active.bones)!;
  const at = (bone: string) => active.bones[bone].getWorldPosition(new Vector3());
  const knee = (side: 'Left' | 'Right') => {
    const joint = at(`${side}Leg`);
    return at(`${side}UpLeg`)
      .sub(joint)
      .angleTo(at(`${side}Foot`).sub(joint));
  };
  active.reset();
  const rest = { hips: at('Hips'), left: at('LeftFoot'), right: at('RightFoot') };
  const straight = { left: knee('Left'), right: knee('Right') };
  for (let f = 0; f < 20; f++) {
    active.reset();
    layer.step(DT, GREEN_END, false, false);
    layer.apply();
  }
  const dip = layer.dip();
  assert.ok(Math.abs(dip - shotDip('shaq', shotClipTime(GREEN_END))) < 1e-9);
  assert.ok(dip < -0.04, `${dip}`);
  active.model.updateWorldMatrix(true, true);
  legs.sink(-dip);
  active.model.updateWorldMatrix(true, true);
  assert.ok(Math.abs(at('Hips').y - rest.hips.y - dip) < 0.002, 'his hips go down the dip');
  assert.ok(at('LeftFoot').distanceTo(rest.left) < 0.002, 'his left shoe stays');
  assert.ok(at('RightFoot').distanceTo(rest.right) < 0.002, 'his right shoe stays');
  // An inner knee angle under the straight leg's: bent.
  assert.ok(knee('Left') < straight.left - 0.2, `left knee ${knee('Left')} from ${straight.left}`);
  assert.ok(
    knee('Right') < straight.right - 0.2,
    `right knee ${knee('Right')} from ${straight.right}`,
  );
  // Let go of before the green, the fake takes the dip back out.
  for (let f = 0; f < 40; f++) layer.step(DT, 0, false, false);
  assert.equal(layer.dip(), 0);
});

test('the release is graded: best in the middle of the green, half the bonus at its edges, none outside', () => {
  const edge = shots.perfectBonus * shots.greenEdgeBonus;
  assert.equal(releasePrecision(shots.perfectTime), 1);
  assert.equal(releaseBonus(shots.perfectTime), shots.perfectBonus);
  assert.ok(Math.abs(releaseBonus(GREEN_START) - edge) < 1e-9);
  assert.ok(Math.abs(releaseBonus(GREEN_END) - edge) < 1e-9);
  assert.equal(releaseBonus(GREEN_START - 0.01), 0);
  assert.equal(releaseBonus(GREEN_END + 0.01), 0);
  let previous = releaseBonus(GREEN_START);
  for (let charge = GREEN_START + 0.01; charge <= shots.perfectTime; charge += 0.01) {
    const bonus = releaseBonus(charge);
    assert.ok(bonus > previous, `${charge.toFixed(2)} beats ${(charge - 0.01).toFixed(2)}`);
    previous = bonus;
  }
  assert.ok(
    Math.abs(releaseBonus(shots.perfectTime - 0.05) - releaseBonus(shots.perfectTime + 0.05)) <
      1e-9,
    'as good either side of the middle',
  );
});
