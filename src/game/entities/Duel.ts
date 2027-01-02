import {
  CONTACT_TAKES,
  crossedEvent,
  stealId,
  dribbleContactTime,
  swipeTime,
  canSwipe,
} from '../simulation/animationEvents';
import { CHARACTERS } from '../assets/manifest';
import { motionAudit } from '../diagnostics/motionAudit';
import { motionRecorder } from '../diagnostics/recorder';
import type { World } from '@dimforge/rapier3d-compat';
import { COURT, HOOP } from '../court/constants';
import { syncBallCollision } from '../physics/ballCollision';
import {
  cancelDribbleSkill,
  inboundCatchTarget,
  requestDribbleSkill,
  restartBounce,
  stepBallHandling,
} from '../simulation/ballHandling';
import type { Camera } from 'three';
import {
  resolveScreenFrame,
  resolveSkillFrame,
  SKILL_GESTURE_DEFAULTS,
  type HandGesture,
  type SkillVector,
} from '../input/skillGesture';
import { rightStickDebug } from '../input/rightStickDebug';
import { createStickShot, type StickShotDirection } from '../input/stickShot';
import { projectedDirection, viewedDirection } from '../input/screenDirection';
import {
  createDefensiveHandInput,
  hasRaisedDefensiveHands,
  shownDefensiveHands,
  type DefensiveHands,
} from '../input/defensiveHands';
import {
  defensivePushImpulse,
  forearmContacts,
  measuredForearmGap,
  pushEvidence,
  type ForearmMode,
} from '../simulation/defensivePush';
import { defensiveStanceYaw } from './defensiveFacing';
import { movementRequests } from './locomotionDebug';
import { measureJump, requestSmallJump, stepSmallJump } from '../simulation/smallJump';
import { createInboundPassController } from '../simulation/inboundPassController';
import { isOnCourt, type PassCall, type PassPoint } from '../simulation/tacticalPass';
import { approachVelocity, rampTravel } from '../simulation/movement';
import type { RapierCollider, RapierRigidBody } from '@react-three/rapier';
import {
  NO_COLLISION_GROUPS,
  TORSO_COLLISION_GROUPS,
  torsoContact,
  torsoGap,
  yawRotation,
  type TorsoContact,
} from '../physics/bodyShape';
import { config as c, level, type Legend } from '../data/gameConfig';
import { playSound as sound } from '../audio/audio';
import { clamp, distanceXZ as dist, type PointXZ } from '../utils/math';
import { createMovementTransform } from '../simulation/coordinates';
import { createDuelState } from '../simulation/runtime';
import { createHudSnapshot } from '../simulation/hudSnapshot';
import {
  FAKE_DURATION,
  GREEN_END,
  GREEN_START,
  releaseBonus,
  shotMeter,
} from '../simulation/shotMotion';
import {
  createMoveSample,
  isLayup,
  isStepBack,
  layupClip,
  moveBall,
  moveFamily,
  moveTiming,
  raiseTime,
  releaseRate,
  startMove,
  stepMove,
} from '../simulation/shotMoves';
import { isSimulationRunning } from '../simulation/isSimulationRunning';
import { jabFoot, jabOffsets, jabReach, type JabOffsets } from '../simulation/jabStep';
import type { Fighter, PlayerSlot, ShotKind } from '../simulation/types';
import { isFreeMovement, isSoloPractice, practiceAttacker, useGameStore } from '../state/gameStore';
import {
  getInputResetVersion,
  takeButtonEdges,
  takeTouchSkillSamples,
  getHeldMovementDuration,
  takeReleasedMovements,
  useInputStore,
} from '../state/inputStore';
import {
  cancelHeldMovement,
  stepHeldMovement,
  stepTimedHeldMovement,
  type ReleasedMovement,
} from '../simulation/heldMovement';
import { useHarnessStore } from '../state/harnessStore';
import { useControlSettingsStore } from '../state/controlSettingsStore';
import {
  readGamepadInput,
  processSkillAxes,
  nthConnectedPad,
  createPadGate,
  getPadNeutral,
} from '../input/gamepadInput';
import { setControlContextReader } from '../input/controlContext';
import { createDribbleSkillBuffer } from '../input/dribbleSkillBuffer';
import { hoopImpulse, hangOnRim, resetHoop } from '../court/hoopRig';

export type { Fighter, Mode, Handling, InboundStage } from '../simulation/types';

/*
 * One-on-one duel simulation (mutable runtime, ticked before each Rapier step by <DuelArena/>).
 *
 * Ball states: held | loose | shot | pass | smash | inbound | scored
 * Inbound phase (after a basket, out of bounds or a 5-second violation):
 *   POSITIONING (5 s) — ball sits on the left (near) sideline, nobody can pass, both players
 *                       move and shove for position; Q / △ toggles a sealing stance.
 *   PASS_WINDOW (5 s) — the player in possession presses E / ✕ / A to pass it in; if the clock
 *                       hits 0 first → 5-second violation, possession flips, new inbound.
 * Ball handling:
 *   On every catch/recovery the ball is HELD with both hands at the chest (no dribble).
 *   Release a short directional tap = jab step / body fake on the pivot foot.
 *   Keep a direction pressed beyond the short tap window = start dribbling and moving.
 */
export const duel = createDuelState(['shaq', 'chuck']);
export const isHumanPlayer = (slot: number) => slot === 0 || duel.p2Human;
const freeMovement = () => isFreeMovement(useGameStore.getState().session);
const soloPractice = () => isSoloPractice(useGameStore.getState().session);
const fixedAttacker = () => practiceAttacker(useGameStore.getState().session);
const inputContext = (slot: number) =>
  !freeMovement() &&
  (duel.ballState === 'inbound' || duel.ballState === 'pass' ? duel.inboundOwner : duel.owner) ===
    slot
    ? ('offense' as const)
    : ('defense' as const);
setControlContextReader(inputContext);
/** RS moves the arms of a player with no ball to handle: on defense, and both players at an inbound. */
const armsOnRightStick = (slot: number) =>
  inputContext(slot) === 'defense' || duel.ballState === 'inbound' || duel.ballState === 'pass';
const padGate = createPadGate();
const cameraRise = c.camera.height - c.camera.target[1];
const skillVerticalScale = cameraRise / Math.hypot(c.camera.horizontalDistance, cameraRise);
export const skillInputs = [0, 1].map((slot) =>
  createDribbleSkillBuffer(
    c.camera.inputAngle,
    skillVerticalScale,
    c.ballControl.skills.doubleFlickWindow,
    import.meta.env?.DEV
      ? (event) => {
          if (inputContext(slot) === 'offense' || event.stage === 'cancelled')
            motionAudit.gesture(slot, 'offense', event);
        }
      : undefined,
  ),
);
/** A right stick held one way is a shot; a flick stays a dribble move. */
export const stickShots = [0, 1].map(() => createStickShot(c.shots.stickHold));
const defensiveInputs = [0, 1].map((slot) =>
  createDefensiveHandInput(
    import.meta.env?.DEV ? (event) => motionAudit.gesture(slot, 'defense', event) : undefined,
  ),
);
export const lastDefensiveHandGesture = (slot: number) => defensiveInputs[slot].debug.last;
let lastTouchStickVersion = -1;
/** Every step into the low stance in defense this game, numbered: see `Fighter.stanceEntry`. */
let stanceEntries = 0;
let padStickWasNeutral = false;

/** Observe skill edges before Rapier; a release in a render frame cannot erase a pending command. */
export function sampleDuelSkillInput(frame?: { camera: Camera }) {
  if (duel.revision !== useGameStore.getState().revision)
    resetDuel(useHarnessStore.getState().seed);
  const settings = useControlSettingsStore.getState();
  const pads = navigator.getGamepads?.() ?? [];
  const version = getInputResetVersion();
  const touchSamples = takeTouchSkillSamples();
  const { skill: touchVector, skillTouchActive } = useInputStore.getState();
  if (touchSamples.length) lastTouchStickVersion = version;
  for (let slot = 0; slot < 2; slot++) {
    const pad = nthConnectedPad(pads, slot);
    const neutral = getPadNeutral(settings.profile, pad);
    const allowed = padGate(pad, slot, version, settings.profile.deadzone, neutral);
    const context = inputContext(slot);
    const mapped = readGamepadInput(
      allowed ? pad : null,
      settings.profile[context],
      settings.profile.deadzone,
      neutral,
    );
    const padStickNeutral =
      Math.hypot(mapped.skill.x, mapped.skill.z) <= SKILL_GESTURE_DEFAULTS.release;
    const touchWasSelected = slot === 0 && lastTouchStickVersion === version;
    // Keep the touch source during neutral so separate touch flicks can form a combo.
    const touch =
      touchWasSelected && (touchSamples.length > 0 || skillTouchActive || padStickNeutral);
    const resumePadStick = touchWasSelected && !touch && padStickWasNeutral;
    if (slot === 0) {
      padStickWasNeutral = allowed && padStickNeutral;
      if (!touch) lastTouchStickVersion = -1;
    }
    const device = touch
      ? `touch:${context}`
      : pad
        ? JSON.stringify([pad.id, pad.index, pad.axes.length])
        : null;
    const raw = touch ? touchVector : mapped.skillRaw;
    const vector = touch ? processSkillAxes(raw, settings.profile.deadzone) : mapped.skill;
    const player = duel.players[slot];
    const enabled =
      (touch || allowed) &&
      (!freeMovement() || slot === 0) &&
      isSimulationRunning() &&
      !settings.capturing;
    const cameraAngle = frame
      ? Math.atan2(frame.camera.matrixWorld.elements[8], frame.camera.matrixWorld.elements[10])
      : c.camera.inputAngle;
    const verticalScale = frame
      ? Math.abs(frame.camera.matrixWorld.elements[9])
      : skillVerticalScale;
    const armsRole = armsOnRightStick(slot);
    // His arms answer the stick toward the other man as the screen shows him, not his facing.
    const armsToward = armsRole ? opponentOnScreen(slot, frame?.camera) : undefined;
    const armsFree =
      armsRole && player.mode !== 'down' && player.mode !== 'stun' && player.mode !== 'dunk';
    const defenseEnabled = enabled && armsFree;
    if (import.meta.env?.DEV && (!freeMovement() || slot === 0)) {
      const gate = !pad
        ? 'no-gamepad'
        : !isSimulationRunning()
          ? 'paused-or-frozen'
          : settings.capturing
            ? 'binding-capture'
            : !allowed
              ? 'neutral-required'
              : null;
      const observed = readGamepadInput(
        pad,
        settings.profile[inputContext(slot)],
        settings.profile.deadzone,
        neutral,
      );
      const opponent = freeMovement() ? null : duel.players[1 - slot];
      motionAudit.physicalPad(
        slot,
        pad,
        {
          ...observed,
          resolvedFrame: resolveSkillFrame(
            observed.skill,
            player.angle,
            cameraAngle,
            verticalScale,
          ),
          camera: { yaw: cameraAngle, verticalScale },
          context: inputContext(slot),
          facing: player.angle,
          opponentDirection: opponent
            ? {
                world: Math.atan2(opponent.x - player.x, opponent.z - player.z),
                relative: Math.atan2(
                  Math.sin(Math.atan2(opponent.x - player.x, opponent.z - player.z) - player.angle),
                  Math.cos(Math.atan2(opponent.x - player.x, opponent.z - player.z) - player.angle),
                ),
              }
            : null,
        },
        gate,
      );
    }
    const eligible =
      duel.owner === slot &&
      duel.ballState === 'held' &&
      !player.pickup &&
      player.charge === 0 &&
      player.mode !== 'down' &&
      player.mode !== 'stun' &&
      player.mode !== 'dunk';
    // A shot starts from the ball in his hands, not from one he is already getting up.
    const shotEligible =
      eligible &&
      player.mode !== 'shoot' &&
      player.mode !== 'spin' &&
      !player.shotPivot?.shot &&
      !player.move &&
      player.shotInput === null;
    const sample = {
      device,
      version,
      facing: player.angle,
      time: duel.time,
      cameraAngle,
      verticalScale,
    };
    const offenseSample = {
      ...sample,
      hand: mapped.hand,
      enabled,
      eligible,
      ineligibleReason:
        duel.owner !== slot
          ? 'not-ball-owner'
          : duel.ballState !== 'held'
            ? 'ball-not-held'
            : player.charge > 0
              ? 'shot-charging'
              : `mode-${player.mode}`,
      crossing:
        duel.ballControl.owner === slot &&
        duel.ballControl.mode === 'dribble' &&
        (duel.ballControl.crossing || duel.ballControl.skill !== null),
      crossingKind: duel.ballControl.owner === slot ? duel.ballControl.skill?.kind : null,
    };
    const sampleStick = (direction: SkillVector) => {
      if (import.meta.env?.DEV && (!freeMovement() || slot === 0))
        motionAudit.rightStick(slot, direction, { yaw: cameraAngle, verticalScale });
      player.defenseHands = defensiveInputs[slot].sample({
        ...sample,
        enabled: defenseEnabled,
        vector: direction,
        opponentNear: forearmTargetAhead(slot),
        toward: armsToward,
      });
      // Every sample counts: a whole touch flick can arrive and end within one frame.
      showPassCall(slot, callOf(player.defenseHands));
      skillInputs[slot].sample({ ...offenseSample, vector: direction });
      stickShots[slot].sample({
        device,
        version,
        vector: direction,
        toward: hoopOnScreen(player, frame?.camera),
        time: duel.time,
        enabled: enabled && !armsRole,
        eligible: shotEligible,
        at: player,
      });
    };
    if (touch && touchSamples.length) {
      for (const { vector: next, cancelled } of touchSamples) {
        if (cancelled) {
          skillInputs[slot].reset('touch-cancelled');
          defensiveInputs[slot].reset();
          stickShots[slot].reset();
        }
        sampleStick(processSkillAxes(next, settings.profile.deadzone));
      }
    } else {
      // The pad was observed at neutral while touch owned RS, so its first flick can arm.
      if (resumePadStick) sampleStick({ x: 0, z: 0 });
      sampleStick(vector);
    }
    // The shove comes from buttons, not RS: an idle stick or a phone without RS keeps it. Only a
    // body that can no longer push (down, stunned, dunking, or with the ball) drops it.
    if (!armsFree) player.defensePushAt = -10;
    if (import.meta.env?.DEV || useHarnessStore.getState().testMode) {
      const frameOf = (stick: SkillVector) =>
        armsToward
          ? resolveScreenFrame(stick, armsToward)
          : resolveSkillFrame(stick, player.angle, cameraAngle, verticalScale);
      const resolved = frameOf(vector);
      const screenForward = resolved?.screenForward ??
        frameOf({ x: 1, z: 0 })?.screenForward ?? { x: 0, z: 0 };
      const binding = settings.profile[context].gamepad;
      const defense = defensiveInputs[slot].debug,
        offense = skillInputs[slot];
      rightStickDebug[slot] = {
        slot,
        legend: player.legend,
        context,
        time: duel.time,
        device: touch ? 'Touch RS' : (pad?.id ?? null),
        enabled,
        eligible: armsRole ? defenseEnabled : eligible,
        rawAxes: touch
          ? { axis2: raw.x, axis3: -raw.z }
          : { axis2: pad?.axes[2] ?? 0, axis3: pad?.axes[3] ?? 0 },
        bindings: {
          left: binding.SKILL_LEFT,
          right: binding.SKILL_RIGHT,
          up: binding.SKILL_UP,
          down: binding.SKILL_DOWN,
        },
        calibrated: raw,
        processed: vector,
        normalized: resolved?.normalized ?? { x: 0, z: 0 },
        screenForward,
        bodyRelative: resolved?.body ?? { left: 0, forward: 0 },
        resolved: resolved?.kind ?? null,
        anatomicalHand: resolved?.hand ?? null,
        selected: armsRole
          ? player.defenseHands
          : !offense.armed && eligible
            ? (offense.debug.accepted?.kind ?? 'none')
            : 'none',
        executing:
          duel.ballControl.owner === slot ? (duel.ballControl.skill?.kind ?? 'none') : 'none',
        phase: armsRole ? defense.phase : offense.phase,
        accepted: armsRole ? defense.last : offense.debug.accepted,
        lockedFacing: armsRole
          ? defense.facing
          : offense.armed
            ? null
            : (offense.debug.accepted?.facing ?? null),
        bodyFacing: player.angle,
        cameraYaw: cameraAngle,
        cameraPitch: Math.asin(Math.min(1, verticalScale)),
        cameraPitchScale: verticalScale,
        movementYaw: c.camera.inputAngle,
      };
    }
  }
}
export const bodies: {
  players: (RapierRigidBody | null)[];
  /** What the players meet each other with, turned with them every tick. */
  torsos: (RapierCollider | null)[];
  /** The ball he holds in front of him, solid to the other player's torso. */
  ballGuards: (RapierCollider | null)[];
  ball: RapierRigidBody | null;
  ballMesh: import('three').Mesh | null;
} = {
  players: [null, null],
  torsos: [null, null],
  ballGuards: [null, null],
  ball: null,
  ballMesh: null,
};
const torsoYaw = { x: 0, y: 0, z: 0, w: 1 };
/** Horizontal gap between the two torsos, as they stand and face: negative pressed in. */
const bodyGap = () => torsoGap(duel.players[0], duel.players[1]);
const contactScratch: TorsoContact = { gap: 0, nx: 0, nz: 0 };
/** Where `slot` meets the other torso: the gap and the direction from him across it. */
const bodyContact = (slot: number) =>
  torsoContact(duel.players[slot], duel.players[1 - slot], contactScratch);
/**
 * The torsos as both players stood and faced when this step began, read once for the two of
 * them: slot 0's normal points at slot 1, and slot 1 meets it reversed.
 */
const stepContact: TorsoContact = { gap: Infinity, nx: 0, nz: 0 };
const stepAngles = [0, 0];
function readStepContact() {
  stepAngles[0] = duel.players[0].angle;
  stepAngles[1] = duel.players[1].angle;
  if (bodies.players[0] && bodies.players[1])
    torsoContact(duel.players[0], duel.players[1], stepContact);
  else stepContact.gap = Infinity;
}
/** This step's contact as `slot` meets it: the gap, and the unit line from him across it. */
function stepContactFor(slot: number): TorsoContact {
  const sign = slot === 0 ? 1 : -1;
  return { gap: stepContact.gap, nx: sign * stepContact.nx, nz: sign * stepContact.nz };
}
/**
 * Square on the other man's back or chest as he stood this step: the line through it from
 * `slot`, whichever way he faces. Supported, `slot` presses along it and squares his chest to it.
 */
function squareOn(slot: number, contact: TorsoContact) {
  const p = duel.players[slot],
    o = duel.players[1 - slot];
  const fx = Math.sin(stepAngles[1 - slot]),
    fz = Math.cos(stepAngles[1 - slot]);
  const sign = (o.x - p.x) * fx + (o.z - p.z) * fz >= 0 ? 1 : -1;
  contact.nx = sign * fx;
  contact.nz = sign * fz;
  return contact;
}
/**
 * Each player as this step began, read once for both: where he stands and faces, off the floor
 * or not, and since when both his hands have stood overhead as the model shows them. The other
 * man's shot and drive are measured on it, so neither slot's turn in the loop changes them.
 */
type GuardView = {
  x: number;
  z: number;
  angle: number;
  phase: Fighter['jump']['phase'];
  height: number;
  /** Down, stunned or up for his own dunk: no defense in him. */
  out: boolean;
  sprinting: boolean;
  raisedSince: number | null;
};
const guardView = (): GuardView => ({
  x: 0,
  z: 0,
  angle: 0,
  phase: 'grounded',
  height: 0,
  out: false,
  sprinting: false,
  raisedSince: null,
});
const stepGuards = [guardView(), guardView()];
function readStepGuards() {
  duel.players.forEach((p, slot) => {
    if (!handsOverhead(slot)) p.raisedSince = null;
    else p.raisedSince ??= duel.time;
    const g = stepGuards[slot];
    g.x = p.x;
    g.z = p.z;
    g.angle = p.angle;
    g.phase = p.jump.phase;
    g.height = p.jump.height;
    g.out = p.mode === 'down' || p.mode === 'stun' || p.mode === 'dunk';
    g.sprinting = p.sprinting;
    g.raisedSince = p.raisedSince;
  });
}
/**
 * The ball held in both hands in front of `slot` is solid to the other torso, where the hands
 * put it this tick; a dribble, a pass or a shot is not. -1 takes it from both.
 */
type Point3 = { x: number; y: number; z: number };
function guardBall(slot: number, at: Point3 | null, body: Point3 | null) {
  bodies.ballGuards.forEach((guard, i) => {
    if (!guard) return;
    const on = i === slot && at !== null && body !== null;
    if (on) guard.setTranslationWrtParent({ x: at.x - body.x, y: at.y - body.y, z: at.z - body.z });
    const groups = on ? TORSO_COLLISION_GROUPS : NO_COLLISION_GROUPS;
    if (guard.collisionGroups() !== groups) guard.setCollisionGroups(groups);
  });
}
// ---------------------------------------------------------------- helpers
const random = () => {
  duel.seed = (Math.imul(1664525, duel.seed) + 1013904223) >>> 0;
  return duel.seed / 4294967296;
};
const rim = {
  x: level.hoop.x,
  z: level.hoop.z,
};
const hoop = { x: level.hoop.x, y: level.hoop.y, z: level.hoop.z };
/** His chest, where the eye takes him from: the middle of his torso. */
function chest(p: Fighter) {
  const torso = c.physics.torso[p.legend];
  return { x: p.x, y: (torso.bottom + torso.top) / 2, z: p.z };
}
/**
 * Which way the hoop is from him on screen, as the eye sees it up in the air: through the camera
 * that draws the court, or (with none, in the tests) the game camera's heading and pitch.
 */
export function hoopOnScreen(p: Fighter, camera?: Camera): SkillVector {
  return camera
    ? projectedDirection(camera, chest(p), hoop)
    : viewedDirection(chest(p), hoop, c.camera.inputAngle, skillVerticalScale);
}
/**
 * Which way the other player is from `slot` on screen, chest to chest, the same way: what his
 * arms on the right stick are read against. None without an opponent on the court.
 */
