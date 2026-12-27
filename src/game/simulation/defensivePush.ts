import { config } from '../data/gameConfig';
import { clamp } from '../utils/math';

type Point = { x: number; z: number };
type Point3 = Point & { y: number };
export interface TorsoBody extends Point {
  y?: number;
  angle?: number;
  legend: 'shaq' | 'chuck';
  mode?: string;
}
interface ForearmSegment {
  elbow: Point3;
  wrist: Point3;
}
/** One forearm resting on the opponent, one pushing while the stick is held, or both shoving. */
export type ForearmMode = 'brace' | 'forearm' | 'push';
export interface ForearmContactSample {
  time: number;
  actor: Point3 & { angle: number };
  mode: ForearmMode;
  arms: ForearmSegment[];
}

/**
 * Torso envelope: half height of the lower torso a brace leans on, then how far above its
 * center the chest reaches and how much slimmer it is up there, as fractions of the capsule
 * radius; across, a little inside the shoulders of the torso the players collide with. Front
 * to back it is that torso's depth, the jacket measured on both models: hands and forearms
 * land on the suit, not on air in front of it.
 */
const TORSO = { side: 0.95, height: 0.36, chest: 0.8, taper: 0.2 };
export const torsoHalfHeight = () => config.physics.radius * TORSO.height;
/** Half width and half depth of the envelope, in metres. */
function envelope(body: TorsoBody) {
  const torso = config.physics.torso[body.legend];
  return { side: torso.halfWidth * TORSO.side, depth: torso.halfDepth };
}

/** Envelope radius from the torso center along a horizontal unit direction. */
export function torsoRadius(body: TorsoBody, { x, z }: Point) {
  const c = Math.cos(body.angle ?? 0),
    s = Math.sin(body.angle ?? 0);
  const { side, depth } = envelope(body);
  return 1 / (Math.hypot((x * c - z * s) / side, (x * s + z * c) / depth) || 1);
}

/**
 * 0 where contact range begins, 1 once the bodies touch: arm, lean and hips share it. Takes the
 * gap between the torsos (bodyShape.ts), not the distance between the players.
 */
export function contactCloseness(gap: number) {
  const { contactPadding } = config.physics;
  return clamp(
    (contactPadding - gap) / (contactPadding - config.defense.hands.bodyContactSkin),
    0,
    1,
  );
}

/** Torso center above the actual capsule support plane. */
export function torsoCenterY(body: TorsoBody) {
  const capsuleHeight = config.physics.halfHeight + config.physics.radius;
  const pose = config.ballControl[body.legend];
  return (
    (body.y ?? capsuleHeight) -
    capsuleHeight +
    pose.holdHeight * config.defense.hands.braceTorsoHeight -
    (body.mode === 'post' ? pose.postDrop : 0)
  );
}

/** Envelope scale at a height above the torso center: 1 up to the ribs, slimmer at the collar. */
export function chestScale(above: number) {
  const { height, chest, taper } = TORSO;
  return 1 - taper * clamp((above / config.physics.radius - height) / (chest - height), 0, 1);
}

/** How high above the torso center a push meets the chest, as a fraction of the radius. */
const PUSH_HEIGHT = 0.45;
/** Half thickness of a sleeved forearm (m). */
const SLEEVE = 0.07;
/**
 * The point on this body's chest that a push coming from `from` should press into. A forearm
 * passes `ball`: held in front of the chest, it is not pushed through but gone in under.
 */
export function chestTarget<T extends Point3>(
  body: TorsoBody,
  from: Point,
  press: number,
  out: T,
  ball: Point3 | null = null,
) {
  const x = from.x - body.x,
    z = from.z - body.z;
  const distance = Math.hypot(x, z) || 1;
  let above = config.physics.radius * PUSH_HEIGHT;
  if (ball) {
    const bx = ball.x - body.x,
      bz = ball.z - body.z;
    const between = (bx * x + bz * z) / distance > 0;
    const aside = Math.abs(bx * z - bz * x) / distance;
    if (between && aside < config.ball.radius * 2)
      above = clamp(
        ball.y - config.ball.radius - SLEEVE - torsoCenterY(body),
        -torsoHalfHeight(),
        above,
      );
  }
  const surface =
    torsoRadius(body, { x: x / distance, z: z / distance }) * chestScale(above) - press;
  out.x = body.x + (x / distance) * surface;
  out.y = torsoCenterY(body) + above;
  out.z = body.z + (z / distance) * surface;
  return out;
}

