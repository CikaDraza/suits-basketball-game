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

export interface TorsoContact {
  /** Horizontal gap between the torsos, negative pressed in. */
  gap: number;
  /** Unit direction from a's torso to b's across their closest points. */
  nx: number;
  nz: number;
}

/**
 * Seen from above a torso is its shoulder line, as long as the shoulders less the depth,
 * thickened by half the depth. The gap between two of them and the direction across it: chest
 * to chest that is straight through the chests, whatever the offset between them, so a drive
 * leaning on a chest does not slide off it; at a shoulder it rounds off, and he slides past.
 */
export function torsoContact(
  a: TorsoPose,
  b: TorsoPose,
  out: TorsoContact = { gap: 0, nx: 0, nz: 0 },
): TorsoContact {
  const ta = config.physics.torso[a.legend],
    tb = config.physics.torso[b.legend];
  const ha = ta.halfWidth - ta.halfDepth,
    hb = tb.halfWidth - tb.halfDepth;
  const ux = Math.cos(a.angle),
    uz = -Math.sin(a.angle),
    vx = Math.cos(b.angle),
    vz = -Math.sin(b.angle);
  const dx = b.x - a.x,
    dz = b.z - a.z;
  const centers = Math.hypot(dx, dz) || 1;
  const depth = ta.halfDepth + tb.halfDepth;
  // Crossing shoulder lines are as deep in each other as they can be.
  const cross = ux * vz - uz * vx;
  if (Math.abs(cross) > 1e-9) {
    const s = (dx * vz - dz * vx) / cross,
      t = (dx * uz - dz * ux) / cross;
    if (Math.abs(s) <= ha && Math.abs(t) <= hb) {
      out.gap = -depth;
      out.nx = dx / centers;
      out.nz = dz / centers;
      return out;
    }
  }
  let best = Infinity;
  // An end of one shoulder line against the whole of the other, both ways round.
  const candidate = (
    px: number,
    pz: number,
    qx: number,
    qz: number,
    ex: number,
    ez: number,
    h: number,
    flip: number,
  ) => {
    const s = Math.max(-h, Math.min(h, (px - qx) * ex + (pz - qz) * ez));
    const cx = qx + ex * s - px,
      cz = qz + ez * s - pz;
    const d = Math.hypot(cx, cz);
    if (d >= best) return;
    best = d;
    if (d > 1e-9) {
      out.nx = (flip * cx) / d;
      out.nz = (flip * cz) / d;
    } else {
      out.nx = dx / centers;
      out.nz = dz / centers;
    }
  };
  candidate(a.x + ux * ha, a.z + uz * ha, b.x, b.z, vx, vz, hb, 1);
  candidate(a.x - ux * ha, a.z - uz * ha, b.x, b.z, vx, vz, hb, 1);
  candidate(b.x + vx * hb, b.z + vz * hb, a.x, a.z, ux, uz, ha, -1);
  candidate(b.x - vx * hb, b.z - vz * hb, a.x, a.z, ux, uz, ha, -1);
  out.gap = best - depth;
  return out;
}

const scratch: TorsoContact = { gap: 0, nx: 0, nz: 0 };
/** The horizontal gap between two torsos, negative pressed into each other. */
export function torsoGap(a: TorsoPose, b: TorsoPose) {
  return torsoContact(a, b, scratch).gap;
}
