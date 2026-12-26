import { resolveSkillFrame, SKILL_GESTURE_DEFAULTS, type SkillVector } from './skillGesture';

/** Where a held right stick points, against the line from the player to the rim on screen. */
export type StickShotDirection = 'toward' | 'back' | 'left' | 'right';

export interface StickShotSample {
  device: string | null;
  version: number;
  vector: SkillVector;
  /** Court heading from the player to the rim. */
  rim: number;
  cameraAngle: number;
  verticalScale: number;
  /** Simulation clock, in seconds. */
  time: number;
  enabled: boolean;
  /** He has the ball in his hands and could go up with it. */
  eligible: boolean;
  /** Where he stands on the court. */
  at?: { x: number; z: number };
}

/**
 * The stick against the rim as the screen shows it: toward it, away from it, or to its left or
 * right as he looks at it. The same 90-degree sectors as the dribble moves.
 */
export function stickShotDirection(
  vector: SkillVector,
  rim: number,
  yaw: number,
  pitch: number,
): StickShotDirection | null {
  const frame = resolveSkillFrame(vector, rim, yaw, pitch);
  if (!frame) return null;
  if (frame.kind === 'front') return 'toward';
  if (frame.kind === 'behind') return 'back';
  return frame.hand > 0 ? 'left' : 'right';
}

/**
 * A right stick held one way for `hold` seconds is a shot, and stays one until the stick comes
 * back to neutral. A shorter flick stays a dribble move. The hold has to start from neutral with
 * the ball in his hands, so a stick still held from defense or through a catch never shoots.
 */
export function createStickShot(hold: number) {
  let device: string | null = null;
  let version = -1;
  let armed = false;
  let direction: StickShotDirection | null = null;
  let since = 0;
  let from: { x: number; z: number } | null = null;
  let active: StickShotDirection | null = null;
  const clear = () => {
    armed = false;
    direction = null;
    active = null;
    from = null;
  };
  const begin = (sample: StickShotSample, now: StickShotDirection) => {
    direction = now;
    since = sample.time;
    from = sample.at ? { x: sample.at.x, z: sample.at.z } : null;
  };
  return {
    /** The shot the stick holds, from the moment the hold counts until neutral. */
    get active() {
      return active;
    },
    /** A direction held but not yet long enough to shoot. */
    get pending() {
      return active ? null : direction;
    },
    /** Where he stood when the stick began to hold that direction. */
    get from() {
      return direction ? from : null;
    },
    reset: clear,
    sample(sample: StickShotSample) {
      if (sample.device !== device || sample.version !== version) {
        clear();
        device = sample.device;
        version = sample.version;
      }
      if (!sample.enabled || !sample.device) {
        clear();
        return;
      }
      const magnitude = Math.hypot(sample.vector.x, sample.vector.z);
      if (!Number.isFinite(magnitude) || magnitude <= SKILL_GESTURE_DEFAULTS.release) {
        direction = active = from = null;
        armed = true;
        return;
      }
      if (active) return;
      if (!sample.eligible) {
        direction = from = null;
        armed = false;
        return;
      }
      const now = stickShotDirection(
        sample.vector,
        sample.rim,
        sample.cameraAngle,
        sample.verticalScale,
      );
      if (!direction) {
        if (!armed || !now || magnitude < SKILL_GESTURE_DEFAULTS.activate) return;
        armed = false;
        begin(sample, now);
      } else if (now && now !== direction) {
        // Swung to another side before the hold counted: that side starts its own hold.
        begin(sample, now);
      }
      if (sample.time - since >= hold - 1e-9) active = direction;
    },
  };
}
