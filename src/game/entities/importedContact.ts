import { Bone, Quaternion, QuaternionLinearInterpolant, Vector3, type Object3D } from 'three';
import type { createLibrary } from '../assets/animationLibrary';
import { config, type Legend } from '../data/gameConfig';
import {
  CONTACT_TAKES,
  contactSample,
  swipeDrop,
  type ContactId,
} from '../simulation/animationEvents';
import { smoothUnit } from '../simulation/ballHandling';
import type { Fighter } from '../simulation/types';
import type { createHandContactPose } from './handContactPose';
import type { LegRig } from './legRig';
import { CHARACTERS } from '../assets/manifest';

/** The recording supplies the bend or swipe. The existing leg and arm solvers
 * keep the shoes planted and close the last gap to the actual ball. */
export function createImportedContact(
  model: Object3D,
  library: ReturnType<typeof createLibrary>,
  legend: Legend,
) {
  function bind(id: ContactId, mirror = false) {
    const clip = library.resolve(id, mirror);
    if (!clip) return [];
    return clip.tracks.flatMap((track) => {
      const [name, property] = track.name.split('.');
      if (property !== 'quaternion' || /UpLeg|Leg|Foot|Toe/.test(name)) return [];
      const bone = model.getObjectByName(name);
      if (!(bone instanceof Bone)) throw new Error('Missing contact bone: ' + name);
      return [
        {
          bone,
          sample: new QuaternionLinearInterpolant(
            track.times,
            track.values,
            4,
            new Float32Array(4),
          ),
        },
      ];
    });
  }
  const takes = {
    stealHigh: [bind('stealHigh'), bind('stealHigh', true)],
    stealMid: [bind('stealMid'), bind('stealMid', true)],
    pickupLooseBall: [bind('pickupLooseBall')],
  };
  const inverse = new Quaternion(),
    q = new Quaternion(),
    target = new Vector3(),
    normal = new Vector3(),
    forward = new Vector3(),
    pole = new Vector3();
  const debug = { id: null as ContactId | null, time: 0, weight: 0, applied: 0 };
  return {
    debug,
    apply(p: Fighter, legs: LegRig | null, ballY: number) {
      const id = p.pickup ? 'pickupLooseBall' : p.swipe?.id;
      debug.id = id ?? null;
      debug.applied = debug.weight = debug.time = 0;
      if (!id) return;
      const elapsed = p.pickup?.time ?? p.swipe!.time;
      const take = CONTACT_TAKES[id];
      const tracks = takes[id][p.pickup ? 0 : p.swipe!.hand];
      if (!tracks.length) return;
      debug.time = contactSample(id, elapsed);
      debug.weight = smoothUnit(elapsed / 0.18) * smoothUnit((take.duration - elapsed) / 0.2);
      const hips = legs?.hips;
      // Keep the gait's lower body. Re-solve the legs after the recorded hip turn.
      for (const { bone, sample } of tracks) {
        if (legs && bone === hips) {
          if (p.pickup) {
            // Keep the captured hip bend, counter-rotate both thighs before the planted solve.
            inverse.copy(hips.quaternion);
            hips.quaternion.slerp(
              q.fromArray(sample.evaluate(debug.time)).normalize(),
              debug.weight,
            );
            inverse.premultiply(q.copy(hips.quaternion).invert());
            for (const leg of legs.legs) leg.thigh.quaternion.premultiply(inverse);
          }
          continue;
        }
        bone.quaternion.slerp(q.fromArray(sample.evaluate(debug.time)).normalize(), debug.weight);
        debug.applied++;
      }
      if (p.pickup && legs) {
        model.updateWorldMatrix(true, true);
        const at = take.events.handBallContact!;
        const dip =
          smoothUnit(elapsed / at) * smoothUnit((take.duration - elapsed) / (take.duration - at));
        legs.sink(CHARACTERS[legend].hips * 0.5 * dip);
      } else if (legs && p.swipe) {
        const contact = smoothUnit(1 - Math.abs(elapsed - take.events.handBallContact!) / 0.25);
        const reach = (id === 'stealMid' ? 0.25 : 0.04) * contact;
        model.updateWorldMatrix(true, true);
        legs.sink(
          swipeDrop(p, ballY) * contact,
          reach * Math.sin(p.angle),
          reach * Math.cos(p.angle),
        );
      }
    },
    aim(p: Fighter, arms: ReturnType<typeof createHandContactPose>['arms'], ball: Vector3) {
      if (!debug.id || !debug.applied) return;
      const elapsed = p.pickup?.time ?? p.swipe!.time;
      const delta = elapsed - CONTACT_TAKES[debug.id].events.handBallContact!;
      const weight = smoothUnit(1 - Math.abs(delta) / (delta < 0 ? 0.19 : 0.15));
      if (!weight) return;
      const hand = p.pickup ? 1 : p.swipe!.hand;
      forward.set(Math.sin(p.angle), 0, Math.cos(p.angle));
      pole
        .set(forward.z, 0, -forward.x)
        .multiplyScalar(hand === 0 ? 1 : -1)
        .addScaledVector(forward, -0.45);
      pole.y = p.pickup ? 0.4 : -0.4;
      if (p.pickup) normal.set(0, -1, 0);
      else normal.copy(ball).sub(arms[hand].upper.getWorldPosition(target)).normalize();
      target.copy(ball).addScaledVector(normal, -config.ball.radius);
      arms[hand].solve(target, normal, forward, pole, weight);
    },
  };
}
