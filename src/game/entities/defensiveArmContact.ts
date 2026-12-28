import { Bone, Quaternion, Vector3 } from 'three';
import { config, type Legend } from '../data/gameConfig';
import type { DefensiveArmMode } from '../input/defensiveHands';
import type { createArmContact } from './armContact';
import { createDefensiveArmIK, type DefensiveArmLimits } from './defensiveArmIK';
import { palmFrame } from './palmSockets';
import { contactArm } from './locomotion';
import { defensivePushPose } from './defensivePushPose';
import {
  contactCloseness,
  forearmTorsoGap,
  torsoCenterY,
  torsoHalfHeight,
  torsoRadius,
  type TorsoBody,
} from '../simulation/defensivePush';
import { torsoGap } from '../physics/bodyShape';
import { clamp } from '../utils/math';

const LIMITS: Record<'extension' | 'guard' | 'contact', DefensiveArmLimits> = {
  extension: { minFlex: 5, maxFlex: 145, maxTwist: 80, maxWrist: 45 },
  guard: { minFlex: 20, maxFlex: 145, maxTwist: 80, maxWrist: 45 },
  contact: { minFlex: 12, maxFlex: 145, maxTwist: 80, maxWrist: 60 },
};

// Forearm bar: how far the wrist crosses the chest and how much higher the elbow sits (in
// forearm lengths), how deep the bone sits in the torso envelope so the sleeve meets the
// jacket (m), and how much the hand still points at the opponent (0 = flat along the body).
const BAR = { across: 0.62, slope: 0.12, depth: 0.025, hand: 0.4 };

/** Elbow flex (degrees) that puts the wrist at this distance from the shoulder. */
function flexAt(
  { upperLength: a, foreLength: b }: { upperLength: number; foreLength: number },
  distance: number,
  min: number,
  max: number,
) {
  const cos = clamp((distance ** 2 - a ** 2 - b ** 2) / (2 * a * b), -1, 1);
  return clamp((Math.acos(cos) * 180) / Math.PI, min, max);
}

/** Pole that holds the elbow outside and level with the wrist (`lift` above it). */
function levelElbow(
  wrist: Vector3,
  reach: number,
  { upperLength: a, foreLength: b }: { upperLength: number; foreLength: number },
  sign: number,
  lift: number,
  pole: Vector3,
) {
  const { x, y, z } = wrist; // unit direction from the shoulder
  const flat = Math.hypot(x, z);
  const along = (a ** 2 - b ** 2 + reach ** 2) / (2 * reach);
  const off = Math.sqrt(Math.max(a ** 2 - along ** 2, 1e-6));
  const down = clamp(((along - reach) * y - lift) / (off * flat), -1, 1);
  const out = sign * Math.sqrt(1 - down ** 2);
  return pole.set((z * out + x * y * down) / flat, -flat * down, (z * y * down - x * out) / flat);
}

