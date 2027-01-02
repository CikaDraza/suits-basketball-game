import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Quaternion, SkinnedMesh, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { bindAnimationClip, compareRigs } from '../src/game/assets/animationClip';
import { createLibrary, type AnimationAsset } from '../src/game/assets/animationLibrary';
import {
  animationPaths,
  CHARACTERS,
  RECORDINGS,
  type RecordingId,
} from '../src/game/assets/manifest';
import { createAnimationController } from '../src/game/entities/animationController';
import { createHandContactPose } from '../src/game/entities/handContactPose';
import { createFootGrounding, forEachFootVertex } from '../src/game/entities/footGrounding';
import { createLegRig } from '../src/game/entities/legRig';
import { CONTACT_TAKES } from '../src/game/simulation/animationEvents';
import { filmedShotBall, GREEN_START, GREEN_END } from '../src/game/simulation/shotMotion';
import { createDuelState } from '../src/game/simulation/runtime';
import { config } from '../src/game/data/gameConfig';
import { loadCharacter } from './helpers/loadCharacter';

async function recordings() {
  const loader = new GLTFLoader();
  const assets = new Map<string, AnimationAsset>();
  for (const path of animationPaths(true)) {
    const bytes = await readFile(new URL('../public/' + path, import.meta.url));
    assets.set(
      path,
      await loader.parseAsync(
        bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        '',
      ),
    );
  }
  return assets;
}

test('the shipped rigs share hierarchy but require retargeting, including feet and arms', async (t) => {
  const a = await loadCharacter('shaq'),
    b = await loadCharacter('chuck');
  t.after(a.dispose);
  t.after(b.dispose);
  const audit = compareRigs(a.model, b.model);
  assert.equal(audit.report.bones, 65);
  assert.equal(audit.report.direct, false);
  assert.ok(audit.report.maxAngleDelta > 2.5);
  assert.ok(audit.report.maxPositionDelta > 0.09);
  assert.ok(audit.report.maxBindError < 1e-5);
  assert.throws(() => bindAnimationClip(a.model, b.model, a.clips[0]), /retargeting/);
  const assets = new Map([[RECORDINGS.walk.path, { scene: a.model, animations: a.clips }]]);
  const clip = createLibrary(CHARACTERS.chuck, b.model, b.second, assets).resolve('walk')!;
  assert.ok(clip);
  const reference = clone(a.model);
  for (const [model, take] of [
    [reference, a.clips.find((x) => x.name === RECORDINGS.walk.clip)!],
    [b.second, clip],
  ] as const) {
    for (const track of take.tracks)
      if (track.name.endsWith('.quaternion')) {
        const bone = model.getObjectByName(track.name.split('.')[0])!;
        bone.quaternion
          .fromArray(track.values, 4 * Math.min(15, track.times.length - 1))
          .normalize();
      }
    model.updateMatrixWorld(true);
  }
  const turn = (posed: typeof b.model, rest: typeof b.model, name: string) =>
    posed
      .getObjectByName(name)!
      .getWorldQuaternion(new Quaternion())
      .multiply(rest.getObjectByName(name)!.getWorldQuaternion(new Quaternion()).invert())
      .normalize();
  for (const name of audit.targetBones.keys()) {
    assert.ok(turn(b.second, b.model, name).angleTo(turn(reference, a.model, name)) < 0.001, name);
    assert.ok(
      b.second.getObjectByName(name)!.position.equals(b.model.getObjectByName(name)!.position),
    );
  }
  const broken = clone(b.model);
  broken.traverse((node) => {
    if (node instanceof SkinnedMesh)
      node.skeleton.boneInverses[0] = node.skeleton.boneInverses[0]
        .clone()
        .makeTranslation(1, 2, 3);
  });
  assert.throws(() => compareRigs(b.model, broken), /bind pose/);
});

