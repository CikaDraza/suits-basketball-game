import { Quaternion, type AnimationClip, type Object3D } from 'three';
import { config, type Legend } from '../data/gameConfig';
import { shotClipTime, shotDip } from '../simulation/shotMotion';
import { shotUpperTracks } from './shotTracks';

export { SHOT_CLIP } from './shotTracks';
const smooth = (x: number) => x * x * (3 - 2 * x);

export type ShotPhase = 'inactive' | 'raise' | 'release' | 'exit';

/**
 * Shaq's filmed shot in Character's pose pass. While he raises the ball the meter picks the
 * frame; letting go plays the arms out through the release and holds the follow-through.
 * Rotations only: the capsule, the hips and the feet stay the game's.
 */
export function createImportedShot(
  model: Object3D,
  source: Object3D,
  clips: readonly AnimationClip[],
  legend: Legend = 'shaq',
) {
  const { clip, tracks: bound } = shotUpperTracks(model, source, clips);
  const tracks = bound.map((track) => ({ ...track, from: track.bone.quaternion.clone() }));
  const tuning = config.animation.importedShot;
  const sampled = new Quaternion();
  let blend = tuning.blendIn;
  let transition = blend;
  const debug = {
    clip: clip.name,
    phase: 'inactive' as ShotPhase,
    /** Seconds of the recording on show. */
    time: 0,
    weight: 0,
    applied: 0,
  };
  return {
    debug,
    /**
     * Call before the procedural pose is rebuilt, while the bones still hold the visible pose:
     * each phase starts from it. `charge` is the meter of the ball he holds; `released` lasts
     * from the release to the end of the follow-through.
     */
    step(dt: number, charge: number, released: boolean, reset: boolean) {
      debug.applied = 0;
      if (reset) {
        debug.phase = 'inactive';
        debug.weight = 0;
        blend = transition = tuning.blendIn;
        return;
      }
      const phase: ShotPhase = released
        ? 'release'
        : charge > 0
          ? 'raise'
          : debug.phase === 'inactive'
            ? 'inactive'
            : 'exit';
      if (phase !== debug.phase) {
        // Out of the set point the arms take a short way into the release; any other start
        // (a spin straight into the shot, a fresh raise, the exit) blends at its own pace.
        blend =
          phase === 'release' && debug.phase === 'raise'
            ? tuning.releaseBlend
            : phase === 'exit'
              ? tuning.blendOut
              : tuning.blendIn;
        transition = 0;
        for (const track of tracks) track.from.copy(track.bone.quaternion);
        if (phase === 'release') debug.time = tuning.releaseFrom;
        debug.phase = phase;
      }
      if (debug.phase === 'inactive') return;
      transition = Math.min(blend, transition + dt);
      const alpha = smooth(transition / blend);
      if (debug.phase === 'raise') {
        debug.weight = alpha;
        debug.time = shotClipTime(charge);
      } else if (debug.phase === 'release') {
        debug.weight = alpha;
        debug.time = Math.min(tuning.releaseTime, debug.time + dt * tuning.releaseRate);
      } else {
        debug.weight = 1 - alpha;
        if (debug.weight === 0) debug.phase = 'inactive';
      }
    },
    /** After every other body layer, before the hands look for the ball. */
    apply() {
      if (debug.phase === 'inactive') return;
      for (const track of tracks) {
        if (debug.phase === 'exit') track.bone.quaternion.slerp(track.from, debug.weight);
        else {
          sampled.fromArray(track.sample.evaluate(debug.time)).normalize();
          track.bone.quaternion.slerpQuaternions(track.from, sampled, debug.weight);
        }
        debug.applied++;
      }
    },
    /**
     * How far down the shot's dip carries his hips now (m, ≤ 0): his shoes stay where they
     * stand, so his knees bend that much.
     */
    dip() {
      return debug.phase === 'inactive' ? 0 : shotDip(legend, debug.time) * debug.weight;
    },
    /** The arms are the recording's: the ball goes where its hands are, not the other way. */
    ownsArms() {
      return debug.phase === 'raise' || debug.phase === 'release';
    },
  };
}
