import { Vector3 } from 'three';
import { COURT } from '../court/constants';
import { config } from '../data/gameConfig';
import type { createArmContact } from './armContact';

type ContactArm = ReturnType<typeof createArmContact>;

/** Where one palm goes, and which way it and its fingers face. */
export interface PalmGoal {
  target: Vector3;
  normal: Vector3;
  fingers: Vector3;
}

const UP = new Vector3(0, 1, 0);
/** The palm on the rim tips back toward him by this much: the fingers go over it and down. */
const HOOK = (15 * Math.PI) / 180;
/** The arms stop just short of straight, where the arm solver still bends the elbow. */
const STRAIGHT = 0.92;

/**
 * The hands of a dunk, left arm first. The arms are posed first (Shaq's: the stance's filmed
 * frame with both hands up, overhead); then he takes the ball up in both hands, one palm on each
 * side of it, a ball's width apart, and puts it down through the rim. Once it is through his
 * palms go on top of the rim's front edge the same width apart, the fingers over it into the
 * ring, and he hangs from them: `reach` says how high his body has to hang for that.
 */
export function createDunkGrip(arms: readonly ContactArm[]) {
  const goals: PalmGoal[] = arms.map(() => ({
    target: new Vector3(),
    normal: new Vector3(),
    fingers: new Vector3(),
  }));
  const facing = new Vector3(),
    left = new Vector3(),
    onBall = new Vector3(),
    onRim = new Vector3(),
    inward = new Vector3(),
    normal = new Vector3(),
    fingers = new Vector3();
  const shoulder = new Vector3(),
    elbow = new Vector3(),
    wrist = new Vector3(),
    palm = new Vector3(),
    line = new Vector3(),
    pole = new Vector3();
  return {
    goals,
    /**
     * Aim the palms: `through` 0 on the ball's sides, 1 hooked on the rim (between, on the way
     * down with it). `rim` is the rim's centre and `grip` the point it is held at, both where
     * the bending rim has them now; `toward` the way from the rim to him, level.
     */
    aim(through: number, ball: Vector3, rim: Vector3, grip: Vector3, toward: Vector3) {
      facing.set(-toward.x, 0, -toward.z).normalize();
      // His left as he faces the rim.
      left.set(facing.z, 0, -facing.x);
      const r = config.ball.radius;
      for (const [i, goal] of goals.entries()) {
        const side = i === 0 ? 1 : -1;
        // On the ball: the palm on its side, facing it, the fingers up over it.
        onBall.copy(ball).addScaledVector(left, side * r);
        // On the rim: the point of the ring a ball's width to that side of the grip, on top of
        // the tube.
        onRim
          .copy(grip)
          .addScaledVector(left, side * r)
          .sub(rim)
          .setY(0);
        if (onRim.lengthSq() < 1e-8) onRim.copy(toward);
        onRim.setLength(COURT.RIM_RADIUS);
        inward.copy(onRim).negate().normalize();
        onRim.add(rim).setY(grip.y + COURT.RIM_TUBE);
        // Put through, the ball drops on: the hands go down with it as far as the rim.
        if (through > 0) onBall.y = Math.max(onBall.y, onRim.y);
        goal.target.lerpVectors(onBall, onRim, through);
        normal.copy(inward).multiplyScalar(-Math.sin(HOOK)).addScaledVector(UP, -Math.cos(HOOK));
        goal.normal.copy(left).multiplyScalar(-side).lerp(normal, through).normalize();
        fingers.copy(inward).multiplyScalar(Math.cos(HOOK)).addScaledVector(UP, -Math.sin(HOOK));
        goal.fingers.copy(UP).addScaledVector(facing, 0.25).normalize().lerp(fingers, through);
        goal.fingers.normalize();
      }
    },
    /**
     * How high his body's root (now at `root`, in the pose it has now) has to hang, moved over
     * to `x`/`z`, for each palm to just reach its goal, the arms nearly straight.
     */
    hangHeight(root: Vector3, x: number, z: number) {
      let height = -Infinity;
      for (const [i, arm] of arms.entries()) {
        arm.upper.getWorldPosition(shoulder);
        arm.fore.getWorldPosition(elbow);
        arm.hand.getWorldPosition(wrist);
        arm.socket.getWorldPosition(palm);
        const length =
          (shoulder.distanceTo(elbow) + elbow.distanceTo(wrist)) * STRAIGHT +
          wrist.distanceTo(palm) * 0.3;
        const goal = goals[i].target;
        const across = Math.hypot(
          goal.x - (shoulder.x - root.x + x),
          goal.z - (shoulder.z - root.z + z),
        );
        const rise = Math.sqrt(Math.max(0, length * length - across * across));
        height = Math.max(height, goal.y - rise - (shoulder.y - root.y));
      }
      return height;
    },
    /** The palms to their goals, each elbow bending the way the arm's pose has it now. */
    solve(weight: number) {
      if (weight <= 0) return;
      for (const [i, arm] of arms.entries()) {
        const goal = goals[i];
        arm.upper.getWorldPosition(shoulder);
        arm.fore.getWorldPosition(elbow);
        arm.hand.getWorldPosition(wrist);
        line.copy(wrist).sub(shoulder).normalize();
        pole.copy(elbow).sub(shoulder);
        pole.addScaledVector(line, -pole.dot(line));
        // A straight arm: the elbow out to his side and back.
        if (pole.lengthSq() < 1e-6)
          pole
            .copy(left)
            .multiplyScalar(i === 0 ? 1 : -1)
            .addScaledVector(facing, -0.5);
        pole.normalize();
        arm.solve(goal.target, goal.normal, goal.fingers, pole, weight);
      }
    },
  };
}
