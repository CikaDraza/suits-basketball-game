import moveData from '../data/shaq-moves.json' with { type: 'json' };
import { config, type Legend } from '../data/gameConfig';
import { GREEN_END, GREEN_START } from './shotMotion';
import type { PassPoint } from './tacticalPass';
import type { Fighter, LayupClip, MoveClip, ShotKind, ShotMove } from './types';

/** A filmed move measured on the game's Shaq (scripts/prepare-shaq-moves.mjs). */
interface MoveRecording {
  /** Clip name in the compact GLB. */
  readonly clip: string;
  /** +1 the left hand shoots, −1 the right. */
  readonly hand: number;
  /** Recording second of the first kept frame. */
  readonly from: number;
  /** When the ball reaches his forehead, and when the hand lets it go. */
  readonly foreheadTime: number;
  readonly release: number;
  /** Where the releasing hand carries the ball, from the first frame's facing (rad, left +). */
  readonly aim: number;
  /** Lift that keeps his shoes on the court where the recording dips below it. */
  readonly floor: number;
  /** The running floater: its arms are this clip's, a hook's, at the same second. */
  readonly arms?: string;
  /**
   * Per frame: hips facing (rad from the first frame, left +), hips to his left and ahead (m, in
   * the first frame's facing), hips height, then the ball: to his left, height, ahead, from his
   * body in the frame the hips face then (the game keeps the hips over their rest spot).
   */
  readonly frames: readonly number[];
}
type Recording = Exclude<MoveClip, 'stepBack'>;
const RECORDINGS: Record<Recording, MoveRecording> = moveData.moves;
const STRIDE = moveData.stride;
const tuning = config.animation.moves;

/** Which tuning of config.animation.moves a move takes. */
export type MoveFamily = 'hook' | 'floater' | 'stepBack' | LayupKind;
export type LayupKind = 'layup' | 'layupJumper' | 'layupFloater';
export function moveFamily(clip: MoveClip): MoveFamily {
  if (clip === 'stepBack' || clip === 'floater') return clip;
  if (clip === 'hookLeft' || clip === 'hookRight') return 'hook';
  return clip.startsWith('layupJumper')
    ? 'layupJumper'
    : clip.startsWith('layupFloater')
      ? 'layupFloater'
      : 'layup';
}
export const isLayup = (kind: ShotKind | MoveFamily): kind is LayupKind =>
  kind === 'layup' || kind === 'layupJumper' || kind === 'layupFloater';
/** A layup's recording for the hand that holds the ball: the left hand plays the mirror image. */
export const layupClip = (kind: LayupKind, hand: number): LayupClip =>
  `${kind}${hand > 0 ? 'Left' : 'Right'}`;
export const isStepBack = (clip: MoveClip) => clip === 'stepBack';
/** The step-back plays the right hook recording's two steps back: right foot, then left. */
export const recordingOf = (clip: MoveClip): Recording =>
  clip === 'stepBack' ? 'hookRight' : clip;
export const recordedClipName = (clip: MoveClip) => RECORDINGS[recordingOf(clip)].clip;
/** The lift that keeps his shoes on the court where this move's recording dips below it. */
export const moveFloor = (clip: MoveClip) => RECORDINGS[recordingOf(clip)].floor;
/**
 * The running floater's arms: from `from` they turn into the hook's over `blend` seconds,
 * playing the same second as the two steps under them. Null for every other move.
 */
export function moveArms(clip: MoveClip) {
  const arms = RECORDINGS[recordingOf(clip)].arms;
  return arms
    ? { clip: arms, from: tuning.layupFloater.armsFrom, blend: tuning.layupFloater.armsBlend }
    : null;
}
/** Only Shaq's moves are filmed; anyone else takes the classic shot. */
export const hasFilmedMoves = (legend: Legend) => legend === 'shaq';
/** The two steps into the classic shot: the shot's own arms rise with the meter over them. */
export const classicArms = (kind: ShotKind) => kind === 'jumper' || kind === 'layupJumper';

/**
 * Recording seconds of a move: it plays from `from`, the meter takes over at `start`, where the
 * green meets the ball at his forehead (as the classic shot), rises to `set` and lets go from
 * there to `end`. A hook or the floater starts on the meter; the step-back only has its steps;
 * a layup takes two steps first. The two steps into the classic shot hold where its arms do.
 */
export function moveTiming(clip: MoveClip) {
  const family = moveFamily(clip);
  if (family === 'stepBack') {
    const steps = tuning.stepBack;
    return { from: steps.from, start: steps.to, set: steps.to, release: steps.to, end: steps.to };
  }
  const recording = RECORDINGS[recordingOf(clip)];
  const start = recording.foreheadTime - GREEN_START;
  if (family === 'layupJumper') {
    const set = start + GREEN_END;
    return { from: tuning.layupJumper.from, start, set, release: set, end: tuning.layupJumper.end };
  }
  const shot = tuning[family];
  return {
    from: 'from' in shot ? shot.from : start,
    start,
    set: shot.set,
    release: recording.release,
    end: shot.end,
  };
}
/** How fast the steps before a shot play, recording seconds per second. */
export const stepsRate = (clip: MoveClip) => {
  const family = moveFamily(clip);
  return family === 'stepBack' || isLayup(family) ? tuning[family].rate : 1;
};
/** How fast the follow-through plays once the ball is away. */
export const releaseRate = (clip: MoveClip) => {
  const family = moveFamily(clip);
  return family === 'stepBack' ? 1 : tuning[family].releaseRate;
};

