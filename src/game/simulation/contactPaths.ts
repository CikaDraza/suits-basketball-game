import type { Legend } from '../data/gameConfig';
import type { PassPoint } from './tacticalPass';
import type { MoveClip } from './types';
import chuck from '../data/chuck-contacts.json' with { type: 'json' };

/** Only the per-rig contact points differ. Timing, movement and release stay shared. */
const calibration: Partial<Record<Legend, typeof chuck>> = { chuck };

export function calibratedBall(
  legend: Legend,
  id: Exclude<MoveClip, 'stepBack'> | 'shot',
  frame: number,
  out: PassPoint,
) {
  const mm = calibration[legend]?.[id];
  if (!mm) return false;
  const last = mm.length / 3 - 1;
  const at = Math.max(0, Math.min(last, frame));
  const i = Math.min(last - 1, Math.floor(at));
  const axis = (a: number) =>
    (mm[i * 3 + a] + (at - i) * (mm[i * 3 + 3 + a] - mm[i * 3 + a])) / 1000;
  out.x = axis(0);
  out.y = axis(1);
  out.z = axis(2);
  return true;
}
