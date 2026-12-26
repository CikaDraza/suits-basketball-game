// Run: node --import tsx scripts/prepare-shaq-defense.mjs [<recording.glb>]
// Without an argument it reads public/models/animations/shaq_defense_sequence.glb.
//
// The supplied Blender export of Shaq's defensive stance is already retargeted to his active
// rig, but it also carries his whole body: about 13 MB that the game never shows, because the
// clip plays on the Shaq who is already loaded. This keeps the export's own skeleton and its
// clip with every recorded key unchanged (all position, quaternion and scale tracks) and drops
// the meshes. One empty triangle stays, only to declare the skeleton in glTF.
import { readFile, stat, writeFile } from 'node:fs/promises';
import {
  BufferGeometry,
  Float32BufferAttribute,
  MeshBasicMaterial,
  SkinnedMesh,
  Texture,
  Uint16BufferAttribute,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { bindAnimationClip } from '../src/game/assets/animationClip.ts';
import { isolateWalkingCharacter } from '../src/game/entities/importedWalk.ts';

const CLIP = 'SHAQ_DEFENSE_SEQUENCE_V01';
const input = process.argv[2] ?? 'public/models/animations/shaq_defense_sequence.glb';
const output = 'public/models/animations/shaq_defense_sequence_clean.glb';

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

/** The largest difference between two clips' keys; throws if their tracks do not line up. */
function keyDifference(a, b) {
  const tracks = new Map(b.tracks.map((track) => [track.name, track]));
  if (a.tracks.length !== b.tracks.length) throw new Error('Track count changed');
  let largest = 0;
  for (const track of a.tracks) {
    const other = tracks.get(track.name);
    if (!other) throw new Error(`Track lost: ${track.name}`);
    if (other.times.length !== track.times.length || other.values.length !== track.values.length)
      throw new Error(`Keys changed: ${track.name}`);
    track.times.forEach(
      (time, i) => (largest = Math.max(largest, Math.abs(time - other.times[i]))),
    );
    track.values.forEach(
      (value, i) => (largest = Math.max(largest, Math.abs(value - other.values[i]))),
    );
  }
  return largest;
}

const [active, source] = await Promise.all([
  load('public/models/shaquille_oneal.glb'),
  load(input),
]);
const clip = source.animations.find((candidate) => candidate.name === CLIP);
if (!clip) throw new Error(`Expected ${CLIP} in ${input}`);
const model = clone(active.scene);
isolateWalkingCharacter(model);
const { report } = bindAnimationClip(source.scene, model, clip);

const bytes = await new GLTFExporter().parseAsync(bareSkeleton(source.scene), {
  binary: true,
  animations: [clip],
});
await writeFile(output, new Uint8Array(bytes));

const clean = await load(output);
const written = clean.animations.find((candidate) => candidate.name === CLIP);
if (!written) throw new Error(`${CLIP} missing from ${output}`);
const cleanReport = bindAnimationClip(clean.scene, model, written).report;
if (cleanReport.bones !== report.bones || cleanReport.tracks !== report.tracks)
  throw new Error('The compact export no longer binds like the recording');
const meshes = [];
clean.scene.traverse((node) => node.isMesh && meshes.push(node));
const difference = keyDifference(clip, written);
if (difference > 1e-6) throw new Error(`Recorded keys changed by ${difference}`);
const before = (await stat(input)).size;
console.log(
  JSON.stringify(
    {
      input,
      output,
      before,
      after: bytes.byteLength,
      clip: CLIP,
      duration: written.duration,
      bones: cleanReport.bones,
      tracks: cleanReport.tracks,
      keys: written.tracks[0].times.length,
      largestKeyDifference: difference,
      meshes: meshes.map((mesh) => mesh.name),
    },
    null,
    2,
  ),
);
