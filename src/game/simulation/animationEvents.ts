import { CHARACTERS } from '../assets/manifest';
import { config } from '../data/gameConfig';
import type { Fighter } from './types';

export type AnimationEvent = 'handBallContact' | 'ballRelease' | 'footPlant';
export type StealId = 'stealHigh' | 'stealMid';
export type ContactId = StealId | 'pickupLooseBall';

interface ContactTake {
  /** Inclusive authored frames, 60 Hz. The two swipes use one left-hand stroke each. */
  from: number;
  contact: number;
  to: number;
  duration: number;
  events: Partial<Record<AnimationEvent, number>>;
}
const { duration, hit } = config.defense.swipe;
export const CONTACT_TAKES: Record<ContactId, ContactTake> = {
  stealHigh: { from: 92, contact: 111, to: 127, duration, events: { handBallContact: hit } },
  stealMid: { from: 118, contact: 138, to: 154, duration, events: { handBallContact: hit } },
  pickupLooseBall: {
    from: 90,
    contact: 137,
    to: 173,
    duration: 0.94,
    events: { handBallContact: 0.46 },
  },
};

/** Simulation seconds, independent of render rate. A long tick can cross a marker only once. */
export function crossedEvent(id: ContactId, event: AnimationEvent, before: number, now: number) {
  const marker = CONTACT_TAKES[id].events[event];
  return marker !== undefined && before < marker && now >= marker;
}

/** Play the approach and recovery at different rates to line up with the game clock. */
export function contactSample(id: ContactId, elapsed: number) {
  const take = CONTACT_TAKES[id];
  const at = take.events.handBallContact!;
  const frame =
    elapsed <= at
      ? take.from + (take.contact - take.from) * Math.max(0, elapsed / at)
      : take.contact +
        (take.to - take.contact) * Math.min(1, (elapsed - at) / (take.duration - at));
  return frame / 60;
}

export function stealId(attacker: Fighter, behind: boolean, ballY: number): StealId {
  if (
    attacker.charge > 0 ||
    attacker.fake ||
    attacker.move ||
    attacker.mode === 'shoot' ||
    ballY >= config.player[attacker.legend].height - config.ball.foreheadOffset
  )
    return 'stealHigh';
  return behind && attacker.mode === 'post' ? 'stealMid' : 'stealHigh';
}

/** On a live dribble meet the ball at the nearest top of its bounce. The clip
 * still plays its whole stroke and finishes at the normal cooldown boundary. */
export function dribbleContactTime(phase: number) {
  const period = config.ballControl.period;
  return (Math.round(phase + hit / period) - phase) * period;
}

export function swipeTime(elapsed: number, at: number) {
  return elapsed <= at
    ? (elapsed * hit) / at
    : hit + ((elapsed - at) * (duration - hit)) / (duration - at);
}

/** Lateral and vertical reach around the filmed shoulder. The hand can meet the
 * surface of the ball, and a post reach can lean over the planted foot. */
export function canSwipe(p: Fighter, ball: { x: number; y: number; z: number }) {
  if (!p.swipe) return false;
  const dx = ball.x - p.x,
    dz = ball.z - p.z;
  const ahead = dx * Math.sin(p.angle) + dz * Math.cos(p.angle);
  const side = dx * Math.cos(p.angle) - dz * Math.sin(p.angle);
  const mid = p.swipe.id === 'stealMid';
  const shoulder = (p.swipe.hand === 0 ? 1 : -1) * (mid ? 0.42 : 0.25);
  const height = config.player[p.legend].height - (mid ? 0.6 : 0.36);
  const drop = swipeDrop(p, ball.y);
  return (
    ahead >= 0 &&
    Math.hypot(side - shoulder, ahead - (mid ? 0.36 : 0.16), ball.y - height + drop) <=
      CHARACTERS[p.legend].reach + config.ball.radius
  );
}

export function swipeDrop(p: Fighter, ballY: number) {
  const mid = p.swipe?.id === 'stealMid';
  const height = config.player[p.legend].height - (mid ? 0.6 : 0.36);
  return Math.max(0, Math.min(0.32, height - ballY - 0.32));
}