/** Measured wrist-first targets, independent from basketball contact constraints. */
export function createDefensiveArmContact(
  arms: ReturnType<typeof createArmContact>[],
  legend: Legend,
  hipJoints: readonly [Bone | undefined, Bone | undefined],
) {
  const solvers = arms.map(createDefensiveArmIK);
  const up = new Vector3(0, 1, 0);
  const overheadFrame = palmFrame(new Vector3(0, 0, 1), up, new Quaternion());
  const memory = solvers.map((solver) => {
    const shoulder = solver.arm.upper.parent;
    if (!(shoulder instanceof Bone) || !/Shoulder$/.test(shoulder.name))
      throw new Error('Defensive arm requires a measured shoulder girdle');
    const rest = shoulder.quaternion.clone();
    const inverseParent = shoulder.parent!.getWorldQuaternion(new Quaternion()).invert();
    const restDirection = solver.arm.upper.position.clone().applyQuaternion(rest).normalize();
    return {
      shoulder,
      rest,
      restDirection,
      up: up.clone().applyQuaternion(inverseParent),
      elevation: 0,
      weight: 0,
      flex: 95,
      initialized: false,
      direction: new Vector3(),
      pole: new Vector3(),
      frame: new Quaternion(),
      socketInverse: solver.arm.socket.quaternion.clone().invert(),
      overheadReach:
        solver.length +
        solver.arm.socket.position
          .clone()
          .applyQuaternion(
            overheadFrame.clone().multiply(solver.arm.socket.quaternion.clone().invert()),
          ).y,
    };
  });
  // Read only through the test seam; no changes to the authored skeleton or skinning.
  const root = arms[0].upper;
  root.userData.defensiveArmContact = {
    legend,
    solvers,
    memory,
    get mode() {
      return mode;
    },
  };
  const left = new Vector3(),
    forward = new Vector3(),
    shoulder = new Vector3();
  const direction = new Vector3(),
    pole = new Vector3(),
    normal = new Vector3(),
    fingers = new Vector3();
  const worldNormal = new Vector3(),
    worldFingers = new Vector3(),
    worldPole = new Vector3();
  const target = new Vector3(),
    desiredClavicle = new Vector3();
  const frame = new Quaternion(),
    yaw = new Quaternion(),
    handWorld = new Quaternion(),
    shoulderRotation = new Quaternion();
  const transform = (local: Vector3, world: Vector3) => world.copy(local).applyQuaternion(yaw);
  let mode: DefensiveArmMode = 'none';
  /** An arm is aiming at a pose now, not only fading out or handed to another layer. */
  let engaged = false;
  let contactSide: -1 | 1 = 1;
  const contactPoint = new Vector3(),
    forearm = new Vector3(),
    toward = new Vector3();
  const contactArms: ReturnType<typeof createDefensiveArmIK>['debug'][] = [];
  const debug = {
    selectedArm: 'left' as 'left' | 'right' | 'both',
    virtual: true,
    target: new Vector3(),
    forearm: new Vector3(),
    targetDistance: null as number | null,
    contactValid: false,
    opponentDistance: Infinity,
    /** Between the torsos as they face (bodyShape.ts): what contact closeness reads. */
    opponentGap: Infinity,
    phase: 'none' as string,
  };
  return {
    solvers,
    debug,
    contactArms,
    get active() {
      return memory.some((m) => m.weight > 0.001);
    },
    get engaged() {
      return engaged;
    },
    update(
      hands: DefensiveArmMode,
      floor: Vector3,
      angle: number,
      opponent: TorsoBody | null,
      dt: number,
      enabled: boolean,
      pushProgress = 0,
      time = 0,
      /** What a recorded push leaves to this solver: 0 while the clip owns the arms. */
      share = 1,
      /** Arm that keeps a held push until the stick returns; 0 follows the opponent's side. */
      pushSide: -1 | 0 | 1 = 0,
      /** Arms another layer poses (left first): each fades out of the solver smoothly. */
      yieldArms: readonly [boolean, boolean] = [false, false],
    ) {
      mode = enabled ? hands : 'none';
      engaged = mode !== 'none' && yieldArms.some((yielded) => !yielded);
      yaw.setFromAxisAngle(up, angle);
      left.set(Math.cos(angle), 0, -Math.sin(angle));
      forward.set(Math.sin(angle), 0, Math.cos(angle));
      const push = defensivePushPose(pushProgress);
      if (pushSide) contactSide = pushSide;
      else if (opponent)
        contactSide = contactArm(
          (opponent.x - floor.x) * left.x + (opponent.z - floor.z) * left.z,
          contactSide,
          config.animation.contactSideDeadzone,
        );
      debug.selectedArm = mode === 'push' ? 'both' : contactSide > 0 ? 'left' : 'right';
      debug.virtual = !opponent;
      debug.contactValid = false;
      debug.targetDistance = null;
      debug.opponentDistance = opponent
        ? Math.hypot(opponent.x - floor.x, opponent.z - floor.z)
        : Infinity;
      debug.opponentGap = opponent
        ? torsoGap(
            { x: floor.x, z: floor.z, angle, legend },
            { x: opponent.x, z: opponent.z, angle: opponent.angle ?? 0, legend: opponent.legend },
          )
        : Infinity;
      debug.phase = mode === 'push' || mode === 'forearm' ? push.phase : mode;
      contactArms.length = 0;
      if (opponent) contactPoint.set(opponent.x, torsoCenterY(opponent), opponent.z);
      else {
        // Training shows the gesture against a local target without creating contact.
        contactPoint
          .copy(floor)
          .addScaledVector(forward, config.physics.radius + solvers[0].foreLength * 0.7);
        solvers[0].arm.upper.getWorldPosition(shoulder);
        contactPoint.y = shoulder.y - solvers[0].upperLength;
      }
      debug.target.copy(contactPoint);
      const blend = 1 - Math.exp(-18 * dt);
      for (const [i, solver] of solvers.entries()) {
        const m = memory[i],
          sign = i === 0 ? 1 : -1;
        if (!enabled) {
          // Possession/catching immediately owns the full chain, including clavicle.
          m.weight = 0;
          m.elevation = 0;
          m.initialized = false;
          solver.debug.weight = 0;
          solver.reset();
          continue;
        }
        const yielded = yieldArms[i];
        const active = mode !== 'none' && !yielded;
        m.weight += (Number(active) - m.weight) * blend;
        if (m.weight < 0.001) {
          m.weight = 0;
          m.initialized = false;
          solver.debug.weight = 0;
          continue;
        }
        const selected = (i === 0 ? 1 : -1) === contactSide;
        const reaching = mode === 'wide' || mode === (i === 0 ? 'left' : 'right');
        // RS to one side, in contact the other arm leans its forearm on the man's body, as a
        // brace does.
        const restOn =
          (mode === 'left' || mode === 'right') &&
          !reaching &&
          debug.opponentGap < config.defense.hands.restArmGap;
        const bar = mode === 'brace' || mode === 'forearm' || restOn;
        const lateral = reaching || (bar && !selected && !restOn);
        const overhead = mode === 'up' || mode === 'wave';
        const contact = (bar && (selected || restOn)) || mode === 'push';
        const kind = contact ? 'contact' : !active || mode === 'charge' ? 'guard' : 'extension';
        let elevation = 0;
        if (active) {
          let flex: number;
          if (lateral) {
            direction.set(sign, 0, 0.12).normalize();
            flex = 12;
            elevation = 0.1;
            normal.set(0, 0, 1);
            fingers.set(sign, 0, 0);
            pole.set(0, -1, 0.05);
          } else if (overhead) {
            const wave =
              mode === 'wave'
                ? Math.sin(time * config.defense.hands.waveRate * Math.PI * 2 + i * Math.PI)
                : 0;
            direction
              .set(sign * (0.08 + wave * config.defense.hands.waveAmplitude), 1, 0.03)
              .normalize();
            flex = 8 + Math.abs(wave) * 8;
            elevation = 0.35;
            normal.set(0, 0, 1);
            fingers.set(0, 1, 0);
            pole.set(sign, 0, 0.1);
          } else if (mode === 'charge') {
            solver.arm.upper.getWorldPosition(shoulder);
            target
              .copy(floor)
              .addScaledVector(forward, 0.26)
              .addScaledVector(left, sign * 0.025);
            target.y = floor.y + config.player[legend].height * 0.55 + sign * 0.025;
            target.sub(shoulder);
            direction.set(target.dot(left), target.y, target.dot(forward)).normalize();
            flex = flexAt(solver, target.length(), 0, 180);
            elevation = 0;
            normal.set(0, 0, 1);
            fingers.set(-sign * 0.55, -1, 0);
            pole.set(sign * 0.85, -0.6, 0.45);
          } else if (contact) {
            const { upperLength: upperArm, foreLength: fore } = solver;
            // A brace leans on the ribs with the elbow low; a push carries the bar to the chest.
            const barDrop = upperArm * (mode === 'forearm' ? 0.6 : 0.95);
            solver.arm.upper.getWorldPosition(shoulder);
            if (opponent) {
              // Each arm reaches the surface on its own side of the torso; a brace crosses
              // the chest, at the height its forearm prefers within the torso.
              toward
                .copy(shoulder)
                .addScaledVector(left, bar ? -sign * fore * BAR.across : 0)
                .sub(target.set(opponent.x, 0, opponent.z))
                .setY(0)
                .normalize();
              const torsoY = torsoCenterY(opponent),
                half = torsoHalfHeight();
              contactPoint
                .set(
                  opponent.x,
                  bar ? clamp(shoulder.y - barDrop, torsoY - half, torsoY + half) : torsoY,
                  opponent.z,
                )
                .addScaledVector(toward, torsoRadius(opponent, toward) - (bar ? BAR.depth : 0));
              if (selected) debug.target.copy(contactPoint);
            }
            const offset = target.copy(contactPoint).sub(shoulder);
            const extension = mode === 'brace' || restOn ? 0 : push.extension;
            if (bar) {
              // Carry the forearm level across the chest and reach for the torso only as the
              // bodies close in. The hand lies along the opponent: an arm pointed straight
              // ahead pokes with its fingers and never brings the forearm to the body.
              direction.set(-sign * fore * BAR.across, -barDrop, fore * 0.8);
              const reach =
                mode === 'forearm' || restOn ? 1 : contactCloseness(debug.opponentGap) ** 3;
              offset.set(
                sign * clamp(sign * offset.dot(left), -fore * 0.85, -fore * 0.35),
                clamp(offset.y, -upperArm * 1.35, -upperArm * 0.6),
                clamp(offset.dot(forward), fore * 0.6, fore * 1.6),
              );
              direction.lerp(offset, reach);
              direction.z += extension * config.defense.hands.pushReach;
              normal.set(-sign * BAR.hand, 0, -1);
              fingers.set(-sign, 0, BAR.hand);
            } else {
              // Start from an approximately vertical upper arm and horizontal forearm.
              // Aim at the measured lower torso, with bounded reach and elbow flexion.
              direction.set(
                clamp(offset.dot(left), -fore * 0.65, fore * 0.65),
                clamp(offset.y, -upperArm * 1.1, -upperArm * 0.8),
                clamp(offset.dot(forward) + fore * 0.25, fore * 0.85, fore) +
                  extension * config.defense.hands.pushReach,
              );
              normal.set(-sign, 0, 0);
              fingers.set(0, 0, 1);
              pole.set(sign * 0.35, -1, -0.15);
            }
            flex = flexAt(solver, direction.length(), 45, 105);
            direction.normalize();
            if (bar)
              levelElbow(direction, solver.reach(flex), solver, sign, fore * BAR.slope, pole);
            elevation = 0.02 + extension * 0.05;
          } else {
            // Hang the arms just outside the hips, with the palms facing the defended player.
            flex = 16;
            elevation = 0;
            solver.arm.upper.getWorldPosition(shoulder);
            const hip = hipJoints[i]?.getWorldPosition(target) ?? target.copy(floor);
            hip.sub(shoulder);
            const reach = solver.reach(flex);
            const side = clamp(hip.dot(left) + sign * 0.2, -reach * 0.4, reach * 0.4);
            const depth = clamp(hip.dot(forward) + 0.04, -reach * 0.25, reach * 0.25);
            direction.set(side, -Math.sqrt(reach ** 2 - side ** 2 - depth ** 2), depth).normalize();
            normal.set(0, 0, 1);
            fingers.set(0, -1, 0);
            pole.set(-sign, 0, -0.25);
          }
          palmFrame(normal, fingers, frame);
          if (!m.initialized) {
            m.direction.copy(direction);
            m.pole.copy(pole);
            m.frame.copy(frame);
            m.flex = flex;
            m.initialized = true;
          } else {
            m.direction.lerp(direction, blend).normalize();
            m.pole.lerp(pole, blend).normalize();
            m.frame.slerp(frame, blend);
            m.flex += (flex - m.flex) * blend;
          }
        }
        m.elevation += (elevation - m.elevation) * blend;
        desiredClavicle
          .copy(m.restDirection)
          .multiplyScalar(1 - m.elevation)
          .addScaledVector(m.up, m.elevation)
          .normalize();
        shoulderRotation.setFromUnitVectors(m.restDirection, desiredClavicle).multiply(m.rest);
        // A yielding arm hands its clavicle back with the rest of the arm, not at the end.
        m.shoulder.quaternion.slerp(shoulderRotation, share * (yielded ? m.weight : 1));
        m.shoulder.updateWorldMatrix(true, true);
        solver.arm.upper.getWorldPosition(shoulder);
        transform(m.direction, direction);
        target.copy(shoulder).addScaledVector(direction, solver.reach(m.flex));
        frame.copy(yaw).multiply(m.frame);
        worldNormal.set(0, 0, 1).applyQuaternion(frame);
        worldFingers.set(0, 1, 0).applyQuaternion(frame);
        handWorld.copy(frame).multiply(m.socketInverse);
        target.add(direction.copy(solver.arm.socket.position).applyQuaternion(handWorld));
        transform(m.pole, worldPole);
        solver.solve(
          target,
          worldNormal,
          worldFingers,
          worldPole,
          m.weight * share,
          LIMITS[kind],
          dt,
          true,
        );
        if (contact && opponent && m.weight > 0.8) {
          const arm = solver.debug;
          contactArms.push(arm);
          const distance = forearmTorsoGap(arm, opponent, 0, 0, 0, forearm, mode !== 'brace');
          if (debug.targetDistance === null || distance < debug.targetDistance) {
            debug.targetDistance = distance;
            debug.forearm.copy(forearm);
          }
          debug.contactValid ||=
            debug.opponentDistance <= config.defense.hands.pushRange &&
            distance <= config.defense.hands.forearmContactTolerance;
        }
      }
    },
  };
}
