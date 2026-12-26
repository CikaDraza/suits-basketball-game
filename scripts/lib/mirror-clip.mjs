// A left-right mirror of a filmed clip, for a skeleton whose rest pose is symmetric across the
// model's x = 0 plane (Shaq's rig is, within 2 cm) and whose bone names pair up as Left/Right.
//
// Every bone's world rotation is taken as a turn away from its rest pose. That turn is reflected
// across the mirror plane (a rotation about x keeps its sense, about y and z it flips) and given to
// the twin bone on the other side, on top of the twin's own rest pose. Local rotations follow from
// the parents, so the arms, legs and torso of the mirrored clip are those of the recording, seen in
// a mirror: the right-hand hook becomes the left-hand hook. Only rotations and the hips' position
// are written; the bones keep their own lengths.
import { AnimationClip, Quaternion, QuaternionKeyframeTrack, Vector3, VectorKeyframeTrack } from 'three';

const twinName = (name) =>
  name.includes('Left')
    ? name.replace('Left', 'Right')
    : name.includes('Right')
      ? name.replace('Right', 'Left')
      : name;
/** M·R·M for the reflection M across x = 0. */
const reflect = (q) => q.set(q.x, -q.y, -q.z, q.w);

/** `clip` as a mirror image, named `name`, posed on the skeleton under `root`. */
export function mirrorClip(root, clip, name) {
  const bones = [];
  root.traverse((node) => node.isBone && bones.push(node)); // parents before children
  const byName = new Map(bones.map((bone) => [bone.name, bone]));
  for (const bone of bones)
    if (!byName.has(twinName(bone.name))) throw new Error(`No mirror bone for ${bone.name}`);
  const hips = bones[0];
  const tracks = new Map();
  for (const track of clip.tracks) {
    const [node, property] = track.name.split('.');
    if (!byName.has(node)) throw new Error(`Track on an unknown bone: ${track.name}`);
    if (property === 'quaternion' || (property === 'position' && node === hips.name))
      tracks.set(track.name, track);
  }
  // The mirror is written on the hips' keys; a track with fewer keys is sampled on them.
  const keyTimes = tracks.get(`${hips.name}.quaternion`)?.times;
  if (!keyTimes) throw new Error('The clip has no hips rotation');
  const samplers = new Map([...tracks].map(([key, track]) => [key, track.createInterpolant()]));

  const rest = new Map(),
    world = new Map(),
    mirrored = new Map();
  const save = new Map(bones.map((bone) => [bone, [bone.quaternion.clone(), bone.position.clone()]]));
  root.updateMatrixWorld(true);
  for (const bone of bones) rest.set(bone.name, bone.getWorldQuaternion(new Quaternion()));
  const parentWorld = hips.parent.getWorldQuaternion(new Quaternion());
  const values = new Map(bones.map((bone) => [bone.name, []]));
  const hipsPositions = [];
  const delta = new Quaternion(),
    local = new Quaternion(),
    point = new Vector3();
  for (let key = 0; key < keyTimes.length; key++) {
    for (const bone of bones) {
      const sampler = samplers.get(`${bone.name}.quaternion`);
      if (sampler) bone.quaternion.fromArray(sampler.evaluate(keyTimes[key])).normalize();
    }
    const hipsSampler = samplers.get(`${hips.name}.position`);
    if (hipsSampler) hips.position.fromArray(hipsSampler.evaluate(keyTimes[key]));
    root.updateMatrixWorld(true);
    for (const bone of bones) world.set(bone.name, bone.getWorldQuaternion(new Quaternion()));
    for (const bone of bones) {
      // The twin turns away from its own rest pose by the mirror image of this bone's turn.
      delta.copy(world.get(bone.name)).multiply(rest.get(bone.name).clone().invert());
      mirrored.set(twinName(bone.name), reflect(delta).clone().multiply(rest.get(twinName(bone.name))));
    }
    for (const bone of bones) {
      const parent = bone.parent.isBone ? mirrored.get(bone.parent.name) : parentWorld;
      local.copy(parent).invert().multiply(mirrored.get(bone.name)).normalize();
      const list = values.get(bone.name);
      // Keep neighbouring keys on the same hemisphere so interpolation takes the short way.
      if (list.length >= 4) {
        const at = list.length - 4;
        const dot =
          list[at] * local.x + list[at + 1] * local.y + list[at + 2] * local.z + list[at + 3] * local.w;
        if (dot < 0) local.set(-local.x, -local.y, -local.z, -local.w);
      }
      list.push(local.x, local.y, local.z, local.w);
    }
    hips.getWorldPosition(point);
    point.x = -point.x;
    hips.parent.worldToLocal(point);
    hipsPositions.push(point.x, point.y, point.z);
  }
  for (const [bone, [quaternion, position]] of save) {
    bone.quaternion.copy(quaternion);
    bone.position.copy(position);
  }
  root.updateMatrixWorld(true);
  const output = bones.map(
    (bone) => new QuaternionKeyframeTrack(`${bone.name}.quaternion`, [...keyTimes], values.get(bone.name)),
  );
  output.push(new VectorKeyframeTrack(`${hips.name}.position`, [...keyTimes], hipsPositions));
  return new AnimationClip(name, clip.duration, output);
}
