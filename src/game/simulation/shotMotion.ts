import { CHARACTERS } from '../assets/manifest';
import { calibratedBall } from './contactPaths';
import { config, type Legend } from '../data/gameConfig';
import shaqShot from '../data/shaq-shot-path.json' with { type: 'json' };
import type { PassPoint } from './tacticalPass';

const shots = config.shots;
const filmed = config.animation.importedShot;
/** The meter's green: the ball reaches the forehead as the meter enters it. */
export const GREEN_START = shots.perfectTime - shots.perfectWindow;
export const GREEN_END = shots.perfectTime + shots.perfectWindow;

const smooth = (x: number) => x * x * (3 - 2 * x);
/** How long a shot fake takes, up to his forehead and back down to his hands (s). */
export const FAKE_DURATION = shots.fake.up + shots.fake.down;
/**
 * The meter his ball and arms follow: the shot's own while he raises it; after a shot fake, a
 * quick way from where he let go up to his forehead, just short of the green, and straight back
 * down to 0, all of it on the same filmed frames as the shot.
 */
export function shotMeter(p: { charge: number; fake: { time: number; from: number } | null }) {
  if (p.charge > 0 || !p.fake) return p.charge;
  const { up, down, peak } = shots.fake;
  const top = GREEN_START * peak;
  const { time, from } = p.fake;
  if (time < up) return from + (top - from) * smooth(time / up);
  return time < up + down ? top * (1 - smooth((time - up) / down)) : 0;
}

/**
 * Seconds of the filmed shot on show at `charge`: from the gather up to the ball at his
 * forehead as the meter reaches the green, then on up to the set point above it across the green.
 * Late in the meter he keeps holding the set point; the ball never goes behind his head.
 */
export function shotClipTime(charge: number) {
  const forehead = shaqShot.foreheadTime;
  if (charge <= GREEN_START)
    return filmed.gatherTime + ((forehead - filmed.gatherTime) * Math.max(0, charge)) / GREEN_START;
  const across = Math.min(1, (charge - GREEN_START) / (GREEN_END - GREEN_START));
  return forehead + (filmed.setTime - forehead) * across;
}

/**
 * How far below the gather the filmed shot carries his hips at `time` (m, never above it): the
 * dip of his knees into the shot and out of it. He stays on his shoes, so where the recording
 * rises onto its toes he is simply back up.
 */
export function shotDip(legend: Legend, time: number) {
  const film = shaqShot;
  const height = (at: number) => {
    const last = film.hips.length - 1;
    const frame = Math.min(last, Math.max(0, at * film.fps));
    const i = Math.min(Math.floor(frame), last - 1),
      f = frame - i;
    return film.hips[i] + (film.hips[i + 1] - film.hips[i]) * f;
  };
  return (
    (Math.min(0, height(time) - height(filmed.gatherTime)) * CHARACTERS[legend].hips) /
    film.hipsHeight
  );
}

/**
 * Where the raised ball sits between the filmed palms at `charge`, in the shooter's frame
 * (x to his left, y above the court, z ahead).
 */
export function filmedShotBall(legend: Legend, charge: number, out: PassPoint): PassPoint | null {
  const film = shaqShot;
  const time = shotClipTime(charge);
  const frame = time * film.fps;
  const hips = CHARACTERS[legend].hips;
  if (!calibratedBall(legend, 'shot', frame, out)) {
    const last = film.points.length / 3 - 1;
    const i = Math.min(Math.floor(frame), last - 1);
    const at = (axis: number) =>
      film.points[i * 3 + axis] +
      (film.points[i * 3 + 3 + axis] - film.points[i * 3 + axis]) * (frame - i);
    const ratio = hips / film.hipsHeight;
    out.x = at(0) * ratio;
    out.y = at(1) * ratio;
    out.z = at(2) * ratio;
  }
  out.y += shotDip(legend, time) - hips * config.animation.posture.uprightDrop;
  return out;
}

/** The green of one shot's meter, in seconds of it: usually from GREEN_START to GREEN_END. */
export interface Green {
  start: number;
  end: number;
}
const NORMAL_GREEN: Green = { start: GREEN_START, end: GREEN_END };

/** How close a release is to the middle of the green: 1 there, 0 at its edges and outside. */
export function releasePrecision(charge: number, green: Green = NORMAL_GREEN) {
  const half = (green.end - green.start) / 2;
  return Math.max(0, 1 - Math.abs(charge - (green.start + half)) / half);
}

/** The make bonus of a release: all of it in the middle of the green, less toward its edges. */
export function releaseBonus(charge: number, green: Green = NORMAL_GREEN) {
  if (charge < green.start || charge > green.end) return 0;
  return (
    shots.perfectBonus *
    (shots.greenEdgeBonus + (1 - shots.greenEdgeBonus) * releasePrecision(charge, green))
  );
}
