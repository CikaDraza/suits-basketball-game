import {
  Bone,
  PropertyBinding,
  QuaternionLinearInterpolant,
  type AnimationClip,
  type Object3D,
} from 'three';
import { RECORDINGS } from '../assets/manifest';
import { playbackClip } from '../assets/animationLibrary';

export const SHOT_CLIP = RECORDINGS.shot.clip;
/** The hips keep facing the rim and the feet stay on the court: the game owns those. */
const LOWER = /^mixamorig:?(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase|Toe_End))$/;

/** The filmed shot's upper body bound to `model`: spine, shoulders, arms, hands, neck and head. */
export function shotUpperTracks(
  model: Object3D,
  source: Object3D,
  clips: readonly AnimationClip[],
) {
  const original = clips.find((clip) => clip.name === SHOT_CLIP);
  if (!original) throw new Error(`Missing animation clip: ${SHOT_CLIP}`);
  const clip = playbackClip(source, model, original);
  const tracks = clip.tracks.flatMap((track) => {
    const parsed = PropertyBinding.parseTrackName(track.name);
    if (parsed.propertyName !== 'quaternion') return [];
    const bone = PropertyBinding.findNode(model, parsed.nodeName);
    if (!(bone instanceof Bone)) throw new Error(`Missing shot bone: ${track.name}`);
    if (LOWER.test(bone.name)) return [];
    return [
      {
        bone,
        sample: new QuaternionLinearInterpolant(track.times, track.values, 4, new Float32Array(4)),
      },
    ];
  });
  return { clip, tracks };
}
