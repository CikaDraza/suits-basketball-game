import {
  Bone,
  LinearInterpolant,
  PropertyBinding,
  Quaternion,
  QuaternionLinearInterpolant,
  Vector3,
  type AnimationClip,
  type Interpolant,
  type Object3D,
} from 'three';
import { RECORDINGS } from '../assets/manifest';
import { playbackClip } from '../assets/animationLibrary';
import { config } from '../data/gameConfig';
import { isStepBack, moveArms, moveFloor, recordedClipName } from '../simulation/shotMoves';
import type { MoveClip, ShotMove } from '../simulation/types';

/**
 * The filmed moves' clips: the right hook and its mirror image for the left hand, the right-hand
 * layup's two steps (also the floater) and their mirror image, the left-hand layup.
 */
export const MOVE_CLIPS = [
  RECORDINGS.hookRight.clip,
  RECORDINGS.hookLeft.clip,
  RECORDINGS.layupRight.clip,
  RECORDINGS.layupLeft.clip,
] as const;
const LEGS = /(?:Left|Right)(?:UpLeg|Leg|Foot|ToeBase|Toe_End)$/;
/** Shoulders to fingertips: the running floater takes them from a hook. */
export const MOVE_ARMS = /(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand\w*)$/;
const smooth = (x: number) => x * x * (3 - 2 * x);

export type MovePhase = 'inactive' | 'move' | 'exit';

interface MoveTrack {
  bone: Bone;
  sample: QuaternionLinearInterpolant;
}

/**
 * Shaq's filmed moves on his whole body: the hooks, the floater, the step-back's two steps and
 * the layup's. The capsule already travels the recording's hips path and turns with them
 * (simulation/shotMoves.ts), so here the hips keep their height, lean and twist but not their
 * turn or their travel; every other bone plays as recorded. The hooks, the floater and the
 * layups keep the recording's arms (the ball goes with their hands); the running floater turns
 * them into a hook's, and the classic shot's layer lays its own over the two steps into it. In
 * the step-back the hand IK keeps the ball.
 */
