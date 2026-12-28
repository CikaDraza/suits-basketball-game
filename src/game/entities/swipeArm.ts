import { Vector3 } from 'three';
import { config } from '../data/gameConfig';
import { smoothUnit } from '../simulation/ballHandling';
import type { createArmContact } from './armContact';

type ContactArm = ReturnType<typeof createArmContact>;

const UP = new Vector3(0, 1, 0);
/** How far past the ball the palm follows through at least, as the arm lets go. */
const FOLLOW = 0.15;

/**
 * A defender's swipe at the ball on the shot button, one arm at a time: the palm up at his head
 * (higher, above a ball raised that high), then down onto the top of the ball, palm down, and on
 * through it toward his waist as the arm lets go. The arm is posed first (Shaq's: the stance's
 * filmed hands-up frame on that arm); this only takes its palm along the swipe.
 */
export function createSwipeArm(arms: readonly ContactArm[]) {
  const target = new Vector3(),
    above = new Vector3(),
    onto = new Vector3(),
    normal = new Vector3(),
    fingers = new Vector3(),
    shoulder = new Vector3(),
    elbow = new Vector3(),
    wrist = new Vector3(),
    line = new Vector3(),
    pole = new Vector3();
  const tuning = config.defense.swipe;
  return {
    target,
    /** How much of the arm the swipe owns `time` seconds in. */
    weight(time: number) {
      const out = (time - tuning.hit) / (tuning.duration - tuning.hit);
      return smoothUnit(time / tuning.slapFrom) * (1 - smoothUnit(out));
    },
    /** How far the arm still is from the slap: 1 up above the ball, 0 on it. */
    raised(time: number) {
      return 1 - smoothUnit((time - tuning.slapFrom) / (tuning.hit - tuning.slapFrom));
    },
    /**
     * The palm of arm `hand`, `time` seconds into the swipe at `ball`, `forward` the way he
     * faces: from `head` height down onto the top of the ball, at a dribbling hand's height at
     * least, and on toward `waist` height (heights of his own head and hips, as he stands).
     */
    solve(
      hand: 0 | 1,
      time: number,
      ball: Vector3,
      forward: Vector3,
      head = -Infinity,
      waist = Infinity,
    ) {
      const weight = this.weight(time);
      if (weight <= 0) return;
      onto.copy(ball);
      onto.y = Math.max(onto.y, tuning.dribbleHandHeight) + config.ball.radius;
      above.copy(onto);
      above.y = Math.max(onto.y + tuning.above, head);
      target.lerpVectors(onto, above, this.raised(time));
      if (time > tuning.hit)
        target.addScaledVector(
          UP,
          -Math.max(FOLLOW, onto.y - waist) *
            smoothUnit((time - tuning.hit) / (tuning.duration - tuning.hit)),
        );
      normal.set(0, -1, 0);
      fingers.set(forward.x, 0, forward.z).normalize();
      const arm = arms[hand];
      arm.upper.getWorldPosition(shoulder);
      arm.fore.getWorldPosition(elbow);
      arm.hand.getWorldPosition(wrist);
      line.copy(wrist).sub(shoulder).normalize();
      pole.copy(elbow).sub(shoulder);
      pole.addScaledVector(line, -pole.dot(line));
      // A straight arm: the elbow out to his side.
      if (pole.lengthSq() < 1e-6)
        pole.set(forward.z, 0, -forward.x).multiplyScalar(hand === 0 ? 1 : -1);
      pole.normalize();
      arm.solve(target, normal, fingers, pole, weight);
    },
  };
}
