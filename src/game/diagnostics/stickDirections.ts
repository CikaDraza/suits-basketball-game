import { config } from '../data/gameConfig';
import { resolveSkillFrame, SKILL_GESTURE_DEFAULTS, type SkillVector } from '../input/skillGesture';
import { createMovementTransform } from '../simulation/coordinates';

export type StickSector = 'forward' | 'back' | 'left' | 'right';

/** One stick as gameplay reads it. Directions are drawn in that stick's own screen plane. */
export interface StickReading {
  /** After the deadzone: x points right on the screen, z points up. */
  x: number;
  z: number;
  magnitude: number;
  /** The stick is past the magnitude where gameplay reacts to it. */
  active: boolean;
  threshold: number;
  /** Unit stick directions that point along body-forward and at the opponent. */
  bodyForward: SkillVector;
  opponent: SkillVector | null;
  /** Signed degrees; positive is the character's left. Null while the stick is centered. */
  fromBody: number | null;
  fromOpponent: number | null;
  /** The 90° sector around the body, which is also the RS command reference. */
  sector: StickSector | null;
}

const movement = createMovementTransform(config.camera.inputAngle);
const moveAxis = (yaw: number) => movement.worldToStick(Math.sin(yaw), Math.cos(yaw));

function read(
  vector: SkillVector,
  threshold: number,
  bodyForward: SkillVector,
  opponent: SkillVector | null,
): StickReading {
  const magnitude = Math.hypot(vector.x, vector.z);
  const centered = magnitude < 1e-6;
  const left = bodyForward.x * vector.z - bodyForward.z * vector.x;
  const forward = bodyForward.x * vector.x + bodyForward.z * vector.z;
  const degrees = (axis: SkillVector) =>
    (Math.atan2(axis.x * vector.z - axis.z * vector.x, axis.x * vector.x + axis.z * vector.z) *
      180) /
    Math.PI;
  return {
    x: vector.x,
    z: vector.z,
    magnitude,
    active: magnitude >= threshold,
    threshold,
    bodyForward,
    opponent,
    fromBody: centered ? null : degrees(bodyForward),
    fromOpponent: centered || !opponent ? null : degrees(opponent),
    // Exact diagonals resolve sideways, matching resolveSkillFrame.
    sector: centered
      ? null
      : Math.abs(forward) > Math.abs(left) + 1e-9
        ? forward > 0
          ? 'forward'
          : 'back'
        : left < 0
          ? 'right'
          : 'left',
  };
}

/** LS moves the body through the calibrated court plane. */
export function readMoveStick(vector: SkillVector, facing: number, opponentYaw: number | null) {
  return read(
    vector,
    config.player.minMove,
    moveAxis(facing),
    opponentYaw === null ? null : moveAxis(opponentYaw),
  );
}

/** RS is aimed at what the rendered camera shows, including its pitch. */
export function readSkillStick(
  vector: SkillVector,
  facing: number,
  opponentYaw: number | null,
  camera: { yaw: number; verticalScale: number },
) {
  const axis = (yaw: number) =>
    resolveSkillFrame({ x: 1, z: 0 }, yaw, camera.yaw, camera.verticalScale)?.screenForward ?? {
      x: 0,
      z: 1,
    };
  return read(
    vector,
    SKILL_GESTURE_DEFAULTS.activate,
    axis(facing),
    opponentYaw === null ? null : axis(opponentYaw),
  );
}

export function opponentSide(reading: StickReading) {
  if (reading.fromOpponent === null) return null;
  const angle = Math.abs(reading.fromOpponent);
  if (angle < 45) return 'toward opponent';
  if (angle > 135) return 'away from opponent';
  return reading.fromOpponent > 0 ? 'left of opponent' : 'right of opponent';
}

/** Direction around the body, then around the opponent: ['0.92 forward', 'toward opponent']. */
export function stickWords(reading: StickReading | null) {
  if (!reading?.active || !reading.sector) return ['neutral'];
  const side = opponentSide(reading);
  return [`${reading.magnitude.toFixed(2)} ${reading.sector}`, ...(side ? [side] : [])];
}
export const describeStick = (reading: StickReading | null) => stickWords(reading).join(', ');