export function opponentOnScreen(slot: number, camera?: Camera): SkillVector | undefined {
  if (freeMovement() || !bodies.players[1 - slot]) return undefined;
  const from = chest(duel.players[slot]),
    to = chest(duel.players[1 - slot]);
  if (Math.hypot(to.x - from.x, to.z - from.z) < 1e-6) return undefined;
  return camera
    ? projectedDirection(camera, from, to)
    : viewedDirection(from, to, c.camera.inputAngle, skillVerticalScale);
}
const HUD_SETTINGS = {
  exhaustedThreshold: c.player.exhaustedThreshold,
  jabTapWindow: c.handling.jabTapWindow,
};
const PASS_COURT = {
  ...level.bounds,
  basket: level.hoop,
  boardX: COURT.BOARD_X,
  boardHalfWidth: HOOP.BOARD_W / 2,
};
function say(text: string, who = -1) {
  duel.message = text;
  duel.messageUntil = duel.time + c.effects.textDuration;
  duel.speaker = who;
}
/** FIBA arc: beyond 6.75 m, or in the corner strip beyond 6.6 m laterally. */
const isThree = (p: PointXZ) =>
  dist(p, rim) >= c.shots.longRange || Math.abs(p.z - rim.z) >= c.shots.cornerThree;
/** Rim pull of a hanging player: body weight plus arm pull, scaled by mass and power. */
const hangForce = (l: Legend) =>
  c.player[l].mass * 9.81 * c.shots.hangPull * (0.85 + 0.15 * c.player[l].power);
function impact(p: Fighter, heavy = false) {
  duel.event = {
    x: p.x,
    z: p.z,
    t: duel.time,
    color: heavy ? '#f15a36' : '#ffd49a',
    size: 1,
  };
  duel.shake = heavy ? c.effects.dunkShake : c.effects.shakeIntensity;
  sound(heavy ? 'flop' : 'bump');
}
/** A walk meeting the other body: a small flash where they meet and a soft sound, no shake. */
function touch(p: Fighter, o: Fighter) {
  duel.touches++;
  duel.event = {
    x: (p.x + o.x) / 2,
    z: (p.z + o.z) / 2,
    t: duel.time,
    color: '#e3e8ea',
    size: 0.45,
  };
  sound('touch');
}
/** Camera-relative stick → world direction (and back). */
const { stickToWorld, worldToStick } = createMovementTransform(c.camera.inputAngle);
const facing = (p: Fighter, x: number, z: number) => Math.atan2(x - p.x, z - p.z);
/** Signed turn from where he faces to the rim: positive toward his left. */
const turnToRim = (p: Fighter) => {
  const turn = facing(p, rim.x, rim.z) - p.angle;
  return Math.atan2(Math.sin(turn), Math.cos(turn));
};
/** The rim behind him: shooting now would throw the ball over his back. */
const rimBehind = (p: Fighter) =>
  Math.abs(turnToRim(p)) > (c.shots.pivot.minAngleDeg * Math.PI) / 180;
/**
 * He turns the short way to face `to` on the foot of the side he turns toward: the other foot
 * swings round, so the body circles the planted one. `shot`: the turn to the rim a shot waits
 * for.
 */
function startPivot(p: Fighter, to: number, shot: boolean) {
  const turn = Math.atan2(Math.sin(to - p.angle), Math.cos(to - p.angle));
  const direction = turn >= 0 ? 1 : -1;
  const side = direction; // the left foot (+1, on his left) for a turn to the left
  const offset = c.shots.pivot.footOffset;
  p.shotPivot = {
    foot: direction > 0 ? 0 : 1,
    x: p.x + side * offset * Math.cos(p.angle),
    z: p.z - side * offset * Math.sin(p.angle),
    direction,
    remaining: Math.abs(turn),
    shot,
  };
}
/** He gathers the ball and pivots to face the rim; the shot starts once he does. */
function startShotPivot(i: number) {
  const p = duel.players[i];
  startPivot(p, facing(p, rim.x, rim.z), true);
  p.shotHold = 0;
  p.handling = 'hold';
  if (p.mode === 'post') p.mode = 'idle';
}
const pivotVelocity = { x: 0, z: 0 };
/** One tick of the pivot: the facing turns and the body velocity keeps it round the planted foot. */
function stepShotPivot(p: Fighter, dt: number, out: { x: number; z: number }) {
  const pivot = p.shotPivot!;
  const turn = Math.min(pivot.remaining, c.shots.pivot.turnRate * dt);
  p.angle += pivot.direction * turn;
  pivot.remaining -= turn;
  const side = pivot.foot === 0 ? 1 : -1,
    offset = c.shots.pivot.footOffset;
  // Body centre one foot-offset to the other side of the planted foot, along his new left.
  const x = pivot.x - side * offset * Math.cos(p.angle),
    z = pivot.z + side * offset * Math.sin(p.angle);
  const speed = Math.hypot(x - p.x, z - p.z) / dt,
    limit = Math.min(1, c.shots.pivot.maxSpeed / Math.max(speed, 1e-6));
  out.x = ((x - p.x) / dt) * limit;
  out.z = ((z - p.z) / dt) * limit;
  if (pivot.remaining <= 1e-6) p.shotPivot = null;
}
/**
 * The paint, up to the free-throw line and between the lane lines: there the stick held away
 * from the rim is a floater and a layup is filmed; further out a step-back, the two steps go
 * into the classic shot, and off a sprint into the running floater.
 */
const inPaint = (p: PointXZ) =>
  p.x <= COURT.KEY_DEPTH && Math.abs(p.z - rim.z) <= COURT.KEY_HALF_WIDTH;
const isHook = (kind: ShotKind) => kind === 'hookLeft' || kind === 'hookRight';
/**
 * Dribbling on a held sprint (the stick moving him), the rim not behind him: the shot goes up
 * off a layup's two steps.
 */
function layupReady(p: Fighter, input: Input) {
  return (
    Boolean(input.sprint) &&
    Math.hypot(input.x, input.z) > c.player.minMove &&
    p.handling === 'dribble' &&
    p.mode === 'idle' &&
    !rimBehind(p)
  );
}
/**
 * The shot off a layup's two steps: in the paint the filmed layup, from further out the two
 * steps into the classic shot. Close enough to the rim the classic shot is still the dunk.
 */
function layupKind(p: Fighter): ShotKind {
  if (dist(p, rim) < c.shots.dunkRange && p.energy > c.shots.dunkEnergy) return 'jumper';
  return inPaint(p) ? 'layup' : 'layupJumper';
}
/** The shot button: off a sprint a layup's two steps, otherwise the classic shot. */
const buttonShotKind = (p: Fighter, input: Input): ShotKind =>
  layupReady(p, input) ? layupKind(p) : 'jumper';
/**
 * On a held or locked sprint with the ball, standing or backing down in the post, the right
 * stick held to the rim's left or right is a layup's two steps that way along the baseline. His
 * back may be to the rim: the second step turns him to it.
 */
const baselineReady = (p: Fighter, input: Input) =>
  Boolean(input.sprint) && (p.mode === 'idle' || p.mode === 'post');
/**
 * The shot a held right stick asks for, against the rim: toward it the classic shot, to its
 * left or right a hook with that hand, away from it a floater in the paint or a step-back from
 * further out. On a sprint, to the rim's left or right it is a layup along the baseline that
 * way (`side`); driving at the rim, toward it the layup, and away from it the running floater
 * when the stick began to hold outside the paint (inside it, the floater).
 */
function stickShotFor(
  i: number,
  direction: StickShotDirection,
  input: Input,
): { kind: ShotKind; side: -1 | 0 | 1 } {
  const p = duel.players[i];
  const plain = (kind: ShotKind) => ({ kind, side: 0 as const });

  if ((direction === 'left' || direction === 'right') && baselineReady(p, input))
    return { kind: inPaint(p) ? 'layup' : 'layupJumper', side: direction === 'left' ? 1 : -1 };
  if (layupReady(p, input)) {
    if (direction !== 'back') return plain(layupKind(p));
    return plain(inPaint(stickShots[i].from ?? p) ? 'floater' : 'runningFloater');
  }
  if (direction === 'toward') return plain('jumper');
  if (direction === 'left') return plain('hookLeft');
  if (direction === 'right') return plain('hookRight');
  return plain(inPaint(p) ? 'floater' : 'stepBack');
}
/**
 * Which way along the baseline a layup's two steps go, and with them its hand: to the rim's left
 * (+1) as he looks at it the left hand. They go on the way he is going along the baseline, the
 * hand on that side of the rim. From the spot, or going any other way, they go to the side the
 * stick held (`side`), whichever way along the baseline that is; beside the rim, where its left
 * and right point off the baseline, toward it, the stick's hand.
 */
function baselineLayup(p: Fighter, side: 1 | -1) {
  const tuning = c.animation.moves.baseline;
  // The rim's left as he faces it is (cos, −sin) of that heading: its way along the baseline.
  const rimLeft = -Math.sin(facing(p, rim.x, rim.z));
  const beside = Math.abs(rimLeft) < tuning.beside;
  let way: number;
  if (Math.abs(p.moveVZ) >= tuning.alongSpeed && Math.abs(p.moveVZ) > Math.abs(p.moveVX)) {
    way = Math.sign(p.moveVZ);
    if (!beside) side = way * rimLeft > 0 ? 1 : -1;
  } else way = beside ? Math.sign(rim.z - p.z) || side : Math.sign(side * rimLeft);
  return { heading: way > 0 ? 0 : Math.PI, side };
}
/** A shot begins on the shot button or a held right stick, before any turn or meter. */
function beginShot(i: number, kind: ShotKind, input: 'button' | 'stick', side: -1 | 0 | 1 = 0) {
  const p = duel.players[i];
  p.charge = 0;
  p.greenStart = GREEN_START;
  p.greenEnd = GREEN_END;
  p.shotHold = 0;
  p.shotInput = input;
  p.shotKind = kind;
  p.layupSide = side;
  p.driveDunk = false;
  p.pathShut = false;
  p.move = null;
  // He rises out of a jab still playing: its foot fades back under him.
  p.jab = 0;
}
/**
 * The recording of a move takes him: a hook, the floater or a layup's two steps with the ball
 * in his hands, the step-back on one bounce of it. A layup straight in plays the recording of
 * the hand with the ball; one along the baseline the hand on the side of the rim its steps go
 * to, its left hand to the rim's left.
 */
function startShotMove(i: number, kind: Exclude<ShotKind, 'jumper'>) {
  const p = duel.players[i];
  const baseline = isLayup(kind) && p.layupSide ? baselineLayup(p, p.layupSide) : null;
  if (baseline) p.layupSide = baseline.side;
  const hand = baseline?.side ?? (duel.ballControl.owner === i ? duel.ballControl.hand : p.hand);
  if (duel.ballControl.owner === i) cancelDribbleSkill(duel.ballControl);
  if (p.mode === 'post') p.mode = 'idle';
  p.jab = 0;
  p.move = startMove(
    p,
    isLayup(kind) ? layupClip(kind, hand) : kind,
    rim,
    baseline?.heading ?? null,
  );
  p.move.pace = layupPace(i);
  if (kind !== 'stepBack') {
    p.handling = 'hold';
    return;
  }
  // From his hand to the floor and back, under the two steps back.
  if (p.handling === 'dribble' && duel.ballControl.owner === i) restartBounce(duel.ballControl);
  else {
    p.handling = 'dribble';
    duel.dribbles++;
  }
  sound('dribble');
}
/**
 * One tick of a held shot. A rim behind him is turned to first (never for a hook or a layup:
 * those turn him themselves). Then the classic shot fills the meter, or a filmed move starts
 * and its recording rises with the meter, a layup's after its two steps.
 */
function holdShot(i: number, dt: number) {
  const p = duel.players[i];
  // A new shot starts from his hands: the fake is over.
  p.fake = null;
  updateGreen(i);
  // Whether a man has shut his way to the rim, kept up through the shot.
  wayOpen(i);
  // A shot cuts a turn on the stance button short; its own turn to the rim it waits for.
  if (p.shotPivot && !p.shotPivot.shot) p.shotPivot = null;
  if (p.shotPivot) {
    p.shotHold = 0;
    return;
  }
  const move = p.move;
  if (move) {
    if (move.phase === 'raise') {
      p.charge = Math.min(c.shots.raiseDuration, p.charge + dt * move.pace);
      move.time = raiseTime(move, p.charge);
      // Held on to the top of its raise or the end of the meter he cannot hang there: the shot
      // goes up by itself.
      if (move.time >= moveTiming(move.clip, move.rate).set || p.charge >= c.shots.raiseDuration)
        heldThrough(i);
    }
    return;
  }
  if (p.charge === 0 && !isHook(p.shotKind) && !isLayup(p.shotKind) && rimBehind(p)) {
    // A button tap stays a tap (a smash needs three); a held stick has waited already.
    p.shotHold += dt;
    if (p.shotInput === 'stick' || p.shotHold >= c.shots.minHold) startShotPivot(i);
    return;
  }
  if (p.shotKind !== 'jumper') {
    // A tap of the shot button stays a tap (a smash needs three); a held stick has waited.
    if (p.shotInput === 'button') {
      p.shotHold += dt;
      if (p.shotHold < c.shots.minHold) return;
    }
    if (drivingIn(i)) return;
    startShotMove(i, p.shotKind);
    return;
  }
  // The meter turns him to the rim; the post would keep his back to it.
  if (p.mode === 'post') p.mode = 'idle';
  p.charge = Math.min(c.shots.raiseDuration, p.charge + dt);
}
/** A shot fake: up with the ball and straight back down, nothing thrown. A CPU defender close
 * enough may bite and freeze for a moment, as on a jab. */
function shotFake(i: number) {
  const p = duel.players[i],
    o = duel.players[1 - i];
  // The ball goes on up to his forehead and straight back down, from where he let go.
  p.fake = { time: 0, from: p.charge };
  p.charge = 0;
  p.shotHold = 0;
  p.shotPivot = null;
  p.move = null;
  p.shotKind = 'jumper';
  p.handling = 'hold';
  duel.fakes++;
  sound('post');
  const cpuDefender = 1 - i === 1 && !duel.p2Human && !!bodies.players[1 - i];
  const canBite = o.mode !== 'down' && o.mode !== 'stun' && o.mode !== 'dunk' && o.bite <= 0;
  if (
    cpuDefender &&
    canBite &&
    dist(p, o) < c.handling.jabFakeRange &&
    random() < c.handling.biteChance
  ) {
    o.bite = c.handling.jabBite;
    o.biteX = o.biteZ = 0;
    duel.bites++;
    say(
      p.legend === 'shaq' ? 'Pump fake. Chuck left the building.' : 'Pump fake. Shaq bought it.',
      i,
    );
  } else if (duel.time > duel.messageUntil - 1)
    say(i === 0 ? 'Pump fake. Just checking the paperwork.' : 'CPU pump fake. Stay down.', i);
}
/** He lets go of the shot: from the green on the ball flies, before it he only faked it. */
function releaseShot(i: number) {
  const p = duel.players[i];
  const move = p.move;
  p.shotHold = 0;
  p.shotInput = null;
  // Only the ball in his hands can go up or be faked; a shot already away is not his to stop.
  if (duel.owner !== i || duel.ballState !== 'held') {
    p.charge = 0;
    return;
  }
  // Let go during the steps (a step-back's, a layup's two), he finishes them and keeps the ball.
  if (move?.phase === 'steps') return;
  updateGreen(i);
  if (p.charge >= p.greenStart) shoot(i);
  else if (p.charge >= c.shots.minHold || move) shotFake(i);
  else p.charge = 0;
}
/** A shot knocked off him before it went up: nothing thrown, and the stick must let go first. */
function dropShot(p: Fighter) {
  p.charge = 0;
  p.shotHold = 0;
  p.shotPivot = null;
  p.move = null;
  p.shotKind = 'jumper';
  p.shotInput = null;
  p.handling = 'hold';
}
const moveVelocity = { x: 0, z: 0 },
  moveSample = createMoveSample();
/** The steps before a shot and its follow-through run on their own clock; a raise follows the
 * meter. */
function advanceMove(p: Fighter, dt: number) {
  const move = p.move!;
  const timing = moveTiming(move.clip, move.rate);
  if (move.phase === 'steps') {
    move.time = Math.min(timing.start, move.time + dt * move.rate * move.pace);
    if (isStepBack(move.clip)) {
      // One bounce: back in his hand, he gathers it for the shot.
      if (p.handling === 'dribble' && move.elapsed >= c.ballControl.period) p.handling = 'hold';
      if (move.time >= timing.start) {
        p.move = null;
        p.shotKind = 'jumper';
        p.handling = 'hold';
      }
    } else if (move.time >= timing.start) {
      // Two steps in with the ball: still held, it rises with the meter; let go, he stops on them.
      if (p.shotInput !== null) move.phase = 'raise';
      else {
        p.move = null;
        p.shotKind = 'jumper';
      }
    }
  } else if (move.phase === 'release') {
    move.time = Math.min(timing.end, move.time + dt * releaseRate(move.clip) * move.pace);
    if (move.time >= timing.end) p.move = null;
  }
}
/** The ball of a filmed move in his hands, while it is his: not under the step-back's bounce. */
const filmedMoveBall = (p: Fighter) =>
  p.move && p.move.phase !== 'release' && !(p.move.phase === 'steps' && isStepBack(p.move.clip))
    ? moveBall(p.move, moveSample, p.legend)
    : null;
/** A layup gathers the ball into the recording's hands from its first step. */
const gatheredMove = (p: Fighter) => p.move !== null && isLayup(moveFamily(p.move.clip));
const jabCarry: JabOffsets = { hipsLeft: 0, hipsAhead: 0, footLeft: 0, footAhead: 0 };
/**
 * The spot the ball is carried from during a jab: held, it goes with his hips; dribbled, it
 * bounces as far ahead as the foot that steps out, so his hand is in front of that foot.
 */
function jabBody(p: Fighter, body: PassPoint): PassPoint {
  const reach = jabReach(p.jab);
  if (reach === 0) return body;
  const step = jabOffsets(reach, p.jabFoot, jabCarry);
  const ahead = p.handling === 'dribble' ? step.footAhead : step.hipsAhead;
  const sin = Math.sin(p.angle),
    cos = Math.cos(p.angle);
  return {
    x: body.x + step.hipsLeft * cos + ahead * sin,
    y: body.y,
    z: body.z - step.hipsLeft * sin + ahead * cos,
  };
}
/** Player capsules a newly solid (loose/scored) ball is pushed out of. */
const BALL_CLEARANCE = {
  players: bodies.players,
  halfHeight: c.physics.halfHeight,
  radius: c.physics.radius,
  ballRadius: c.ball.radius,
};
const rampTarget = { x: 0, z: 0 },
  rampOut = { x: 0, z: 0 };
/**
 * CPU defensive orientation (null = face the direction of travel). A human defender faces
 * where he walks, or the opponent from the stance he chose.
 * - denial during an inbound: chest on the assigned receiver, opened toward the ball by
 *   `denyBallBias`, so the denying arm is in the lane (the back is not forced to the ball);
 * - on-ball: square up to the ball handler inside `guardRange`.
 */
function defensiveFacing(i: number): number | null {
  if (!bodies.players[1 - i] || isHumanPlayer(i)) return null;
  const p = duel.players[i],
    o = duel.players[1 - i];
  if ((duel.ballState === 'inbound' || duel.ballState === 'pass') && i !== duel.inboundOwner) {
    const toX = o.x - p.x,
      toZ = o.z - p.z,
      toL = Math.hypot(toX, toZ) || 1;
    const bX = duel.ball.x - p.x,
      bZ = duel.ball.z - p.z,
      bL = Math.hypot(bX, bZ) || 1;
    const bias = c.defense.denyBallBias;
    return Math.atan2(toX / toL + (bX / bL) * bias, toZ / toL + (bZ / bL) * bias);
  }
  if (
    !p.defenseReleased &&
    duel.ballState === 'held' &&
    duel.owner === 1 - i &&
    dist(p, o) < c.defense.guardRange
  )
    return facing(p, o.x, o.z);
  return null;
}
/** Off-ball low stance against the current ball handler, distinct from an offensive post-up. */
function isLowDefender(slot: number) {
  return duel.players[slot].mode === 'post' && duel.ballState === 'held' && duel.owner === 1 - slot;
}
/**
 * The opponent of `slot` meets a drive along (nx, nz), the unit line from `slot` to him, set:
 * taking a charge, his forearm bar on the driver, low in his stance and square to him, or, with
 * the ball in `slot`'s hands, having closed his way to the rim, his hands up or down. A back-down
 * in the post keeps its own rules.
 */
function setAgainst(slot: number, nx: number, nz: number) {
  const o = duel.players[1 - slot];
  return (
    o.chargeStance ||
    barOn(1 - slot) ||
    (isLowDefender(1 - slot) &&
      -Math.sin(o.angle) * nx - Math.cos(o.angle) * nz >= c.defense.hands.pushMinFacing) ||
    (duel.owner === slot &&
      duel.ballState === 'held' &&
      duel.players[slot].mode !== 'post' &&
      closesPath(slot))
  );
}
/** The forearm bar of `slot`, resting or pushing, is measured on the other player's suit. */
function barOn(slot: number) {
  const p = duel.players[slot];
  if (p.defenseHands !== 'brace' && p.defenseHands !== 'forearm') return false;
  const gap = currentForearmGap(slot, p.defenseHands);
  return gap !== null && gap <= c.defense.hands.forearmContactTolerance;
}
/** Bodies touch once their torsos meet, give or take a thin skin. */
const touching = (gap: number) => gap <= c.defense.hands.bodyContactSkin;
/**
 * From the ball `slot` holds out in front of him (solid to the other torso) to the other man's
 * torso, across the floor: Infinity when he holds none, or it is above or below that torso.
 */
function heldBallGap(slot: number) {
  const p = duel.players[slot],
    o = duel.players[1 - slot];
  if (duel.owner !== slot || duel.ballState !== 'held' || p.handling !== 'hold') return Infinity;
  const torso = c.physics.torso[o.legend],
    { x, y, z } = duel.ball,
    r = c.ball.radius;
  if (y + r < torso.bottom || y - r > torso.top) return Infinity;
  const half = torso.halfWidth - torso.halfDepth,
    ux = Math.cos(o.angle),
    uz = -Math.sin(o.angle);
  const along = clamp((x - o.x) * ux + (z - o.z) * uz, -half, half);
  return Math.hypot(x - o.x - ux * along, z - o.z - uz * along) - torso.halfDepth - r;
}
/**
 * Whether `slot`, low on the man with the ball, has support on him this step: touching him
 * behind his back or before his chest, not off at a shoulder, with the stick mostly into him.
 * A step clearly along him or back off him, a gap opening, a jump or the ball changing hands
 * ends it; resting the stick he keeps it. The ways in and out differ a little, so it holds.
 */
