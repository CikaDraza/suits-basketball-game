import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Bone, Quaternion, Texture, Vector3, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { ANIMATION_PATHS, MODEL_PATHS } from '../src/game/assets/manifest';
import { config } from '../src/game/data/gameConfig';
import { createImportedDefense, type StanceArms } from '../src/game/entities/importedDefense';
import { isolateWalkingCharacter } from '../src/game/entities/importedWalk';

const frames = config.animation.importedDefense.arms;

/** Hands relative to the hips: x out to his left, y height above them. */
function hands(model: Object3D) {
  model.updateWorldMatrix(true, true);
  const at = (name: string) => model.getObjectByName(name)!.getWorldPosition(new Vector3());
  const hips = at('mixamorigHips');
  return { left: at('mixamorigLeftHand').sub(hips), right: at('mixamorigRightHand').sub(hips) };
}

/** Each wrist's distance from the hip joint on its side. */
function wristsOffHips(model: Object3D) {
  model.updateWorldMatrix(true, true);
  const at = (name: string) => model.getObjectByName(name)!.getWorldPosition(new Vector3());
  return {
    left: at('mixamorigLeftHand').distanceTo(at('mixamorigLeftUpLeg')),
    right: at('mixamorigRightHand').distanceTo(at('mixamorigRightUpLeg')),
  };
}

