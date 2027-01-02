import { Bone, Object3D, PropertyBinding, Quaternion, QuaternionLinearInterpolant } from 'three';
import type { AnimationClip } from 'three';
import { RECORDINGS } from '../assets/manifest';
import { playbackClip } from '../assets/animationLibrary';
import { config } from '../data/gameConfig';

export const DEFENSE_CLIP = RECORDINGS.defense.clip;
/**
 * A filmed frame of the stance an arm can hold: low, on its way out from his side with the
 * wrist half a metre off the hip; spread out to the side; or overhead.
 */
export type StanceArm = 'low' | 'spread' | 'overhead';
/** Left arm first, as the arm solvers are ordered. */
export type StanceArms = readonly [StanceArm | null, StanceArm | null];
const LOWER = /^mixamorig:?(Hips|(Left|Right)(UpLeg|Leg|Foot|ToeBase|Toe_End))$/;
const ARM = /^mixamorig:?(Left|Right)(Shoulder|Arm|ForeArm|Hand)/;
const smooth = (x: number) => x * x * (3 - 2 * x);

/** One presentation layer in Character's pose pass; never moves the capsule or source rig. */
export function createImportedDefense(
  model: Object3D,
  source: Object3D,
  clips: readonly AnimationClip[],
) {
  const sourceClip = clips.find((clip) => clip.name === DEFENSE_CLIP);
  if (!sourceClip) throw new Error(`Missing animation clip: ${DEFENSE_CLIP}`);
  const clip = playbackClip(source, model, sourceClip);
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
        side: /^mixamorig:?Left/.test(bone.name) ? 0 : 1,
        rest: bone.quaternion.clone(),
        from: bone.quaternion.clone(),
        armFrom: bone.quaternion.clone(),
        sample: new QuaternionLinearInterpolant(track.times, track.values, 4, new Float32Array(4)),
      },
    ];
  });
  const tuning = config.animation.importedDefense;
  const frames = tuning.arms;
  const frameTime = (arm: StanceArm) =>
    arm === 'low'
      ? frames.lowTime
      : arm === 'spread'
        ? frames.spreadTime
        : Math.min(frames.overheadTime, clip.duration);
  const sampled = new Quaternion();
  const blended = new Quaternion();
  let requested = false;
  let interrupted = false;
  /** The sequence ended with both hands up and now plays back down to the spread arms. */
  let returning = false;
  /**
   * The stance entry the sequence last played for. Back in that same stance after anything took
   * it away for a moment (a long frame read as a teleport, a step off the floor, a held charge),
   * he goes on settled as he was: the squat never plays twice for one entry.
   */
  let playedEntry: number | null = null;
  /** That entry's sequence had been taken over (RS, the shot button) before it went away. */
  let entryInterrupted = false;
  let transition = tuning.blendDuration;
  // Each arm can hold a filmed frame of the stance after RS has taken the arms from the clip.
  const arms = [0, 1].map(() => ({ pose: null as StanceArm | null, time: 0, weight: 0 }));
  const clearArms = () => {
    for (const arm of arms) {
      arm.pose = null;
      arm.weight = 0;
    }
  };
  const debug = {
    clip: clip.name,
    source: 'imported-defense',
    requested: false,
    phase: 'inactive' as
      'inactive' | 'enter' | 'playing' | 'return' | 'hold' | 'interrupted' | 'exit',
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
    /** Filmed frames the arms hold once RS has taken them: left arm first. */
    arms,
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
      entry: number | null = null,
    ) {
      debug.applied = debug.appliedLower = 0;
      debug.requested = wantStance;
      if (requested && (reset || !allowed || !wantStance)) entryInterrupted = interrupted;
      if (reset || !allowed) {
        requested = false;
        interrupted = false;
        returning = false;
        clearArms();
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
        const again = wantStance && entry !== null && entry === playedEntry;
        // Capture the previous final pose BEFORE procedural FK/IK is rebuilt. Entry
        // therefore starts at the visible walk pose, including its toe/finger bones.
        // After interruption, releasing stance can finish that same blend. Back in the same
        // stance after a teleport (a long frame), the visible pose is still his own.
        if (wantStance || !interrupted) {
          for (const track of tracks)
            track.from.copy(reset && !again ? track.rest : track.bone.quaternion);
          transition = 0;
        }
        requested = wantStance;
        if (requested) {
          playedEntry = entry;
          interrupted = false;
          returning = false;
          clearArms();
          debug.time = 0;
          debug.armsOwned = debug.overheadInterrupted = false;
          debug.armReleaseWeight = 0;
          debug.feetOwned = false;
          if (!again) entryInterrupted = false;
          else if (entryInterrupted) {
            // Taken over before: the low stance with the hands his sticks give them.
            interrupted = true;
            debug.armsOwned = debug.feetOwned = debug.overheadInterrupted = true;
          } else {
            // Settled in the held stance, the arms spread, as the sequence ends.
            returning = true;
            debug.time = frames.spreadTime;
          }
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
        // With both hands up at the end he lowers them the way he raised them, back down to the
        // spread arms, and holds that: the filmed rise played backwards.
        if (returning)
          debug.time = Math.max(frames.spreadTime, debug.time - dt * frames.returnRate);
        else {
          debug.time = Math.min(clip.duration, debug.time + dt);
          returning = debug.time >= clip.duration;
        }
        debug.lowerWeight +=
          (Number(!moving && !debug.feetOwned) - debug.lowerWeight) *
          (1 - Math.exp(-tuning.lowerBlendRate * dt));
        if (debug.lowerWeight < 0.001) debug.lowerWeight = 0;
        debug.phase =
          alpha < 1
            ? 'enter'
            : !returning
              ? 'playing'
              : debug.time > frames.spreadTime
                ? 'return'
                : 'hold';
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
    /**
     * Which filmed frame each arm holds once RS has the arms (null: the arm solver has it).
     * An arm already on a frame moves to the next one along the filmed rise, not across it.
     * `upright`: a defender out of his stance whose RS has the arms holds them too.
     */
    poseArms(dt: number, poses: StanceArms, upright = false) {
      const rate = dt / tuning.blendDuration;
      for (const [i, arm] of arms.entries()) {
        const pose = (requested && debug.armsOwned) || upright ? poses[i] : null;
        arm.pose = pose;
        if (!pose) {
          arm.weight = Math.max(0, arm.weight - rate);
          continue;
        }
        const goal = frameTime(pose);
        if (arm.weight === 0) arm.time = goal;
        arm.weight = Math.min(1, arm.weight + rate);
        const travel = dt * frames.gestureRate;
        arm.time += Math.max(-travel, Math.min(travel, goal - arm.time));
      }
    },
    /**
     * The arms, hands and fingers on a filmed frame of the stance (`spread` out to the side, or
     * `overhead`), by `weight`: both arms, or the one on `side` (0 left, 1 right). A dunk's arms
     * and a swipe's take them before their solvers put the palms on the ball or the rim.
     */
    poseFrame(frame: StanceArm, weight: number, side?: 0 | 1) {
      if (weight <= 0) return;
      const time = frameTime(frame);
      for (const track of tracks) {
        if (!track.arm || (side !== undefined && track.side !== side)) continue;
        sampled.fromArray(track.sample.evaluate(time)).normalize();
        track.bone.quaternion.slerp(sampled, Math.min(1, weight));
      }
    },
    /** After the clip and the procedural arm base, before the arm solvers. */
    applyArms() {
      if (arms[0].weight === 0 && arms[1].weight === 0) return;
      for (const track of tracks) {
        if (!track.arm) continue;
        const arm = arms[track.side];
        if (arm.weight === 0) continue;
        sampled.fromArray(track.sample.evaluate(arm.time)).normalize();
        track.bone.quaternion.slerp(sampled, arm.weight);
      }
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