function supportHeld(slot: number, gap: number, direction: PointXZ, stick: number) {
  const p = duel.players[slot],
    o = duel.players[1 - slot];
  if (freeMovement() || !bodies.players[1 - slot] || !isLowDefender(slot)) return false;
  if (!p.jump.grounded || !o.jump.grounded) return false;
  const { support } = c.defense;
  const held = p.supported;
  if (gap > c.defense.hands.bodyContactSkin + (held ? support.releaseGap : 0)) return false;
  // How far off the middle of his back or chest he is, along the man's shoulders.
  const angle = stepAngles[1 - slot];
  const off = Math.abs((p.x - o.x) * Math.cos(angle) - (p.z - o.z) * Math.sin(angle));
  if (off > (held ? support.exitOffset : support.enterOffset)) return false;
  if (stick <= c.player.minMove) return held;
  const square = squareOn(slot, { gap, nx: 0, nz: 0 });
  const into =
    (direction.x * square.nx + direction.z * square.nz) /
    (Math.hypot(direction.x, direction.z) || 1);
  return into >= Math.cos((held ? support.exitAngle : support.enterAngle) * (Math.PI / 180));
}
/** Signed turn from `from` to `to`, the short way round. */
const turnBetween = (from: number, to: number) =>
  Math.atan2(Math.sin(to - from), Math.cos(to - from));
/**
 * Whether human `slot`, upright and close to the man with the ball, guards him: between him
 * and the rim the chest stays on the man while the stick walks him back or along; with the man
 * between him and the rim he faces where he goes. It is read from where he stands round the man
 * on the man's way to the rim. The ways in and out differ, so a few centimetres beside him never
 * turn him round, and with the man under the rim the last reading holds.
 */
function updateGuard(slot: number) {
  const p = duel.players[slot],
    o = duel.players[1 - slot];
  if (
    !isHumanPlayer(slot) ||
    freeMovement() ||
    !bodies.players[1 - slot] ||
    duel.ballState !== 'held' ||
    duel.owner !== 1 - slot ||
    dist(p, o) >= c.defense.guardRange
  ) {
    p.guarding = false;
    return;
  }
  const { enter, exit, nearRim } = c.defense.guardFacing;
  const toRimX = rim.x - o.x,
    toRimZ = rim.z - o.z,
    toRim = Math.hypot(toRimX, toRimZ);
  if (toRim < nearRim) return;
  const fromX = p.x - o.x,
    fromZ = p.z - o.z;
  const between = (fromX * toRimX + fromZ * toRimZ) / ((Math.hypot(fromX, fromZ) || 1) * toRim);
  if (p.guarding ? between < exit : between > enter) p.guarding = !p.guarding;
}
/**
 * A human stepping into his stance close to the man with the ball: for a moment it squares him
 * up on him. Once an entry, never while the stance is held.
 */
function armStanceAssist(slot: number) {
  const p = duel.players[slot],
    o = duel.players[1 - slot];
  const { strength, range, duration } = c.defense.stanceAssist;
  p.assistUntil = -Infinity;
  if (strength <= 0 || !isHumanPlayer(slot) || freeMovement() || !bodies.players[1 - slot]) return;
  if (duel.ballState !== 'held' || duel.owner !== 1 - slot || dist(p, o) > range) return;
  p.assistUntil = duel.time + duration;
  p.assistBearing = facing(p, o.x, o.z);
}
/**
 * How fast `slot`'s move plays on top of its rate: a layup's two steps straight in, his body
 * free of the defender's (and of his forearm), go `openPace` quicker; leaning into him they
 * keep the filmed pace, as every other move does.
 */
function layupPace(slot: number) {
  if (!duel.players[slot].move?.squared) return 1;
  const contact = !!bodies.players[1 - slot] && (touching(bodyGap()) || barOn(1 - slot));
  return contact ? 1 : c.animation.moves.openPace;
}
/** A sprint or a back-down hits the body it meets; a plain walk only rubs against it. */
const forcefulDrive = (p: Fighter) => p.sprinting || p.mode === 'post';

/** A held forward stick pushes this opponent. Against a shot it still raises both hands. */
function forearmTargetAhead(slot: number) {
  if (freeMovement() || !bodies.players[1 - slot]) return false;
  const p = duel.players[slot],
    o = duel.players[1 - slot];
  if (duel.time - p.defensePushAt < c.defense.hands.pushDuration) return false;
  if (o.charge > 0 || o.mode === 'shoot' || o.mode === 'dunk' || o.mode === 'down') return false;
  const distance = dist(p, o);
  const ahead = (o.x - p.x) * Math.sin(p.angle) + (o.z - p.z) * Math.cos(p.angle);
  return (
    distance <= c.defense.hands.forearmRange && ahead >= distance * c.defense.hands.pushMinFacing
  );
}

function currentForearmGap(slot: number, mode: ForearmMode) {
  const actor = bodies.players[slot]?.translation();
  const opponent = bodies.players[1 - slot]?.translation();
  if (!actor || !opponent) return null;
  return measuredForearmGap(
    forearmContacts[slot],
    duel.time,
    {
      ...actor,
      y: actor.y - c.physics.halfHeight - c.physics.radius,
      angle: duel.players[slot].angle,
    },
    { ...duel.players[1 - slot], ...opponent },
    mode,
  );
}

/** Translate the last rendered hand offset by the body's exact current physics position. */
function receiverCatchTarget(slot: PlayerSlot, call: PassCall | null = null): PassPoint {
  const p = duel.players[slot];
  const body = bodies.players[slot]?.translation() ?? { x: p.x, y: c.physics.bodyY, z: p.z };
  return inboundCatchTarget(p.legend, body, p.angle, p.mode === 'post', call, {
    x: 0,
    y: 0,
    z: 0,
  });
}
/**
 * How far `slot` gets in `seconds` doing what he does now: his speed ramped toward what the
 * stick asks (on at a run, or braking to a stop with it let go), a push fading, the court's edge.
 */
function receiverTravel(slot: PlayerSlot, seconds: number) {
  const p = duel.players[slot];
  const stat = c.player[p.legend];
  const held = p.chargeStance || duel.time < p.staggerUntil;
  const intent = (!held && movementRequests[slot]?.worldVelocity) || { x: 0, z: 0 };
  const top =
    p.sprinting || Math.hypot(p.moveVX, p.moveVZ) > stat.speed + 1e-6
      ? stat.speed * c.movement.sprintMultiplier
      : stat.speed;
  const travel = rampTravel(
    { x: p.moveVX, z: p.moveVZ },
    intent,
    top,
    c.movement.accelTime,
    c.movement.brakeTime,
    seconds,
  );
  const fade = (1 - Math.exp(-c.physics.damping * seconds)) / c.physics.damping;
  const body = bodies.players[slot]?.translation() ?? { x: p.x, z: p.z };
  const { minX, maxX, minZ, maxZ } = level.bounds;
  return {
    x: clamp(body.x + travel.x + p.vx * fade, minX, maxX) - body.x,
    z: clamp(body.z + travel.z + p.vz * fade, minZ, maxZ) - body.z,
  };
}
/** RS left or right shows that hand; forward shows both up, or pushes with the forearm. */
const callOf = (hands: DefensiveHands): PassCall | null =>
  hands === 'left' || hands === 'right'
    ? hands
    : hands === 'up' || hands === 'forearm' || hands === 'push'
      ? 'up'
      : null;
/** The receiver shows where he wants the inbound; the throw follows it for a moment. */
function showPassCall(slot: number, call: PassCall | null) {
  const p = duel.players[slot];
  if (!call || duel.ballState !== 'inbound' || duel.inboundOwner !== slot) return;
  if (p.passCall !== call || duel.time - p.passCallAt > c.inbound.passing.callMemory)
    p.passCallSince = duel.time;
  p.passCall = call;
  p.passCallAt = duel.time;
}
/** The CPU asks over a defender right in front of him, or to the side he left open. */
function cpuPassCall(p: Fighter, o: Fighter): PassCall | null {
  if (dist(p, o) > c.inbound.aiCallRange) return null;
  const s = Math.sin(p.angle),
    cs = Math.cos(p.angle);
  const left = (o.x - p.x) * cs - (o.z - p.z) * s,
    ahead = (o.x - p.x) * s + (o.z - p.z) * cs;
  if (Math.abs(left) < c.inbound.aiCallFront) return ahead > 0 ? 'up' : null;
  return left > 0 ? 'right' : 'left';
}
/** The hand the receiver is showing, or showed within the last moment. */
export function freshPassCall(slot: number): PassCall | null {
  const p = duel.players[slot];
  return p.passCall && duel.time - p.passCallAt <= c.inbound.passing.callMemory ? p.passCall : null;
}
// ---------------------------------------------------------------- possession
function releaseOffensivePost(slot: number) {
  if (slot < 0 || !isHumanPlayer(slot)) return;
  const p = duel.players[slot];
  if (p.mode === 'post') p.mode = 'idle';
}
/** Catch / recovery: the ball is locked to the chest with both hands — no dribble yet. */
function gain(i: number, reason = 'catch-or-recovery') {
  const attacker = fixedAttacker();
  if (attacker !== null && i !== attacker) {
    inbound(attacker, 'practice-reset');
    return;
  }
  if (import.meta.env?.DEV)
    motionRecorder.event('possession.gained', { previousOwner: duel.owner }, { slot: i, reason });
  // An interception can end an offensive inbound seal without a loose-ball tick.
  const previousAttacker = duel.ballState === 'pass' ? duel.inboundOwner : duel.owner;
  if (previousAttacker !== i) releaseOffensivePost(previousAttacker);
  const p = duel.players[i];
  if (i === 0) takeReleasedMovements();
  duel.owner = i;
  duel.ballState = 'held';
  duel.ballControl.owner = -1;
  cancelDribbleSkill(duel.ballControl);
  duel.lastTouch = i;
  p.handling = 'hold';
  p.swipe = null;
  cancelHeldMovement(p);
  p.jab = 0;
  p.charge = 0;
  p.holdClock = 0;
  p.aiClock = 0;
  p.aiJab = random() < c.ai.jabChance;
  if (p.mode !== 'down' && p.mode !== 'stun' && p.mode !== 'dunk') p.mode = 'idle';
  duel.catches++;
  duel.pickups++;
  bodies.ball?.setGravityScale(0, true);
  bodies.ball?.setLinvel({ x: 0, y: 0, z: 0 }, true);
  syncBallCollision(bodies.ball, duel.ballState, BALL_CLEARANCE);
  sound('dribble');
}
/**
 * The ball goes loose from player `i`. Knocked away by a defender's swipe (`by`), it is slapped
 * down into the court past that defender on the swiping hand's side; the stripped man is off
 * balance a moment, and the defender goes after it: in his reach it is his, no button needed.
 */
function loose(i: number, reason = 'gameplay-release', by?: Fighter) {
  if (import.meta.env?.DEV)
    motionRecorder.event('possession.lost', { previousOwner: duel.owner }, { slot: i, reason });
  const attacker = fixedAttacker();
  if (attacker !== null) {
    inbound(attacker, 'practice-reset');
    return;
  }
  const p = duel.players[i];
  duel.lastTouch = i;
  duel.owner = -1;
  duel.ballState = 'loose';
  cancelDribbleSkill(duel.ballControl);
  syncBallCollision(bodies.ball, duel.ballState, BALL_CLEARANCE);
  duel.looseTimer = c.ball.pickupDelay;
  bodies.ball?.setGravityScale(1, true);
  if (by) {
    const knock = c.defense.swipe,
      // His left (+1) or right (−1) side, as the hand that swiped.
      side = by.swipe?.hand === 0 ? 1 : -1,
      tx = by.x + Math.cos(by.angle) * side * knock.knockSide,
      tz = by.z - Math.sin(by.angle) * side * knock.knockSide;
    const heading =
      Math.atan2(tx - duel.ball.x, tz - duel.ball.z) + (random() * 2 - 1) * knock.knockSpread;
    bodies.ball?.setLinvel(
      {
        x: Math.sin(heading) * knock.knockSpeed,
        y: -knock.knockDrop,
        z: Math.cos(heading) * knock.knockSpeed,
      },
      true,
    );
    p.strippedUntil = duel.time + knock.recover;
    by.chaseUntil = duel.time + knock.chase;
  } else
    bodies.ball?.setLinvel(
      {
        x: p.hand * c.ball.looseKick,
        y: c.ball.dropUpVelocity,
        z: c.ball.looseKick,
      },
      true,
    );
  p.charge = 0;
  p.mode = 'idle';
}
const FLOOR_PICKUP = c.ball.radius + 0.17;
/** Physical reach around the measured palm at the marker. Renderer timing never grants a catch. */
function pickupContact(p: Fighter) {
  const reach = CHARACTERS[p.legend].reach;
  return (
    duel.ball.y <= FLOOR_PICKUP &&
    Math.hypot(
      duel.ball.x - p.x - Math.sin(p.angle) * reach,
      duel.ball.z - p.z - Math.cos(p.angle) * reach,
      duel.ball.y - c.ball.radius,
    ) <=
      c.ball.radius + 0.09
  );
}
/** His back to `other`: the ball he holds is shielded from that side. */
const backTo = (p: Fighter, other: PointXZ) =>
  Math.sin(p.angle) * (other.x - p.x) + Math.cos(p.angle) * (other.z - p.z) < 0;
/**
 * One tick of the shot button in defense: a swipe at the attacker's ball, one hand at a time,
 * from above down onto it. A post-up exposes a low swipe from behind. A dribble is swiped at with the nearer hand; a held ball with the right hand,
 * then the left. Each swipe reaches the ball at `swipe.hit`; the next one waits `cooldown`
 * after it, and while he swipes he hardly moves. Further from the man with the ball than
 * `startReach` the button is only his hands up.
 */
function stepSwipe(i: number, pressing: boolean, dt: number) {
  const p = duel.players[i],
    o = duel.players[1 - i];
  const tuning = c.defense.swipe;
  const theirs = duel.owner === 1 - i && duel.ballState === 'held';
  if (!theirs || (p.swipeMark && duel.time - p.swipeMark.time > tuning.markFor)) p.swipeMark = null;
  if (
    p.swipe &&
    (p.chargeStance ||
      p.jump.phase !== 'grounded' ||
      duel.time < p.staggerUntil ||
      p.mode === 'stun' ||
      p.mode === 'down' ||
      p.mode === 'dunk')
  ) {
    p.swipe = null;
    p.swipeReadyAt = duel.time + tuning.cooldown;
    return;
  }
  if (p.swipe) {
    const previous = p.swipe.time;
    p.swipe.elapsed += dt;
    p.swipe.time = swipeTime(p.swipe.elapsed, p.swipe.contactAt);
    if (!p.swipe.hit && crossedEvent(p.swipe.id, 'handBallContact', previous, p.swipe.time)) {
      p.swipe.hit = true;
      if (theirs) swipeReaches(i);
    }
    if (p.swipe && p.swipe.time >= tuning.duration) {
      p.swipe = null;
      p.swipeReadyAt = duel.time + tuning.cooldown;
    }
  }
  if (!pressing || p.swipe || !theirs || duel.time < p.swipeReadyAt) return;
  // Out of reach of the man with the ball the button only puts his hands up.
  if (dist(p, o) > tuning.startReach) return;
  const behind = backTo(o, p);
  const id = stealId(o, behind, duel.ball.y);
  if (
    o.handling === 'hold' &&
    o.charge === 0 &&
    behind &&
    id !== 'stealMid' &&
    !o.fake &&
    !o.move &&
    o.mode !== 'shoot' &&
    duel.ball.y < c.player[o.legend].height - c.ball.foreheadOffset
  )
    return;
  const dribbling = o.handling === 'dribble' && o.charge === 0;
  let hand = p.swipeNext;
  if (dribbling) {
    // The hand on the ball's side of him.
    const left = (duel.ball.x - p.x) * Math.cos(p.angle) - (duel.ball.z - p.z) * Math.sin(p.angle);
    hand = left > 0 ? 0 : 1;
  } else p.swipeNext = p.swipeNext === 1 ? 0 : 1;
  const contactAt =
    dribbling && duel.ballControl.owner === 1 - i && !duel.ballControl.skill
      ? dribbleContactTime(duel.ballControl.phase)
      : tuning.hit;
  p.swipe = { id, hand, time: 0, elapsed: 0, contactAt, hit: false };
  if (!isHumanPlayer(i)) p.steal = 0;
}
/**
 * A swipe that only tipped the ball: it comes back into the attacker's hands, a dribble slapped
 * into the floor and up again, a shot knocked off him before it went up. He is off balance a
 * moment, his upper body thrown back along the slap.
 */
function tipped(i: number, by: Fighter) {
  const o = duel.players[i];
  duel.tips++;
  if (o.charge > 0 || o.move || o.shotInput !== null || o.shotPivot) dropShot(o);
  if (o.handling === 'dribble' && duel.ballControl.owner === i) restartBounce(duel.ballControl);
  o.staggerUntil = duel.time + c.defense.swipe.tipStagger;
  o.staggerYaw = o.angle;
  o.nudgedAt = duel.time;
  o.nudgeYaw = Math.atan2(o.x - by.x, o.z - by.z);
  sound('touch');
  if (fixedAttacker() === null) say('Tipped. He kept the paperwork.');
}
/**
 * A swipe reaches the ball, if it is within his reach. A ball raised for a shot is slapped
 * down at its height and may go loose. A dribble goes loose on the second swipe at the same
 * hand and spot: the first only marks them, and the attacker who moves the ball or changes
 * hands is safe. A held ball facing him is ripped as rarely as ever. Knocked out of his hands,
 * half the time it only comes back to him; the other half it is slapped away into the court.
 */
function swipeReaches(i: number) {
  const p = duel.players[i],
    o = duel.players[1 - i];
  const tuning = c.defense.swipe;
  if (dist(p, duel.ball) > tuning.reach || !canSwipe(p, duel.ball)) return;
  if (!isHumanPlayer(i)) {
    if (
      o.charge === 0 &&
      o.mode !== 'post' &&
      dist(p, o) < c.ai.stealRange &&
      random() < c.ai.stealChance * (o.handling === 'hold' ? c.handling.holdStealFactor : 1)
    ) {
      duel.steals++;
      loose(1 - i, 'steal');
      if (fixedAttacker() === null) say('Hostile acquisition. Loose ball!');
    }
    return;
  }
  let stripped: boolean;
  if (o.charge > 0) stripped = random() < tuning.shotSlapChance;
  else if (o.handling === 'dribble') {
    const mark = p.swipeMark,
      hand = duel.ballControl.hand;
    stripped =
      mark !== null &&
      mark.hand === hand &&
      Math.hypot(duel.ball.x - mark.x, duel.ball.z - mark.z) <= tuning.moved;
    if (!stripped) p.swipeMark = { hand, x: duel.ball.x, z: duel.ball.z, time: duel.time };
  } else
    stripped =
      (!backTo(o, p) || (p.swipe?.id === 'stealMid' && o.mode === 'post')) &&
      random() < c.ai.stealChance * c.handling.holdStealFactor;
  if (!stripped) return;
  p.swipeMark = null;
  if (random() < tuning.keepChance) {
    tipped(1 - i, p);
    return;
  }
  duel.steals++;
  loose(1 - i, 'steal', p);
  if (fixedAttacker() === null) say('Hostile acquisition. Loose ball!');
}
type InboundReason = 'start' | 'score' | 'oob' | 'violation' | 'practice-reset';
/** Ball to the left-sideline spot; POSITIONING starts, then the PASS_WINDOW. */
function inbound(owner: number, reason: InboundReason) {
  for (const p of duel.players) {
    p.pickup = null;
    p.swipe = null;
  }
  if (soloPractice()) {
    gain(0, 'solo-restart');
    sound('whistle');
    say('Next shot. Your ball.');
    return;
  }
  const attacker = fixedAttacker();
  owner = attacker ?? owner;
  if (attacker !== null) duel.inboundPass = null;
  duel.owner = -1;
  duel.inboundOwner = owner;
  duel.ballState = 'inbound';
  duel.inboundStage = 'position';
  duel.inboundClock = c.inbound.positionTime;
  // CPU inbounder decides when it will pass; now and then it dawdles into a violation
  duel.aiPassAt =
    attacker === null && random() < c.inbound.aiLateChance
      ? c.inbound.passWindow + 1
      : c.inbound.aiPassMin + random() * (c.inbound.aiPassMax - c.inbound.aiPassMin);
  duel.players.forEach((p) => {
    p.charge = 0;
    p.stanceContest = false;
    p.passCall = null;
    p.handling = 'hold';
    cancelHeldMovement(p);
    if (p.mode === 'contest' || p.mode === 'shoot' || p.mode === 'post') p.mode = 'idle';
  });
  bodies.ball?.setGravityScale(0, true);
  syncBallCollision(bodies.ball, duel.ballState, BALL_CLEARANCE);
  bodies.ball?.setTranslation(level.inbound, true);
  bodies.ball?.setLinvel(
    {
      x: 0,
      y: 0,
      z: 0,
    },
    true,
  );
  if (import.meta.env?.DEV)
    motionRecorder.event('inbound.started', { owner, reason, clock: duel.inboundClock });
  const who = owner === 0 ? 'Your' : 'CPU';
  if (reason === 'oob') say(`Out of bounds. ${who} ball — fight for position.`);
  else if (reason === 'violation') say(`5-SECOND VIOLATION. ${who} ball now.`);
  else if (reason === 'practice-reset')
    say(`Next attempt. ${owner === 0 ? 'Your' : 'CPU'} ball from the sideline.`);
  else if (reason === 'score') say(`${who} inbound. Five seconds to get open.`);
  else say(`${who} inbound. Get open.`);
  sound('whistle');
}
/** The ball waits on the floor at the spot; the inbounder throws it in from overhead. */
const INBOUND_RELEASE = { ...level.inbound, y: c.inbound.passing.releaseHeight };
const inboundPassController = createInboundPassController({
  runtime: duel,
  bodies,
  config: c,
  source: INBOUND_RELEASE,
  court: PASS_COURT,
  getCatchTarget: receiverCatchTarget,
  getPassCall: freshPassCall,
  getReceiverTravel: receiverTravel,
  onPossession: (slot, intercepted) => {
    if (intercepted) duel.interceptions++;
    gain(slot, intercepted ? 'interception' : 'inbound-catch');
    if (intercepted && fixedAttacker() !== null) return;
    const call = duel.inboundPass?.call ?? null;
    say(
      intercepted
        ? 'INTERCEPTED. Read the passing lane.'
        : call === 'up'
          ? 'Caught over the top.'
          : call
            ? `Caught at the ${call} hand.`
            : 'Caught. Two hands, chest high.',
      slot,
    );
  },
  onMessage: say,
  onLaunch: () => sound('swish'),
  onDeflection: () => sound('rim'),
  onOutOfBounds: () => inbound(1 - duel.lastTouch, 'oob'),
});

