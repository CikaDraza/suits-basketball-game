import type { GestureObserver } from '../diagnostics/gestureAudit';
import {
  createSkillGesture,
  resolveSkillDirection,
  SKILL_GESTURE_DEFAULTS,
  type SkillVector,
  type HandGesture,
} from './skillGesture';

export type DefensiveHands =
  'none' | 'left' | 'right' | 'wide' | 'up' | 'wave' | 'brace' | 'forearm' | 'push';
export type DefensiveArmMode = DefensiveHands | 'ready' | 'charge';

/**
 * Neutral releases an accepted action; held input preserves its anatomical side.
 * Toward the opponent ahead is the forearm (or raised hands out of reach), away from him
 * both hands go up, and a side stretches that arm out.
 */
export function readDefensiveHands(
  vector: SkillVector,
  facing: number,
  cameraAngle: number,
  verticalScale: number,
  previous: DefensiveHands = 'none',
): DefensiveHands {
  const magnitude = Math.hypot(vector.x, vector.z);
  const threshold =
    previous === 'none' ? SKILL_GESTURE_DEFAULTS.activate : SKILL_GESTURE_DEFAULTS.release;
  if (
    ![magnitude, facing, cameraAngle, verticalScale].every(Number.isFinite) ||
    verticalScale <= 0 ||
    (previous === 'none' ? magnitude < threshold : magnitude <= threshold)
  )
    return 'none';
  if (previous !== 'none') return previous;
  const direction = resolveSkillDirection(vector, facing, cameraAngle, verticalScale);
  if (!direction) return 'none';
  return direction.kind === 'front' || direction.kind === 'behind'
    ? 'up'
    : direction.hand === 1
      ? 'left'
      : 'right';
}

/** The two-hand shove is not on RS: it is the stance button held with two sprint presses. */
export function createDefensiveHandInput(observe?: GestureObserver) {
  const gesture = createSkillGesture(0);
  let identity = '',
    previousTime = -Infinity;
  const debug = {
    locked: 'none' as DefensiveHands,
    facing: null as number | null,
    cameraAngle: null as number | null,
    phase: 'neutral-required' as 'neutral-required' | 'armed' | 'held',
    last: null as HandGesture | null,
  };
  const clear = () => {
    gesture.reset();
    debug.locked = 'none';
    debug.facing = debug.cameraAngle = null;
    debug.phase = 'neutral-required';
    debug.last = null;
    previousTime = -Infinity;
  };
  return {
    reset: clear,
    debug,
    sample(sample: {
      device: string | null;
      version: number;
      enabled: boolean;
      time: number;
      vector: SkillVector;
      facing: number;
      cameraAngle: number;
      verticalScale: number;
      /** A held forward stick pushes this opponent with one forearm instead of raising both hands. */
      opponentNear?: boolean;
      /**
       * Where the opponent is from him on screen (stick axes): toward him is ahead, away from him
       * behind, a side his left or right. Without one, the stick is read against his facing.
       */
      toward?: SkillVector;
    }): DefensiveHands {
      const nextIdentity = JSON.stringify([sample.device, sample.version]);
      if (nextIdentity !== identity) {
        clear();
        identity = nextIdentity;
      }
      if (
        !sample.enabled ||
        !sample.device ||
        ![
          sample.time,
          sample.vector.x,
          sample.vector.z,
          sample.facing,
          sample.cameraAngle,
          sample.verticalScale,
        ].every(Number.isFinite) ||
        sample.verticalScale <= 0
      ) {
        clear();
        return 'none';
      }
      if (sample.time < previousTime) clear();
      previousTime = sample.time;
      const event = gesture.sample(sample.vector, sample.facing, sample);
      if (Math.hypot(sample.vector.x, sample.vector.z) <= SKILL_GESTURE_DEFAULTS.release) {
        debug.locked = 'none';
        debug.facing = debug.cameraAngle = null;
      } else if (debug.locked === 'up' && debug.last?.kind === 'front' && sample.opponentNear) {
        // Walking into the opponent with the stick still held toward him turns raised hands
        // into the push. Never the other way: a push that makes room must not throw the hands up.
        debug.locked = 'forearm';
        const gesture = { ...debug.last };
        observe?.({ stage: 'requested', gesture, action: 'defense_forearm', held: true });
        observe?.({ stage: 'accepted', gesture, action: 'defense_forearm', held: true });
      }
      if (event) {
        debug.locked =
          event.kind === 'front'
            ? sample.opponentNear
              ? 'forearm'
              : 'up'
            : event.kind === 'behind'
              ? 'up'
              : event.hand === 1
                ? 'left'
                : 'right';
        const action = `defense_${debug.locked}`;
        observe?.({ stage: 'requested', gesture: event, action });
        observe?.({ stage: 'accepted', gesture: event, action });
        debug.facing = event.facing;
        debug.cameraAngle = sample.cameraAngle;
        debug.last = event;
      }
      debug.phase = debug.locked !== 'none' ? 'held' : gesture.armed ? 'armed' : 'neutral-required';
      return debug.locked;
    },
  };
}

export function hasRaisedDefensiveHands(hands: DefensiveHands | DefensiveArmMode) {
  return hands === 'up' || hands === 'wave';
}

/**
 * The hands a player shows, as the model poses them: taking a charge, the two-hand push, the
 * shot button held low in his stance (both hands up), the hand a receiver calls an inbound
 * with, or what the right stick asks for. The model and the game read this same answer, so
 * hands the game counts as raised are hands the model shows raised.
 */
export function shownDefensiveHands(
  p: { chargeStance: boolean; stanceContest: boolean; mode: string; defenseHands: DefensiveHands },
  pushing: boolean,
  call: DefensiveHands | null = null,
): DefensiveArmMode {
  if (p.chargeStance) return 'charge';
  if (pushing) return 'push';
  if (p.defenseHands === 'none' && p.stanceContest && p.mode === 'post') return 'up';
  if (p.defenseHands === 'none' && call) return call;
  return p.defenseHands;
}
