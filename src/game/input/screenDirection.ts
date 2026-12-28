import { Vector3, type Camera, type PerspectiveCamera } from 'three';
import type { SkillVector } from './skillGesture';

export interface ScreenPoint {
  x: number;
  y: number;
  z: number;
}

const from3 = new Vector3(),
  to3 = new Vector3();

/**
 * Which way `to` lies from `from` on screen, in stick axes (x right, z up), through the camera
 * that draws them: a hoop up in the air is up the screen from the man under it.
 */
export function projectedDirection(
  camera: Camera,
  from: ScreenPoint,
  to: ScreenPoint,
): SkillVector {
  from3.set(from.x, from.y, from.z).project(camera);
  to3.set(to.x, to.y, to.z).project(camera);
  const aspect = (camera as PerspectiveCamera).aspect ?? 1;
  return { x: (to3.x - from3.x) * aspect, z: to3.y - from3.y };
}

/**
 * The same through a camera looking down `yaw` (the heading from the court to it) from
 * `sinPitch` above, without perspective: the court's depth comes out shortened by the pitch,
 * heights all but whole.
 */
export function viewedDirection(
  from: ScreenPoint,
  to: ScreenPoint,
  yaw: number,
  sinPitch: number,
): SkillVector {
  const dx = to.x - from.x,
    dy = to.y - from.y,
    dz = to.z - from.z;
  const cos = Math.cos(yaw),
    sin = Math.sin(yaw);
  const cosPitch = Math.sqrt(Math.max(0, 1 - sinPitch * sinPitch));
  return { x: dx * cos - dz * sin, z: -(dx * sin + dz * cos) * sinPitch + dy * cosPitch };
}
