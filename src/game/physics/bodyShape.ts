import { interactionGroups } from '@react-three/rapier';
import { config, type Legend } from '../data/gameConfig';

/**
 * The players meet torso to torso. The upright capsule is as wide as the shoulders with the
 * arms down all the way round, so chest to chest or back to chest it held the suits about
 * 40 cm apart. Against each other they are now a box rounded all round: as wide as the
 * capsule, as deep as the jacket at chest and belly (measured on both models), from the hips
 * to the shoulders, turning with the player. The capsule still stands him on the floor and
 * takes the ball.
 */
export const TORSO_COLLISION_GROUPS = interactionGroups(3, [3]);
/**
 * A ball guard out of play meets nothing. Rapier still resolved a disabled collider against a
 * torso it had already met, so the guard is switched by its groups, not enabled and disabled.
 */
export const NO_COLLISION_GROUPS = 0;

/** Rounded box half extents in the player's frame: x across the shoulders, z front to back. */
const FLAT = 0.02;

export function torsoShape(legend: Legend) {
  const t = config.physics.torso[legend];
  const round = t.halfDepth - FLAT;
  return {
    halfX: t.halfWidth - round,
    halfY: (t.top - t.bottom) / 2 - round,
    halfZ: FLAT,
    round,
    /** Above the capsule's center, which stands halfHeight + radius off the floor. */
    centerY: (t.top + t.bottom) / 2 - (config.physics.halfHeight + config.physics.radius),
  };
}

/** The torso's turn on the body, whose own rotation is locked: yaw about the vertical. */
export function yawRotation(angle: number, out = { x: 0, y: 0, z: 0, w: 1 }) {
  out.x = out.z = 0;
  out.y = Math.sin(angle / 2);
  out.w = Math.cos(angle / 2);
  return out;
}

export interface TorsoPose {
  x: number;
  z: number;
  angle: number;
  legend: Legend;
}

/** Shortest distance from a point to a segment around (cx, cz) along (ux, uz), half length h. */
function toSegment(
  px: number,
  pz: number,
  cx: number,
  cz: number,
  ux: number,
  uz: number,
  h: number,
) {
  const s = Math.max(-h, Math.min(h, (px - cx) * ux + (pz - cz) * uz));
  return Math.hypot(px - cx - ux * s, pz - cz - uz * s);
}

/**
 * Seen from above a torso is its shoulder line, as long as the shoulders less the depth,
 * thickened by half the depth: the horizontal gap between two of them, negative pressed in.
 */
export function torsoGap(a: TorsoPose, b: TorsoPose) {
  const ta = config.physics.torso[a.legend],
    tb = config.physics.torso[b.legend];
  const ha = ta.halfWidth - ta.halfDepth,
    hb = tb.halfWidth - tb.halfDepth;
  const ux = Math.cos(a.angle),
    uz = -Math.sin(a.angle),
    vx = Math.cos(b.angle),
    vz = -Math.sin(b.angle);
  // Crossing shoulder lines are as deep in each other as they can be.
  const cross = ux * vz - uz * vx;
  if (Math.abs(cross) > 1e-9) {
    const dx = b.x - a.x,
      dz = b.z - a.z;
    const s = (dx * vz - dz * vx) / cross,
      t = (dx * uz - dz * ux) / cross;
    if (Math.abs(s) <= ha && Math.abs(t) <= hb) return -ta.halfDepth - tb.halfDepth;
  }
  const between = Math.min(
    toSegment(a.x + ux * ha, a.z + uz * ha, b.x, b.z, vx, vz, hb),
    toSegment(a.x - ux * ha, a.z - uz * ha, b.x, b.z, vx, vz, hb),
    toSegment(b.x + vx * hb, b.z + vz * hb, a.x, a.z, ux, uz, ha),
    toSegment(b.x - vx * hb, b.z - vz * hb, a.x, a.z, ux, uz, ha),
  );
  return between - ta.halfDepth - tb.halfDepth;
}