test('real defense clip blends from the visible pose, ends spread after the raised hands, yields to gait/ball and resets consistently at 20–120 Hz', async (context) => {
  const loader = new GLTFLoader();
  const textures: Texture[] = [];
  loader.register(() => ({
    name: 'CPUDefenseTextures',
    loadTexture: async () => {
      const texture = new Texture();
      textures.push(texture);
      return texture;
    },
  }));
  context.after(() => textures.forEach((texture) => texture.dispose()));
  const load = async (path: string) => {
    const bytes = await readFile(new URL(`../public/${path}`, import.meta.url));
    return loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    );
  };
  const [active, source] = await Promise.all([
    load(MODEL_PATHS.shaq),
    load(ANIMATION_PATHS.shaq.defense),
  ]);
  const endPoses: number[][] = [];
  for (const rate of [20, 30, 60, 120]) {
    const model = clone(active.scene);
    isolateWalkingCharacter(model);
    const defense = createImportedDefense(model, source.scene, source.animations);
    const bones: Bone[] = [];
    model.traverse((node) => {
      if (node instanceof Bone) bones.push(node);
    });
    const transforms = bones.map((bone) => [...bone.position.toArray(), ...bone.scale.toArray()]);
    const arm = model.getObjectByName('mixamorigLeftArm')!;
    const leg = model.getObjectByName('mixamorigLeftUpLeg')!;
    const previousWalk = new Quaternion().setFromAxisAngle({ x: 1, y: 0, z: 0 }, 0.4);
    arm.quaternion.copy(previousWalk);
    defense.step(0, true, true, false, false);
    defense.resetPose();
    defense.apply();
    assert.ok(
      arm.quaternion.angleTo(previousWalk) < 1e-6,
      'entry must start at the visible walk pose',
    );
    const phases = new Set<string>();
    let latest = 0;
    let raised = Infinity;
    for (let frame = 0; frame < rate * 7.5; frame++) {
      defense.step(1 / rate, true, true, false, false);
      defense.resetPose();
      defense.apply();
      phases.add(defense.debug.phase);
      latest = Math.max(latest, defense.debug.time);
      if (defense.debug.time === defense.debug.duration) {
        const { left, right } = hands(model);
        raised = Math.min(raised, left.y, right.y);
      }
      assert.ok(bones.every((bone) => bone.quaternion.toArray().every(Number.isFinite)));
    }
    // Both hands go up at the end, then come down the way they went up and stay spread.
    assert.equal(latest, defense.debug.duration);
    assert.ok(raised > 1.2, `hands ${raised} m over the hips at the end`);
    assert.ok(phases.has('return'));
    assert.equal(defense.debug.phase, 'hold');
    assert.equal(defense.debug.time, frames.spreadTime);
    const spread = hands(model);
    assert.ok(spread.left.x - spread.right.x > 1.5, 'the arms are spread out to the sides');
    assert.ok(spread.left.y < raised - 0.4 && spread.right.y < raised - 0.4);
    assert.equal(defense.debug.armOwner, 'imported-defense');
    assert.equal(defense.debug.applied, 65);
    assert.equal(defense.debug.appliedLower, 11);
    endPoses.push(arm.quaternion.toArray());
    assert.deepEqual(
      bones.map((bone) => [...bone.position.toArray(), ...bone.scale.toArray()]),
      transforms,
      'root translation and authored scale must not move/stretch the gameplay rig',
    );
    for (let frame = 0; frame < rate; frame++) {
      defense.step(1 / rate, true, true, true, false);
      defense.resetPose();
      leg.quaternion.copy(previousWalk); // stand-in for this frame's foot IK result
      defense.apply();
    }
    assert.equal(defense.debug.appliedLower, 0, 'moving legs remain owned by gait/IK');
    assert.ok(leg.quaternion.angleTo(previousWalk) < 1e-6);
    defense.step(1 / rate, true, true, false, false);
    assert.equal(
      defense.debug.feetOwned,
      true,
      'stopping does not restore stale authored foot anchors',
    );
    defense.step(1 / rate, true, true, true, false, true);
    for (let frame = 0; frame < rate; frame++) {
      defense.step(1 / rate, true, true, true, false, false);
      defense.resetPose();
      arm.quaternion.copy(previousWalk); // final controller base, with RS now neutral
      defense.apply();
    }
    assert.equal(defense.debug.armsOwned, true);
    assert.equal(defense.debug.armOwner, 'defensive-arm-ik');
    assert.equal(defense.debug.overheadInterrupted, true);
    assert.ok(arm.quaternion.angleTo(previousWalk) < 1e-6, 'neutral must never restore overhead');
    const beforeExit = arm.quaternion.clone();
    defense.step(0, false, true, true, false);
    defense.resetPose();
    defense.apply();
    assert.ok(
      arm.quaternion.angleTo(beforeExit) < 1e-6,
      'exit must start at the rendered defense pose',
    );
    for (let frame = 0; frame < rate; frame++) {
      defense.step(1 / rate, false, true, true, false);
      defense.resetPose();
      defense.apply();
    }
    assert.equal(defense.debug.phase, 'inactive');
    defense.step(0.1, true, true, false, false);
    defense.step(0.1, true, false, false, false); // possession/catch/special mode wins immediately
    defense.resetPose();
    arm.quaternion.copy(previousWalk);
    defense.apply();
    assert.equal(defense.debug.weight, 0);
    assert.equal(defense.debug.phase, 'inactive');
    assert.ok(arm.quaternion.angleTo(previousWalk) < 1e-6);
    defense.step(0, true, true, false, true);
    assert.equal(defense.debug.time, 0, 'reset never resumes a stale part of the sequence');
    assert.equal(defense.debug.armsOwned, false, 'new stance entry restores the full clip');

    // LS during the entry walks the legs on the gait; the clip keeps the shoulders and arms.
    defense.step(0.15, true, true, false, true);
    defense.resetPose();
    defense.apply();
    assert.equal(defense.debug.phase, 'enter');
    const enteredAt: number = defense.debug.time;
    for (let frame = 0; frame < rate; frame++) {
      defense.step(1 / rate, true, true, true, false, false, true, false);
      defense.resetPose();
      leg.quaternion.copy(previousWalk); // stand-in for this frame's foot IK result
      arm.quaternion.copy(previousWalk); // the procedural arm the clip must cover
      defense.apply();
    }
    assert.equal(defense.debug.phase, 'playing', 'LS');
    assert.ok(defense.debug.time > enteredAt + 0.9, 'the stance keeps playing while walking');
    assert.equal(defense.debug.armOwner, 'imported-defense', 'LS');
    assert.equal(defense.debug.feetOwned, true, 'LS');
    assert.equal(defense.debug.appliedLower, 0, 'LS');
    assert.ok(leg.quaternion.angleTo(previousWalk) < 1e-6, 'the gait owns the walking legs');
    assert.ok(arm.quaternion.angleTo(previousWalk) > 0.05, 'the arms stay in the stance');
    defense.step(1 / rate, false, true, false, false);
    for (let frame = 0; frame < rate; frame++) defense.step(1 / rate, false, true, false, false);
    assert.equal(defense.debug.phase, 'inactive');

    // RS takes the arms over; neutral then leaves procedural legs and hands.
    defense.step(defense.debug.duration, true, true, false, true);
    defense.resetPose();
    defense.apply();
    assert.equal(defense.debug.phase, 'return');
    assert.equal(defense.debug.armsOwned, false);
    const visibleArm = arm.quaternion.clone();
    const time: number = defense.debug.time;
    defense.step(0, true, true, false, false, true, false, true);
    defense.resetPose();
    defense.apply();
    assert.equal(defense.debug.phase, 'interrupted');
    assert.ok(arm.quaternion.angleTo(visibleArm) < 1e-6);
    for (let frame = 0; frame < rate; frame++) {
      defense.step(1 / rate, true, true, false, false);
      defense.resetPose();
      leg.quaternion.copy(previousWalk);
      arm.quaternion.copy(previousWalk);
      defense.apply();
    }
    assert.equal(defense.debug.requested, true);
    assert.equal(defense.debug.time, time);
    assert.equal(defense.debug.applied, 0);
    assert.equal(defense.debug.armOwner, 'defensive-arm-ik');
    assert.equal(defense.debug.feetOwned, true);
    assert.ok(arm.quaternion.angleTo(previousWalk) < 1e-6);
    assert.ok(leg.quaternion.angleTo(previousWalk) < 1e-6);
    defense.step(1 / rate, false, true, false, false);
    assert.equal(defense.debug.phase, 'inactive');
    defense.step(0, true, true, false, false);
    assert.equal(defense.debug.phase, 'enter');
    assert.equal(defense.debug.time, 0);
  }
  for (const pose of endPoses.slice(1)) assert.deepEqual(pose, endPoses[0]);
});