export function createImportedMove(
  model: Object3D,
  assets: readonly { scene: Object3D; animations: readonly AnimationClip[] }[],
) {
  const tuning = config.animation.moves;
  let hips: Bone | null = null;
  model.traverse((node) => {
    if (node instanceof Bone && /^mixamorig:?Hips$/.test(node.name)) hips = node;
  });
  if (!hips) throw new Error('Missing move bone: Hips');
  const pelvis: Bone = hips;
  // The recording's hips turn is measured from the bind pose, as the simulation measured it.
  const restInverse = pelvis.quaternion.clone().invert();
  const restPosition = pelvis.position.clone();

  const clips = new Map<
    string,
    { tracks: MoveTrack[]; height: Interpolant; arms: Map<Bone, QuaternionLinearInterpolant> }
  >();
  const posed = new Map<Bone, Quaternion>();
  for (const name of MOVE_CLIPS) {
    const asset = assets.find(({ animations }) => animations.some((clip) => clip.name === name));
    if (!asset) continue;
    const original = asset.animations.find((clip) => clip.name === name)!;
    const clip = playbackClip(asset.scene, model, original);
    const tracks: MoveTrack[] = [];
    const arms = new Map<Bone, QuaternionLinearInterpolant>();
    let height: Interpolant | null = null;
    for (const track of clip.tracks) {
      const parsed = PropertyBinding.parseTrackName(track.name);
      const bone = PropertyBinding.findNode(model, parsed.nodeName);
      if (!(bone instanceof Bone)) throw new Error(`Missing move bone: ${track.name}`);
      if (parsed.propertyName === 'quaternion') {
        const sample = new QuaternionLinearInterpolant(
          track.times,
          track.values,
          4,
          new Float32Array(4),
        );
        tracks.push({ bone, sample });
        if (MOVE_ARMS.test(bone.name)) arms.set(bone, sample);
        if (!posed.has(bone)) posed.set(bone, bone.quaternion.clone());
      } else if (parsed.propertyName === 'position' && bone === pelvis)
        height = new LinearInterpolant(track.times, track.values, 3, new Float32Array(3));
    }
    if (!height) throw new Error(`Missing hips position in ${name}`);
    clips.set(name, { tracks, height, arms });
  }

  const sampled = new Quaternion(),
    over = new Quaternion(),
    turn = new Quaternion(),
    facing = new Vector3(),
    target = new Vector3(),
    fromPosition = new Vector3();
  const up = new Vector3(0, 1, 0);
  let blend: number = tuning.blendIn;
  let transition = blend;
  let current: MoveClip | null = null;
  const debug = {
    clip: null as MoveClip | null,
    phase: 'inactive' as MovePhase,
    /** Seconds of the recording on show. */
    time: 0,
    weight: 0,
    applied: 0,
    appliedLower: 0,
  };
  const hold = () => {
    for (const [bone, from] of posed) from.copy(bone.quaternion);
    fromPosition.copy(pelvis.position);
    transition = 0;
  };
  return {
    debug,
    /**
     * Call before the procedural pose is rebuilt, while the bones still hold the visible pose:
     * a move and its end blend from it. `move` is the simulation's, null once it is over.
     */
    step(dt: number, move: ShotMove | null, reset: boolean) {
      debug.applied = debug.appliedLower = 0;
      if (reset) {
        debug.phase = 'inactive';
        debug.weight = 0;
        current = null;
        blend = transition = tuning.blendIn;
        return;
      }
      if (move) {
        const overlay = moveArms(move.clip);
        if (!clips.has(recordedClipName(move.clip)) || (overlay && !clips.has(overlay.clip)))
          move = null;
      }
      if (move && (debug.phase !== 'move' || move.clip !== current)) {
        hold();
        blend = tuning.blendIn;
        current = move.clip;
        debug.phase = 'move';
      } else if (!move && debug.phase === 'move') {
        hold();
        blend = tuning.blendOut;
        debug.phase = 'exit';
      }
      debug.clip = current;
      if (debug.phase === 'inactive') return;
      if (move) debug.time = move.time;
      transition = Math.min(blend, transition + dt);
      const alpha = smooth(transition / blend);
      debug.weight = debug.phase === 'move' ? alpha : 1 - alpha;
      if (debug.phase === 'exit' && debug.weight === 0) {
        debug.phase = 'inactive';
        current = null;
      }
    },
    /** After the other body layers and before the classic shot's arms and the hand IK. */
    apply() {
      if (debug.phase === 'inactive' || !current) return;
      if (debug.phase === 'exit') {
        // Back to the game's pose from the last filmed frame.
        for (const [bone, from] of posed) {
          bone.quaternion.slerp(from, debug.weight);
          debug.applied++;
          if (LEGS.test(bone.name)) debug.appliedLower++;
        }
        pelvis.position.lerp(fromPosition, debug.weight);
        return;
      }
      const recording = clips.get(recordedClipName(current))!;
      // The running floater's arms turn into the hook's, the same second of it.
      const overlay = moveArms(current);
      const arms = overlay ? clips.get(overlay.clip)!.arms : null;
      const into = overlay
        ? smooth(Math.min(1, Math.max(0, (debug.time - overlay.from) / overlay.blend)))
        : 0;
      for (const track of recording.tracks) {
        sampled.fromArray(track.sample.evaluate(debug.time)).normalize();
        const arm = into > 0 ? arms!.get(track.bone) : undefined;
        if (arm) sampled.slerp(over.fromArray(arm.evaluate(debug.time)).normalize(), into);
        if (track.bone === pelvis) {
          // The capsule carries the turn: keep the lean and twist, face where it faces.
          facing.set(0, 0, 1).applyQuaternion(turn.copy(sampled).multiply(restInverse));
          sampled.premultiply(turn.setFromAxisAngle(up, -Math.atan2(facing.x, facing.z)));
        }
        track.bone.quaternion.slerpQuaternions(posed.get(track.bone)!, sampled, debug.weight);
        debug.applied++;
        if (LEGS.test(track.bone.name)) debug.appliedLower++;
      }
      // The capsule carries the travel too; the recording keeps its height off the court.
      const height = recording.height.evaluate(debug.time)[1] + moveFloor(current);
      target.set(restPosition.x, height, restPosition.z);
      pelvis.position.lerpVectors(fromPosition, target, debug.weight);
    },
    /** The hooks, the floater and the layups raise the ball in the recording's hands. */
    ownsArms() {
      return debug.phase === 'move' && current !== null && !isStepBack(current);
    },
    /** The recording stands on its own feet until the move ends. */
    ownsLegs() {
      return debug.phase === 'move';
    },
  };
}
