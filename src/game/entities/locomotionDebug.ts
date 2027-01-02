import type { createImportedContact } from './importedContact';
import type { Locomotion } from './gait';
import type { Posture, UpperBody } from './posture';
import type { createImportedDefense } from './importedDefense';
import type { createDefensiveArmContact } from './defensiveArmContact';
import type { createImportedJump } from './importedJump';
import type { createImportedPush } from './importedPush';
import type { createImportedShot } from './importedShot';
import type { createImportedMove } from './importedMove';
import type { createImportedJab } from './importedJab';

type Point = { x: number; y: number; z: number };
export interface MovementRequest {
  stick: { x: number; z: number };
  worldVelocity: { x: number; z: number };
  opponentRelative: { x: number; z: number } | null;
  requestedYaw: number;
  actualYaw: number;
}
/** Observations of the existing simulation, never consumed as control state. */
export const movementRequests: (MovementRequest | null)[] = [null, null];

/** Per-slot animation diagnostics written by Character each frame (tests + debug view). */
export interface LocomotionSnapshot {
  locomotion: Locomotion;
  posture: Posture;
  upper: UpperBody;
  moving: boolean;
  speed: number;
  forwardSpeed: number;
  sideSpeed: number;
  phase: number;
  steps: number;
  /** times the feet were re-planted under the body (teleport, reset, long frame hitch) */
  resets: number;
  brace: number;
  pelvisDrop: number;
  /** how far the pelvis had to drop below its posture height so the feet reach (m) */
  reachDrop: number;
  stride: number;
  grounded: boolean;
  contact?: Omit<ReturnType<typeof createDefensiveArmContact>['debug'], 'target' | 'forearm'> & {
    target: Point;
    forearm: Point;
  };
  movement?: MovementRequest & { measuredVelocity: { x: number; z: number } };
  importedWalk?: {
    clip: string;
    source: string;
    weight: number;
    phase: number;
    time: number;
    cycleDistance: number;
    applied: number;
    appliedArms: number;
  };
  importedContact?: ReturnType<typeof createImportedContact>['debug'];
  importedDefense?: ReturnType<typeof createImportedDefense>['debug'];
  importedJump?: ReturnType<typeof createImportedJump>['debug'];
  importedPush?: ReturnType<typeof createImportedPush>['debug'];
  importedShot?: ReturnType<typeof createImportedShot>['debug'];
  importedMove?: ReturnType<typeof createImportedMove>['debug'];
  importedJab?: ReturnType<typeof createImportedJab>['debug'];
  feet: {
    planted: boolean;
    target: Point;
    neutral: Point;
    lift: number;
    yaw: number;
    actual: Point;
    targetError: number;
    supportHeight: number;
    slidingSpeed: number;
  }[];
}

export const locomotionDebug: (LocomotionSnapshot | null)[] = [null, null];
