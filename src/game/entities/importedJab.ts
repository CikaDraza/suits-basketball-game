import {
  Bone,
  LinearInterpolant,
  PropertyBinding,
  Quaternion,
  QuaternionLinearInterpolant,
  Vector3,
  type AnimationClip,
  type Object3D,
} from 'three';
import { RECORDINGS } from '../assets/manifest';
import { playbackClip } from '../assets/animationLibrary';
import { config } from '../data/gameConfig';
import { jabClipTime } from '../simulation/jabStep';

/** The step's bones: hips, back and legs. Shoulders to fingers stay on the ball, the head too. */
const JAB_BONES = /(?:Hips|Spine\d?|(?:Left|Right)(?:UpLeg|Leg|Foot|ToeBase|Toe_End))$/;
/** The right foot steps in the recording, the left one in its mirror image. */
const CLIPS = { right: RECORDINGS.layupRight.clip, left: RECORDINGS.layupLeft.clip } as const;
type Side = keyof typeof CLIPS;

interface JabTrack {
  bone: Bone;
  sample: QuaternionLinearInterpolant;
  /** The bone at the step's first frame: the jab adds what it turns from there. */
  start: Quaternion;
}

/**
 * Shaq's jab step, filmed: the layup's first step (simulation/jabStep.ts), out and back, on his
 * legs, hips and back. It plays on top of the pose he stands in: each of those bones turns by
 * what it turns in the recording from the step's first frame, and his hips go as far as the
 * recording's. So his stance stays the game's, the foot he does not jab with stays down, and his
 * arms stay on the ball, which the simulation carries with the step.
 */
export function createImportedJab(
  model: Object3D,
  assets: readonly { scene: Object3D; animations: readonly AnimationClip[] }[],
) {
  const { from, blendOut } = config.animation.moves.jab;
  let hips: Bone | null = null;
  model.traverse((node) => {
    if (node instanceof Bone && /^mixamorig:?Hips$/.test(node.name)) hips = node;
  });
  if (!hips) throw new Error('Missing jab bone: Hips');
  const pelvis: Bone = hips;
  const recordings = {} as Record<
    Side,
    { tracks: JabTrack[]; position: LinearInterpolant; start: Vector3 }
  >;
  for (const side of ['right', 'left'] as const) {
    const name = CLIPS[side];
    const asset = assets.find(({ animations }) => animations.some((clip) => clip.name === name));
    if (!asset) continue;
    const original = asset.animations.find((clip) => clip.name === name)!;
    const clip = playbackClip(asset.scene, model, original);
    const tracks: JabTrack[] = [];
    let position: LinearInterpolant | null = null;
    for (const track of clip.tracks) {
      const parsed = PropertyBinding.parseTrackName(track.name);
      const bone = PropertyBinding.findNode(model, parsed.nodeName);
      if (!(bone instanceof Bone) || !JAB_BONES.test(bone.name)) continue;
      if (parsed.propertyName === 'quaternion') {
        const sample = new QuaternionLinearInterpolant(
          track.times,
          track.values,
          4,
          new Float32Array(4),
        );
        tracks.push({ bone, sample, start: new Quaternion().fromArray(sample.evaluate(from)) });
      } else if (parsed.propertyName === 'position' && bone === pelvis)
        position = new LinearInterpolant(track.times, track.values, 3, new Float32Array(3));
    }
    if (!position) throw new Error(`Missing hips position in ${name}`);
    for (const track of tracks) track.start.normalize();
    recordings[side] = {
      tracks,
      position,
      start: new Vector3().fromArray(position.evaluate(from)),
    };
  }

  const sampled = new Quaternion(),
    delta = new Quaternion(),
    none = new Quaternion(),
    offset = new Vector3();
  const debug = {
    /** The foot that steps, null with no jab on show. */
    side: null as Side | null,
    /** Seconds of the recording on show. */
    time: from,
    weight: 0,
    applied: 0,
  };
  return {
    debug,
    /**
     * `reach` is the simulation's (jabReach): 0 at rest, 1 with the foot down ahead. `foot`: +1
     * the left one, −1 the right one. A jab cut short fades out from its last frame.
     */
    step(dt: number, reach: number, foot: number, reset: boolean) {
      debug.applied = 0;
      if (reset) {
        debug.side = null;
        debug.weight = 0;
        return;
      }
      if (reach > 0 && recordings[foot > 0 ? 'left' : 'right']) {
        debug.side = foot > 0 ? 'left' : 'right';
        debug.time = jabClipTime(reach);
        debug.weight = 1;
      } else if (debug.weight > 0) {
        debug.weight = Math.max(0, debug.weight - dt / blendOut);
        if (debug.weight === 0) debug.side = null;
      }
    },
    /** After the game's pose and foot IK, before the hands go to the ball. */
    apply() {
      if (!debug.side || debug.weight <= 0) return;
      const recording = recordings[debug.side];
      for (const track of recording.tracks) {
        sampled.fromArray(track.sample.evaluate(debug.time)).normalize();
        delta.copy(track.start).invert().multiply(sampled);
        if (debug.weight < 1) delta.slerp(none, 1 - debug.weight);
        track.bone.quaternion.multiply(delta);
        debug.applied++;
      }
      offset
        .fromArray(recording.position.evaluate(debug.time))
        .sub(recording.start)
        .multiplyScalar(debug.weight);
      pelvis.position.add(offset);
    },
  };
}
