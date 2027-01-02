import {
  AnimationClip,
  Bone,
  Object3D,
  Quaternion,
  QuaternionKeyframeTrack,
  VectorKeyframeTrack,
} from 'three';
import { bindAnimationClip, compareRigs, validateTracks } from './animationClip';
import { RECORDINGS, type CharacterProfile, type RecordingId } from './manifest';
import { CONTACT_TAKES } from '../simulation/animationEvents';

export interface AnimationAsset {
  scene: Object3D;
  animations: readonly AnimationClip[];
}
export type AnimationAssets = ReadonlyMap<string, AnimationAsset>;
const prepared = new WeakSet<AnimationClip>();
/** Name-bound immutable tracks can be sampled on each clone without copying the key buffers. */
export function playbackClip(source: Object3D, model: Object3D, clip: AnimationClip) {
  return prepared.has(clip) && source === model
    ? clip
    : bindAnimationClip(source, model, clip).clip;
}

export function mapRig(model: Object3D, profile: CharacterProfile) {
  if (profile.boneMap)
    model.traverse((node) => {
      if (node instanceof Bone) node.name = profile.boneMap![node.name] ?? node.name;
    });
}

const twin = (key: string) =>
  key.replace(/Left|Right/, (side) => (side === 'Left' ? 'Right' : 'Left'));
const world = (o: Object3D) => o.getWorldQuaternion(new Quaternion()).normalize();
const reflect = (q: Quaternion) => q.set(q.x, -q.y, -q.z, q.w);

/**
 * Preserve the turn away from the source rest pose in world space. The animated
 * parent's world rotation cancels when returning to local space, so the two basis
 * changes are constant per joint. No per-frame FK bake, no animated bone lengths.
 */
export function adaptClip(source: Object3D, target: Object3D, clip: AnimationClip, mirror = false) {
  const { sourceBones, targetBones, report } = compareRigs(source, target);
  const tracks = validateTracks(clip, sourceBones);
  const hips = sourceBones.get('mixamorigHips'),
    pelvis = targetBones.get('mixamorigHips');
  const rotations = new Set(tracks.filter((t) => t.property === 'quaternion').map((t) => t.bone));
  if (
    !hips ||
    !pelvis ||
    [...sourceBones.values()].some(
      (b) => !rotations.has(b) && !/Hand.+|Toe|_End|Spine2/.test(b.name),
    )
  )
    throw new Error('Incomplete skeletal recording');
  if (report.maxScaleDelta > 0.001 || hips.position.y <= 0 || pelvis.position.y <= 0)
    throw new Error('Normalize rig scale before retargeting');
  for (const root of [hips.parent!, pelvis.parent!]) {
    const scale = root.matrixWorld.elements;
    if (
      [0, 1, 2, 4, 5, 6, 8, 9, 10].some((i) => Math.abs(scale[i] - (i % 5 === 0 ? 1 : 0)) > 0.001)
    )
      throw new Error('Rig must use metre scale and canonical axes');
  }
  if (report.direct && !mirror) return clip;
  const ratio = pelvis.position.y / hips.position.y;
  const result = [];
  for (const { track, bone, property } of tracks) {
    const to = targetBones.get(mirror ? twin(bone.name) : bone.name);
    if (!to) throw new Error(`Missing mirror joint: ${bone.name}`);
    if (property === 'position' && bone === hips) {
      const values = track.values.slice();
      for (let i = 0; i < values.length; i += 3) {
        values[i] = pelvis.position.x + (values[i] - hips.position.x) * ratio * (mirror ? -1 : 1);
        values[i + 1] = pelvis.position.y + (values[i + 1] - hips.position.y) * ratio;
        values[i + 2] = pelvis.position.z + (values[i + 2] - hips.position.z) * ratio;
      }
      result.push(new VectorKeyframeTrack(track.name, track.times, values));
    }
    if (property !== 'quaternion') continue;
    const parent = world(bone.parent!),
      inverse = world(bone).invert();
    if (mirror) {
      reflect(parent);
      reflect(inverse);
    }
    const before = world(to.parent!).invert().multiply(parent);
    const after = inverse.multiply(world(to));
    const q = new Quaternion(),
      values = track.values.slice();
    for (let i = 0; i < values.length; i += 4) {
      q.fromArray(values, i);
      if (mirror) reflect(q);
      q.premultiply(before).multiply(after).normalize().toArray(values, i);
    }
    result.push(new QuaternionKeyframeTrack(to.name + '.quaternion', track.times, values));
  }
  return new AnimationClip(clip.name, clip.duration, result, clip.blendMode);
}

// Cache keys are loader identities, never player slots or already-posed bones.
const cache = new WeakMap<Object3D, WeakMap<AnimationClip, Map<string, AnimationClip>>>();
export function createLibrary(
  profile: CharacterProfile,
  template: Object3D,
  model: Object3D,
  assets: AnimationAssets,
  warn: (message: string) => void = console.warn,
) {
  let clips = cache.get(template);
  if (!clips) cache.set(template, (clips = new WeakMap()));
  function resolve(id: RecordingId, mirror = false) {
    const shared = RECORDINGS[id],
      override = profile.overrides?.[id];
    for (const take of override ? [override, shared] : [shared]) {
      try {
        const asset = assets.get(take.path);
        const input = asset?.animations.find((a) => a.name === take.clip);
        if (!asset || !input) throw new Error('Clip unavailable');
        if (take === override) {
          const base = assets.get(shared.path)?.animations.find((a) => a.name === shared.clip);
          if (base && input.duration + 1 / 60 < base.duration)
            throw new Error('Override does not cover the shared timeline');
        }
        if (
          ['walk', 'hookLeft', 'hookRight', 'layupLeft', 'layupRight'].includes(id) &&
          !input.tracks.some((t) => t.name === 'mixamorigHips.position')
        )
          throw new Error('Missing hips position');
        const required = CONTACT_TAKES[id as keyof typeof CONTACT_TAKES];
        if (required && input.duration < required.to / 60) throw new Error('Contact outside clip');
        let variants = clips!.get(input);
        if (!variants) clips!.set(input, (variants = new Map()));
        const key = id + (mirror ? '-mirror' : '');
        let output = variants.get(key);
        if (!output) {
          const adapted = adaptClip(asset.scene, model, input, mirror);
          // Adapters use stable track sets and timing even for an individually named take.
          output = new AnimationClip(
            shared.clip,
            adapted.duration,
            adapted.tracks,
            adapted.blendMode,
          );
          prepared.add(output);
          variants.set(key, output);
        }
        return output;
      } catch (error) {
        warn(
          `[animation] ${profile.model} / ${id} / ${take.path} (${take.clip}): ${error}. Falling back to ${take === override ? 'shared recording' : 'base pose'}.`,
        );
      }
    }
    return null;
  }
  return { resolve };
}
