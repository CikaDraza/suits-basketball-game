import moveData from '../data/shaq-moves.json' with { type: 'json' };
import { config } from '../data/gameConfig';

/**
 * The jab step is the layup recording's first step: the right foot out ahead and down while the
 * left one stays where it stands (config.animation.moves.jab), measured on the game's Shaq by
 * scripts/prepare-shaq-moves.mjs. A jab plays it out and back. The left foot's jab is its mirror
 * image. Only Shaq's is filmed.
 */
const JAB = moveData.jab;
const LAST = JAB.frames.length / JAB.stride - 1;

/** How far out the jabbing foot is: 0 at the start, 1 down ahead at half time, 0 again at the end. */
export function jabReach(jab: number): number {
  const progress = 1 - jab / config.handling.jabDuration;
  return progress <= 0 || progress >= 1 ? 0 : Math.sin(Math.PI * progress);
}

/** The second of the recording on show at `reach`. */
export const jabClipTime = (reach: number) => JAB.from + (JAB.to - JAB.from) * reach;

/** Where the jab has carried his hips and the stepping foot, to his left and ahead (m). */
export interface JabOffsets {
  hipsLeft: number;
  hipsAhead: number;
  footLeft: number;
  footAhead: number;
}

/** `foot`: +1 the left foot steps, −1 the right one. The right one is the recording's. */
export function jabOffsets(reach: number, foot: number, out: JabOffsets): JabOffsets {
  const at = Math.min(1, Math.max(0, reach)) * LAST;
  const i = Math.min(LAST - 1, Math.floor(at)),
    k = at - i;
  const frames = JAB.frames,
    stride = JAB.stride;
  const value = (j: number) =>
    frames[i * stride + j] + (frames[(i + 1) * stride + j] - frames[i * stride + j]) * k;
  const mirror = foot > 0 ? -1 : 1;
  out.hipsLeft = value(0) * mirror;
  out.hipsAhead = value(1);
  out.footLeft = value(2) * mirror;
  out.footAhead = value(3);
  return out;
}

/**
 * The foot a flick jabs with, +1 left, −1 right: flicked to his left or right, the foot on that
 * side; ahead or back, the right foot. Every jab steps ahead.
 */
export function jabFoot(angle: number, x: number, z: number): 1 | -1 {
  const left = x * Math.cos(angle) - z * Math.sin(angle),
    ahead = x * Math.sin(angle) + z * Math.cos(angle);
  return Math.abs(left) > Math.abs(ahead) && left > 0 ? 1 : -1;
}
