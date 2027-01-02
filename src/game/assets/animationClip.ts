import { AnimationClip, Bone, Object3D, PropertyBinding, Quaternion, SkinnedMesh } from 'three';

function bonesByName(root: Object3D) {
  const bones = new Map<string, Bone>();
  root.traverse((node) => {
    if (!(node instanceof Bone)) return;
    if (bones.has(node.name)) throw new Error(`Duplicate animation bone: ${node.name}`);
    bones.set(node.name, node);
  });
  return bones;
}

/** Audit the actual inverse bind matrices as well as the visible node transforms. */
function bindError(root: Object3D) {
  let max = 0;
  const seen = new Set();
  root.traverse((mesh) => {
    if (!(mesh instanceof SkinnedMesh) || seen.has(mesh.skeleton)) return;
    seen.add(mesh.skeleton);
    const { bones, boneInverses } = mesh.skeleton;
    bones.forEach((bone, i) => {
      const matrix = bone.matrixWorld.clone().multiply(boneInverses[i]);
      matrix.elements.forEach((v, k) => {
        max = Math.max(max, Math.abs(v - mesh.bindMatrix.elements[k]));
      });
    });
  });
  if (!Number.isFinite(max) || max > 0.001)
    throw new Error('Skeleton bind pose differs from rest pose');
  return max;
}

export function compareRigs(source: Object3D, target: Object3D) {
  const sourceBones = bonesByName(source);
  const targetBones = bonesByName(target);
  if (!sourceBones.size || sourceBones.size !== targetBones.size)
    throw new Error('Animation skeleton bone counts differ');
  source.updateMatrixWorld(true);
  target.updateMatrixWorld(true);
  let maxPositionDelta = 0;
  let maxAngleDelta = 0;
  let maxScaleDelta = 0;
  let maxWorldMatrixDelta = 0;
  const sourceRotation = new Quaternion();
  const targetRotation = new Quaternion();
  for (const [name, bone] of sourceBones) {
    const destination = targetBones.get(name);
    if (!destination) throw new Error(`Missing animation bone: ${name}`);
    const parentName = (node: Bone) => (node.parent instanceof Bone ? node.parent.name : null);
    if (parentName(bone) !== parentName(destination))
      throw new Error(`Animation bone hierarchy differs: ${name}`);
    maxPositionDelta = Math.max(maxPositionDelta, bone.position.distanceTo(destination.position));
    maxAngleDelta = Math.max(
      maxAngleDelta,
      sourceRotation
        .copy(bone.quaternion)
        .normalize()
        .angleTo(targetRotation.copy(destination.quaternion).normalize()),
    );
    maxScaleDelta = Math.max(maxScaleDelta, bone.scale.distanceTo(destination.scale));
    for (let i = 0; i < 16; i++)
      maxWorldMatrixDelta = Math.max(
        maxWorldMatrixDelta,
        Math.abs(bone.matrixWorld.elements[i] - destination.matrixWorld.elements[i]),
      );
  }
  const maxBindError = Math.max(bindError(source), bindError(target));
  if (![maxPositionDelta, maxAngleDelta, maxScaleDelta, maxWorldMatrixDelta].every(Number.isFinite))
    throw new Error('Non-finite rest transforms');
  const direct =
    maxPositionDelta <= 0.0001 &&
    maxAngleDelta <= 0.001 &&
    maxScaleDelta <= 0.0001 &&
    maxWorldMatrixDelta <= 0.001;
  return {
    sourceBones,
    targetBones,
    report: {
      bones: targetBones.size,
      direct,
      maxBindError,
      maxPositionDelta,
      maxAngleDelta,
      maxScaleDelta,
      maxWorldMatrixDelta,
    },
  };
}

export function validateTracks(clip: AnimationClip, sourceBones: Map<string, Bone>) {
  if (!Number.isFinite(clip.duration) || clip.duration <= 0 || !clip.tracks.length)
    throw new Error('Animation clip is empty or has invalid duration');
  const names = new Set<string>();
  return clip.tracks.map((track) => {
    if (names.has(track.name)) throw new Error('Duplicate animation track: ' + track.name);
    names.add(track.name);
    const parsed = PropertyBinding.parseTrackName(track.name);
    const bone = sourceBones.get(parsed.nodeName);
    if (
      !(bone instanceof Bone) ||
      !sourceBones.has(bone.name) ||
      !['position', 'quaternion', 'scale'].includes(parsed.propertyName) ||
      parsed.objectName ||
      parsed.propertyIndex !== undefined
    )
      throw new Error(`Unsupported animation track: ${track.name}`);
    if (
      !track.times.length ||
      track.getValueSize() !== (parsed.propertyName === 'quaternion' ? 4 : 3) ||
      !track.times.every((time, i) => Number.isFinite(time) && (!i || time > track.times[i - 1])) ||
      !track.values.every(Number.isFinite)
    )
      throw new Error(`Invalid animation track: ${track.name}`);
    if (parsed.propertyName === 'quaternion') {
      for (let i = 0; i < track.values.length; i += 4) {
        const v = track.values;
        const norm = v[i] ** 2 + v[i + 1] ** 2 + v[i + 2] ** 2 + v[i + 3] ** 2;
        if (Math.abs(norm - 1) > 0.01) throw new Error('Invalid rotation: ' + track.name);
      }
    }
    return { track, bone, property: parsed.propertyName };
  });
}

/** Strict direct binding for inspection, tooling and unprepared recordings. */
export function bindAnimationClip(source: Object3D, target: Object3D, clip: AnimationClip) {
  const { sourceBones, targetBones, report } = compareRigs(source, target);
  if (!report.direct) throw new Error('Animation rest transforms differ; retargeting is required');
  const tracks = validateTracks(clip, sourceBones).map(({ track, bone, property }) => {
    const copy = track.clone();
    copy.name = `${targetBones.get(bone.name)!.uuid}.${property}`;
    return copy;
  });
  return {
    clip: new AnimationClip(clip.name, clip.duration, tracks, clip.blendMode),
    report: { ...report, tracks: tracks.length },
  };
}