export interface MoveSample {
  yaw: number;
  left: number;
  ahead: number;
  hipsY: number;
  /** The ball in the frame of his hips: to his left, height, ahead. */
  ball: PassPoint;
}
export const createMoveSample = (): MoveSample => ({
  yaw: 0,
  left: 0,
  ahead: 0,
  hipsY: 0,
  ball: { x: 0, y: 0, z: 0 },
});

/** The recording at `time` (seconds), between its frames. */
export function sampleMove(clip: MoveClip, time: number, out: MoveSample): MoveSample {
  const recording = RECORDINGS[recordingOf(clip)];
  const frames = recording.frames,
    last = frames.length / STRIDE - 1;
  const at = Math.min(last, Math.max(0, (time - recording.from) * moveData.fps));
  const i = Math.min(Math.floor(at), last - 1),
    f = at - i;
  const value = (k: number) =>
    frames[i * STRIDE + k] + (frames[(i + 1) * STRIDE + k] - frames[i * STRIDE + k]) * f;
  out.yaw = value(0);
  out.left = value(1);
  out.ahead = value(2);
  out.hipsY = value(3) + recording.floor;
  out.ball.x = value(4);
  out.ball.y = value(5) + recording.floor;
  out.ball.z = value(6);
  return out;
}

const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle));
const smooth = (x: number) => x * x * (3 - 2 * x);
/** A step `left`/`ahead` in a frame facing `heading`, on the court. */
function onCourt(heading: number, left: number, ahead: number, out: { x: number; z: number }) {
  out.x = left * Math.cos(heading) + ahead * Math.sin(heading);
  out.z = -left * Math.sin(heading) + ahead * Math.cos(heading);
  return out;
}

const first = createMoveSample(),
  release = createMoveSample(),
  now = createMoveSample(),
  step = { x: 0, z: 0 };

/**
 * Start `clip` on `p`. The recording plays as filmed from the way he faces. A shot that would
 * then leave his hand more than the move's `offAim` from the rim turns him by the rest as he
 * goes, so a hook goes up side-on to the rim and a floater faces it; a layup's two steps bend
 * toward the rim the same way. The step-back starts square to the rim, so its two steps take
 * him away from it.
 */
export function startMove(p: Fighter, clip: MoveClip, rim: { x: number; z: number }): ShotMove {
  const timing = moveTiming(clip);
  const family = moveFamily(clip);
  sampleMove(clip, timing.from, first);
  const filmed = p.angle - first.yaw;
  let frame = filmed;
  let turnTime: number = tuning.stepBack.turnTime;
  if (family === 'stepBack') frame = Math.atan2(rim.x - p.x, rim.z - p.z) - first.yaw;
  else {
    const recording = RECORDINGS[recordingOf(clip)];
    const shot = tuning[family];
    turnTime = shot.turnTime;
    sampleMove(clip, recording.release, release);
    const tolerance = (shot.offAim * Math.PI) / 180;
    // Aim from where the ball will leave his hand, not from where he stands.
    for (let pass = 0; pass < 2; pass++) {
      onCourt(frame, release.left - first.left, release.ahead - first.ahead, step);
      const toRim = Math.atan2(rim.x - p.x - step.x, rim.z - p.z - step.z);
      const off = wrap(toRim - recording.aim - filmed);
      frame = filmed + Math.sign(off) * Math.max(0, Math.abs(off) - tolerance);
    }
  }
  return {
    clip,
    time: timing.from,
    phase: timing.from < timing.start ? 'steps' : 'raise',
    origin: timing.from,
    x: p.x,
    z: p.z,
    start: timing.start,
    frame,
    turn: wrap(p.angle - frame - first.yaw),
    turnTime,
    elapsed: 0,
  };
}

/**
 * One tick of a move: he faces where the recording's hips face and `out` is the body velocity
 * that keeps him on the recording's hips path. The caller sets the recording time.
 */
export function stepMove(p: Fighter, move: ShotMove, dt: number, out: { x: number; z: number }) {
  move.elapsed += dt;
  sampleMove(move.clip, move.origin, first);
  sampleMove(move.clip, move.time, now);
  const settle = smooth(Math.min(1, move.elapsed / Math.max(move.turnTime, 1e-6)));
  p.angle = move.frame + now.yaw + move.turn * (1 - settle);
  onCourt(move.frame, now.left - first.left, now.ahead - first.ahead, step);
  const vx = (move.x + step.x - p.x) / dt,
    vz = (move.z + step.z - p.z) / dt;
  const limit = Math.min(1, tuning.maxSpeed / Math.max(Math.hypot(vx, vz), 1e-6));
  out.x = vx * limit;
  out.z = vz * limit;
}

/** Recording time while he raises the ball: one second of it per second of meter, up to `set`. */
export const raiseTime = (move: ShotMove, charge: number) =>
  Math.min(moveTiming(move.clip).set, move.start + charge);

/** The ball in his hands at the move's current frame, in the frame of his hips. */
export const moveBall = (move: ShotMove, out: MoveSample) =>
  sampleMove(move.clip, move.time, out).ball;
