// Run: node --import tsx scripts/prepare-shaq-pushes.mjs [right_hand=<file>] [both_hands_90=<file>] [both_hands_45=<file>]
// Without an argument each move reads public/models/animations/shaq_push_<move>.glb.
//
// The supplied Blender exports are ALREADY retargeted to Shaq's active rig. This validates
// that, keeps the one push the game plays, and writes it on a bare skeleton: about 100 KB
// instead of 13 MB. Rotations only; the game moves the body, the recording never does.
import { access, readFile, writeFile } from 'node:fs/promises';
import {
  AnimationClip,
  AnimationMixer,
  Bone,
  BufferGeometry,
  Float32BufferAttribute,
  MeshBasicMaterial,
  Quaternion,
  QuaternionKeyframeTrack,
  SkinnedMesh,
  Texture,
  Uint16BufferAttribute,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { bindAnimationClip } from '../src/game/assets/animationClip.ts';
import { isolateWalkingCharacter } from '../src/game/entities/importedWalk.ts';

/** `from`/`to` in seconds of the recording. Both two-hand takes reach full extension 0.4 s in. */
const MOVES = {
  // Second push: nearly on the spot, and it ends in the guard it starts from, so it can repeat
  // while the stick is held. The left arm is the same push mirrored.
  right_hand: {
    clip: 'SHAQ_PUSH_FOREARM_RIGHT_V01',
    mirror: 'SHAQ_PUSH_FOREARM_LEFT_V01',
    from: 5.7,
    to: 7.2,
    loop: 0.35,
  },
  both_hands_90: { clip: 'SHAQ_PUSH_BOTH_HANDS_90_V01', from: 7.5, to: 8.5 },
  both_hands_45: { clip: 'SHAQ_PUSH_BOTH_HANDS_45_V01', from: 8.67, to: 9.67 },
};
const FPS = 30;

globalThis.FileReader = class {
  readAsArrayBuffer(blob) {
    void blob.arrayBuffer().then((result) => {
      this.result = result;
      this.onloadend?.();
    });
  }
};
const loader = new GLTFLoader();
loader.register(() => ({ name: 'InspectionTextures', loadTexture: async () => new Texture() }));
async function load(path) {
  const bytes = await readFile(path);
  return loader.parseAsync(
    bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    '',
  );
}
const smooth = (x) => x * x * (3 - 2 * x);

/** Every bone's local rotation on a fixed frame grid, looped back to its first frame if asked. */
function sample(model, bones, clip, { from, to, loop = 0 }) {
  const mixer = new AnimationMixer(model);
  mixer.clipAction(clip).play();
  const count = Math.round((to - from) * FPS);
  const frames = [];
  for (let i = 0; i <= count; i++) {
    mixer.setTime(from + i / FPS);
    frames.push(bones.map((bone) => bone.quaternion.clone().normalize()));
  }
  mixer.stopAllAction();
  const fade = Math.round(loop * FPS);
  for (let i = count - fade + 1; fade > 0 && i <= count; i++)
    frames[i].forEach((q, b) => q.slerp(frames[0][b], smooth((i - count + fade) / fade)));
  return frames;
}

const opposite = (name) =>
  name.includes('Left')
    ? name.replace('Left', 'Right')
    : name.includes('Right')
      ? name.replace('Right', 'Left')
      : name;
/** Reflection of a rotation across the body's own left/right plane. */
const reflect = (q) => new Quaternion(q.x, -q.y, -q.z, q.w);

/** The same frames performed with the other arm, solved parent-first in body space. */
function mirror(model, bones, frames) {
  const index = new Map(bones.map((bone, i) => [bone.name, i]));
  const world = () => bones.map((bone) => bone.getWorldQuaternion(new Quaternion()));
  model.updateMatrixWorld(true);
  const rest = world();
  const base = bones.map((bone) =>
    index.has(bone.parent.name) ? null : bone.parent.getWorldQuaternion(new Quaternion()),
  );
  const local = bones.map((bone) => bone.quaternion.clone());
  const mirrored = frames.map((frame) => {
    bones.forEach((bone, i) => bone.quaternion.copy(frame[i]));
    model.updateMatrixWorld(true);
    const posed = world();
    const target = bones.map((bone, i) => {
      const source = index.get(opposite(bone.name));
      const turn = posed[source].clone().multiply(rest[source].clone().invert());
      return reflect(turn).multiply(rest[i]);
    });
    return bones.map((bone, i) =>
      (base[i] ?? target[index.get(bone.parent.name)])
        .clone()
        .invert()
        .multiply(target[i])
        .normalize(),
    );
  });
  bones.forEach((bone, i) => bone.quaternion.copy(local[i]));
  model.updateMatrixWorld(true);
  return mirrored;
}

function toClip(name, bones, frames) {
  const times = Float32Array.from(frames, (_, i) => i / FPS);
  const tracks = bones.map((bone, b) => {
    const values = new Float32Array(frames.length * 4);
    const previous = new Quaternion().copy(frames[0][b]);
    frames.forEach((frame, i) => {
      // q and -q are the same rotation; neighbouring keys must take the short way round
      const q =
        frame[b].dot(previous) < 0 ? frame[b].set(...frame[b].toArray().map((v) => -v)) : frame[b];
      previous.copy(q).toArray(values, i * 4);
    });
    return new QuaternionKeyframeTrack(`${bone.name}.quaternion`, times, values);
  });
  return new AnimationClip(name, times.at(-1), tracks);
}

/** glTF marks Bone nodes through a skin, so one empty triangle carries the skeleton. */
function bareSkeleton(scene) {
  const model = clone(scene);
  let proxy;
  const remove = [];
  model.traverse((node) => {
    if (node instanceof SkinnedMesh && !proxy) proxy = node;
    else if (node.isMesh) remove.push(node);
  });
  if (!proxy) throw new Error('Missing compatible skeleton');
  remove.forEach((node) => node.removeFromParent());
  proxy.name = 'AnimationSkeletonDeclaration';
  proxy.morphTargetInfluences = undefined;
  proxy.morphTargetDictionary = undefined;
  proxy.geometry = new BufferGeometry();
  proxy.geometry.setAttribute('position', new Float32BufferAttribute(new Float32Array(9), 3));
  proxy.geometry.setAttribute('skinIndex', new Uint16BufferAttribute(new Uint16Array(12), 4));
  proxy.geometry.setAttribute(
    'skinWeight',
    new Float32BufferAttribute([1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0], 4),
  );
  proxy.material = new MeshBasicMaterial();
  return model;
}

const overrides = Object.fromEntries(
  process.argv.slice(2).map((argument) => {
    const [move, ...path] = argument.split('=');
    if (!MOVES[move] || !path.length) throw new Error(`Expected <move>=<file>, got: ${argument}`);
    return [move, path.join('=')];
  }),
);
const active = await load('public/models/shaquille_oneal.glb');
for (const [move, settings] of Object.entries(MOVES)) {
  const input = overrides[move] ?? `public/models/animations/shaq_push_${move}.glb`;
  const available = await access(input).then(
    () => true,
    () => false,
  );
  if (!available) {
    if (overrides[move]) throw new Error(`Missing recording: ${input}`);
    console.log(`${move}: no recording at ${input}, left as it is`);
    continue;
  }
  const source = await load(input);
  if (source.animations.length !== 1)
    throw new Error(`${move}: expected one clip, found ${source.animations.length}`);
  const original = source.animations[0];
  // Face keys in the export belong to the mesh, not to the skeleton the game animates.
  const skeletal = original.tracks.filter((track) =>
    /\.(position|quaternion|scale)$/.test(track.name),
  );
  const model = clone(active.scene);
  isolateWalkingCharacter(model);
  const { clip, report } = bindAnimationClip(
    source.scene,
    model,
    new AnimationClip(original.name, original.duration, skeletal),
  );
  if (settings.to > clip.duration) throw new Error(`${move}: recording is only ${clip.duration} s`);
  const bones = [];
  model.traverse((node) => node instanceof Bone && bones.push(node));
  const rest = bones.map((bone) => bone.quaternion.clone());
  const frames = sample(model, bones, clip, settings);
  bones.forEach((bone, i) => bone.quaternion.copy(rest[i]));
  const clips = [toClip(settings.clip, bones, frames)];
  if (settings.mirror) clips.push(toClip(settings.mirror, bones, mirror(model, bones, frames)));

  const output = `public/models/animations/shaq_push_${move}_clean.glb`;
  const bytes = await new GLTFExporter().parseAsync(bareSkeleton(model), {
    binary: true,
    animations: clips,
  });
  await writeFile(output, new Uint8Array(bytes));
  const clean = await load(output);
  for (const written of clean.animations) bindAnimationClip(clean.scene, model, written);
  console.log(
    `${move}: ${output}, ${Math.round(bytes.byteLength / 1024)} KB,`,
    clean.animations.map((a) => `${a.name} ${a.duration.toFixed(2)} s`).join(' + '),
    `(${report.bones} bones, ${original.tracks.length - skeletal.length} face tracks left out)`,
  );
}
