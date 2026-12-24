import {
  Bone,
  PropertyBinding,
  Quaternion,
  QuaternionLinearInterpolant,
  Vector3,
  type AnimationClip,
  type Object3D,
} from 'three';
import { bindAnimationClip } from '../assets/animationClip';
import { config } from '../data/gameConfig';
import { clamp, dampingFactor } from '../utils/math';
import type { LegRig } from './legRig';

export type PushMove = 'forearm-right' | 'forearm-left' | 'both-90' | 'both-45';
/** `contact`: when the recorded arms meet the opponent, in seconds of the clip. */
const MOVES: Record<PushMove, { clip: string; contact: number; loop?: boolean }> = {
  'forearm-right': { clip: 'SHAQ_PUSH_FOREARM_RIGHT_V01', contact: 0.36, loop: true },
  'forearm-left': { clip: 'SHAQ_PUSH_FOREARM_LEFT_V01', contact: 0.36, loop: true },
  'both-90': { clip: 'SHAQ_PUSH_BOTH_HANDS_90_V01', contact: 0.34 },
  'both-45': { clip: 'SHAQ_PUSH_BOTH_HANDS_45_V01', contact: 0.34 },
};
const LEGS = /(?:Left|Right)(?:UpLeg|Leg|Foot|Toe)/;
const smooth = (x: number) => x * x * (3 - 2 * x);

/** Side view of the recorded contact pose, measured from the hips: y up, z forward. */
interface SidePoint {
  y: number;
  z: number;
}
export interface PushReach {
  spine: SidePoint;
  shoulder: SidePoint;
  contact: SidePoint;
}
const turn = ({ y, z }: SidePoint, angle: number) => ({
  y: y * Math.cos(angle) - z * Math.sin(angle),
  z: y * Math.sin(angle) + z * Math.cos(angle),
});

/**
 * The recording pushes a man of Shaq's own height at one distance. Bend that push to this
 * opponent: lean the trunk, lower the arms at the shoulder, move the hips over planted feet.
 */
export function aimPush(reach: PushReach, target: { height: number; distance: number }) {
  const tuning = config.animation.importedPush;
  const lower = reach.contact.y - target.height;
  const lean = clamp(
    tuning.lean + (tuning.leanShare * lower) / Math.max(reach.contact.z, 0.1),
    tuning.lean,
    tuning.maxLean,
  );
  const trunk = turn(
    { y: reach.shoulder.y - reach.spine.y, z: reach.shoulder.z - reach.spine.z },
    lean,
  );
  const shoulder = { y: reach.spine.y + trunk.y, z: reach.spine.z + trunk.z };
  const arm = turn(
    { y: reach.contact.y - reach.shoulder.y, z: reach.contact.z - reach.shoulder.z },
    lean,
  );
  const length = Math.hypot(arm.y, arm.z),
    rise = Math.atan2(arm.y, arm.z);
  const drop = clamp(
    rise - Math.asin(clamp((target.height - shoulder.y) / length, -1, 1)),
    -tuning.maxRaise,
    tuning.maxLower,
  );
  const forward = shoulder.z + length * Math.cos(rise - drop);
  return {
    lean,
    drop,
    shift: clamp(target.distance - forward, -tuning.maxShiftBack, tuning.maxShiftForward),
  };
}

/**
 * Recorded pushes in the existing Character pass. The clip poses hips, trunk, head and arms;
 * the shoes stay where the gait planted them and the capsule never moves with the recording.
 */