test('all real takes resolve, sharing immutable data, separate clocks and calibrated contacts', async (t) => {
  const assets = await recordings();
  const source = await loadCharacter('shaq');
  t.after(source.dispose);
  assets.set(RECORDINGS.walk.path, { scene: source.model, animations: source.clips });
  for (const legend of ['shaq', 'chuck'] as const) {
    const rig = await loadCharacter(legend);
    t.after(rig.dispose);
    const { model, second, bones } = rig;
    const profile = CHARACTERS[legend];
    const warnings: string[] = [];
    const library = createLibrary(profile, second, model, assets, (m) => warnings.push(m));
    for (const id of Object.keys(RECORDINGS) as RecordingId[]) assert.ok(library.resolve(id), id);
    assert.deepEqual(warnings, []);
    const other = clone(second);
    assert.equal(
      library.resolve('shot'),
      createLibrary(profile, second, other, assets).resolve('shot'),
    );
    const controller = createAnimationController(legend, second, model, assets, true);
    const independent = createAnimationController(legend, second, other, assets, true);
    for (const layer of Object.values(controller)) assert.ok(layer);
    const old = other.getObjectByName('mixamorigLeftArm')!.quaternion.clone();
    controller.shotLayer!.step(1, 0.45, false, false);
    controller.shotLayer!.apply();
    assert.equal(controller.shotLayer!.debug.phase, 'raise');
    assert.equal(independent.shotLayer!.debug.phase, 'inactive');
    assert.ok(bones.LeftArm.quaternion.angleTo(old) > 0.1);
    assert.ok(other.getObjectByName('mixamorigLeftArm')!.quaternion.equals(old));
    rig.reset();
    const hands = createHandContactPose(model, legend),
      legs = createLegRig(model, bones)!;
    const shot = controller.shotLayer!;
    for (const charge of [0.3, GREEN_START, config.shots.perfectTime, GREEN_END]) {
      rig.reset();
      shot.step(1, charge, false, false);
      shot.apply();
      model.updateMatrixWorld(true);
      legs.sink(profile.hips * config.animation.posture.uprightDrop - shot.dip());
      model.updateMatrixWorld(true);
      const center = new Vector3();
      for (const { socket } of hands.arms) {
        const normal = new Vector3(0, 0, 1).applyQuaternion(
          socket.getWorldQuaternion(new Quaternion()),
        );
        center.add(
          socket.getWorldPosition(new Vector3()).addScaledVector(normal, config.ball.radius),
        );
      }
      const expected = new Vector3();
      assert.ok(filmedShotBall(legend, charge, expected));
      const gap = expected.distanceTo(center.multiplyScalar(0.5));
      assert.ok(gap < 0.01, `${legend} shot ${charge}: ${gap} m`);
    }
    rig.reset();
    const ground = createFootGrounding(model, bones.Hips, bones.LeftFoot, bones.RightFoot, {
      skinnedContacts: true,
    })!;
    const contact = controller.contactLayer;
    const p = createDuelState([legend, legend]).players[0];
    p.angle = 0;
    for (const id of ['stealHigh', 'stealMid', 'pickupLooseBall'] as const) {
      for (const hand of [0, 1] as const) {
        if (id === 'pickupLooseBall' && hand === 0) continue;
        const time = CONTACT_TAKES[id].events.handBallContact!;
        const ball =
          id === 'pickupLooseBall'
            ? new Vector3(0, config.ball.radius, profile.reach)
            : new Vector3(hand === 1 ? -0.18 : 0.18, id === 'stealHigh' ? 1.85 : 1, 0.55);
        p.pickup = id === 'pickupLooseBall' ? { time, caught: false, origin: ball } : null;
        p.swipe =
          id === 'pickupLooseBall'
            ? null
            : { id, hand, time, elapsed: time, contactAt: time, hit: false };
        rig.reset();
        legs.sink(profile.hips * config.animation.posture.uprightDrop);
        contact.apply(p, legs, ball.y);
        model.updateMatrixWorld(true);
        ground(0);
        model.updateMatrixWorld(true);
        contact.aim(p, hands.arms, ball);
        assert.ok(contact.debug.applied > 35);
        assert.equal(contact.debug.id, id);
        assert.equal(independent.contactLayer.debug.id, null);
        const palm = hands.arms[hand].socket.getWorldPosition(new Vector3());
        assert.ok(Math.abs(palm.distanceTo(ball) - config.ball.radius) < 0.002, legend + ' ' + id);
        let sole = Infinity;
        const vertex = new Vector3();
        forEachFootVertex(model, (mesh, i) => {
          sole = Math.min(sole, mesh.getVertexPosition(i, vertex).applyMatrix4(mesh.matrixWorld).y);
        });
        assert.ok(Math.abs(sole) < 0.001, legend + ' ' + id);
      }
    }
  }
});

test('named overrides win, invalid takes warn and fall back through shared to the base pose', async (t) => {
  const rig = await loadCharacter('shaq');
  t.after(rig.dispose);
  const { model, second, clips } = rig;
  const walk = clips.find((c) => c.name === RECORDINGS.walk.clip)!;
  const custom = walk.clone();
  custom.name = 'custom';
  const assets = new Map([
    [RECORDINGS.walk.path, { scene: model, animations: clips }],
    ['individual', { scene: model, animations: [custom] }],
  ]);
  const profile = {
    ...CHARACTERS.shaq,
    overrides: { walk: { path: 'individual', clip: 'custom' } },
  };
  const warnings: string[] = [];
  const { resolve } = createLibrary(profile, model, second, assets, (m) => warnings.push(m));
  assert.equal(resolve('walk')!.tracks[0], custom.tracks[0]);
  assert.equal(custom.name, 'custom');
  const truncated = custom.clone();
  truncated.duration = 0.08;
  assets.set('individual', { scene: model, animations: [truncated] });
  assert.equal(resolve('walk')!.tracks[0], walk.tracks[0]);
  assert.match(warnings[0], /timeline/);
  assets.delete('individual');
  assert.equal(resolve('walk')!.tracks[0], walk.tracks[0]);
  assert.equal(warnings.length, 2);
  assets.clear();
  assert.equal(resolve('walk'), null);
  assert.match(warnings.at(-1)!, /base pose/);
});