test('once RS has the arms they hold filmed stance frames: spread at rest, overhead, or one out and the other low off his hip', async (context) => {
  const loader = new GLTFLoader();
  const textures: Texture[] = [];
  loader.register(() => ({
    name: 'CPUDefenseTextures',
    loadTexture: async () => {
      const texture = new Texture();
      textures.push(texture);
      return texture;
    },
  }));
  context.after(() => textures.forEach((texture) => texture.dispose()));
  const load = async (path: string) => {
    const bytes = await readFile(new URL(`../public/${path}`, import.meta.url));
    return loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    );
  };
  const [active, source] = await Promise.all([
    load(MODEL_PATHS.shaq),
    load(ANIMATION_PATHS.shaq.defense),
  ]);
  const model = clone(active.scene);
  isolateWalkingCharacter(model);
  const defense = createImportedDefense(model, source.scene, source.animations);
  const dt = 1 / 60;
  const play = (
    seconds: number,
    poses: StanceArms,
    interrupt = false,
    stance = true,
    upright = false,
  ) => {
    for (let frame = 0; frame < Math.round(seconds / dt); frame++) {
      defense.step(dt, stance, true, false, false, false, false, interrupt && frame === 0);
      defense.poseArms(dt, poses, upright);
      defense.resetPose();
      defense.apply();
      defense.applyArms();
    }
    return hands(model);
  };
  defense.step(0, true, true, false, true);
  // While the clip plays the arms itself, nothing else poses them.
  play(1, ['overhead', 'overhead']);
  assert.deepEqual(
    defense.debug.arms.map((arm) => arm.weight),
    [0, 0],
  );
  // RS takes them: at rest both stay spread out to the sides.
  const spread = play(0.6, ['spread', 'spread'], true);
  assert.equal(defense.debug.armsOwned, true);
  assert.deepEqual(
    defense.debug.arms.map((arm) => [arm.pose, arm.weight, arm.time]),
    [
      ['spread', 1, frames.spreadTime],
      ['spread', 1, frames.spreadTime],
    ],
  );
  assert.ok(spread.left.x - spread.right.x > 1.5, 'spread wide');
  // RS away from the man: both hands go up along the filmed rise.
  const up = play((frames.overheadTime - frames.spreadTime) / frames.gestureRate + 0.05, [
    'overhead',
    'overhead',
  ]);
  assert.deepEqual(
    defense.debug.arms.map((arm) => arm.time),
    [frames.overheadTime, frames.overheadTime],
  );
  assert.ok(up.left.y > spread.left.y + 0.4 && up.right.y > spread.right.y + 0.4, 'overhead');
  assert.ok(up.left.x - up.right.x < 1, 'hands together over the head');
  // RS to his left: that arm goes to the solver, the other one comes down low as filmed on its
  // way out from his side, the wrist half a metre off the hip: not stuck to his body.
  const side = play(1, [null, 'low']);
  assert.deepEqual(
    defense.debug.arms.map((arm) => [arm.pose, arm.weight]),
    [
      [null, 0],
      ['low', 1],
    ],
  );
  assert.equal(defense.debug.arms[1].time, frames.lowTime);
  assert.ok(side.right.y < spread.right.y - 0.1, 'lower than spread');
  const low = wristsOffHips(model).right;
  assert.ok(low > 0.4 && low < 0.65, `the wrist ${low.toFixed(2)} m off the hip`);
  // Upright, out of his stance, RS to his left still holds the other arm low.
  play(0.6, [null, 'low'], false, false, true);
  assert.deepEqual(
    defense.debug.arms.map((arm) => [arm.pose, arm.weight]),
    [
      [null, 0],
      ['low', 1],
    ],
  );
  const upright = wristsOffHips(model).right;
  assert.ok(upright > 0.4 && upright < 0.65, `upright: ${upright.toFixed(2)} m off the hip`);
  // Leaving the stance lets the arms go.
  play(0.4, ['spread', 'spread'], false, false);
  assert.deepEqual(
    defense.debug.arms.map((arm) => arm.weight),
    [0, 0],
  );
});