/** Runs after each actual Rapier substep, before another step can overwrite the contact. */
export function afterDuelPhysicsStep(world: World): void {
  if (!isSimulationRunning()) return;
  // Charge open sprint for travel that the solver allowed, including the acceleration ramp.
  // Clipping the sample to the playable bounds ignores the overshoot that gets snapped back.
  const { minX, maxX, minZ, maxZ } = level.bounds;
  duel.players.forEach((p, i) => {
    const body = bodies.players[i];
    if (!body || !p.sprinting) return;
    const speed = Math.hypot(p.moveVX, p.moveVZ);
    if (speed === 0) return;
    const { x, z } = body.translation();
    const dx = clamp(x, minX, maxX) - clamp(p.x, minX, maxX);
    const dz = clamp(z, minZ, maxZ) - clamp(p.z, minZ, maxZ);
    const travel = clamp((dx * p.moveVX + dz * p.moveVZ) / speed, 0, speed * world.timestep);
    p.energy = Math.max(0, p.energy - travel * (c.player.energyMax / c.movement.sprintDistance));
    if (p.energy === 0) p.sprintExhausted = true;
  });
  if (freeMovement()) {
    if (import.meta.env?.DEV) motionAudit.physics(world, duel, bodies);
    return;
  }
  const passReceiver = duel.ballState === 'pass' ? duel.inboundOwner : -1;
  inboundPassController.afterPhysicsStep(world);
  if (duel.ballState === 'loose') releaseOffensivePost(passReceiver);
  const point = bodies.ball?.translation();
  if (point) {
    if (
      duel.ballState === 'held' &&
      duel.ballControl.mode === 'dribble' &&
      duel.ballControl.floorEvent
    ) {
      duel.ballControl.floorContacts++;
      duel.ballControl.lastFloorY = point.y;
    }
    duel.ball.x = point.x;
    duel.ball.y = point.y;
    duel.ball.z = point.z;
  }
  if (import.meta.env?.DEV) motionAudit.physics(world, duel, bodies);
}
/**
 * The jump button goes up only to block or for a ball in the air: on the ball's holder, at a
 * shot or a pass, or for a loose ball above a standing pickup. Never with the ball in his own
 * hands. Free movement has no ball in play: there it always jumps.
 */
function jumpForBall(i: number) {
  if (freeMovement()) return true;
  if (duel.ballState === 'held') return duel.owner === 1 - i;
  if (duel.ballState === 'shot' || duel.ballState === 'smash' || duel.ballState === 'pass')
    return true;
  return duel.ballState === 'loose' && duel.ball.y >= c.ball.pickupHeight;
}
/**
 * A jump at the man with the ball, or at his shot on its way up: a block. It takes half his
 * energy, so he still gets about after it, and he only goes up for one with his legs fresh.
 */
function isBlockJump(i: number) {
  if (freeMovement()) return false;
  if (duel.ballState === 'held') return duel.owner === 1 - i;
  return (
    duel.ballState === 'shot' &&
    duel.flight.shooter === 1 - i &&
    duel.flight.t < duel.flight.duration / 2
  );
}
/**
 * Jab step: a quick fake, one foot out ahead and back while the other stays down. Flicked to
 * his left or right, the foot on that side steps; ahead or back, the right foot. A nearby CPU
 * defender may bite on it, toward the flick.
 */
function jab(i: number, wx: number, wz: number) {
  const p = duel.players[i],
    o = duel.players[1 - i];
  const l = Math.hypot(wx, wz) || 1;
  p.jab = c.handling.jabDuration;
  p.jabX = wx / l;
  p.jabZ = wz / l;
  p.jabFoot = jabFoot(p.angle, p.jabX, p.jabZ);
  duel.jabs++;
  sound('post');
  const cpuDefender = 1 - i === 1 && !duel.p2Human;
  const canBite = o.mode !== 'down' && o.mode !== 'stun' && o.mode !== 'dunk' && o.bite <= 0;
  if (
    cpuDefender &&
    canBite &&
    dist(p, o) < c.handling.jabFakeRange &&
    random() < c.handling.biteChance
  ) {
    o.bite = c.handling.jabBite;
    o.biteX = p.jabX;
    o.biteZ = p.jabZ;
    duel.bites++;
    say(
      p.legend === 'shaq'
        ? 'Jab step. Chuck bit like a buffet.'
        : 'Jab step. Shaq bought it retail.',
      i,
    );
  } else if (duel.time > duel.messageUntil - 1) {
    say(i === 0 ? 'Jab step. Testing the waters.' : 'CPU jab. Don’t bite.', i);
  }
}
function flop(i: number) {
  const p = duel.players[i];
  if (p.cooldown > 0 || p.mode === 'down') return;
  p.mode = 'down';
  p.fallBackward = true;
  p.timer = c.player.downDuration;
  p.energy = Math.max(0, p.energy - c.player.flopCost);
  p.charge = 0;
  duel.flops++;
  if (duel.owner === i) loose(i, 'flop');
  p.mode = 'down';
  impact(p, true);
  say(i === 0 ? 'Taking a business trip.' : 'Chuck: “I meant to do that.”', i);
}
function smash(i: number) {
  const p = duel.players[i],
    o = duel.players[1 - i];
  if (!bodies.players[1 - i] || duel.owner !== i || dist(p, o) > c.ball.smashRange) return;
  duel.smashes++;
  p.energy = Math.max(0, p.energy - c.player.smashCost);
  p.charge = 0;
  p.mode = 'idle';
  o.mode = 'stun';
  o.timer = c.player.stunDuration;
  const d = dist(p, o) || 1;
  o.vx = ((o.x - p.x) / d) * c.ball.smashImpulse;
  o.vz = ((o.z - p.z) / d) * c.ball.smashImpulse;
  duel.ballState = 'smash';
  const release = bodies.ball?.translation() ?? duel.ball;
  duel.flight = {
    ...duel.flight,
    sx: release.x,
    sy: release.y,
    sz: release.z,
    tx: o.x,
    ty: c.ball.smashTargetHeight,
    tz: o.z,
    t: 0,
    duration: c.ball.smashReturn,
    shooter: i,
    blockAt: Infinity,
    accuracy: 1,
  };
  impact(o, true);
  say('Special delivery. No signature needed.', i);
}
/**
 * Both his hands up over his head, as the model shows them: the right stick's raised hands, the
 * shot button held low in his stance, or a CPU defender contesting. Not a forearm on the man,
 * arms spread wide, a push or a swipe at the ball, and only standing on the floor.
 */
function handsOverhead(slot: number) {
  const p = duel.players[slot];
  if (p.jump.phase !== 'grounded' || p.swipe) return false;
  if (p.mode === 'down' || p.mode === 'stun' || p.mode === 'dunk') return false;
  const pushAge = duel.time - p.defensePushAt;
  const pushing = pushAge >= 0 && pushAge < c.defense.hands.pushDuration;
  return (
    hasRaisedDefensiveHands(shownDefensiveHands(p, pushing)) ||
    (!isHumanPlayer(slot) && p.mode === 'contest')
  );
}
/**
 * Where a defender stands (as the step began) against a shot from `p`: 1 ahead of him, close to
 * his line to the rim and within reach; less wide of the line or further off; nothing behind
 * him, well wide of the line or out of reach. Being near him is no defense on its own.
 */
function contestPosition(g: GuardView, p: PointXZ) {
  const tuning = c.shots.contest;
  const dx = rim.x - p.x,
    dz = rim.z - p.z,
    length = Math.hypot(dx, dz) || 1;
  const ox = g.x - p.x,
    oz = g.z - p.z;
  if (ox * dx + oz * dz <= 0) return 0;
  const aside = Math.abs(ox * dz - oz * dx) / length;
  const line = clamp((tuning.offLine - aside) / (tuning.offLine - tuning.inLine), 0, 1);
  const reach = clamp(
    (tuning.reach - Math.hypot(ox, oz)) / (tuning.reach - tuning.fullReach),
    0,
    1,
  );
  return line * reach;
}
/** How square his chest was to the shooter as the step began: in full within 45°, none side-on. */
function contestFacing(g: GuardView, p: PointXZ) {
  const distance = Math.hypot(p.x - g.x, p.z - g.z) || 1;
  const toward = (Math.sin(g.angle) * (p.x - g.x) + Math.cos(g.angle) * (p.z - g.z)) / distance;
  return clamp(toward / c.shots.contest.facing, 0, 1);
}
/**
 * Defense from the floor on `i`'s shot, 0 to 1: both hands up over his head as the model shows
 * them, up in time (in full `contest.raise` before the ball leaves, nothing raised as it goes),
 * square in front of the shooter on his way to the rim and within reach. Arms spread, a forearm
 * in his back, a swipe at the ball or a man behind him count nothing.
 */
function groundContest(i: number) {
  const g = stepGuards[1 - i];
  if (!bodies.players[1 - i] || g.out || g.phase !== 'grounded' || g.raisedSince === null) return 0;
  const p = duel.players[i];
  const timing = clamp((duel.time - g.raisedSince) / c.shots.contest.raise, 0, 1);
  return timing * contestPosition(g, p) * contestFacing(g, p);
}
/** A defender going up as `i` shoots, crouching for it or in the air: where he stands, 0 to 1. */
function jumpPressure(i: number) {
  const g = stepGuards[1 - i];
  if (!bodies.players[1 - i] || g.out) return 0;
  if (g.phase !== 'preparation' && g.phase !== 'airborne') return 0;
  return contestPosition(g, duel.players[i]);
}
/** Anything of a defense on `i`'s shot as it stands: hands up in his way, or a jump there. */
function defended(i: number) {
  const g = stepGuards[1 - i];
  if (!bodies.players[1 - i] || g.out) return false;
  const p = duel.players[i];
  if (g.phase === 'preparation' || g.phase === 'airborne') return contestPosition(g, p) > 0;
  return g.raisedSince !== null && contestPosition(g, p) * contestFacing(g, p) > 0;
}
/**
 * A defender who goes up in the way of a shot as the ball leaves the shooter's hands: how well he
 * stands in it (1 square on the line from the ball to the rim, close to it; 0 off it or behind
 * the ball) and how well his jump is timed (1 well up in the air at the release; less still
 * crouching for it, barely off the floor, or coming down). Up in the air square in its way he
 * blocks it.
 */
function jumpContest(o: GuardView, ball: PointXZ) {
  const tuning = c.shots.jumpBlock;
  if (o.out) return { inWay: 0, timing: 0, block: false };
  const dx = rim.x - ball.x,
    dz = rim.z - ball.z,
    length = Math.hypot(dx, dz) || 1;
  const ox = o.x - ball.x,
    oz = o.z - ball.z;
  const along = (ox * dx + oz * dz) / length,
    aside = Math.abs(ox * dz - oz * dx) / length;
  const inWay = along > 0 && along <= tuning.along ? clamp(1 - aside / tuning.aside, 0, 1) : 0;
  const jump = o;
  const timing =
    jump.phase === 'airborne'
      ? jump.height >= tuning.height
        ? 1
        : tuning.lowTiming
      : jump.phase === 'preparation'
        ? tuning.crouchTiming
        : jump.phase === 'landing'
          ? tuning.landingTiming
          : 0;
  return { inWay, timing, block: timing === 1 && inWay >= tuning.inWay };
}
/**
 * The green of the shot he holds. A layup close to the rim with nobody near him has it wider
 * both ways: earlier, so a quick release still goes up, and later.
 */
function updateGreen(i: number) {
  const p = duel.players[i],
    o = duel.players[1 - i],
    open = c.shots.openLayup;
  const wide =
    isLayup(p.shotKind) &&
    dist(p, rim) < open.range &&
    (!bodies.players[1 - i] || (dist(p, o) > open.clear && !defended(i)));
  p.greenStart = wide ? GREEN_START - open.early : GREEN_START;
  p.greenEnd = wide ? GREEN_END + open.late : GREEN_END;
}
/**
 * The defender has closed `i`'s way to the rim, as the step began: set (on the floor, not
 * running, his chest to the man), ahead of him within `driveDunk.lane` of his line to the rim
 * and short of it. Hands up or down. A man behind him, wide of the line, past the rim or still
 * running back has not, however close he is.
 */
function closesPath(i: number) {
  const g = stepGuards[1 - i];
  if (!bodies.players[1 - i] || g.out || g.phase !== 'grounded' || g.sprinting) return false;
  const p = duel.players[i];
  const dx = rim.x - p.x,
    dz = rim.z - p.z;
  const t = ((g.x - p.x) * dx + (g.z - p.z) * dz) / (dx * dx + dz * dz || 1);
  if (t <= 0 || t > 1) return false;
  if (Math.hypot(g.x - p.x - dx * t, g.z - p.z - dz * t) > c.shots.driveDunk.lane) return false;
  const distance = Math.hypot(p.x - g.x, p.z - g.z) || 1;
  const toward = (Math.sin(g.angle) * (p.x - g.x) + Math.cos(g.angle) * (p.z - g.z)) / distance;
  return toward >= c.defense.hands.pushMinFacing;
}
/**
 * The way to the rim is open for a dunk: nobody has closed it, or the man who did stands under
 * the rim, within `closedPath.rimDistance` of it, where a man who can dunk goes up over him.
 * Measured on the floor, from the defender to the rim, as he decides to go up: it is no longer
 * reach for the dunker. Read every tick of the shot: once shut on it, the way stays shut until
 * the man is `closedPath.band` under that line, so a lean that moves him a little never turns
 * the layup into the dunk and back.
 */
function wayOpen(i: number) {
  const p = duel.players[i];
  if (!closesPath(i)) {
    p.pathShut = false;
    return true;
  }
  const g = stepGuards[1 - i];
  const under = Math.hypot(g.x - rim.x, g.z - rim.z);
  const { rimDistance, band } = c.shots.closedPath;
  p.pathShut = under >= rimDistance || (p.pathShut && under >= rimDistance - band);
  return !p.pathShut;
}
/**
 * A drive held at an open rim (the sprint, the right stick toward it) from too far out to dunk
 * off two steps: he dribbles on at the rim on the sprint, the left stick or not, and takes the
 * two steps once it is close enough, or straight away once the way closes.
 */
function drivingIn(i: number) {
  const p = duel.players[i];
  if (!p.driveDunk || p.layupSide !== 0 || p.handling !== 'dribble') return false;
  if (p.shotKind !== 'layup' && p.shotKind !== 'layupJumper') return false;
  if (dist(p, rim) <= c.shots.driveDunk.startWithin || p.energy <= c.shots.dunkEnergy) {
    // Into the paint on the way: the layup now, not the two steps into the classic shot.
    const kind = layupKind(p);
    if (kind !== 'jumper') p.shotKind = kind;
    return false;
  }
  if (!wayOpen(i)) return false;
  p.drivingIn = true;
  return true;
}
/** Close enough to the rim, legs left and the way to it open: a layup can go on into the dunk. */
function dunkOpen(i: number) {
  const p = duel.players[i];
  return dist(p, rim) < c.shots.driveDunk.range && p.energy > c.shots.dunkEnergy && wayOpen(i);
}
/**
 * A drive held on into the rim: once the meter reaches the green, with the way open and the rim
 * close enough, the layup's two steps (or the raise) go on into the dunk, no release needed.
 */
function driveDunk(i: number) {
  const p = duel.players[i];
  if (duel.owner !== i || duel.ballState !== 'held' || p.charge < GREEN_START) return;
  if (!dunkOpen(i)) return;
  p.move = null;
  p.shotKind = 'jumper';
  shoot(i, true);
}
/**
 * A filmed shot held on past the top of its raise goes up by itself, the meter where it is: off
 * a layup's two steps straight in as the dunk, where he can dunk it. Two steps away along the
 * baseline never end in one: he shoots at the top of them. A shot button still held does
 * nothing more until it lets go.
 */
function heldThrough(i: number) {
  const p = duel.players[i];
  if (p.shotInput === 'button') p.shotSpent = true;
  const straightIn = (p.shotKind === 'layup' || p.shotKind === 'layupJumper') && !p.layupSide;
  if (straightIn && dunkOpen(i)) {
    p.move = null;
    p.shotKind = 'jumper';
    shoot(i, true);
  } else shoot(i);
}
function shoot(i: number, drive = false) {
  const p = duel.players[i];
  if (duel.owner !== i || duel.ballState !== 'held') return;
  // A run on R1, held or locked, ends with the shot: after it he walks to the ball until he
  // presses it again. The phone's lock is let go too.
  if (isHumanPlayer(i) && p.prevSprint) {
    p.sprintWait = true;
    if (i === 0) useInputStore.getState().releaseSprint();
  }
  const distance = dist(p, rim),
    green = { start: p.greenStart, end: p.greenEnd },
    perfect = p.charge >= green.start && p.charge <= green.end;
  // Only the classic shot turns into a dunk near the rim, and a drive held on into it: never
  // through a man who has closed his way short of the rim.
  const dunk =
    drive ||
    (p.shotKind === 'jumper' &&
      distance < c.shots.dunkRange &&
      p.energy > c.shots.dunkEnergy &&
      wayOpen(i));
  const release = bodies.ball?.translation() ?? duel.ball;
  // A defender who went up in its way, as it leaves the hands: a dunk he meets on its way up.
  const jumped =
    !dunk && bodies.players[1 - i]
      ? jumpContest(stepGuards[1 - i], release)
      : { inWay: 0, timing: 0, block: false };
  // One defense, counted once: going up for it, his jump; on the floor, his hands.
  const going = jumpPressure(i);
  const jumping = going > 0 || jumped.timing > 0;
  const ground = jumping ? 0 : groundContest(i);
  const contest = (jumping ? Math.max(going, jumped.inWay * jumped.timing) : ground) >= 0.5;
  const stat = c.player[p.legend];
  // The closer to the middle of the green, the more precise the release.
  const open =
    c.shots.baseAccuracy + releaseBonus(p.charge, green) - distance * c.shots.distancePenalty;
  // Hands up from the floor take a share of the open chance. A jump in his way takes more: the
  // contest of the arms going up, and the jump's own as it meets the ball.
  let accuracy = jumping
    ? (open -
        c.shots.contestPenalty * going -
        c.shots.jumpBlock.penalty * jumped.inWay * jumped.timing) *
      stat.accuracy
    : open * stat.accuracy * (1 - c.shots.contest.groundShare * ground);
  // An open layup at the rim, let go in its wider green, goes down nearly every time.
  if (perfect && p.greenStart < GREEN_START)
    accuracy = Math.max(accuracy, c.shots.openLayup.accuracy);
  // A dunk takes nothing from the meter: a contest in full, from the floor or in the air,
  // takes it down to 0.99 - 0.38 x 0.5 = 0.80, a partial one less.
  if (dunk)
    accuracy =
      c.shots.dunkAccuracy -
      c.shots.contestPenalty * c.shots.dunkContestMultiplier * (jumping ? going : ground);
  accuracy = jumped.block ? 0 : clamp(accuracy, c.shots.minAccuracy, c.shots.maxAccuracy);
  const made = !jumped.block && random() < accuracy;
  duel.shots++;
  if (dunk) {
    duel.dunks++;
    p.mode = 'dunk';
    p.timer = c.shots.dunkJump + c.shots.dunkHang;
    // Up in the air the ball is nobody's and his stance no longer counts: what the body in
    // his way meets him with is read now, as he goes up.
    p.dunkSet = closesPath(i);
    p.dunkMet = false;
    impact(p, true);
  } else {
    // He holds the follow-through, not the whole flight: then he is free to go after it.
    p.mode = 'shoot';
    p.timer = c.shots.followThrough;
  }
  p.energy = Math.max(0, p.energy - c.player.shotCost);
  const missA = Math.PI * (0.15 + random() * 0.7);
  duel.flight = {
    sx: release.x,
    sy: release.y,
    sz: release.z,
    tx: rim.x + (made ? 0 : Math.sin(missA) * c.shots.missOffset),
    ty: level.hoop.y + (dunk ? c.shots.dunkClearance : made ? 0.05 : 0.08),
    tz: rim.z + (made ? 0 : Math.cos(missA) * c.shots.missOffset),
    t: 0,
    duration: dunk ? c.shots.dunkJump : c.shots.flightDuration,
    arc: dunk
      ? c.shots.dunkArc
      : p.shotKind === 'floater' || p.shotKind === 'runningFloater'
        ? c.shots.floaterArc
        : // A layup's ball goes up half as high.
          (isHook(p.shotKind) || distance < c.shots.hookRange
            ? c.shots.hookArc
            : c.shots.arcHeight) * (p.shotKind === 'layup' ? c.shots.layupArcScale : 1),
    made,
    points: isThree(p) && !dunk ? c.score.outside : c.score.inside,
    shooter: i,
    dunk: dunk && made,
    // Up in its way as it left the hands: his hand meets it a moment out of them.
    blockAt: jumped.block ? c.shots.jumpBlock.swatAt : Infinity,
    accuracy,
  };
  if (dunk && !made) p.timer = c.shots.dunkJump + 0.15;
  duel.lastTouch = i;
  duel.owner = -1;
  duel.ballState = 'shot';
  p.charge = 0;
  p.shotInput = null;
  // The filmed move plays its follow-through after the ball has gone.
  if (p.move) p.move.phase = 'release';
  say(
    dunk
      ? 'HOSTILE TAKEOVER.'
      : perfect
        ? contest
          ? 'Perfect release. Heavy traffic.'
          : 'Green release. Cash that check.'
        : contest
          ? 'Contested! That suit is in your face.'
          : isHook(p.shotKind)
            ? 'Hook shot. Old school, new suit.'
            : p.shotKind === 'floater'
              ? 'Floater. Soft touch, hard bargain.'
              : p.shotKind === 'layup'
                ? 'Layup. Two steps, one signature.'
                : p.shotKind === 'runningFloater'
                  ? 'Running floater. Golden parachute.'
                  : p.shotKind === 'layupJumper'
                    ? 'Two steps and a pull-up. Board approved.'
                    : distance < c.shots.hookRange
                      ? 'Baby hook. Grown-man problems.'
                      : 'Put it on the expense account.',
    i,
  );
}
const flightPoint: Point3 = { x: 0, y: 0, z: 0 };
/**
 * A dunk met on its way up: the defender off the floor, his hand under the ball. He has to go
 * up with the dunker: jumping late, the ball is already above his reach.
 */