export function createImportedPush(
  model: Object3D,
  assets: readonly { scene: Object3D; animations: readonly AnimationClip[] }[],
) {
  const tuning = config.animation.importedPush;
  const bones = new Map<string, Bone>();
  model.traverse((node) => {
    if (node instanceof Bone) bones.set(node.name.replace(/^mixamorig:?/, ''), node);
  });
  const bone = (name: string) => {
    const found = bones.get(name);
    if (!found) throw new Error(`Missing push bone: ${name}`);
    return found;
  };
  const hips = bone('Hips'),
    spine = bone('Spine'),
    head = bone('Head');
  const arms = [bone('LeftArm'), bone('RightArm')];
  const posed = [...bones.values()].filter((node) => !LEGS.test(node.name));
  const pose = new Map(posed.map((node) => [node, node.quaternion.clone()]));

  const moves = new Map<
    PushMove,
    {
      clip: AnimationClip;
      loop: boolean;
      reach: PushReach;
      tracks: { bone: Bone; from: Quaternion; sample: QuaternionLinearInterpolant }[];
    }
  >();
  for (const [move, { clip: name, contact, loop = false }] of Object.entries(MOVES) as [
    PushMove,
    (typeof MOVES)[PushMove],
  ][]) {
    const asset = assets.find(({ animations }) => animations.some((clip) => clip.name === name));
    if (!asset) continue;
    const { clip } = bindAnimationClip(
      asset.scene,
      model,
      asset.animations.find((candidate) => candidate.name === name)!,
    );
    const tracks = clip.tracks.flatMap((track) => {
      const parsed = PropertyBinding.parseTrackName(track.name);
      const target = PropertyBinding.findNode(model, parsed.nodeName);
      if (parsed.propertyName !== 'quaternion' || !(target instanceof Bone) || !pose.has(target))
        return [];
      return [
        {
          bone: target,
          from: pose.get(target)!,
          sample: new QuaternionLinearInterpolant(
            track.times,
            track.values,
            4,
            new Float32Array(4),
          ),
        },
      ];
    });
    moves.set(move, { clip, loop, tracks, reach: measure(move, tracks, contact) });
  }
  if (!moves.has('forearm-right') || !moves.has('both-90'))
    throw new Error('Missing verified push clips');

  /** Read the contact pose once from the clip itself, then put the bind pose back. */
  function measure(
    move: PushMove,
    tracks: { bone: Bone; sample: QuaternionLinearInterpolant }[],
    time: number,
  ): PushReach {
    const rest = tracks.map((track) => track.bone.quaternion.clone());
    for (const track of tracks)
      track.bone.quaternion.fromArray(track.sample.evaluate(time)).normalize();
    model.updateWorldMatrix(true, true);
    const origin = hips.getWorldPosition(new Vector3());
    const at = (node: Bone) => node.getWorldPosition(new Vector3()).sub(origin);
    const sides = move === 'forearm-left' ? ['Left'] : move === 'forearm-right' ? ['Right'] : null;
    const both = (sides ?? ['Left', 'Right']).map((side) => {
      const wrist = at(bone(`${side}Hand`));
      return {
        shoulder: at(bone(`${side}Arm`)),
        // One forearm meets the chest flat along its length, two hands meet it with the wrists.
        contact: sides ? wrist.add(at(bone(`${side}ForeArm`))).multiplyScalar(0.5) : wrist,
      };
    });
    const mean = (points: Vector3[]) => ({
      y: points.reduce((sum, point) => sum + point.y, 0) / points.length,
      z: points.reduce((sum, point) => sum + point.z, 0) / points.length,
    });
    const reach = {
      spine: mean([at(spine)]),
      shoulder: mean(both.map((side) => side.shoulder)),
      contact: mean(both.map((side) => side.contact)),
    };
    tracks.forEach((track, i) => track.bone.quaternion.copy(rest[i]));
    model.updateWorldMatrix(true, true);
    return reach;
  }

  let active: PushMove | null = null;
  let transition = Infinity;
  let shift = 0;
  let fresh = false;
  const aim = { lean: 0, drop: 0, shift: 0 };
  const debug = {
    move: null as PushMove | null,
    clip: '',
    phase: 'inactive' as 'inactive' | 'push' | 'exit',
    time: 0,
    duration: 0,
    weight: 0,
    lean: 0,
    drop: 0,
    shift: 0,
  };
  const sampled = new Quaternion(),
    parent = new Quaternion(),
    rotation = new Quaternion();
  const origin = new Vector3(),
    joint = new Vector3();
  const shoes = [0, 1].map(() => ({
    ankle: new Vector3(),
    knee: new Vector3(),
    foot: new Quaternion(),
  }));
  /** Turn one bone, and everything below it, about a world axis. */
  const pivot = (node: Bone, axis: Vector3, angle: number) => {
    node.parent!.getWorldQuaternion(parent);
    node.getWorldQuaternion(sampled).premultiply(rotation.setFromAxisAngle(axis, angle));
    node.quaternion.copy(parent.invert()).multiply(sampled).normalize();
    node.updateWorldMatrix(false, true);
  };

  return {
    debug,
    has: (move: PushMove) => moves.has(move),
    /** Runs before the pose is rebuilt, so a change starts from the last rendered frame. */
    step(dt: number, request: { move: PushMove; age: number } | null, reset: boolean) {
      if (reset) {
        active = null;
        transition = Infinity;
        shift = 0;
        debug.weight = 0;
        debug.phase = 'inactive';
      }
      const next = request && moves.has(request.move) ? request.move : null;
      // The same shove again starts over; a frame can miss the short gap between the two.
      const again =
        next !== null && next === active && !moves.get(next)!.loop && request!.age < debug.time;
      if (next !== active || again) {
        for (const [node, from] of pose) from.copy(node.quaternion);
        active = next;
        transition = 0;
        fresh = true;
      }
      transition += dt;
      const blend = active ? tuning.blendIn : tuning.blendOut;
      const eased = smooth(clamp(transition / blend, 0, 1));
      debug.weight = active ? eased : 1 - eased;
      if (active) {
        const { clip, loop } = moves.get(active)!;
        debug.move = active;
        debug.clip = clip.name;
        debug.duration = clip.duration;
        debug.time = loop
          ? Math.max(0, request!.age) % clip.duration
          : clamp(request!.age, 0, clip.duration);
      }
      debug.phase = active ? 'push' : debug.weight > 0 ? 'exit' : 'inactive';
    },
    /** `left` and `forward` are the body's axes; `target` is the chest point the arms should meet. */
    apply(
      legRig: LegRig | null,
      left: Vector3,
      forward: Vector3,
      target: Vector3 | null,
      dt: number,
    ) {
      if (debug.weight <= 0) return;
      model.updateWorldMatrix(true, true);
      legRig?.legs.forEach((leg, i) => {
        const shoe = shoes[i];
        leg.thigh.getWorldPosition(origin);
        leg.foot.getWorldPosition(shoe.ankle);
        leg.shin.getWorldPosition(shoe.knee).sub(origin.add(shoe.ankle).multiplyScalar(0.5));
        if (shoe.knee.lengthSq() < 1e-4) shoe.knee.copy(forward);
        leg.foot.getWorldQuaternion(shoe.foot);
      });
      if (active) {
        for (const track of moves.get(active)!.tracks) {
          sampled.fromArray(track.sample.evaluate(debug.time)).normalize();
          track.bone.quaternion.slerpQuaternions(track.from, sampled, debug.weight);
        }
        hips.updateWorldMatrix(true, true);
        if (target) {
          const distance = hips.getWorldPosition(origin).sub(target).negate().dot(forward);
          const next = aimPush(moves.get(active)!.reach, { height: origin.y, distance });
          // A fresh push aims at once, under a zero weight; later changes are followed smoothly.
          const follow = fresh ? 1 : dampingFactor(tuning.aimRate, dt);
          aim.lean += (next.lean - aim.lean) * follow;
          aim.drop += (next.drop - aim.drop) * follow;
          aim.shift = next.shift;
        } else aim.lean = aim.drop = aim.shift = 0;
        fresh = false;
        pivot(spine, left, aim.lean * debug.weight);
        // Eyes stay on the opponent while the trunk leans into him.
        pivot(head, left, -aim.lean * 0.7 * debug.weight);
        for (const arm of arms) pivot(arm, left, aim.drop * debug.weight);
      } else {
        for (const [node, from] of pose) node.quaternion.slerp(from, debug.weight);
        hips.updateWorldMatrix(true, true);
        aim.shift = 0;
      }
      shift += (aim.shift - shift) * dampingFactor(tuning.shiftRate, dt);
      debug.lean = aim.lean;
      debug.drop = aim.drop;
      debug.shift = shift;
      if (!legRig) return;
      legRig.shiftPelvis(forward.x * shift, 0, forward.z * shift);
      let sink = 0;
      legRig.legs.forEach((leg, i) => {
        const { ankle } = shoes[i];
        leg.thigh.getWorldPosition(joint);
        const flat = Math.hypot(ankle.x - joint.x, ankle.z - joint.z);
        const length = leg.length * config.animation.posture.reachSlack;
        sink = Math.max(sink, joint.y - ankle.y - Math.sqrt(Math.max(0, length ** 2 - flat ** 2)));
      });
      if (sink > 0)
        legRig.shiftPelvis(0, -Math.min(sink, config.animation.posture.maxReachDrop), 0);
      legRig.legs.forEach((leg, i) => leg.solve(shoes[i].ankle, shoes[i].knee, shoes[i].foot));
    },
  };
}