test('one press of the stance button plays its squat once: a long frame, a frame off the floor or a held charge leave him settled in the stance, and only a new press plays it again', async (context) => {
  const loader = new GLTFLoader();
  const textures: Texture[] = [];
  loader.register(() => ({
    name: 'CPUDefenseTextures',
    loadTexture: async () => {
      const texture = new Texture();
      textures.push(texture);
      return texture;
    },
  }));
  context.after(() => textures.forEach((texture) => texture.dispose()));
  const load = async (path: string) => {
    const bytes = await readFile(new URL(`../public/${path}`, import.meta.url));
    return loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    );
  };
  const [active, source] = await Promise.all([
    load(MODEL_PATHS.shaq),
    load(ANIMATION_PATHS.shaq.defense),
  ]);
  const model = clone(active.scene);
  isolateWalkingCharacter(model);
  const defense = createImportedDefense(model, source.scene, source.animations);
  const arm = model.getObjectByName('mixamorigLeftArm')!;
  const dt = 1 / 60;
  /** One rendered frame as Character runs it: the stance wanted, entry 1 unless said. */
  const frame = (
    seconds = dt,
    {
      want = true,
      allowed = true,
      moving = false,
      reset = false,
      interrupt = false,
      entry = 1,
    } = {},
  ) => {
    defense.step(seconds, want, allowed, moving, reset, false, moving, interrupt, entry);
    defense.resetPose();
    defense.apply();
  };
  const play = (seconds: number, options: Parameters<typeof frame>[1] = {}) => {
    for (let i = 0; i < Math.round(seconds / dt); i++) frame(dt, options);
  };
  // A press of the stance button: the sequence starts at the squat and runs.
  play(1.2, { moving: true });
  assert.equal(defense.debug.phase, 'playing');
  assert.ok(defense.debug.time > 1 && defense.debug.time < frames.spreadTime);
  /** What may happen to the same stance between two frames, and what he must look like after. */
  const breaks = [
    ['a long frame read as a teleport', () => frame(0, { moving: true, reset: true })],
    [
      'a frame off the floor',
      () => {
        frame(dt, { moving: true, allowed: false });
        frame(0, { moving: true });
      },
    ],
    [
      'a held charge',
      () => {
        play(0.4, { moving: true, want: false });
        frame(0, { moving: true });
      },
    ],
  ] as const;
  for (const [what, interruption] of breaks) {
    const visible = arm.quaternion.clone();
    interruption();
    assert.equal(defense.debug.requested, true, what);
    assert.equal(defense.debug.time, frames.spreadTime, `${what}: no squat again`);
    if (what === 'a long frame read as a teleport')
      assert.ok(arm.quaternion.angleTo(visible) < 1e-6, `${what}: from the pose he showed`);
    play(1, { moving: true });
    assert.equal(defense.debug.phase, 'hold', `${what}: settled in the held stance`);
    assert.equal(defense.debug.time, frames.spreadTime, what);
  }
  // Taken over by RS before it: taken over after it, never the clip from the start.
  frame(dt, { moving: true, interrupt: true });
  assert.equal(defense.debug.phase, 'interrupted');
  frame(0, { moving: true, reset: true });
  play(0.5, { moving: true });
  assert.equal(defense.debug.phase, 'interrupted', 'still his own hands');
  assert.equal(defense.debug.armsOwned, true);
  // Out of the stance and in again with a new press: the squat plays from the start.
  play(0.5, { want: false });
  assert.equal(defense.debug.phase, 'inactive');
  frame(0, { entry: 2 });
  assert.equal(defense.debug.phase, 'enter');
  assert.equal(defense.debug.time, 0, 'a new press plays the entry again');
  play(0.5, { entry: 2 });
  assert.ok(defense.debug.time > 0.4 && defense.debug.time < frames.spreadTime);
});