function dunkBlocked(f: typeof duel.flight, at: Point3) {
  const block = c.shots.block,
    o = duel.players[1 - f.shooter];
  if (duel.players[f.shooter].mode !== 'dunk' || !bodies.players[1 - f.shooter]) return false;
  if (o.jump.phase !== 'airborne' || o.jump.height < block.minLift) return false;
  if (o.mode === 'down' || o.mode === 'stun') return false;
  const reach = c.player[o.legend].height * block.reachRatio + o.jump.height + c.ball.radius;
  return at.y <= reach && Math.hypot(at.x - o.x, at.z - o.z) <= block.reach;
}
/**
 * A dunk meets the body in its way: the man under it rocks back and gives a short step, a set
 * man (as the dunker went up) a smaller one than a man caught off balance. Once a dunk.
 */
function dunkContact(i: number, met: TorsoContact) {
  const p = duel.players[i],
    o = duel.players[1 - i];
  p.dunkMet = true;
  const kick =
    c.player[p.legend].power *
    c.player.normalImpulse *
    (c.player[p.legend].mass / c.player[o.legend].mass);
  const shoved = p.dunkSet ? kick * c.defense.hands.plantedBumpScale : kick;
  o.vx += met.nx * shoved;
  o.vz += met.nz * shoved;
  o.nudgedAt = duel.time;
  o.nudgeYaw = Math.atan2(met.nx, met.nz);
  touch(p, o);
}
/**
 * The blocked shot: the ball swatted loose, away from the blocker, and the shooter comes down. A
 * dunk met on its way up goes back off the rim; a shot swatted out of the shooter's hands goes
 * back into the court, down at the floor.
 */
function rejectShot(f: typeof duel.flight, at: Point3, ball: RapierRigidBody) {
  const blocker = 1 - f.shooter,
    o = duel.players[blocker],
    p = duel.players[f.shooter];
  duel.blocks++;
  duel.ballState = 'loose';
  syncBallCollision(ball, duel.ballState, BALL_CLEARANCE);
  duel.looseTimer = c.shots.looseDelay;
  duel.lastTouch = blocker;
  f.made = f.dunk = false;
  p.mode = 'idle';
  p.timer = 0;
  let dx = at.x - o.x,
    dz = at.z - o.z,
    l = Math.hypot(dx, dz);
  if (l < 0.05) {
    dx = at.x - rim.x;
    dz = at.z - rim.z;
    l = Math.hypot(dx, dz) || 1;
  }
  const swat = f.blockAt <= f.t,
    kick = swat ? c.shots.jumpBlock.swat : c.shots.block.kick;
  f.blockAt = Infinity;
  ball.setGravityScale(1, true);
  ball.setLinvel(
    {
      x: (dx / l) * kick,
      y: swat ? c.shots.jumpBlock.swatLift : c.shots.block.lift,
      z: (dz / l) * kick,
    },
    true,
  );
  impact(o, true);
  say(
    o.legend === 'shaq' ? 'REJECTED. Account closed.' : 'REJECTED. Board meeting adjourned.',
    blocker,
  );
}
/**
 * The CPU defender reads a dunk coming, the ball raised near the rim and him close: once a
 * raise he decides whether to go up and at what point of the meter. Too early and a fake, or
 * a late release, finds him coming down; too late and the ball is already above him.
 */
