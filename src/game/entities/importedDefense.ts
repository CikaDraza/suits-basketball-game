import { Bone, Object3D, PropertyBinding, Quaternion, QuaternionLinearInterpolant } from 'three';
import type { AnimationClip } from 'three';
import { bindAnimationClip } from '../assets/animationClip';
import { config } from '../data/gameConfig';

export const SHAQ_DEFENSE_CLIP = 'SHAQ_DEFENSE_SEQUENCE_V01';
const LOWER = /^mixamorig:?(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase|Toe_End))$/;
const ARM = /^mixamorig:?(Left|Right)(Shoulder|Arm|ForeArm|Hand)/;
const smooth = (x: number) => x * x * (3 - 2 * x);

/** One presentation layer in Character's pose pass; never moves the capsule or source rig. */
export function createImportedDefense(
  model: Object3D,
  source: Object3D,
  clips: readonly AnimationClip[],
) {
  const sourceClip = clips.find((clip) => clip.name === SHAQ_DEFENSE_CLIP);
  if (!sourceClip) throw new Error(`Missing animation clip: ${SHAQ_DEFENSE_CLIP}`);
  const { clip } = bindAnimationClip(source, model, sourceClip);
  const tracks = clip.tracks.flatMap((track) => {
    const parsed = PropertyBinding.parseTrackName(track.name);
    if (parsed.propertyName !== 'quaternion') return [];
    const bone = PropertyBinding.findNode(model, parsed.nodeName);
    if (!(bone instanceof Bone)) throw new Error(`Missing defense bone: ${track.name}`);
    return [
      {
        bone,
        lower: LOWER.test(bone.name),
        arm: ARM.test(bone.name),
        rest: bone.quaternion.clone(),
        from: bone.quaternion.clone(),
        armFrom: bone.quaternion.clone(),
        sample: new QuaternionLinearInterpolant(track.times, track.values, 4, new Float32Array(4)),
      },
    ];
  });
  const tuning = config.animation.importedDefense;
  const sampled = new Quaternion();
  const blended = new Quaternion();
  let requested = false;
  let interrupted = false;
  let transition = tuning.blendDuration;
  const debug = {
    clip: clip.name,
    source: 'imported-defense',
    requested: false,
    phase: 'inactive' as 'inactive' | 'enter' | 'playing' | 'hold' | 'interrupted' | 'exit',
    time: 0,
    duration: clip.duration,
    weight: 0,
    lowerWeight: 0,
    applied: 0,
    appliedLower: 0,
    armsOwned: false,
    armOwner: 'none' as 'none' | 'imported-defense' | 'defensive-arm-ik',
    overheadInterrupted: false,
    armReleaseWeight: 0,
    feetOwned: false,
    /** the gait has the feet back while the clip fades: it may bend the legs, not move the shoes */
    legsReleased: false,
  };
  return {
    debug,
    resetPose() {
      for (const track of tracks) track.bone.quaternion.copy(track.rest);
    },
    step(
      dt: number,
      wantStance: boolean,
      allowed: boolean,
      moving: boolean,
      reset: boolean,
      useProceduralArms = false,
      footCommand = moving,
      interrupt = false,
    ) {
      debug.applied = debug.appliedLower = 0;
      debug.requested = wantStance;
      if (reset || !allowed) {
        requested = false;
        interrupted = false;
        transition = tuning.blendDuration;
        debug.phase = 'inactive';
        debug.weight = debug.lowerWeight = debug.time = 0;
        debug.armsOwned = debug.overheadInterrupted = false;
        debug.armOwner = 'none';
        debug.armReleaseWeight = 0;
        debug.feetOwned = debug.legsReleased = false;
        if (!allowed) return;
      }
      if (wantStance !== requested) {
        // Capture the previous final pose BEFORE procedural FK/IK is rebuilt. Entry
        // therefore starts at the visible walk pose, including its toe/finger bones.
        // After interruption, releasing stance can finish that same blend.
        if (wantStance || !interrupted) {
          for (const track of tracks) track.from.copy(reset ? track.rest : track.bone.quaternion);
          transition = 0;
        }
        requested = wantStance;
        if (requested) {
          interrupted = false;
          debug.time = 0;
          debug.armsOwned = debug.overheadInterrupted = false;
          debug.armReleaseWeight = 0;
          debug.feetOwned = false;
        }
      }
      if (requested && interrupt && !interrupted) {
        // Keep the low stance and blend the last rendered pose into its procedural
        // legs, torso and hands. Letting go of either stick cannot restart the clip.
        for (const track of tracks) track.from.copy(reset ? track.rest : track.bone.quaternion);
        transition = debug.weight > 0 ? 0 : tuning.blendDuration;
        interrupted = true;
        debug.armsOwned = debug.feetOwned = debug.overheadInterrupted = true;
        debug.armReleaseWeight = 0;
      } else if (requested && useProceduralArms && !debug.armsOwned) {
        for (const track of tracks) if (track.arm) track.armFrom.copy(track.bone.quaternion);
        debug.armsOwned = debug.overheadInterrupted = true;
        debug.armReleaseWeight = 1;
      }
      if (requested && footCommand) debug.feetOwned = true;
      debug.armReleaseWeight = Math.max(0, debug.armReleaseWeight - dt / tuning.blendDuration);
      transition = Math.min(tuning.blendDuration, transition + dt);
      const alpha = smooth(transition / tuning.blendDuration);
      debug.weight = requested && !interrupted ? alpha : 1 - alpha;
      if (requested && !interrupted) {
        debug.time = Math.min(clip.duration, debug.time + dt);
        debug.lowerWeight +=
          (Number(!moving && !debug.feetOwned) - debug.lowerWeight) *
          (1 - Math.exp(-tuning.lowerBlendRate * dt));
        if (debug.lowerWeight < 0.001) debug.lowerWeight = 0;
        debug.phase = alpha < 1 ? 'enter' : debug.time >= clip.duration ? 'hold' : 'playing';
      } else {
        debug.phase = requested ? 'interrupted' : debug.weight > 0 ? 'exit' : 'inactive';
        if (debug.weight === 0) debug.lowerWeight = 0;
      }
      debug.legsReleased = debug.phase !== 'inactive' && (debug.feetOwned || !requested);
      debug.armOwner =
        debug.phase === 'inactive'
          ? 'none'
          : debug.armsOwned && requested
            ? 'defensive-arm-ik'
            : 'imported-defense';
    },
    apply() {
      if (debug.phase === 'inactive' || (interrupted && debug.weight === 0)) return;
      for (const track of tracks) {
        if (requested && !interrupted && track.arm && debug.armsOwned) {
          // Blend from the last rendered arm into the controller's base. The clip
          // cannot take its arm tracks back when the player releases RS.
          track.bone.quaternion.slerp(track.armFrom, debug.armReleaseWeight);
          continue;
        }
        const lowerInfluence =
          requested && !interrupted
            ? 1 - debug.weight + debug.weight * debug.lowerWeight
            : debug.weight;
        if (track.lower && lowerInfluence < 0.001) continue;
        if (requested && !interrupted) {
          sampled.fromArray(track.sample.evaluate(debug.time)).normalize();
          if (track.lower) {
            // Moving feet retain the gait/IK result; only the stationary stance
            // receives authored hips/legs. Scale and translation are never copied.
            blended.copy(track.bone.quaternion).slerp(sampled, debug.lowerWeight);
            sampled.copy(blended);
          }
          track.bone.quaternion.slerpQuaternions(track.from, sampled, debug.weight);
        } else track.bone.quaternion.slerp(track.from, debug.weight);
        debug.applied++;
        if (track.lower) debug.appliedLower++;
      }
    },
  };
}