/** Distance from a measured forearm segment to the opponent's oriented torso. */
export function forearmTorsoGap(
  { elbow, wrist }: ForearmSegment,
  body: TorsoBody,
  dx = 0,
  dy = 0,
  dz = 0,
  closest?: Point3,
  withChest = false,
) {
  const radius = config.physics.radius;
  const torsoY = torsoCenterY(body);
  const angle = body.angle ?? 0;
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const { side, depth } = envelope(body);
  let gap = Infinity;
  // Eight subdivisions keep sample spacing below sleeve thickness on both rigs.
  for (let i = 0; i <= 8; i++) {
    const f = i / 8;
    const x = elbow.x + (wrist.x - elbow.x) * f + dx;
    const y = elbow.y + (wrist.y - elbow.y) * f + dy;
    const z = elbow.z + (wrist.z - elbow.z) * f + dz;
    const rx = x - body.x,
      rz = z - body.z;
    const localX = (rx * c - rz * s) / side;
    const localZ = (rx * s + rz * c) / depth;
    const above = y - torsoY;
    const scale = withChest ? chestScale(above) : 1;
    const horizontal = Math.hypot(localX, localZ) / scale;
    const sideGap = horizontal > 1 ? Math.hypot(rx, rz) * (1 - 1 / horizontal) : 0;
    const top = withChest ? TORSO.chest : TORSO.height;
    const verticalGap = Math.max(0, above - radius * top, -above - radius * TORSO.height);
    const distance = Math.hypot(sideGap, verticalGap);
    if (distance >= gap) continue;
    gap = distance;
    if (closest) {
      closest.x = x;
      closest.y = y;
      closest.z = z;
    }
  }
  return gap;
}

export const forearmContacts: (ForearmContactSample | null)[] = [null, null];

export function measuredForearmGap(
  sample: ForearmContactSample | null,
  time: number,
  actor: ForearmContactSample['actor'],
  opponent: TorsoBody,
  mode: ForearmContactSample['mode'],
): number | null {
  if (
    !sample ||
    sample.mode !== mode ||
    sample.arms.length === 0 ||
    time < sample.time ||
    time - sample.time > config.defense.hands.contactSampleAge ||
    Math.cos(actor.angle - sample.actor.angle) < 0.94
  )
    return null;
  const dx = actor.x - sample.actor.x,
    dy = actor.y - sample.actor.y,
    dz = actor.z - sample.actor.z;
  // Translate a fresh measured segment with the body. A reset/teleport needs a new sample.
  if (Math.hypot(dx, dy, dz) > config.defense.hands.contactSampleTravel) return null;
  return Math.min(
    ...sample.arms.map((arm) =>
      forearmTorsoGap(arm, opponent, dx, dy, dz, undefined, mode !== 'brace'),
    ),
  );
}

export interface PushEvidence {
  requestedAt: number;
  gestureAccepted: boolean;
  animationPerformed: boolean;
  withinRange: boolean;
  contactEstablished: boolean;
  measuredGap?: number | null;
  result?:
    | 'hit'
    | 'out-of-range-or-facing'
    | 'no-fresh-forearm'
    | 'forearm-out-of-reach'
    | 'unavailable'
    | 'no-opponent';
  impulseApplied: boolean;
  target: number | null;
  origin: Point | null;
  displacement: number;
  velocityBefore: Point | null;
  measuredVelocity: Point | null;
  requestedDeltaVelocity: Point | null;
}
export const pushEvidence: (PushEvidence | null)[] = [null, null];

/** A shove reaches only the opponent in front; its velocity respects the mass ratio. */
export function defensivePushImpulse(
  from: { x: number; z: number; angle: number; mass: number },
  target: { x: number; z: number; mass: number },
  pushSpeed = config.defense.hands.pushSpeed,
) {
  const dx = target.x - from.x,
    dz = target.z - from.z;
  const distance = Math.hypot(dx, dz);
  const settings = config.defense.hands;
  const fx = Math.sin(from.angle),
    fz = Math.cos(from.angle);
  if (
    distance < 1e-5 ||
    distance > settings.pushRange ||
    (dx * fx + dz * fz) / distance < settings.pushMinFacing
  )
    return null;
  const speed = (pushSpeed * from.mass) / target.mass;
  return { x: (dx / distance) * speed, z: (dz / distance) * speed };
}