function cpuBlockJump(p: Fighter, o: Fighter) {
  const dunking =
    o.charge > 0 &&
    o.shotKind === 'jumper' &&
    dist(o, rim) < c.shots.dunkRange &&
    o.energy > c.shots.dunkEnergy;
  if (!dunking) {
    p.aiBlockAt = NaN;
    return false;
  }
  // Without fresh legs he has no block in them: he stays down.
  if (Number.isNaN(p.aiBlockAt))
    p.aiBlockAt =
      random() < c.ai.blockChance && p.energy > c.player.blockJumpEnergy
        ? c.ai.blockEarliest + random() * (c.ai.blockLatest - c.ai.blockEarliest)
        : Infinity;
  return o.charge >= p.aiBlockAt && dist(p, o) < c.ai.blockRange;
}
// ---------------------------------------------------------------- reset
export function resetDuel(seed = 42, scenario?: string) {
  const state = useGameStore.getState();
  if (import.meta.env?.DEV) motionRecorder.event('session.reset', { nextRevision: state.revision });
  Object.assign(
    duel,
    createDuelState(
      state.legends,
      seed,
      state.revision,
      freeMovement() ? 'movement' : soloPractice() || scenario === 'live' ? 'live' : 'inbound',
    ),
  );
  duel.lastInboundRequestId = state.inboundRequestSequence;
  skillInputs.forEach((input) => input.reset());
  defensiveInputs.forEach((input) => input.reset());
  stickShots.forEach((input) => input.reset());
  rightStickDebug.fill(null);
  forearmContacts.fill(null);
  pushEvidence.fill(null);
  movementRequests.fill(null);
  if (freeMovement()) {
    duel.message = 'Free Movement · Movement, Defense, Footwork.';
  }
  syncBallCollision(bodies.ball, duel.ballState, BALL_CLEARANCE);
  resetHoop();
  bodies.players.forEach((body, slot) => {
    body?.setTranslation(level.spawns[slot], true);
    body?.setLinvel(
      {
        x: 0,
        y: 0,
        z: 0,
      },
      true,
    );
    body?.setAngvel(
      {
        x: 0,
        y: 0,
        z: 0,
      },
      true,
    );
  });
  bodies.ball?.setTranslation(duel.ball, true);
  bodies.ball?.setLinvel(
    {
      x: 0,
      y: 0,
      z: 0,
    },
    true,
  );
  bodies.ball?.setAngvel(
    {
      x: 0,
      y: 0,
      z: 0,
    },
    true,
  );
  bodies.ball?.setGravityScale(0, true);
  useInputStore.getState().flush();
  if (soloPractice()) duel.message = 'Solo Practice · Dribble and shoot.';
  else if (!freeMovement()) {
    if (fixedAttacker() !== null || scenario !== 'live')
      inbound(scenario === 'inbound-cpu' ? 1 : level.initialOwner, 'start');
  }
  useGameStore.setState((previous) => ({
    ...createHudSnapshot(duel, previous, HUD_SETTINGS, !!bodies.players[1]),
    screen: state.screen,
    finalScore: 0,
  }));
  if (import.meta.env?.DEV)
    motionAudit.begin(duel, state.session, useControlSettingsStore.getState().profile, bodies);
}
// ---------------------------------------------------------------- input (human / gamepad / CPU)
type Input = {
  x: number;
  z: number;
  q: boolean;
  r: boolean;
  chargeStance?: boolean;
  chargePresses?: number;
  jump?: boolean;
  jumpPressed?: boolean;
  sprint?: boolean;
  inbound?: boolean;
  inboundPressed?: boolean;
  skill?: HandGesture | null;
  /** The right stick held one way long enough to shoot, until it returns to neutral. */
  stickShot?: StickShotDirection | null;
  /** Sprint presses this tick: a quick touch tap can begin and end between two ticks. */
  sprintPresses?: number;
  heldFor?: number;
  releases?: readonly ReleasedMovement[];
  hand?: number;
  qPressed?: boolean;
  rPressed?: boolean;
  rReleased?: boolean;
};
/** R1 held through his shot runs him no more: only once it has been let go, or pressed anew. */
function afterShotSprint(p: Fighter, input: Input): Input {
  if (!p.sprintWait) return input;
  if (!input.sprint || (input.sprintPresses ?? 0) > 0) {
    p.sprintWait = false;
    return input;
  }
  return { ...input, sprint: false };
}
function controls(i: number, dt: number): Input {
  const input = useInputStore.getState();
  const releases = i === 0 ? takeReleasedMovements() : undefined;
  const edges = i === 0 ? takeButtonEdges() : [];
  const settings = useControlSettingsStore.getState();
  const pad = nthConnectedPad(navigator.getGamepads?.() || [], i);
  const neutral = getPadNeutral(settings.profile, pad);
  const allowed = padGate(pad, i, getInputResetVersion(), settings.profile.deadzone, neutral);
  const mapped = readGamepadInput(
    allowed ? pad : null,
    settings.profile[inputContext(i)],
    settings.profile.deadzone,
    neutral,
  );
  const stickSkill = skillInputs[i].take();
  if (i === 0) {
    let x = input.moveX + mapped.x,
      z = input.moveZ + mapped.z;
    const magnitude = Math.hypot(x, z);
    if (magnitude > 1) {
      x /= magnitude;
      z /= magnitude;
    }
    let edgeHand = 0;
    for (const edge of edges)
      if (edge.active && (edge.action === 'handLeft' || edge.action === 'handRight'))
        edgeHand = edge.action === 'handLeft' ? 1 : -1;
    // Explicit key/touch edges take priority if two devices issue a command in the same tick.
    const hand = edgeHand;
    return {
      x,
      z,
      q: input.actionB || mapped.q,
      r: input.actionA || mapped.r,
      chargeStance: input.chargeStance || mapped.chargeStance,
      chargePresses: edges.filter((e) => e.action === 'chargeStance' && e.active).length,
      jump: input.jump || mapped.jump,
      jumpPressed: edges.some((e) => e.action === 'jump' && e.active),
      sprint: input.sprint || mapped.sprint,
      inbound: input.inbound || mapped.inbound,
      inboundPressed: edges.some((e) => e.action === 'inbound' && e.active),
      hand,
      skill: edgeHand ? null : stickSkill,
      stickShot: stickShots[0].active,
      sprintPresses: edges.filter((e) => e.action === 'sprint' && e.active).length,
      qPressed: edges.some((e) => e.action === 'actionB' && e.active),
      rPressed: edges.some((e) => e.action === 'actionA' && e.active),
      rReleased: edges.some((e) => e.action === 'actionA' && !e.active) && !mapped.r,
      heldFor: Math.hypot(mapped.x, mapped.z) > 0 ? undefined : getHeldMovementDuration(),
      releases,
    };
  }
  if (fixedAttacker() !== null && !useHarnessStore.getState().testMode) return cpu(i, dt);
  if (
    pad &&
    (Math.hypot(mapped.x, mapped.z) > 0 ||
      mapped.q ||
      mapped.r ||
      mapped.chargeStance ||
      mapped.jump ||
      mapped.sprint ||
      mapped.inbound ||
      mapped.hand ||
      stickSkill ||
      Math.hypot(mapped.skill.x, mapped.skill.z) > 0)
  )
    duel.p2Human = true;
  if (!pad && duel.p2Human) {
    duel.p2Human = false;
  }
  if (duel.p2Human)
    return { ...mapped, hand: 0, skill: stickSkill, stickShot: stickShots[i].active };
  if (useHarnessStore.getState().testMode) return { x: 0, z: 0, q: false, r: false };
  return cpu(i, dt);
}
function cpu(i: number, dt: number): Input {
  const p = duel.players[i],
    o = duel.players[1 - i];
  p.aiClock += dt;
  p.flopClock += dt;
  let tx: number;
  let tz: number;
  let r = false;
  let q = false;
  let inbound = false;
  let jump = false;
  const toward = (x: number, z: number): Input => ({
    ...worldToStick(x - p.x, z - p.z, c.ai.pursuitDeadzone),
    q,
    r,
    inbound,
    jump,
  });
  if (p.mode === 'down')
    return {
      x: Math.sin(duel.time * c.ai.mashMoveRate),
      z: 0,
      q: Math.sin(duel.time * c.ai.mashRate) > 0,
      r: Math.cos(duel.time * c.ai.mashRate) > 0,
    };
  if (p.bite > 0)
    return {
      x: 0,
      z: 0,
      q: false,
      r: false,
    }; // frozen by the fake (velocity handled in tick)
  // ---- inbound: inbounder gets open and passes in the window; defender denies
  if (duel.ballState === 'inbound') {
    const spot = level.inbound;
    if (i === duel.inboundOwner) {
      const side = Math.sign(p.x - o.x) || 1;
      tx = spot.x + side * c.inbound.getOpenSpread;
      tz = spot.z - c.inbound.getOpenDistance;
      q = duel.inboundStage === 'position' && p.mode !== 'post';
      const intoWindow = c.inbound.passWindow - duel.inboundClock;
      // Show the hand a moment before asking for the ball: a defender can read it.
      if (duel.inboundStage === 'pass' && intoWindow >= duel.aiPassAt - c.inbound.aiCallTell)
        showPassCall(i, p.passCall ?? cpuPassCall(p, o));
      if (
        useGameStore.getState().phase === 'INBOUND_PHASE' &&
        duel.inboundStage === 'pass' &&
        intoWindow >= duel.aiPassAt
      ) {
        // Feet first, then the call: the ball is thrown to where his hands are, and a man
        // still walking carries them off it. Late in the window he takes it anyway.
        inbound =
          Math.hypot(p.moveVX, p.moveVZ) <= c.inbound.aiPlantSpeed ||
          duel.inboundClock <= c.inbound.aiLastCall;
        return { x: 0, z: 0, q, r, inbound };
      }
      return toward(tx, tz);
    }
    const rcv = duel.players[duel.inboundOwner];
    const shown = freshPassCall(duel.inboundOwner);
    if (
      (shown === 'left' || shown === 'right') &&
      duel.time - rcv.passCallSince >= c.inbound.aiReadDelay
    ) {
      // He read the hand: step to it, on the ball's side, to meet the pass there.
      const hand = receiverCatchTarget(duel.inboundOwner as PlayerSlot, shown);
      const hx = spot.x - hand.x,
        hz = spot.z - hand.z,
        hl = Math.hypot(hx, hz) || 1;
      return toward(
        hand.x + (hx / hl) * c.inbound.aiReadGap,
        hand.z + (hz / hl) * c.inbound.aiReadGap,
      );
    }
    const dx = spot.x - rcv.x,
      dz = spot.z - rcv.z,
      dl = Math.hypot(dx, dz) || 1;
    return toward(
      rcv.x + (dx / dl) * c.inbound.denyDistance,
      rcv.z + (dz / dl) * c.inbound.denyDistance,
    );
  }
  if (duel.ballState === 'pass' && i !== duel.inboundOwner) {
    const sinceAttempt = duel.time - p.lastR;
    r =
      dist(p, duel.ball) < c.ai.stealRange &&
      (sinceAttempt < c.inbound.passing.interceptWindow ||
        sinceAttempt > c.inbound.passing.interceptWindow + c.ai.reaction);
    return toward(duel.ball.x, duel.ball.z);
  }
  if (duel.ballState === 'pass' && i === duel.inboundOwner && duel.inboundPass) {
    // Meet the release target. Chasing the ball's current floor projection would
    // pull the receiver back toward the sideline and away from a physical lob.
    const { target, call } = duel.inboundPass;
    // Bring the hand he showed, or his chest, to where the ball is going: the same catch
    // point the pass is checked against, not one read back from the rendered skeleton.
    const hand = receiverCatchTarget(i as PlayerSlot, call);
    return toward(target.x - (hand.x - p.x), target.z - (hand.z - p.z));
  }
  p.rest = p.energy < c.ai.restThreshold ? true : p.energy > c.ai.restUntil ? false : p.rest;
  if (p.rest)
    return {
      x: 0,
      z: 0,
      q: false,
      r: o.charge > 0,
    };
  if (duel.owner === i) {
    // ---- triple threat after the catch: read, maybe jab, then commit to the dribble
    // (A turn to the rim before a shot is not a fresh catch: he keeps holding the shot.)
    if (p.handling === 'hold' && p.charge === 0 && p.mode !== 'post' && !p.shotPivot) {
      p.holdClock += dt;
      const t = p.holdClock,
        a = c.ai;
      if (t < a.holdRead)
        return {
          x: 0,
          z: 0,
          q: false,
          r: false,
        };
      if (p.aiJab && t < a.holdRead + a.jabTap) {
        const rx = rim.x - p.x,
          rz = rim.z - p.z,
          side = Math.sign(o.z - p.z) || 1;
        return {
          ...worldToStick(-rz * side, rx * side),
          q: false,
          r: false,
        };
      }
      if (p.aiJab && t < a.holdRead + a.jabTap + a.jabPause)
        return {
          x: 0,
          z: 0,
          q: false,
          r: false,
        };
    }
    const distance = dist(p, rim);
    tx = rim.x + c.ai.rimApproach;
    tz = rim.z + Math.sin(duel.time * c.ai.offenseJuke) * c.ai.jukeAmplitude;
    if (distance < c.ai.shootDistance) {
      p.aiClock += dt;
      // Let go when the meter, not the clock, reaches the CPU's release: a pivot comes first.
      r = p.aiClock > c.ai.shootDelay && p.charge + dt / 2 < c.ai.charge;
      if (p.aiClock > c.ai.shootDelay && !r) p.aiClock = 0;
    }
    q = dist(p, o) < c.ai.defenseDistance && p.mode === 'idle' && p.handling === 'dribble';
  } else if (duel.owner === 1 - i) {
    const d = dist(o, rim) || 1;
    tx = o.x + ((rim.x - o.x) / d) * c.ai.defenseDistance;
    tz = o.z + ((rim.z - o.z) / d) * c.ai.defenseDistance;
    r =
      (o.charge > 0 && dist(p, o) < c.ai.contestRange) ||
      (fixedAttacker() === 0 && o.handling === 'dribble' && dist(p, o) < c.ai.stealRange);
    jump = cpuBlockJump(p, o);
    if (Number.isFinite(p.aiBlockAt)) {
      // Going up for the block, he first steps into the dunker, between him and the rim.
      tx = o.x + ((rim.x - o.x) / d) * c.ai.blockCloseout;
      tz = o.z + ((rim.z - o.z) / d) * c.ai.blockCloseout;
    }
    if (
      p.flopClock > c.ai.flopInterval &&
      dist(p, o) < c.player.tripDistance &&
      o.mode === 'spin' &&
      random() < c.ai.flopChance
    ) {
      flop(i);
      p.flopClock = 0;
    }
  } else if (duel.ballState === 'shot') {
    tx = duel.flight.tx + c.ai.reboundOffsetZ;
    tz = duel.flight.tz;
  } else {
    tx = duel.ball.x;
    tz = duel.ball.z;
  }
  return toward(tx, tz);
}
// ---------------------------------------------------------------- tick
export function tickDuel(delta: number) {
  if (!isSimulationRunning()) return;
  if (duel.revision !== useGameStore.getState().revision)
    resetDuel(useHarnessStore.getState().seed);
  if (import.meta.env?.DEV) motionAudit.beginTick();
  const dt = Math.min(delta, 3 / c.physics.timestep);
  duel.time += dt;
  duel.rim *= Math.exp(-c.effects.rimDecay * dt);
  duel.looseTimer = Math.max(0, duel.looseTimer - dt);
  duel.players.forEach((p, i) => {
    const b = bodies.players[i];
    if (b) {
      const v = b.translation();
      p.x = v.x;
      p.z = v.z;
    }
  });
  readStepContact();
  readStepGuards();
  duel.players.forEach((p, i) => {
    const b = bodies.players[i];
    if (!b) return;
    const input = afterShotSprint(p, controls(i, dt));
    // A shot fake plays out while he holds the ball; anything else he does with it ends it.
    if (p.fake) {
      p.fake.time += dt;
      if (
        p.fake.time >= FAKE_DURATION ||
        duel.owner !== i ||
        duel.ballState !== 'held' ||
        p.handling !== 'hold' ||
        p.charge > 0 ||
        p.move
      )
        p.fake = null;
    }
    // Only a shot held this tick keeps a drive going at the rim.
    p.drivingIn = false;
    // A shot held on past its top went up by itself: the shot button does nothing more (no
    // contest, no swipe, no new shot on a rebound) until it lets go.
    if (p.shotSpent && !input.r) p.shotSpent = false;
    if (p.shotSpent) {
      input.r = false;
      input.rPressed = false;
      input.rReleased = false;
    }
    if (import.meta.env?.DEV)
      motionAudit.resolvedInput(i, input, i === 1 && !duel.p2Human ? 'cpu' : 'human');
    const resetVersion = getInputResetVersion();
    if (p.inputResetVersion !== resetVersion) {
      cancelHeldMovement(p);
      p.shotSpent = false;
      p.charge = 0;
      p.shotHold = 0;
      p.shotPivot = null;
      p.shotInput = null;
      p.prevStickShot = false;
      if (p.move?.phase !== 'release') {
        if (p.move) p.handling = 'hold';
        p.move = null;
        p.shotKind = 'jumper';
      }
      p.prevQ = p.prevR = p.prevInbound = p.prevSprint = false;
      p.prevJump = false;
      p.lastSprintPress = -Infinity;
      p.stanceExitPending = false;
      if (duel.ballControl.owner === i) {
        cancelDribbleSkill(duel.ballControl);
        p.hand = duel.ballControl.hand;
      }
      p.prevX = 0;
      p.taps = 0;
      p.lastChargePress = -Infinity;
      p.lastR = -99;
      p.prevChargeStance = false;
      p.interceptUntil = 0;
      p.defensePushAt = -10;
      p.slideCommandYaw = null;
      if (p.mode === 'contest') p.mode = 'idle';
      p.inputResetVersion = resetVersion;
    }
    const qDown = (input.q && !p.prevQ) || input.qPressed,
      rDown = (input.r && !p.prevR) || input.rPressed,
      inboundDown = (input.inbound && !p.prevInbound) || input.inboundPressed,
      rUp = (!input.r && p.prevR) || input.rReleased;
    // The stance button held while sprint is pressed twice: one two-hand push. Holding it is
    // not the same as being in the stance: a press toggles the stance, a hold arms the push.
    const sprintPresses = Math.max(
      input.sprintPresses ?? 0,
      Number(Boolean(input.sprint) && !p.prevSprint),
    );
    let pushCombo = false;
    if (!input.q) p.lastSprintPress = -Infinity;
    else if (sprintPresses) {
      pushCombo =
        sprintPresses > 1 || duel.time - p.lastSprintPress <= c.defense.hands.pushComboWindow;
      p.lastSprintPress = pushCombo ? -Infinity : duel.time;
    }
    if (pushCombo) p.stanceExitPending = false;
    else if (p.stanceExitPending && !input.q) {
      p.stanceExitPending = false;
      if (p.mode === 'post' && !(duel.owner === i && duel.ballState === 'held')) {
        p.mode = 'idle';
        p.defenseReleased = true;
        p.defenseHands = 'none';
        p.defensePushAt = -10;
        defensiveInputs[i].reset();
        sound('post');
        say(
          i === 0 ? 'Back down. Business is personal.' : 'Chuck: “You cannot move this office.”',
          i,
        );
      }
    }
    const o = duel.players[1 - i];
    p.timer = Math.max(0, p.timer - dt);
    p.grace = Math.max(0, p.grace - dt);
    p.cooldown = Math.max(0, p.cooldown - dt);
    p.jab = Math.max(0, p.jab - dt);
    p.jabCd = Math.max(0, p.jabCd - dt);
    p.bite = Math.max(0, p.bite - dt);
    p.steal += dt;
    const looseInPlay = duel.ballState === 'loose' && isOnCourt(duel.ball, PASS_COURT);
    // A live scramble has no post-up matchup. Leave the old stance without resetting inputs.
    if (looseInPlay && p.mode === 'post') p.mode = 'idle';
    if (p.mode === 'down') {
      if (
        qDown ||
        rDown ||
        (Math.abs(input.x) > c.player.minMove && Math.abs(p.prevX) < c.player.minMove)
      )
        p.timer = Math.max(0, p.timer - c.player.mashRecovery);
      if (p.timer <= 0) {
        p.mode = 'idle';
        p.grace = c.player.modeCooldown;
        say('Back on the payroll.', i);
      }
    } else if (p.mode === 'stun' && p.timer <= 0) p.mode = 'idle';
    else if ((p.mode === 'shoot' || p.mode === 'dunk') && p.timer <= 0) p.mode = 'idle';
    measureJump(p.jump, b.translation().y, b.linvel().y);
    if (p.mode !== 'down') p.fallBackward = false;
    const chargePresses = Math.max(
      input.chargePresses ?? 0,
      Number(Boolean(input.chargeStance) && !p.prevChargeStance),
    );
    if (
      chargePresses &&
      p.jump.grounded &&
      duel.time >= p.staggerUntil &&
      (p.mode === 'idle' || p.mode === 'post' || p.mode === 'contest')
    ) {
      if (chargePresses > 1 || duel.time - p.lastChargePress <= c.player.doubleTapWindow) {
        p.lastChargePress = -Infinity;
        flop(i);
      } else p.lastChargePress = duel.time;
    }
    p.prevChargeStance = Boolean(input.chargeStance);
    p.chargeStance =
      Boolean(input.chargeStance) &&
      duel.owner !== i &&
      duel.time >= p.staggerUntil &&
      p.jump.grounded &&
      p.jump.phase === 'grounded' &&
      (p.mode === 'idle' || p.mode === 'post' || p.mode === 'contest');
    const staggering = duel.time < p.staggerUntil;
    const disabled = p.mode === 'down' || p.mode === 'stun' || p.mode === 'dunk';
    if (
      p.pickup &&
      (disabled ||
        staggering ||
        p.chargeStance ||
        (p.pickup.caught ? duel.owner !== i : !looseInPlay))
    )
      p.pickup = null;
    const jumpAllowed =
      !p.pickup &&
      !disabled &&
      !p.chargeStance &&
      !staggering &&
      p.mode !== 'shoot' &&
      p.mode !== 'spin' &&
      p.charge === 0 &&
      !p.shotPivot &&
      !p.move;
    if ((input.jump && !p.prevJump) || input.jumpPressed) {
      const id = import.meta.env?.DEV ? motionAudit.request(i, 'jump') : 0;
      const block = isBlockJump(i);
      // An empty tank leaves no jump at all; a block wants fresh legs.
      const spent = p.sprintExhausted || p.energy <= 0;
      const rested = !spent && (!block || p.energy > c.player.blockJumpEnergy);
      const accepted = requestSmallJump(p.jump, jumpAllowed && jumpForBall(i) && rested);
      if (accepted) {
        p.jump.commandId = id;
        p.blockJump = block;
      } else if (!rested && jumpAllowed) {
        p.jump.reason = spent ? 'out-of-energy' : 'needs-fresh-legs';
        if (isHumanPlayer(i) && duel.time > duel.messageUntil - 1)
          say(
            spent
              ? 'Out of gas: no jump until you catch your breath.'
              : 'No legs left for a block. Catch your breath.',
            i,
          );
      }
      if (import.meta.env?.DEV)
        motionAudit.decision(
          i,
          id,
          'jump',
          accepted ? 'accepted' : 'rejected',
          p.jump.reason || undefined,
        );
    }
    // Given the ball while he crouches for it, he stays down with it.
    const withBall = duel.ballState === 'held' && duel.owner === i && !freeMovement();
    if (stepSmallJump(p.jump, dt, jumpAllowed && !withBall)) {
      b.setLinvel({ x: b.linvel().x, y: c.smallJump.launchSpeed, z: b.linvel().z }, true);
      // Off the floor for a block he leaves half of what he has there.
      if (p.blockJump) p.energy = Math.max(0, p.energy - c.player.blockJumpCost);
      p.blockJump = false;
      if (import.meta.env?.DEV)
        motionAudit.executed(i, p.jump.commandId, 'jump', {
          evidence: 'vertical-velocity-applied',
          verticalVelocity: b.linvel().y,
        });
    }
    const owner = duel.owner === i && duel.ballState === 'held';
    // The pivot belongs to the ball in his hands: losing it, or being knocked down, ends it.
    if (!owner || disabled) {
      p.shotPivot = null;
      p.shotHold = 0;
    }
    // A move ends with the ball lost, a knock-down or a shove; a shot already away plays out.
    if (p.move && p.move.phase !== 'release' && (!owner || staggering)) dropShot(p);
    if (p.move && disabled) p.move = null;
    const human = isHumanPlayer(i);
    const inboundPlay = duel.ballState === 'inbound' || duel.ballState === 'pass';
    // The receiver's stance is the offensive seal; the inbound defender's is the low stance.
    const inboundReceiver = inboundPlay && duel.inboundOwner === i;
    p.stanceContest = false;
    if (import.meta.env?.DEV) {
      // A press that gameplay ignores still belongs in the recording, with its reason.
      const blocked = disabled
        ? `mode-${p.mode}`
        : staggering
          ? 'staggering'
          : p.chargeStance
            ? 'charge-stance'
            : null;
      for (const [pressed, action, reason] of [
        [qDown, 'stance', blocked ?? (looseInPlay ? 'loose-ball' : null)],
        [rDown, 'primary', blocked],
        [inboundDown, 'inbound', blocked],
        [!!input.hand, 'hand_change', blocked],
      ] as const) {
        if (!pressed || !reason) continue;
        const id = motionAudit.request(i, action);
        motionAudit.decision(i, id, action, 'rejected', reason);
      }
    }
    if (!disabled && !p.chargeStance && !staggering && !p.pickup) {
      if (pushCombo) {
        // The ball carrier has nothing to push with; the inbound receiver without it does.
        const refused = owner
          ? 'ball-owner'
          : !armsOnRightStick(i)
            ? 'offense'
            : duel.time < p.defensePushCooldown
              ? 'push-cooldown'
              : null;
        const auditId = import.meta.env?.DEV ? motionAudit.request(i, 'defense_push') : 0;
        if (import.meta.env?.DEV)
          motionAudit.decision(
            i,
            auditId,
            'defense_push',
            refused ? 'rejected' : 'accepted',
            refused ?? undefined,
          );
        if (!refused) {
          p.defensePushAt = duel.time;
          p.defensePushApplied = false;
          p.defensePushCooldown = duel.time + c.defense.hands.pushCooldown;
          if (import.meta.env?.DEV) {
            pushEvidence[i] = {
              requestedAt: duel.time,
              gestureAccepted: true,
              animationPerformed: false,
              withinRange: false,
              contactEstablished: false,
              impulseApplied: false,
              target: bodies.players[1 - i] ? 1 - i : null,
              origin: null,
              displacement: 0,
              velocityBefore: null,
              measuredVelocity: null,
              requestedDeltaVelocity: null,
            };
            motionAudit.executed(i, auditId, 'defense_push', { stage: 'push-preparation' });
          }
        }
      }
      if (inboundDown) {
        useGameStore.getState().requestInboundPass(i as PlayerSlot);
      }
      if (qDown && !looseInPlay && !(owner && p.move)) {
        const auditId = import.meta.env?.DEV ? motionAudit.request(i, 'stance_or_special') : 0;
        const auditMode = p.mode;
        if (
          owner &&
          p.mode === 'post' &&
          Math.abs(input.x) > c.player.minMove &&
          p.energy >= c.player.spinCost
        ) {
          p.mode = 'spin';
          p.spin = c.player.spinDuration;
          p.energy -= c.player.spinCost;
          p.handling = 'dribble';
          const d = dist(p, rim) || 1;
          p.vx = ((rim.x - p.x) / d) * c.player.spinSpeed + input.x * c.player.jukeImpulse;
          p.vz = ((rim.z - p.z) / d) * c.player.spinSpeed;
          say('Spin cycle. Dry-clean only.', i);
          impact(p);
        } else if (!owner && p.mode === 'post') {
          // Pressed in the stance he stands up when he lets go; held, it arms the push. When the
          // press and both sprint taps land between two frames, the shove has already claimed it.
          p.stanceExitPending = !pushCombo;
        } else {
          p.mode = p.mode === 'post' ? 'idle' : 'post';
          if (!owner) p.defenseReleased = false;
          if (!owner && p.mode === 'post') {
            armStanceAssist(i);
            p.stanceEntry = ++stanceEntries;
          }
          // With the ball he turns on one foot as into a shot: his back to the rim into the
          // post, his face to it out of it.
          if (owner && p.charge === 0 && p.shotInput === null)
            startPivot(p, facing(p, rim.x, rim.z) + (p.mode === 'post' ? Math.PI : 0), false);
          sound('post');
          say(
            i === 0 ? 'Back down. Business is personal.' : 'Chuck: “You cannot move this office.”',
            i,
          );
        }
        if (import.meta.env?.DEV) {
          const changed = p.mode !== auditMode || p.stanceExitPending;
          motionAudit.decision(
            i,
            auditId,
            'stance_or_special',
            changed ? 'accepted' : 'rejected',
            changed ? undefined : pushCombo ? 'held-for-push' : 'cooldown-or-already-active',
          );
          if (changed)
            motionAudit.executed(i, auditId, 'stance_or_special', {
              mode: p.mode,
              ...(p.stanceExitPending ? { exitOnRelease: true } : {}),
            });
        }
      }
      if (rDown) {
        const auditAction =
          duel.time - p.lastR < c.player.smashTapWindow && p.taps + 1 >= 3
            ? 'smash'
            : owner
              ? 'shoot_charge'
              : duel.ballState === 'pass'
                ? 'intercept_window'
                : 'contest';
        const auditId = import.meta.env?.DEV ? motionAudit.request(i, auditAction) : 0;
        const previousSmashes = duel.smashes;
        p.interceptUntil = duel.time + c.inbound.passing.interceptWindow;
        p.taps = duel.time - p.lastR < c.player.smashTapWindow ? p.taps + 1 : 1;
        p.lastR = duel.time;
        if (p.taps >= 3) {
          smash(i);
          p.taps = 0;
        } else if (duel.owner === i && p.shotInput !== 'stick' && !p.move)
          beginShot(i, buttonShotKind(p, input), 'button');
        if (import.meta.env?.DEV) {
          const accepted = auditAction !== 'smash' || duel.smashes > previousSmashes;
          motionAudit.decision(
            i,
            auditId,
            auditAction,
            accepted ? 'accepted' : 'rejected',
            accepted ? undefined : duel.owner !== i ? 'not-ball-owner' : 'out-of-range',
          );
          // Charge/contest are measured after this tick actually changes them.
          if (accepted && (auditAction === 'smash' || auditAction === 'intercept_window'))
            motionAudit.executed(i, auditId, auditAction, { evidence: auditAction });
        }
      }
      if (
        input.r &&
        owner &&
        p.taps < 3 &&
        p.shotInput !== 'stick' &&
        (!p.move || p.shotInput === 'button')
      ) {
        // Never a shot behind the back: held with the rim behind him, he pivots to face it.
        // A tap stays a tap (a smash needs three); the meter only starts once he faces the rim.
        // Off a sprint the button's layup holds on through its two steps.
        if (p.shotInput === null) beginShot(i, buttonShotKind(p, input), 'button');
        holdShot(i, dt);
      } else if (input.r && duel.owner !== i) {
        // A human's shot button in defense is the swipe at the ball: his body goes on as it was,
        // walking or running, and only his hands swipe, once he is within reach of the ball.
        // Held low in his stance with no swipe going, both hands go up over his head, and that
        // contests a shot; upright it raises nothing (see handsOverhead).
        if (human && !inboundReceiver) p.stanceContest = true;
        else p.mode = 'contest';
      }
      if (rUp) {
        if (import.meta.env?.DEV) {
          motionAudit.end(i, 'shoot_charge');
          motionAudit.end(i, 'contest');
          motionAudit.end(i, 'intercept_window');
        }
        if (import.meta.env?.DEV && owner && p.shotInput !== 'stick') {
          const id = motionAudit.request(i, 'shoot_release');
          motionAudit.decision(
            i,
            id,
            'shoot_release',
            p.charge >= p.greenStart ? 'accepted' : 'rejected',
            p.charge >= p.greenStart
              ? undefined
              : p.charge >= c.shots.minHold
                ? 'shot-fake'
                : 'below-minimum-hold',
          );
        }
        const previousShots = duel.shots;
        // Before the green it was only a fake; a stick shot is let go with the stick.
        if (p.shotInput !== 'stick') releaseShot(i);
        if (import.meta.env?.DEV && duel.shots > previousShots)
          motionAudit.confirm(i, 'shoot_release', { evidence: 'shot-launched', mode: p.mode });
        if (p.mode === 'contest') p.mode = 'idle';
      }
      // The right stick held one way is the same shot, its kind read against the rim. It goes
      // up, or is only faked, when the stick lets go.
      const stickShot = input.stickShot ?? null;
      if (stickShot && !p.prevStickShot) {
        const ready = owner && p.shotInput === null && p.charge === 0 && !p.shotPivot && !p.move;
        if (ready) {
          const shot = stickShotFor(i, stickShot, input);
          beginShot(i, shot.kind, 'stick', shot.side);
          p.driveDunk = stickShot === 'toward' && Boolean(input.sprint);
        }
        if (import.meta.env?.DEV) {
          const id = motionAudit.request(i, 'stick_shot', { direction: stickShot });
          motionAudit.decision(
            i,
            id,
            'stick_shot',
            ready ? 'accepted' : 'rejected',
            ready ? undefined : 'shot-not-ready',
          );
          if (ready) motionAudit.executed(i, id, 'stick_shot', { kind: p.shotKind });
        }
      }
      if (p.shotInput === 'stick') {
        if (!stickShot) releaseShot(i);
        else if (owner) {
          holdShot(i, dt);
          if (p.driveDunk) driveDunk(i);
        }
      }
      const crossing =
        duel.ballControl.owner === i &&
        duel.ballControl.mode === 'dribble' &&
        (duel.ballControl.crossing || duel.ballControl.skill !== null);
      if (import.meta.env?.DEV && input.hand) {
        const id = motionAudit.request(i, 'hand_change', { hand: input.hand });
        const reason = !owner
          ? 'not-ball-owner'
          : p.charge > 0
            ? 'shot-charging'
            : crossing
              ? 'crossing-active'
              : null;
        motionAudit.decision(
          i,
          id,
          'hand_change',
          reason ? 'rejected' : 'accepted',
          reason ?? undefined,
        );
      }
      if (owner && input.hand && p.charge === 0 && !p.shotPivot && !p.move && !crossing) {
        p.hand = input.hand;
        if (p.handling === 'hold' && p.charge === 0) {
          p.handling = 'dribble';
          p.jab = 0;
          duel.dribbles++;
        }
        if (import.meta.env?.DEV)
          motionAudit.confirm(i, 'hand_change', { evidence: 'selected-hand', hand: p.hand });
      }
      if (owner && input.skill && p.charge === 0 && !p.shotPivot && !p.move) {
        const initialHand =
          duel.ballControl.owner === i && duel.ballControl.mode === 'dribble'
            ? duel.ballControl.hand
            : p.hand;
        const accepted = requestDribbleSkill(duel.ballControl, input.skill, initialHand);
        if (import.meta.env?.DEV) {
          const id = motionAudit.gestureId(input.skill),
            action = `crossover_${input.skill.kind}`;
          motionAudit.decision(
            i,
            id,
            action,
            accepted ? 'accepted' : 'rejected',
            accepted ? undefined : 'active-skill-or-crossing',
          );
          if (accepted)
            motionAudit.executed(i, id, action, { stage: 'ball-control-skill-created' });
        }
        if (accepted) {
          if (p.handling === 'hold') {
            p.handling = 'dribble';
            p.jab = 0;
            duel.dribbles++;
          }
          sound('dribble');
        }
      }
    }
    // ---- release a short tap to jab; a continuing press commits straight to the dribble.
    // Dribbling on the spot (a human player), a press from the middle waits the same tap window
    // without moving or turning him: let go in time it is a jab, held on it runs him.
    // A drive held at the rim goes at it, the left stick or not.
    const rimward = p.drivingIn ? dist(p, rim) || 1 : 0;
    const stick = p.drivingIn ? 1 : Math.min(1, Math.hypot(input.x, input.z));
    const pressed = stick > c.player.minMove;
    const direction = p.drivingIn
      ? { x: (rim.x - p.x) / rimward, z: (rim.z - p.z) / rimward }
      : stickToWorld(input.x, input.z);
    // A stick held into a layup only chose the way of its two steps: it neither turns nor moves
    // him through them, the shot and its landing. Down again, the same stick runs him at once,
    // after the rebound or back on defense.
    const latched = human && pressed && !!p.move && isLayup(moveFamily(p.move.clip));
    const holding = duel.owner === i && duel.ballState === 'held' && p.handling === 'hold';
    const dribbleJab =
      human &&
      owner &&
      p.handling === 'dribble' &&
      duel.ballControl.owner === i &&
      !duel.ballControl.crossing &&
      duel.ballControl.skill === null &&
      p.mode === 'idle' &&
      p.jump.grounded &&
      (p.dirHeld > 0 || (!p.jabLatch && Math.hypot(p.moveVX, p.moveVZ) < c.handling.jabStandSpeed));
    let jabWait = false;
    if (
      (holding || dribbleJab) &&
      !p.pickup &&
      !disabled &&
      !latched &&
      p.charge === 0 &&
      !p.shotPivot &&
      !p.move &&
      // A shot fake goes all the way up first; on its way back down he can go.
      !(p.fake && p.fake.time < c.shots.fake.up)
    ) {
      const action =
        input.heldFor === undefined
          ? stepHeldMovement(p, input.x, input.z, dt, c.player.minMove, c.handling.jabTapWindow)
          : stepTimedHeldMovement(
              p,
              input.x,
              input.z,
              input.heldFor,
              input.releases ?? [],
              c.player.minMove,
              c.handling.jabTapWindow,
            );
      if (action === 'jab') {
        const id = import.meta.env?.DEV ? motionAudit.request(i, 'jab') : 0;
        const accepted = p.jabCd <= 0;
        if (accepted) {
          const w = stickToWorld(p.pendingMoveX, p.pendingMoveZ);
          jab(i, w.x, w.z);
          p.jabCd = c.handling.jabCooldown;
        }
        if (import.meta.env?.DEV) {
          motionAudit.decision(
            i,
            id,
            'jab',
            accepted ? 'accepted' : 'rejected',
            accepted ? undefined : 'jab-cooldown',
          );
          if (accepted) motionAudit.executed(i, id, 'jab', { evidence: 'jab-started' });
        }
      } else if (action === 'dribble') {
        // The press goes on and moves him: a jab still playing gives way to it.
        p.jab = 0;
        p.jabLatch = pressed;
        if (holding) {
          p.handling = 'dribble';
          duel.dribbles++;
          sound('dribble');
          if (import.meta.env?.DEV) {
            const id = motionAudit.request(i, 'dribble');
            motionAudit.decision(i, id, 'dribble', 'accepted');
            motionAudit.executed(i, id, 'dribble', { evidence: 'held-movement-classified' });
          }
        }
      }
      // A press still being told apart from a jab holds him where he dribbles, facing as he
      // was, from its first tick (a touch can arrive with no time held yet).
      jabWait = dribbleJab && pressed && action !== 'dribble';
    } else {
      cancelHeldMovement(p);
      if (pressed) p.jabLatch = true;
    }
    if (!pressed) p.jabLatch = false;
    const anchored = duel.owner === i && duel.ballState === 'held' && p.handling === 'hold';
    const moving =
      disabled || anchored || jabWait || p.chargeStance || staggering || latched ? 0 : stick;
    const pivoting = !disabled && p.shotPivot !== null;
    p.moving = moving;
    const guardAngle = defensiveFacing(i);
    const { owner: ballController, crossing, skill } = duel.ballControl;
    const dribbleSkillActive = ballController === i && (crossing || skill !== null);
    const pushAge = duel.time - p.defensePushAt;
    const forearmMode: ForearmMode | null =
      pushAge < c.defense.hands.pushDuration
        ? 'push'
        : p.defenseHands === 'brace' || p.defenseHands === 'forearm'
          ? p.defenseHands
          : null;
    // A stick still held after a two-hand shove starts its one-forearm push from the beginning.
    if (forearmMode !== 'forearm') {
      p.forearmSince = null;
      p.forearmCycle = -1;
    } else p.forearmSince ??= duel.time;
    const forearmGap = forearmMode ? currentForearmGap(i, forearmMode) : null;
    const forearmContact =
      forearmGap !== null && forearmGap <= c.defense.hands.forearmContactTolerance;
    const lowStance = p.mode === 'post' && human && !owner && !inboundReceiver;
    const contact = stepContactFor(i);
    p.supported = supportHeld(i, contact.gap, direction, stick);
    if (p.supported) squareOn(i, contact);
    updateGuard(i);
    const opponentYaw =
      p.mode === 'post' && !freeMovement() && bodies.players[1 - i]
        ? defensiveStanceYaw(p, o)
        : null;
    // With support on him his chest squares to where they touch; otherwise it finds the man.
    const stanceYaw = p.supported ? Math.atan2(contact.nx, contact.nz) : (opponentYaw ?? p.angle);
    // Low on the man with the ball, on his side toward the rim: the man's way to the rim. A
    // step across it keeps him in front of the man, whichever way the man turns his chest.
    const toRimX = rim.x - o.x,
      toRimZ = rim.z - o.z;
    const pathYaw =
      isLowDefender(i) &&
      bodies.players[1 - i] &&
      Math.hypot(toRimX, toRimZ) > c.defense.support.exitOffset &&
      (p.x - o.x) * toRimX + (p.z - o.z) * toRimZ > 0
        ? Math.atan2(toRimX, toRimZ)
        : null;
    const across = (yaw: number, vx: number, vz: number) => vx * Math.cos(yaw) - vz * Math.sin(yaw);
    // A slide is a step across his chest, or across the man's way to the rim, whichever the
    // stick is more: with the man at his shoulder turning his chest, it still slides.
    const chestSide = across(stanceYaw, direction.x, direction.z),
      pathSide = pathYaw === null ? 0 : across(pathYaw, direction.x, direction.z);
    const sideways = Math.abs(pathSide) > Math.abs(chestSide) ? pathSide : chestSide;
    const lateralSprint = c.defense.lateralSprint;
    let slideSide = 0;
    if (input.sprint && lowStance && stick > c.player.minMove) {
      const commandYaw = p.slideCommandYaw;
      const heldSide =
        commandYaw === null
          ? 0
          : direction.x * Math.sin(commandYaw) + direction.z * Math.cos(commandYaw);
      // Compare to the selected stick direction before consulting the live matchup angle.
      // The opposite stick direction is a reversal along the same lateral command.
      if (Math.abs(heldSide) >= stick * lateralSprint.heldDirectionRatio) {
        slideSide = Math.sign(heldSide);
      } else if (
        Math.abs(sideways) >=
        stick * (commandYaw === null ? lateralSprint.enterSideRatio : lateralSprint.exitSideRatio)
      ) {
        slideSide = Math.sign(sideways);
        p.slideCommandYaw = Math.atan2(direction.x * slideSide, direction.z * slideSide);
      }
    }
    if (slideSide === 0) p.slideCommandYaw = null;
    const distance = dist(p, o);
    const gap = contact.gap;
    // Sprint and slides share eligibility and energy. A slide works on a man backing into him
    // too: across, it is how he stays between him and the rim.
    if (p.energy >= c.player.exhaustedThreshold) p.sprintExhausted = false;
    const canBoost =
      Boolean(input.sprint) &&
      p.energy > 0 &&
      !p.sprintExhausted &&
      moving > 0 &&
      p.charge === 0 &&
      !p.move &&
      p.jab === 0 &&
      p.bite === 0 &&
      !p.swipe &&
      !p.pickup &&
      p.jump.grounded &&
      p.jump.phase === 'grounded' &&
      duel.ballState !== 'scored' &&
      guardAngle === null &&
      !forearmContact &&
      !dribbleSkillActive;
    const boostLowStance = canBoost && lowStance && moving > c.player.minMove;
    p.sliding = boostLowStance && slideSide !== 0;
    // Only the stance button stands him up out of his stance: there sprint slides him sideways,
    // and forward or back he keeps the stance and its pace.
    p.sprinting = canBoost && p.mode === 'idle';
    const stat = c.player[p.legend];
    const sprintSpeed = stat.speed * c.movement.sprintMultiplier;
    const normalSpeed =
      stat.speed *
      (p.mode === 'post' ? c.player.postSpeed : 1) *
      (p.charge > 0 ? c.player.chargingSpeed : 1) *
      // Swiping at the ball he is all but rooted to the spot: a driver goes by him.
      (p.swipe ? c.defense.swipe.moveScale : 1);
    const slideSpeed = normalSpeed * lateralSprint.speedMultiplier;
    const speed = p.sprinting ? sprintSpeed : p.sliding ? slideSpeed : normalSpeed;
    let x = 0,
      z = 0;
    if (!disabled) {
      if (!anchored && !jabWait && !p.chargeStance && !staggering && !latched) {
        // A slide goes where the stick points, as a step does: his chest turning on the man
        // does not bend it round him.
        x = direction.x * speed;
        z = direction.z * speed;
      }
      let targetAngle = p.angle;
      if (moving > 0 && (p.mode !== 'post' || (freeMovement() && !p.sliding)))
        targetAngle = Math.atan2(x, z);
      if (p.mode === 'post' && !freeMovement())
        targetAngle =
          !owner &&
          !((duel.ballState === 'inbound' || duel.ballState === 'pass') && duel.inboundOwner === i)
            ? stanceYaw
            : !owner && inboundPlay
              ? // A ball thrown to a shown hand: keep facing the inbounder, so the hand
                // stays where the ball is going instead of swinging after it.
                duel.ballState === 'pass' && duel.inboundPass?.call
                ? facing(p, level.inbound.x, level.inbound.z)
                : facing(p, duel.ball.x, duel.ball.z)
              : facing(p, rim.x, rim.z) + Math.PI;
      else if (anchored || p.charge > 0)
        targetAngle = facing(p, rim.x, rim.z); // triple threat faces the rim
      else if (
        looseInPlay &&
        (p.mode === 'idle' || p.mode === 'contest') &&
        p.jump.phase === 'grounded' &&
        !p.chargeStance &&
        p.bite === 0 &&
        p.jab === 0
      ) {
        const ballAngle = defensiveStanceYaw(p, duel.ball);
        if (ballAngle !== null) {
          const offset = ballAngle - targetAngle;
          // Face the ball at rest. While steering, bias the chest only toward a ball ahead.
          targetAngle =
            moving === 0
              ? ballAngle
              : targetAngle + Math.sin(offset) * Math.max(0, Math.cos(offset)) * 0.7;
        }
      } else if (p.mode === 'contest' && !freeMovement() && !looseInPlay)
        targetAngle = facing(p, o.x, o.z);
      else if (
        p.guarding &&
        p.mode === 'idle' &&
        !p.sprinting &&
        !p.move &&
        p.jump.phase === 'grounded'
      )
        // Upright on the man between him and the rim: the chest stays on him, the stick walks
        // him back or along. A sprint runs him freely.
        targetAngle = facing(p, o.x, o.z);
      else if (guardAngle !== null) {
        targetAngle = guardAngle; // slide/backpedal, chest on the man
        // heavy defenders slide and backpedal slower than they run forward
        const len = Math.hypot(x, z);
        if (len > 1e-6) {
          const along = (x * Math.sin(p.angle) + z * Math.cos(p.angle)) / len;
          const slide = 1 - (1 - c.defense.slideSpeed) * (1 - Math.max(0, along));
          x *= slide;
          z *= slide;
        }
      }
      if (
        (p.chargeStance ||
          p.defenseHands === 'brace' ||
          p.defenseHands === 'forearm' ||
          (pushAge < c.defense.hands.pushDuration && !p.defensePushApplied)) &&
        ((!looseInPlay && !p.sprinting) || forearmContact || p.chargeStance) &&
        bodies.players[1 - i] &&
        dist(p, o) < c.defense.guardRange
      )
        targetAngle = facing(p, o.x, o.z);
      if (staggering) targetAngle = p.staggerYaw;
      // Just down in his stance near the man, a small error in the way he comes at him is
      // taken out, at most a few degrees and for a moment. Contact, a step along him or back
      // off him, a push or the man switching sides ends it; with the stick at rest it adds no
      // step.
      let assisting = false;
      if (duel.time < p.assistUntil) {
        const assist = c.defense.stanceAssist;
        const bearing = facing(p, o.x, o.z);
        const degree = Math.PI / 180;
        if (
          !lowStance ||
          !isLowDefender(i) ||
          touching(gap) ||
          forearmMode !== null ||
          pushAge < c.defense.hands.pushDuration ||
          Math.abs(turnBetween(p.assistBearing, bearing)) > assist.sideSwitch * degree
        )
          p.assistUntil = -Infinity;
        else {
          assisting = true;
          if (moving > c.player.minMove && Math.hypot(x, z) > 1e-6) {
            const error = turnBetween(Math.atan2(x, z), bearing);
            if (Math.abs(error) > assist.approachCone * degree) p.assistUntil = -Infinity;
            else {
              const limit = assist.maxCorrection * degree;
              const turn = clamp(error, -limit, limit) * assist.strength;
              const cos = Math.cos(turn),
                sin = Math.sin(turn);
              // Turning by `turn` on this court: angle = atan2(x, z).
              const nx = x * cos + z * sin,
                nz = -x * sin + z * cos;
              x = nx;
              z = nz;
            }
          }
        }
      }
      if (
        isLowDefender(i) &&
        p.jump.grounded &&
        bodies.players[1 - i] &&
        gap < c.physics.contactPadding
      ) {
        // Across the torsos, the same line the lean and the bodies use: never the centres;
        // supported, square on his back or chest. What of the stick goes into him leans on him
        // at a lean's pace. A press keeps its own direction (supported, it goes all into him),
        // so nothing turns him after the man or round his hip. A step across the man's back
        // he leans on, or across the man's way to the rim from in front of him, is how he stays
        // with him: what of it goes along the man steps him along him in full, round a shoulder
        // too, so he can cut him off. Nearly straight into him (within `support.slideAngle`) it
        // is all press.
        const { pressureApproachSpeed } = c.defense.hands;
        const into = x * contact.nx + z * contact.nz;
        const pace = Math.hypot(x, z);
        if (into > 0 && pace > 1e-6) {
          const press = Math.min(into, pressureApproachSpeed);
          const keep = press / into;
          const baseX = p.supported ? contact.nx * press : x * keep,
            baseZ = p.supported ? contact.nz * press : z * keep;
          const along = z * contact.nx - x * contact.nz;
          const slide =
            Math.abs(along) > Math.tan(c.defense.support.slideAngle * (Math.PI / 180)) * into
              ? along
              : 0;
          const crossYaw = p.supported ? stanceYaw : pathYaw;
          const crossing = crossYaw === null ? 0 : Math.abs(across(crossYaw, x, z)) / pace;
          x = baseX + (contact.nx * press - contact.nz * slide - baseX) * crossing;
          z = baseZ + (contact.nz * press + contact.nx * slide - baseZ) * crossing;
        }
      }
      // A set defender stops a drive into his chest: touching him, the driver only leans on,
      // and keeps whatever of his stick goes past him; bumped back off him, he comes on again
      // no faster. A plain walk into anyone is no bump: the bodies rub, he leans in slowly.
      if (p.jump.grounded && bodies.players[1 - i] && distance > 1e-5) {
        const { nx, nz } = contact;
        const set = setAgainst(i, nx, nz);
        // His forearm on me is contact as much as his chest: it stops me before the chests meet.
        const cap =
          touching(gap) || barOn(1 - i)
            ? set
              ? c.defense.hands.pressureApproachSpeed
              : forcefulDrive(p)
                ? Infinity
                : c.player.walkContactSpeed
            : // A sprint bumped back off him does not run in again at full speed.
              set && !p.bumpReady && p.sprinting && gap < c.physics.contactPadding
              ? c.defense.hands.pressureApproachSpeed
              : Infinity;
        const into = x * nx + z * nz;
        const excess = Math.max(0, into - cap);
        if (excess > 0) {
          // What of his push the other body takes presses them together, and the rub of that
          // holds back sliding along him: leaning in hard he stays on him, brushing past he
          // hardly slows.
          const tx = x - into * nx,
            tz = z - into * nz;
          const slide = Math.hypot(tx, tz);
          const kept =
            slide > 1e-6 ? Math.max(0, slide - c.player.contactFriction * excess) / slide : 0;
          x = tx * kept + nx * cap;
          z = tz * kept + nz * cap;
        }
      }
      if (pivoting) {
        stepShotPivot(p, dt, pivotVelocity);
        x = pivotVelocity.x;
        z = pivotVelocity.z;
        targetAngle = p.angle;
      }
      // A filmed move carries him: its recording's hips set his path and his facing.
      if (p.move) {
        // Free of the defender the two steps straight in go quicker; leaning into him, as filmed.
        const pace = layupPace(i);
        p.move.pace += (pace - p.move.pace) * (1 - Math.exp(-dt / c.animation.moves.paceBlend));
        advanceMove(p, dt);
      }
      if (p.move) {
        stepMove(p, p.move, dt, moveVelocity);
        x = moveVelocity.x;
        z = moveVelocity.z;
        targetAngle = p.angle;
        // Into a set man in his way the steps go no further than his chest (or his forearm on
        // him, or the ball held out in front against it): they close what air is left and stop
        // there, and the recording goes on from where he is, never through him. Along him the
        // step carries on. Meeting him rocks the driver back: he took the weight.
        const barred = barOn(1 - i);
        const near = Math.min(gap, heldBallGap(i));
        if (
          bodies.players[1 - i] &&
          (near < c.physics.contactPadding || barred) &&
          setAgainst(i, contact.nx, contact.nz)
        ) {
          const room = barred ? 0 : Math.max(0, near - c.defense.hands.bodyContactSkin) / dt;
          const cut = x * contact.nx + z * contact.nz - room;
          if (cut > 0) {
            x -= contact.nx * cut;
            z -= contact.nz * cut;
            p.move.x -= contact.nx * cut * dt;
            p.move.z -= contact.nz * cut * dt;
            if (
              (touching(near) || barred) &&
              duel.time - p.nudgedAt >= c.defense.hands.nudgeDuration
            ) {
              p.nudgedAt = duel.time;
              p.nudgeYaw = Math.atan2(-contact.nx, -contact.nz);
              touch(p, o);
            }
          }
        }
      }
      if (p.pickup && !p.pickup.caught) targetAngle = facing(p, duel.ball.x, duel.ball.z);
      const turn = Math.atan2(Math.sin(targetAngle - p.angle), Math.cos(targetAngle - p.angle));
      // The assist after a fresh step into the stance also squares his chest a little sooner.
      const turnRate =
        c.ballControl.turnRate * (assisting ? 1 + c.defense.stanceAssist.strength : 1);
      p.angle += turn * (1 - Math.exp(-turnRate * dt));
      movementRequests[i] = {
        stick: { x: input.x, z: input.z },
        worldVelocity: { x, z },
        opponentRelative:
          !freeMovement() && bodies.players[1 - i] ? { x: o.x - p.x, z: o.z - p.z } : null,
        requestedYaw: targetAngle,
        actualYaw: p.angle,
      };
    }
    if (p.bite > 0 && !disabled) {
      x = p.biteX * c.handling.jabBiteSpeed;
      z = p.biteZ * c.handling.jabBiteSpeed;
    }
    if (p.mode === 'dunk') {
      const d = dist(p, rim) || 1,
        tx = rim.x + Math.max(0.25, (p.x - rim.x) / d) * c.shots.dunkStand,
        tz = rim.z + ((p.z - rim.z) / d) * c.shots.dunkStand;
      x = (tx - p.x) * c.shots.dunkGlide;
      z = (tz - p.z) * c.shots.dunkGlide;
      p.vx = p.vz = 0;
      p.angle = facing(p, rim.x, rim.z);
      // Up over a man in his way the bodies still meet: the glide only leans on him, and the
      // first touch rocks him back a step.
      if (bodies.players[1 - i] && touching(gap)) {
        const cut = x * contact.nx + z * contact.nz - c.defense.hands.pressureApproachSpeed;
        if (cut > 0) {
          x -= contact.nx * cut;
          z -= contact.nz * cut;
        }
        if (!p.dunkMet) dunkContact(i, contact);
      }
    }
    if (p.mode === 'spin') {
      p.spin -= dt;
      if (p.spin <= 0) {
        p.mode = 'idle';
        p.vx *= c.player.spinEndRetention;
        p.vz *= c.player.spinEndRetention;
        if (duel.owner === i && dist(p, rim) < c.shots.dunkRange) {
          p.shotKind = 'jumper';
          p.charge = c.shots.perfectTime;
          p.pathShut = false;
          shoot(i);
        }
      } else p.angle += dt * c.player.spinTurnRate;
    }
    // Heavy bodies: ramp the controlled velocity toward the intent (~0.4 s to top speed).
    // Scripted motion (dunk glide, biting on a fake) and stops while disabled stay direct.
    if (p.chargeStance || staggering) {
      p.moveVX = p.moveVZ = 0;
    } else if (p.pickup) {
      // Brake into reach and follow a rolling ball, without moving the ball itself.
      const d = dist(p, duel.ball);
      const velocity = bodies.ball?.linvel();
      const radial = velocity
        ? ((duel.ball.x - p.x) * velocity.x + (duel.ball.z - p.z) * velocity.z) / Math.max(d, 0.01)
        : 0;
      const speed =
        p.pickup.caught || p.pickup.time >= CONTACT_TAKES.pickupLooseBall.events.handBallContact!
          ? 0
          : clamp((d - CHARACTERS[p.legend].reach) * 10 + radial, -1, sprintSpeed);
      p.moveVX = ((duel.ball.x - p.x) * speed) / Math.max(d, 0.01);
      p.moveVZ = ((duel.ball.z - p.z) * speed) / Math.max(d, 0.01);
    } else if (p.mode === 'dunk' || pivoting || p.move || (p.bite > 0 && !disabled)) {
      p.moveVX = x;
      p.moveVZ = z;
    } else {
      rampTarget.x = x;
      rampTarget.z = z;
      // Keep the same braking time scale while shedding speed above the walk limit.
      const rampSpeed = p.sliding
        ? slideSpeed
        : p.sprinting || Math.hypot(p.moveVX, p.moveVZ) > stat.speed + 1e-6
          ? sprintSpeed
          : stat.speed;
      approachVelocity(
        { x: p.moveVX, z: p.moveVZ },
        rampTarget,
        rampSpeed,
        c.movement.accelTime,
        c.movement.brakeTime,
        dt,
        rampOut,
      );
      p.moveVX = rampOut.x;
      p.moveVZ = rampOut.z;
    }
    if (p.supported) {
      // Supported on him, what is left of a run in along him goes into the lean, not round him:
      // along his back he moves only as far and as fast as his stick steps him there now.
      // Pushes from outside (p.vx, p.vz) stay as they are.
      const along = p.moveVZ * contact.nx - p.moveVX * contact.nz;
      const asked = z * contact.nx - x * contact.nz;
      const kept = clamp(along, Math.min(0, asked), Math.max(0, asked));
      p.moveVX += (along - kept) * contact.nz;
      p.moveVZ -= (along - kept) * contact.nx;
    }
    p.vx *= Math.exp(-c.physics.damping * (staggering ? 0.65 : 1) * dt);
    p.vz *= Math.exp(-c.physics.damping * (staggering ? 0.65 : 1) * dt);
    // vertical velocity and collision response stay with Rapier
    b.setLinvel(
      {
        x: p.moveVX + p.vx,
        y: b.linvel().y,
        z: p.moveVZ + p.vz,
      },
      true,
    );
    bodies.torsos[i]?.setRotationWrtParent(yawRotation(p.angle, torsoYaw));
    const bounds = level.bounds;
    const bx = clamp(p.x, bounds.minX, bounds.maxX),
      bz = clamp(p.z, bounds.minZ, bounds.maxZ);
    if (bx !== p.x || bz !== p.z) {
      // keep the resting height: snapping to the spawn height would pop the body up 3 cm
      b.setTranslation({ x: bx, y: b.translation().y, z: bz }, true);
      if (bx !== p.x) p.moveVX = 0;
      if (bz !== p.z) p.moveVZ = 0;
    }
    if (!p.sprinting) {
      const moveDrain = c.player.moveDrain + (p.mode === 'post' ? c.player.postDrain : 0);
      p.energy = clamp(
        p.energy +
          dt *
            (moving > c.player.drainThreshold && !disabled
              ? -moveDrain * (p.sliding ? lateralSprint.drainMultiplier : 1)
              : moving > 0
                ? c.player.slowRecovery
                : c.player.recovery),
        0,
        c.player.energyMax,
      );
    }
    // An empty tank, however it emptied: no sprint and no jump until he has caught his breath.
    if (p.energy <= 0) p.sprintExhausted = true;
    // Both controllers wait for the same contact marker. CPU keeps its own attempt odds.
    const attempt =
      human ||
      (p.steal > c.ai.stealInterval &&
        dist(p, o) < c.ai.stealRange &&
        o.charge === 0 &&
        o.mode !== 'post');
    stepSwipe(
      i,
      attempt &&
        input.r &&
        !p.chargeStance &&
        !staggering &&
        !disabled &&
        !p.pickup &&
        p.jump.phase === 'grounded',
      dt,
    );
    const canRecover =
      duel.owner < 0 &&
      duel.ballState === 'loose' &&
      p.jump.grounded &&
      isOnCourt(duel.ball, PASS_COURT) &&
      duel.looseTimer <= 0 &&
      duel.time >= p.strippedUntil &&
      !disabled &&
      !staggering &&
      !p.chargeStance &&
      dist(p, duel.ball) < c.ball.reach;
    if (p.pickup) {
      const pickup = p.pickup,
        previous = pickup.time;
      pickup.time += dt;
      if (crossedEvent('pickupLooseBall', 'handBallContact', previous, pickup.time)) {
        if (canRecover && pickupContact(p)) {
          pickup.caught = true;
          Object.assign(pickup.origin, duel.ball);
          say('Recovered. Back to work.', i);
          gain(i, 'pickup-contact');
        }
      }
      if (pickup.time >= CONTACT_TAKES.pickupLooseBall.duration) p.pickup = null;
    } else if (canRecover && duel.ball.y < c.ball.pickupHeight) {
      const chasing = !human || duel.time < p.chaseUntil;
      if (duel.ball.y <= FLOOR_PICKUP) {
        const toward = direction.x * (duel.ball.x - p.x) + direction.z * (duel.ball.z - p.z);
        if (
          (chasing || (pressed && toward > 0)) &&
          p.jump.phase === 'grounded' &&
          !p.move &&
          (p.mode === 'idle' || p.mode === 'contest')
        ) {
          p.swipe = null;
          p.pickup = { time: 0, caught: false, origin: { ...duel.ball } };
        }
      } else if (pressed || moving > c.player.minMove || input.q || input.r || chasing) {
        // A ball still in the air keeps the existing standing catch.
        say('Recovered. Back to work.', i);
        gain(i);
      }
    }
    p.prevQ = input.q;
    p.prevJump = Boolean(input.jump);
    p.prevR = input.r;
    p.prevInbound = Boolean(input.inbound);
    p.prevSprint = Boolean(input.sprint);
    p.prevStickShot = Boolean(input.stickShot);
    p.prevX = input.x;
    if (import.meta.env?.DEV) {
      if (p.charge > 0)
        motionAudit.confirm(i, 'shoot_charge', { evidence: 'charge-increased', charge: p.charge });
      if (p.mode === 'contest' || p.stanceContest)
        motionAudit.confirm(i, 'contest', {
          evidence: !p.stanceContest
            ? 'contest-mode'
            : p.mode === 'post'
              ? 'low-stance-contest'
              : 'button-contest',
          mode: p.mode,
        });
    }
  });
  const request = useGameStore.getState().inboundPassRequest;
  if (!freeMovement() && request && request.id !== duel.lastInboundRequestId) {
    duel.lastInboundRequestId = request.id;
    if (
      request.positioning &&
      duel.ballState === 'inbound' &&
      duel.inboundOwner === request.receiver &&
      duel.inboundStage === 'position'
    ) {
      const receiver = duel.players[request.receiver];
      if (receiver.mode !== 'down' && receiver.mode !== 'stun' && receiver.mode !== 'dunk') {
        receiver.mode = receiver.mode === 'post' ? 'idle' : 'post';
        if (import.meta.env?.DEV)
          motionAudit.resolveInbound(request.id, true, undefined, {
            evidence: 'inbound-positioning',
            mode: receiver.mode,
          });
        sound('post');
        say(
          receiver.mode === 'post'
            ? 'Seal the defender. Show a hand for the ball.'
            : 'Get open. Keep moving.',
          request.receiver,
        );
      } else if (import.meta.env?.DEV)
        motionAudit.resolveInbound(request.id, false, `mode-${receiver.mode}`);
    } else {
      duel.players[request.receiver].passRequestAt = duel.time;
      const launched = inboundPassController.launch(request.receiver);
      if (import.meta.env?.DEV)
        motionAudit.resolveInbound(
          request.id,
          launched,
          launched
            ? undefined
            : duel.inboundStage === 'position'
              ? 'positioning-not-complete'
              : 'launch-not-available',
          { evidence: 'inbound-launch', launched },
        );
      if (import.meta.env?.DEV)
        motionRecorder.event(
          'inbound.launch',
          { requestId: request.id, receiver: request.receiver, launched },
          {
            reason: launched
              ? undefined
              : duel.inboundStage === 'position'
                ? 'positioning-not-complete'
                : 'launch-not-available',
          },
        );
    }
  }
  // A double forward flick commits one forearm shove after its preparation, hit or miss.
  duel.players.forEach((p, i) => {
    if (
      p.defensePushApplied ||
      duel.time - p.defensePushAt < c.defense.hands.pushContactTime ||
      duel.time - p.defensePushAt > c.defense.hands.pushDuration
    )
      return;
    if (import.meta.env?.DEV && freeMovement())
      motionRecorder.event(
        'push.performed',
        { target: null, impulse: null, contact: false, applied: false },
        { slot: i, reason: 'no-opponent' },
      );
    if (
      freeMovement() ||
      !bodies.players[1 - i] ||
      p.mode === 'down' ||
      p.mode === 'stun' ||
      p.chargeStance ||
      !p.jump.grounded ||
      duel.time < p.staggerUntil ||
      !armsOnRightStick(i)
    ) {
      p.defensePushApplied = true;
      if (import.meta.env.DEV && pushEvidence[i])
        pushEvidence[i]!.result = bodies.players[1 - i] ? 'unavailable' : 'no-opponent';
      return;
    }
    const o = duel.players[1 - i];
    const impulse = defensivePushImpulse(
      { x: p.x, z: p.z, angle: p.angle, mass: c.player[p.legend].mass },
      { x: o.x, z: o.z, mass: c.player[o.legend].mass },
    );
    const gap = currentForearmGap(i, 'push');
    const measuredContact = gap !== null && gap <= c.defense.hands.forearmContactTolerance;
    const targetAvailable = o.jump.grounded && o.mode !== 'dunk' && o.mode !== 'down';
    // Sample contact through a short window so low render rates cannot turn an
    // unrendered extension frame into either a hit or a permanent early miss.
    if (
      (!impulse || !measuredContact) &&
      duel.time - p.defensePushAt < c.defense.hands.pushContactEnd
    )
      return;
    p.defensePushApplied = true;
    const result = !impulse
      ? 'out-of-range-or-facing'
      : gap === null
        ? 'no-fresh-forearm'
        : !measuredContact
          ? 'forearm-out-of-reach'
          : !targetAvailable
            ? 'unavailable'
            : 'hit';
    if (import.meta.env?.DEV && pushEvidence[i]) {
      const evidence = pushEvidence[i]!;
      evidence.withinRange = !!impulse;
      evidence.contactEstablished = measuredContact;
      evidence.measuredGap = gap;
      evidence.result = result;
      evidence.velocityBefore = bodies.players[1 - i]?.linvel() ?? null;
      evidence.requestedDeltaVelocity = impulse;
    }
    if (import.meta.env?.DEV)
      motionRecorder.event(
        'contact.push',
        {
          computedImpulse: impulse,
          impulse: result === 'hit' ? impulse : null,
          target: 1 - i,
          applied: result === 'hit',
          measuredContact,
          measuredGap: gap,
          forearm: forearmContacts[i],
        },
        { slot: i, reason: result },
      );
    if (!impulse || result !== 'hit') {
      if (result === 'out-of-range-or-facing' || result === 'forearm-out-of-reach')
        say('Push je promašio. Priđi i okreni se protivniku.', i);
      return;
    }
    o.vx += impulse.x;
    o.vz += impulse.z;
    o.staggerUntil = duel.time + c.defense.hands.pushRecovery;
    // Shoved in the back he stumbles the way he was facing; he does not spin around to look.
    o.staggerYaw = o.angle;
    // The hands land: his upper body goes the way they push it before his feet catch up.
    o.nudgedAt = duel.time;
    o.nudgeYaw = Math.atan2(impulse.x, impulse.z);
    if (import.meta.env?.DEV && pushEvidence[i]) {
      pushEvidence[i]!.impulseApplied = true;
      pushEvidence[i]!.origin = { x: o.x, z: o.z };
    }
    duel.defensePushes++;
    sound('post');
    impact(p);
    say('Obe podlaktice — napravi prostor!', i);
  });
  // Resting on him, the forearm leans him off, slowly, all the while it touches: he has to
  // push back to hold his ground, or slide along it to get by.
  duel.players.forEach((p, i) => {
    if (p.forearmSince === null || freeMovement() || !barOn(i)) return;
    const o = duel.players[1 - i];
    if (!p.jump.grounded || !o.jump.grounded || o.mode === 'dunk' || o.mode === 'down') return;
    const d = dist(p, o) || 1;
    o.vx += ((o.x - p.x) / d) * c.defense.hands.forearmLean * dt;
    o.vz += ((o.z - p.z) / d) * c.defense.hands.forearmLean * dt;
  });
  // Low in his stance and leaning on the man with the ball, his weight moves him back: slowly,
  // all the while he presses, and only as far as he outweighs a lean back into him.
  duel.players.forEach((p, i) => {
    if (freeMovement() || !bodies.players[1 - i] || !isLowDefender(i)) return;
    const o = duel.players[1 - i];
    if (!p.jump.grounded || !o.jump.grounded || o.mode === 'dunk' || o.mode === 'down') return;
    // The step's one contact, as the movement used it.
    const contact = stepContactFor(i);
    if (p.supported) squareOn(i, contact);
    const { gap, nx, nz } = contact;
    if (!touching(gap)) return;
    const { pressureApproachSpeed, stanceLean } = c.defense.hands;
    const press = clamp((p.moveVX * nx + p.moveVZ * nz) / pressureApproachSpeed, 0, 1);
    const back = clamp(-(o.moveVX * nx + o.moveVZ * nz) / pressureApproachSpeed, 0, 1);
    const mass = c.player[p.legend].mass,
      theirs = c.player[o.legend].mass;
    const net = press * mass - back * theirs;
    if (net <= 0) return;
    o.vx += nx * stanceLean * (net / theirs) * dt;
    o.vz += nz * stanceLean * (net / theirs) * dt;
  });
  // Holding the stick keeps pushing with one forearm: weaker, and only while it really touches.
  duel.players.forEach((p, i) => {
    if (p.forearmSince === null) return;
    const { forearmCycle, forearmContactTime, forearmContactEnd, forearmContactTolerance } =
      c.defense.hands;
    const age = duel.time - p.forearmSince;
    const cycle = Math.floor(age / forearmCycle),
      phase = age - cycle * forearmCycle;
    if (cycle <= p.forearmCycle || phase < forearmContactTime || phase > forearmContactEnd) return;
    const o = duel.players[1 - i];
    if (
      freeMovement() ||
      !bodies.players[1 - i] ||
      p.mode === 'down' ||
      p.mode === 'stun' ||
      p.chargeStance ||
      !p.jump.grounded ||
      duel.time < p.staggerUntil ||
      !armsOnRightStick(i) ||
      !o.jump.grounded ||
      o.mode === 'dunk' ||
      o.mode === 'down'
    )
      return;
    const impulse = defensivePushImpulse(
      { x: p.x, z: p.z, angle: p.angle, mass: c.player[p.legend].mass },
      { x: o.x, z: o.z, mass: c.player[o.legend].mass },
      c.defense.hands.forearmSpeed,
    );
    const gap = currentForearmGap(i, 'forearm');
    if (!impulse || gap === null || gap > forearmContactTolerance) return;
    p.forearmCycle = cycle;
    o.vx += impulse.x;
    o.vz += impulse.z;
    o.nudgedAt = duel.time;
    o.nudgeYaw = Math.atan2(impulse.x, impulse.z);
    duel.forearmPushes++;
    sound('bump');
    if (import.meta.env?.DEV)
      motionRecorder.event(
        'contact.forearm',
        { impulse, target: 1 - i, measuredGap: gap, repeat: cycle, forearm: forearmContacts[i] },
        { slot: i, reason: 'hit' },
      );
  });
  // ---- body contact
  const gap = bodyGap();
  duel.players.forEach((p, i) => {
    const o = duel.players[1 - i];
    // Across the closest points of the torsos: through the chests, or round a shoulder.
    const { nx, nz } = bodyContact(i);
    const into = p.moveVX * nx + p.moveVZ * nz;
    const pressing = into > c.player.minMove;
    // One bump a drive: he eases off before his next one, so steady pressure only leans.
    if (!pressing) p.bumpReady = true;
    if (!bodies.players[1] || gap >= c.physics.contactPadding) return;
    if (o.mode === 'down' && pressing && p.mode !== 'down' && p.grace <= 0) {
      p.mode = 'down';
      p.fallBackward = false;
      p.timer = c.player.downDuration;
      if (duel.owner === i) loose(i, 'trip-contact');
      p.mode = 'down';
      impact(p, true);
      say('Trip hazard. No workers’ comp.', i);
    } else if (
      // Contact range only readies arms, lean and hips: the bump waits for the bodies to touch,
      // and comes only from a sprint or a back-down. Walking, the bodies only rub.
      touching(gap) &&
      forcefulDrive(p) &&
      p.bumpReady &&
      p.mode !== 'down' &&
      p.mode !== 'stun' &&
      p.jump.grounded &&
      o.jump.grounded &&
      !isLowDefender(i) &&
      pressing &&
      p.cooldown <= 0
    ) {
      // Along the line between them, as hard as the drive is square to it: head-on in full,
      // past a shoulder only a little.
      const square = into / Math.hypot(p.moveVX, p.moveVZ);
      const power =
        c.player[p.legend].power *
        (p.mode === 'post' ? c.player.postImpulse : c.player.normalImpulse);
      const ratio = c.player[p.legend].mass / c.player[o.legend].mass;
      const kick = power * ratio * square;
      const set = setAgainst(i, nx, nz);
      // A set defender gives a short step and the driver takes the weight: he is stopped
      // and rocked back. Anyone else takes the whole bump. Either way the driver gives back
      // a little of his drive: past a shoulder, that bends his path.
      const shoved = set ? kick * c.defense.hands.plantedBumpScale : kick;
      o.vx += nx * shoved;
      o.vz += nz * shoved;
      // His short step back: a sprint gives no more of it than a walk.
      const recoil = Math.min(into, c.player[p.legend].speed) * c.player.bumpRecoil;
      p.vx -= nx * recoil;
      p.vz -= nz * recoil;
      // Stopped on the spot by a set defender: his run no longer carries him into the chest.
      if (set && p.sprinting) {
        const over = Math.max(0, into - c.defense.hands.pressureApproachSpeed);
        p.moveVX -= nx * over;
        p.moveVZ -= nz * over;
      }
      const taker = set ? p : o;
      taker.nudgedAt = duel.time;
      taker.nudgeYaw = set ? Math.atan2(-nx, -nz) : Math.atan2(nx, nz);
      p.bumpReady = false;
      p.cooldown = c.player.bumpCooldown;
      duel.bumps++;
      impact(p);
      if (import.meta.env?.DEV)
        motionRecorder.event(
          'contact.bump',
          { target: 1 - i, gap, square, set, shoved },
          { slot: i, reason: 'touch' },
        );
    } else if (
      touching(gap) &&
      (!forcefulDrive(p) || isLowDefender(i)) &&
      p.bumpReady &&
      pressing &&
      p.mode !== 'down' &&
      p.mode !== 'stun' &&
      p.jump.grounded &&
      o.jump.grounded
    ) {
      // A walk into him is only a touch, marked once a drive: softly, without a shake. Low in
      // his stance a defender leans his weight on the man he guards, whose upper body gives.
      p.bumpReady = false;
      touch(p, o);
      if (isLowDefender(i)) {
        o.nudgedAt = duel.time;
        o.nudgeYaw = Math.atan2(nx, nz);
      }
    }
  });
  // ---- ball
  const ball = bodies.ball;
  guardBall(-1, null, null);
  if (ball && !freeMovement()) {
    syncBallCollision(ball, duel.ballState, BALL_CLEARANCE);
    if (duel.ballState !== 'held') {
      duel.ballControl.owner = -1;
      cancelDribbleSkill(duel.ballControl);
    }
    if (duel.ballState === 'held' && duel.owner >= 0) {
      duel.lastTouch = duel.owner;
      const p = duel.players[duel.owner];
      const body = bodies.players[duel.owner]?.translation() ?? {
        x: p.x,
        y: c.physics.bodyY,
        z: p.z,
      };
      const wasSkill = duel.ballControl.skill !== null;
      const target = stepBallHandling(
        duel.ballControl,
        duel.owner,
        p.legend,
        jabBody(p, body),
        p.angle,
        p.handling,
        p.hand,
        p.mode === 'post',
        shotMeter(p),
        ball.translation(),
        dt,
        bodies.players[1 - duel.owner] ? duel.players[1 - duel.owner] : undefined,
        filmedMoveBall(p),
        gatheredMove(p),
      );
      if (p.pickup?.caught) {
        const { duration, events } = CONTACT_TAKES.pickupLooseBall;
        const at = events.handBallContact!;
        const t = clamp((p.pickup.time - at) / (duration - at), 0, 1);
        const lift = t * t * (3 - 2 * t);
        const from = p.pickup.origin;
        target.x = from.x + (target.x - from.x) * lift;
        target.y = from.y + (target.y - from.y) * lift;
        target.z = from.z + (target.z - from.z) * lift;
      }
      if (wasSkill || duel.ballControl.skill) p.hand = duel.ballControl.hand;
      ball.setGravityScale(0, true);
      ball.setNextKinematicTranslation(target);
      guardBall(duel.owner, p.handling === 'hold' ? target : null, body);
    } else if (duel.ballState === 'shot' || duel.ballState === 'smash') {
      ball.setGravityScale(0, true);
      ball.setLinvel(
        {
          x: 0,
          y: 0,
          z: 0,
        },
        true,
      );
      const f = duel.flight;
      f.t += dt;
      let t = Math.min(1, f.t / f.duration);
      if (duel.ballState === 'smash') t = Math.sin(t * Math.PI);
      const arc = duel.ballState === 'shot' ? f.arc : c.ball.smashArc;
      flightPoint.x = f.sx + (f.tx - f.sx) * t;
      flightPoint.y = f.sy + (f.ty - f.sy) * t + Math.sin(t * Math.PI) * arc;
      flightPoint.z = f.sz + (f.tz - f.sz) * t;
      ball.setNextKinematicTranslation(flightPoint);
      if (
        duel.ballState === 'shot' &&
        f.t < f.duration &&
        (f.t >= f.blockAt || dunkBlocked(f, flightPoint))
      )
        rejectShot(f, flightPoint, ball);
      else if (f.t >= f.duration) {
        if (duel.ballState === 'smash') duel.ballState = 'held';
        else if (f.made) {
          duel.score[f.shooter] += f.points;
          useGameStore.setState({
            score: duel.score[0],
            cpuScore: duel.score[1],
          });
          duel.rim = 1;
          sound('swish');
          duel.ballState = 'scored';
          syncBallCollision(ball, duel.ballState, BALL_CLEARANCE);
          duel.resetTimer = c.shots.resetDelay + (f.dunk ? c.shots.dunkHang : 0);
          duel.nextOwner = f.shooter;
          ball.setGravityScale(1, true);
          ball.setLinvel(
            {
              x: 0,
              y: f.dunk ? c.shots.dunkSlamVelocity : c.ball.scoreFallVelocity,
              z: 0,
            },
            true,
          );
          if (f.dunk) {
            const sp = duel.players[f.shooter],
              lateral = (sp.z - rim.z) / c.shots.dunkRange,
              force = hangForce(sp.legend);
            hangOnRim(c.shots.dunkHang, force, lateral, force * c.shots.dunkSlam);
            duel.shake = c.effects.dunkShake;
            impact(sp, true);
            sound('rim');
          }
          say(
            f.dunk
              ? duel.players[f.shooter].legend === 'shaq'
                ? 'SHAQTIN’ THE RIM. Steel is screaming.'
                : 'CHUCK HANGS ON. The rim filed a complaint.'
              : f.shooter === 0
                ? 'BUCKET. Retirement looks good.'
                : 'Chuck: “That’s barbecue chicken.”',
            f.shooter,
          );
          if (
            useGameStore.getState().session.kind === 'duel' &&
            duel.score[f.shooter] >= c.score.winTarget
          ) {
            // The winning basket plays out: the game runs on without an inbound, then ends.
            duel.winner = f.shooter;
            duel.finishTimer = c.score.finishDelay;
          }
        } else {
          duel.ballState = 'loose';
          syncBallCollision(ball, duel.ballState, BALL_CLEARANCE);
          duel.looseTimer = c.shots.looseDelay;
          ball.setGravityScale(1, true);
          const ox = f.tx - rim.x,
            oz = f.tz - rim.z,
            ol = Math.hypot(ox, oz) || 1;
          ball.setLinvel(
            {
              x: Math.max(0.3, ox / ol) * c.ball.looseKick,
              y: c.ball.reboundUpVelocity,
              z: (oz / ol) * c.ball.looseKick + (random() - 0.5),
            },
            true,
          );
          hoopImpulse(
            [f.tx, level.hoop.y, f.tz],
            [(-ox / ol) * c.shots.rimClank, -c.shots.rimClank, (-oz / ol) * c.shots.rimClank],
          );
          duel.rim = 0.8;
          sound('rim');
          say('OFF THE IRON. Scramble!');
        }
      }
    } else if (duel.ballState === 'inbound') {
      ball.setNextKinematicTranslation(level.inbound);
      duel.inboundClock -= dt;
      if (duel.inboundStage === 'position' && duel.inboundClock <= 0) {
        duel.inboundStage = 'pass';
        duel.inboundClock = c.inbound.passWindow;
        sound('whistle');
        say(
          duel.inboundOwner === 0
            ? 'Pass window open — ✕ / A / E to inbound!'
            : 'CPU inbounding. Deny the pass!',
        );
      } else if (duel.inboundStage === 'pass' && duel.inboundClock <= 0) {
        duel.violations++;
        inbound(1 - duel.inboundOwner, 'violation');
      }
    } else if (duel.ballState === 'scored') {
      duel.resetTimer -= dt;
      if (duel.resetTimer <= 0 && duel.winner < 0) inbound(duel.nextOwner, 'score');
    }
    const v = ball.translation();
    duel.ball.x = v.x;
    duel.ball.y = v.y;
    duel.ball.z = v.z;
    const bounds = level.bounds;
    if (
      duel.ballState === 'loose' &&
      ((soloPractice() && duel.looseTimer <= 0) ||
        v.x < bounds.minX ||
        v.x > bounds.maxX ||
        v.z < bounds.minZ ||
        v.z > bounds.maxZ ||
        v.y < c.ball.outDepth)
    )
      inbound(1 - duel.lastTouch, 'oob');
  }
  if (import.meta.env?.DEV) motionAudit.runtime(duel);
  if (duel.winner >= 0) {
    duel.finishTimer -= dt;
    if (duel.finishTimer <= 0) {
      const winner = duel.winner;
      // Shown once: a finished match resumed from the menu goes on as before.
      duel.winner = -1;
      useInputStore.getState().flush();
      useGameStore.setState({
        screen: winner === 0 ? 'win' : 'gameover',
        finalScore: duel.score[0],
      });
    }
  }
  // ---- low-frequency HUD snapshot
  duel.hudTimer += dt;
  if (duel.hudTimer >= c.effects.hudInterval) {
    duel.hudTimer = 0;
    useGameStore.setState((state) =>
      createHudSnapshot(duel, state, HUD_SETTINGS, !!bodies.players[1]),
    );
  }
}
