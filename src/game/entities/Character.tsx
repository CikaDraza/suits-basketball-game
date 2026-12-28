import { motionAudit } from '../diagnostics/motionAudit';
import { useEffect, useMemo, useRef } from 'react';
import { useFrame } from '@react-three/fiber';
import { useGLTF } from '@react-three/drei';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import {
  Bone,
  Euler,
  Group,
  Mesh,
  Object3D,
  Quaternion,
  SkinnedMesh,
  Vector3,
  type Skeleton,
} from 'three';
import { config, type Legend } from '../data/gameConfig';
import { ANIMATION_PATHS, MODEL_PATHS } from '../assets/manifest';
import { clamp, dampingFactor } from '../utils/math';
import { isSimulationRunning } from '../simulation/isSimulationRunning';
import { useHarnessStore } from '../state/harnessStore';
import type { PlayerSlot } from '../simulation/types';
import { bodies, duel, freshPassCall, isHumanPlayer, lastDefensiveHandGesture } from './Duel';
import { hoop } from '../court/hoopRig';
import { createShadowTexture } from '../court/courtGeometry';
import { createFaceController } from './faceController';
import { createFootGrounding } from './footGrounding';
import { contactArm } from './locomotion';
import { createHandContactPose } from './handContactPose';
import { applyDefensiveArmPose } from './defensiveArmPose';
import { createDefensiveArmContact } from './defensiveArmContact';
import { inboundCatchTarget, smoothUnit } from '../simulation/ballHandling';
import { HandContactDebug } from './HandContactDebug';
import { createLegRig } from './legRig';
import { createGaitState, stepGait, takeOverFeet, type GaitTuning } from './gait';
import { deriveStates, type CallForPassFallback } from './posture';
import { locomotionDebug, movementRequests } from './locomotionDebug';
import { createImportedWalk, isolateWalkingCharacter } from './importedWalk';
import { createImportedDefense, type StanceArms } from './importedDefense';
import { shownDefensiveHands, type DefensiveArmMode } from '../input/defensiveHands';
import { defensivePushPose } from './defensivePushPose';
import {
  chestTarget,
  contactCloseness,
  forearmContacts,
  pushEvidence,
} from '../simulation/defensivePush';
import { torsoGap } from '../physics/bodyShape';
import { createImportedJump } from './importedJump';
import { createImportedPush, type PushMove } from './importedPush';
import { createImportedShot } from './importedShot';
import { createImportedMove } from './importedMove';
import { createImportedJab } from './importedJab';
import { createDunkGrip } from './dunkGrip';
import { createSwipeArm } from './swipeArm';
import { GREEN_START, shotMeter } from '../simulation/shotMotion';
import { classicArms } from '../simulation/shotMoves';
import { jabReach } from '../simulation/jabStep';

const SHAQ_ASSETS = [
  MODEL_PATHS.shaq,
  ANIMATION_PATHS.shaq.defense,
  ANIMATION_PATHS.shaq.smallJump,
  ANIMATION_PATHS.shaq.shot,
  ANIMATION_PATHS.shaq.hook,
  ANIMATION_PATHS.shaq.layup,
  ANIMATION_PATHS.shaq.pushForearm,
  ANIMATION_PATHS.shaq.pushBoth,
  // The second take of the two-hand shove is only there to be compared in the debugger.
  ...(import.meta.env.DEV ? [ANIMATION_PATHS.shaq.pushBoth45] : []),
];
useGLTF.preload(SHAQ_ASSETS);
useGLTF.preload(MODEL_PATHS.chuck);

/**
 * Shaq's stance arms once RS has taken them from the clip: frames filmed in the stance itself.
 * The arm stretched out on RS is the solver's (null); the other one stays spread. Contact and
 * everything else stays with the solvers.
 */
const STANCE_ARMS: Partial<Record<DefensiveArmMode, StanceArms>> = {
  none: ['spread', 'spread'],
  ready: ['spread', 'spread'],
  up: ['overhead', 'overhead'],
  // RS to one side: that arm reaches out (the solver), the other is low, off his hip.
  left: [null, 'low'],
  right: ['low', null],
};
/** RS to one side in contact: the other arm goes to the man's body (the solver). */
const SIDE_ARMS_ON_HIM: Partial<Record<DefensiveArmMode, StanceArms>> = {
  left: [null, null],
  right: [null, null],
};
const SOLVER_ARMS: StanceArms = [null, null];
const NO_YIELD = [false, false] as const;
/** How far in front of the rim's grip point, toward the court, a dunker's body hangs. */
const DUNK_HANG_OUT = 0.3;
/**
 * A dunker's lift `e` seconds into the dunk, his body hanging from the rim at `hang`: over the
 * jump up past it with the ball, then on the rim, bobbing as it gives.
 */
function dunkLift(e: number, hang: number) {
  const shots = config.shots;
  if (e < shots.dunkJump) {
    const u = e / shots.dunkJump;
    return (hang + 0.3) * (1 - (1 - u) * (1 - u));
  }
  const h = e - shots.dunkJump;
  return hang + Math.sin(h * 7) * 0.05 * Math.exp(-h * 2);
}

const BONES = [
  'Hips',
  'Spine',
  'Spine1',
  'Spine2',
  'Neck',
  'Head',
  'LeftShoulder',
  'LeftArm',
  'LeftForeArm',
  'LeftHand',
  'RightShoulder',
  'RightArm',
  'RightForeArm',
  'RightHand',
  'LeftUpLeg',
  'LeftLeg',
  'LeftFoot',
  'RightUpLeg',
  'RightLeg',
  'RightFoot',
] as const;
type BoneName = (typeof BONES)[number];

interface Rig {
  bones: Partial<Record<BoneName, Bone>>;
  restLocal: Partial<Record<BoneName, Quaternion>>;
  model: Partial<Record<BoneName, Quaternion>>;
  modelInv: Partial<Record<BoneName, Quaternion>>;
  hipsRestPosition: Vector3;
  hipH: number; // hip height above the floor
  reach: number; // standing overhead reach (hands straight up)
  headY: number;
}

/** Collect Mixamo bones and their rest frames in model space (clone root must be detached). */
function buildRig(root: Object3D): Rig {
  root.updateMatrixWorld(true);
  const rig: Rig = {
    bones: {},
    restLocal: {},
    model: {},
    modelInv: {},
    hipsRestPosition: new Vector3(),
    hipH: 1,
    reach: 2.6,
    headY: 1.9,
  };
  root.traverse((o) => {
    if (!(o instanceof Bone)) return;
    const name = o.name.replace(/^mixamorig:?/, '') as BoneName;
    if (!(BONES as readonly string[]).includes(name) || rig.bones[name]) return;
    rig.bones[name] = o;
    rig.restLocal[name] = o.quaternion.clone();
    const q = o.getWorldQuaternion(new Quaternion());
    rig.model[name] = q;
    rig.modelInv[name] = q.clone().invert();
  });
  const w = (n: BoneName) => rig.bones[n]?.getWorldPosition(new Vector3()) ?? new Vector3();
  if (rig.bones.Hips) {
    rig.hipsRestPosition.copy(rig.bones.Hips.position);
    rig.hipH = w('Hips').y;
  }
  const shoulder = w('LeftArm'),
    hand = w('LeftHand');
  rig.reach = shoulder.y + shoulder.distanceTo(hand) + 0.1;
  rig.headY = w('Head').y;
  return rig;
}

const _qa = new Quaternion(),
  _qr = new Quaternion(),
  _qy = new Quaternion(),
  _e = new Euler(),
  _up = new Vector3(0, 1, 0);
/**
 * Rotate a bone by R, expressed in rest-pose model axes (+X = character's left, +Y up,
 * +Z forward). Every frame starts again from the bind pose, so nothing accumulates.
 */
function drive(
  rig: Rig,
  name: BoneName,
  x: number,
  y: number,
  z: number,
  order: 'XYZ' | 'YXZ' = 'XYZ',
) {
  const b = rig.bones[name];
  if (!b) return;
  _qr.setFromEuler(_e.set(x, y, z, order));
  _qa.copy(rig.modelInv[name]!).multiply(_qr).multiply(rig.model[name]!);
  b.quaternion.copy(rig.restLocal[name]!).multiply(_qa);
}

/** Upper-body / leg FK parameters (radians), smoothed toward a target each frame. */
type Pose = {
  lDown: number;
  lPitch: number;
  lElbow: number;
  rDown: number;
  rPitch: number;
  rElbow: number;
  /** horizontal adduction: swings the upper arm in across the chest (two-hand hold) */
  lIn: number;
  rIn: number;
  /** leg FK: only used while airborne/fallen; grounded legs are solved by foot IK */
  lSwing: number;
  lKnee: number;
  rSwing: number;
  rKnee: number;
  spread: number;
  lean: number;
  twist: number;
  headYaw: number;
  headPitch: number;
};
const REST: Pose = {
  lDown: 1.3,
  lPitch: 0,
  lElbow: 0.15,
  rDown: 1.3,
  rPitch: 0,
  rElbow: 0.15,
  lIn: 0,
  rIn: 0,
  lSwing: 0,
  lKnee: 0.05,
  rSwing: 0,
  rKnee: 0.05,
  spread: 0.04,
  lean: 0.03,
  twist: 0,
  headYaw: 0,
  headPitch: 0,
};
const DEG = Math.PI / 180;
const G = config.animation.gait,
  PO = config.animation.posture;
const GAIT_TUNING: GaitTuning = {
  startSpeed: G.startSpeed,
  stopSpeed: G.stopSpeed,
  sector: G.sectorDeg * DEG,
  sectorMargin: G.sectorMarginDeg * DEG,
  settleDistance: G.settleDistance,
  settleYaw: G.settleYaw,
  settleDuration: G.settleDuration,
  settleLift: G.settleLift,
  maxStanceOffset: 0.5,
  minFootGap: G.minFootGap,
  startDistance: G.startDistance,
};

/**
 * Pelvis drop as a fraction of the rest hip height: ONE value per posture (max, not sum),
 * plus walking knee flexion that grows with pace, bracing and the exhausted slump.
 */
function postureDrop(
  st: {
    wHold: number;
    wDefensive: number;
    wPost: number;
    brace: number;
    wExhausted: number;
    moveWeight: number;
  },
  pace: number,
): number {
  return (
    PO.uprightDrop +
    Math.max(
      (PO.holdDrop - PO.uprightDrop) * st.wHold,
      (PO.defensiveDrop - PO.uprightDrop) * st.wDefensive,
      (PO.postDrop - PO.uprightDrop) * st.wPost,
      PO.movingDrop * st.moveWeight * pace,
    ) +
    PO.braceDrop * st.brace +
    PO.exhaustedDrop * st.wExhausted
  );
}

interface CharacterProps {
  readonly index: PlayerSlot;
  readonly legend: Legend;
}

/** Rigged GLB characters. Each clone owns its skeleton; geometry/materials belong to the loader cache. */
export function Character({ index, legend }: CharacterProps) {
  const inspection = useHarnessStore((state) => state.inspectionView);
  const hasImportedWalk = legend === 'shaq';
  const modelPath = MODEL_PATHS[legend];
  const assets = useGLTF(hasImportedWalk ? SHAQ_ASSETS : [modelPath]);
  const [gltf, defenseAsset, jumpAsset, shotAsset] = assets;
  const {
    model,
    rig,
    face,
    skeletons,
    groundFeet,
    legRig,
    hands,
    dunkGrip,
    swipeArm,
    defenseArms,
    walk,
    defense,
    jumpLayer,
    shotLayer,
    moveLayer,
    jabLayer,
    pushLayer,
  } = useMemo(() => {
    const model = cloneSkinned(gltf.scene);
    if (hasImportedWalk) isolateWalkingCharacter(model);
    model.userData.modelPath = modelPath;
    const skeletons = new Set<Skeleton>();
    model.traverse((object) => {
      if (object instanceof Mesh) object.frustumCulled = false;
      if (object instanceof SkinnedMesh) skeletons.add(object.skeleton);
    });
    const rig = buildRig(model);
    const hands = createHandContactPose(model, legend);
    return {
      model,
      rig,
      face: createFaceController(model),
      skeletons,
      walk: hasImportedWalk ? createImportedWalk(model, gltf.animations) : null,
      defense: defenseAsset
        ? createImportedDefense(model, defenseAsset.scene, defenseAsset.animations)
        : null,
      jumpLayer: jumpAsset
        ? createImportedJump(model, jumpAsset.scene, jumpAsset.animations)
        : null,
      shotLayer: shotAsset
        ? createImportedShot(model, shotAsset.scene, shotAsset.animations)
        : null,
      // Both find their clips by name among the loaded recordings.
      moveLayer: hasImportedWalk ? createImportedMove(model, assets.slice(1)) : null,
      jabLayer: hasImportedWalk ? createImportedJab(model, assets.slice(1)) : null,
      pushLayer: hasImportedWalk ? createImportedPush(model, assets.slice(1)) : null,
      // measured in the detached bind pose, before any posing
      legRig: createLegRig(model, rig.bones),
      hands,
      dunkGrip: createDunkGrip(hands.arms),
      swipeArm: createSwipeArm(hands.arms),
      defenseArms: createDefensiveArmContact(hands.arms, legend, [
        rig.bones.LeftUpLeg,
        rig.bones.RightUpLeg,
      ]),
      groundFeet: createFootGrounding(
        model,
        rig.bones.Hips,
        rig.bones.LeftFoot,
        rig.bones.RightFoot,
        { skinnedContacts: hasImportedWalk },
      ),
    };
  }, [
    gltf.scene,
    gltf.animations,
    legend,
    hasImportedWalk,
    modelPath,
    defenseAsset,
    jumpAsset,
    shotAsset,
    assets,
  ]);
  const shadowTexture = useMemo(createShadowTexture, []);
  useEffect(() => () => shadowTexture.dispose(), [shadowTexture]);
  useEffect(
    () => () => {
      // SkeletonUtils shares the loader's geometry/materials but clones Skeleton objects.
      // Only release the clone's bone textures; cached GLB resources remain reusable.
      for (const skeleton of skeletons) skeleton.dispose();
      locomotionDebug[index] = null;
    },
    [skeletons, index],
  );

  const state = useRef({
    pose: { ...REST },
    gait: createGaitState(),
    groundReady: false,
    lastGround: new Vector3(),
    lastAngle: 0,
    previousFeet: [new Vector3(), new Vector3()],
    previousPlanted: [false, false],
    revision: -1,
    moveWeight: 0,
    sprintWeight: 0,
    ballLook: 0,
    wPost: 0,
    wDefensive: 0,
    wHold: 0,
    wExhausted: 0,
    brace: 0,
    press: 0,
    sink: 0,
    lastCut: -Infinity,
    lastDefenseGestureSequence: 0,
    lastPrimaryPress: -Infinity,
    velX: 0,
    velZ: 0,
    netX: 0,
    netZ: 0,
    resets: 0,
    contactSide: 1 as -1 | 1,
    pushSide: 0 as -1 | 0 | 1,
    downS: 0,
    fallDirection: 1,
    liftY: 0,
    /** How far a dunk's arms have come into their filmed frame, both hands up overhead. */
    dunkArms: 0,
    /** The lift he hangs from the rim at, as high as his arms need to reach it. */
    dunkHang: null as number | null,
    offX: 0,
    offZ: 0,
    blinkAt: 2 + index,
    blink: 0,
    jaw: 0,
    gx: 0,
    gy: 0,
    face: { blinkLeft: 0, blinkRight: 0, jawOpen: 0, gazeX: 0, gazeY: 0 },
  });

  const lift = useRef<Group>(null),
    floor = useRef<Group>(null),
    turn = useRef<Group>(null),
    fall = useRef<Group>(null),
    blob = useRef<Mesh>(null);
  const target = useMemo<Pose>(() => ({ ...REST }), []);
  // The collider settles at halfHeight + radius; bodyY is only the initial spawn height.
  const bodyY = config.physics.halfHeight + config.physics.radius;
  const groundPoint = useMemo(() => new Vector3(), []);
  const ballPoint = useMemo(() => new Vector3(), []);
  const catchPoint = useMemo(() => new Vector3(), []);
  const incomingPoint = useMemo(() => new Vector3(), []);
  const scratch = useMemo(
    () => ({
      neutral: [new Vector3(), new Vector3()] as [Vector3, Vector3],
      hip: new Vector3(),
      ankle: new Vector3(),
      pole: new Vector3(),
      footWorld: new Quaternion(),
      headLook: new Quaternion(),
      left: new Vector3(),
      forward: new Vector3(),
      chest: new Vector3(),
      root: new Vector3(),
      ground: new Vector3(),
    }),
    [],
  );

  useFrame((_, rawDt) => {
    if (!isSimulationRunning()) return;
    const st = state.current;
    // pose smoothing uses a clamped step; MOTION measurements use the real frame time
    // (clamping it would double the measured speed and flag ordinary 5–10 fps frames as
    // teleports, which would reset the planted feet)
    const dt = Math.min(rawDt, 0.05);
    const frameDt = Math.min(rawDt, 0.25);
    const p = duel.players[index];
    if (!p || !lift.current || !turn.current || !fall.current || !floor.current) return;
    const t = duel.time,
      s = config.shots;
    const body = bodies.players[index];
    const owner = duel.owner === index;
    const opponent = bodies.players[1 - index] ? duel.players[1 - index] : null;
    const exhausted = p.energy < config.player.exhaustedThreshold;
    const rimDx = hoop.rimWorld.x - p.x,
      rimDz = hoop.rimWorld.z - p.z;
    const fx = Math.sin(p.angle),
      fz = Math.cos(p.angle);
    const lx = fz,
      lz = -fx; // character's left in world space

    // ---------- 1. derived states (no second state machine) ----------
    const awaitingPass =
      (duel.ballState === 'inbound' || duel.ballState === 'pass') && duel.inboundOwner === index;
    const receiving =
      awaitingPass &&
      duel.ballState === 'pass' &&
      Math.hypot(duel.ball.x - p.x, duel.ball.z - p.z) < config.animation.catchReadyDistance;
    const controlled = owner && duel.ballState === 'held' && p.mode !== 'down' && p.mode !== 'stun';
    // The meter his ball and arms follow: the shot's, or a shot fake's way up and back down.
    const meter = shotMeter(p);
    const lowStance = p.mode === 'post' && !owner && !awaitingPass;
    const human = isHumanPlayer(index);
    // Measured horizontal velocity = the body's actual displacement, smoothed. Rapier's
    // linvel after the solver can still report the pushing intent when an opponent is
    // shoved and clamped back each step (a blocked player would "walk in place").
    const velocity = { x: st.velX, z: st.velZ };
    const measuredSpeed = Math.hypot(velocity.x, velocity.z);
    if (awaitingPass && measuredSpeed > config.animation.callForPass.cutSpeed) st.lastCut = t;
    const opponentDistance = opponent ? Math.hypot(opponent.x - p.x, opponent.z - p.z) : Infinity;
    // Between the torsos as they stand and face: what contact is measured on.
    const opponentGap = opponent ? torsoGap(p, opponent) : Infinity;
    const harness = useHarnessStore.getState();
    const preview = harness.testMode ? harness.defensivePose[index] : null;
    const pushAge = t - (preview === 'push' ? harness.defensivePoseAt[index] : p.defensePushAt);
    const pushingArms = pushAge >= 0 && pushAge < config.defense.hands.pushDuration;
    // The receiver keeps showing the hand he called the inbound with, until it is thrown.
    const shownCall = awaitingPass && duel.ballState === 'inbound' ? freshPassCall(index) : null;
    // The same hands the game counts against a shot: see shownDefensiveHands.
    const explicitHands = p.chargeStance
      ? 'charge'
      : (preview ?? shownDefensiveHands(p, pushingArms, shownCall));
    const contactPosture =
      !p.sprinting &&
      (explicitHands === 'brace' || explicitHands === 'forearm' || explicitHands === 'push');
    // The arm that starts a held push keeps it: right as filmed, left for an opponent out there.
    const forearmSince = preview === 'forearm' ? harness.defensivePoseAt[index] : p.forearmSince;
    const forearmAge = Math.max(0, t - (forearmSince ?? t));
    if (explicitHands !== 'forearm') st.pushSide = 0;
    else if (st.pushSide === 0)
      st.pushSide = contactArm(
        opponent ? (opponent.x - p.x) * lx + (opponent.z - p.z) * lz : 0,
        -1,
        config.animation.contactSideDeadzone,
      );
    // Seconds into the shove, or into the current repeat of a held push.
    const pushSeconds =
      explicitHands === 'forearm' ? forearmAge % config.defense.hands.forearmCycle : pushAge;
    const pushProgress = pushSeconds / config.defense.hands.pushDuration;
    const staggering = t < p.staggerUntil;
    const jumpActive = p.jump.phase !== 'grounded';
    const states = p.chargeStance
      ? ({ posture: 'upright', upper: 'relaxed' } as const)
      : deriveStates({
          mode: p.mode,
          controlled,
          handling: p.handling,
          receiving,
          ballState: duel.ballState,
          inboundOwner: duel.inboundOwner,
          inboundStage: duel.inboundStage,
          slot: index,
          opponentHasBall: duel.owner === 1 - index && duel.ballState === 'held',
          opponentDistance,
          guardRange: config.defense.guardRange,
          autoGuard: !human && !p.defenseReleased,
          autoDeny: !human,
          contactReady: contactPosture,
          sinceRequest: t - p.passRequestAt,
          sinceCut: t - st.lastCut,
          callForPass: {
            fallback: config.animation.callForPass.fallback as CallForPassFallback,
            requestHold: config.animation.callForPass.requestHold,
            cutHold: config.animation.callForPass.cutHold,
          },
        });
    const blendK = dampingFactor(PO.blendRate, dt);
    st.wPost += ((states.posture === 'post' ? 1 : 0) - st.wPost) * blendK;
    st.wDefensive += ((states.posture === 'defensive' ? 1 : 0) - st.wDefensive) * blendK;
    st.wHold += ((states.upper === 'hold' && meter === 0 ? 1 : 0) - st.wHold) * blendK;
    st.wExhausted +=
      ((exhausted && p.mode === 'idle' && !st.gait.moving && meter === 0 && !p.shotPivot ? 1 : 0) -
        st.wExhausted) *
      blendK;
    // brace: pushing against a blocking opponent without actually travelling
    // pushing: the player intends to move, is in contact, and achieves (net, jitter-free)
    // well under a third of the intended speed — a blocked player braces, not walks
    const netSpeed = Math.hypot(st.netX, st.netZ);
    const pushing =
      p.moving > config.player.minMove &&
      netSpeed < p.moving * config.player[legend].speed * PO.braceSpeedRatio &&
      opponentGap < config.animation.contactReach;
    // Pressed by him, back to chest in the post or chest to chest, he leans back into it: the
    // resistance shows as much as the push.
    const pressed =
      !!opponent &&
      opponentGap < config.defense.hands.bodyContactSkin &&
      opponent.moveVX * (p.x - opponent.x) + opponent.moveVZ * (p.z - opponent.z) >
        config.player.minMove * opponentDistance;
    st.brace += ((pushing || pressed ? 1 : 0) - st.brace) * dampingFactor(6, dt);

    // ---------- 2. gait from the body's measured travel and (smoothed) velocity ----------
    floor.current.getWorldPosition(groundPoint);
    const grounded =
      p.jump.grounded &&
      p.jump.phase !== 'airborne' &&
      p.mode !== 'dunk' &&
      st.liftY < 0.001 &&
      st.downS < 0.001;
    const defensiveArmsEnabled =
      !jumpActive && !controlled && !receiving && grounded && p.mode !== 'stun';
    const travelX = groundPoint.x - st.lastGround.x,
      travelZ = groundPoint.z - st.lastGround.z;
    const travel = Math.hypot(travelX, travelZ);
    // A new duel or a teleport: the stance sequence starts over.
    const teleported =
      !st.groundReady ||
      st.revision !== duel.revision ||
      travel > config.animation.teleportDistance ||
      // faster than any player can move: a teleport/reset, not a step
      travel > config.animation.maxPlausibleSpeed * Math.max(frameDt, 1 / 60);
    const reset =
      teleported ||
      // more travel in one frame than a step can cover (a long frame hitch): re-plant the
      // feet under the body instead of dragging them through an unreachable IK target.
      // A fast slide on a slow frame is no reason to restart the stance on the arms.
      travel > G.snapDistance ||
      p.mode === 'spin';
    const sprintPoseAllowed =
      grounded &&
      !jumpActive &&
      !staggering &&
      p.mode === 'idle' &&
      meter === 0 &&
      p.jab === 0 &&
      p.bite === 0 &&
      states.posture === 'upright' &&
      (states.upper === 'relaxed' || states.upper === 'dribble' || states.upper === 'callForPass');
    const sprintGait = p.sprinting && sprintPoseAllowed;
    if (reset || !sprintPoseAllowed) st.sprintWeight = 0;
    else st.sprintWeight += (Number(sprintGait) - st.sprintWeight) * blendK;
    const sprintScale = (scale: number) => 1 + (scale - 1) * st.sprintWeight;
    if (reset && st.groundReady) st.resets++;
    st.lastGround.copy(groundPoint);
    st.revision = duel.revision;
    const vk = reset ? 1 : dampingFactor(G.velocitySmoothing, frameDt);
    st.velX += ((reset ? 0 : travelX / Math.max(frameDt, 1e-3)) - st.velX) * vk;
    st.velZ += ((reset ? 0 : travelZ / Math.max(frameDt, 1e-3)) - st.velZ) * vk;
    velocity.x = st.velX;
    velocity.z = st.velZ;
    const nk = reset ? 1 : dampingFactor(G.netSmoothing, frameDt);
    st.netX += ((reset ? 0 : travelX / Math.max(frameDt, 1e-3)) - st.netX) * nk;
    st.netZ += ((reset ? 0 : travelZ / Math.max(frameDt, 1e-3)) - st.netZ) * nk;
    const gait = st.gait;
    const spread =
      PO.holdSpread * st.wHold +
      Math.max(PO.defensiveSpread * st.wDefensive, PO.postSpread * st.wPost);
    let stride = 0;
    if (legRig && grounded) {
      for (let i = 0; i < 2; i++) {
        const leg = legRig.legs[i],
          sign = i === 0 ? 1 : -1;
        const x = sign * Math.max(Math.abs(leg.restFoot.x) + spread, G.minFootGap * 0.5),
          z = leg.restFoot.z;
        scratch.neutral[i].set(
          groundPoint.x + lx * x + fx * z,
          groundPoint.y + leg.ankleHeight,
          groundPoint.z + lz * x + fz * z,
        );
      }
      // stride/lift blended by travel direction in the facing frame, then by posture
      const sp = Math.max(gait.speed, 1e-6);
      const fw = Math.max(0, gait.forwardSpeed) ** 2 / sp ** 2,
        bw = Math.max(0, -gait.forwardSpeed) ** 2 / sp ** 2,
        sw = gait.sideSpeed ** 2 / sp ** 2;
      const norm = fw + bw + sw || 1;
      let strideF = (fw * G.stride.forward + bw * G.stride.backward + sw * G.stride.strafe) / norm;
      let liftH = (fw * G.lift.forward + bw * G.lift.backward + sw * G.lift.strafe) / norm;
      strideF += (G.stride.defensive - strideF) * st.wDefensive;
      liftH += (G.lift.defensive - liftH) * st.wDefensive;
      strideF += (G.stride.post - strideF) * st.wPost;
      liftH += (G.lift.post - liftH) * st.wPost;
      const pace = clamp(gait.speed / config.player[legend].speed, 0, 1);
      stride = legRig.legLength * strideF * (G.slowStrideScale + (1 - G.slowStrideScale) * pace);
      stride *= sprintScale(G.sprint.strideScale);
      liftH *= sprintScale(G.sprint.liftScale);
      // A shove gets short recovery steps from measured travel, even below walk distance.
      GAIT_TUNING.startDistance = staggering ? G.startDistance / 3 : G.startDistance;
      if (staggering) stride *= 0.65;
      // a planted foot is replanted before it leaves the leg's real horizontal reach at the
      // posture's pelvis height (otherwise the pelvis would have to squat to keep contact)
      const thighY =
        legRig.thighHeight - rig.hipH * postureDrop(st, pace) - legRig.legs[0].ankleHeight;
      const reachRadius = Math.sqrt(
        Math.max(0, (legRig.legLength * PO.reachSlack) ** 2 - thighY * thighY),
      );
      GAIT_TUNING.maxStanceOffset = Math.max(
        0.12,
        Math.min(stride * 0.5 + G.overreach, reachRadius * 0.9),
      );
      stepGait(
        gait,
        {
          dt: frameDt,
          travelX,
          travelZ,
          velocityX: velocity.x,
          velocityZ: velocity.z,
          netSpeed: Math.hypot(st.netX, st.netZ),
          bodyX: groundPoint.x,
          bodyZ: groundPoint.z,
          angle: p.angle,
          neutral: scratch.neutral,
          step: { stride, lift: liftH, sprint: sprintGait },
          // Turning to the rim before a shot: this shoe stays on its spot, the other steps around.
          pivot: p.shotPivot?.foot ?? null,
          reset,
        },
        GAIT_TUNING,
      );
      st.groundReady = true;
    } else st.groundReady = false;
    st.moveWeight += ((gait.moving ? 1 : 0) - st.moveWeight) * dampingFactor(10, dt);
    const mv = st.moveWeight * clamp(gait.speed / config.player[legend].speed, 0, 1);
    const along = gait.speed > 1e-3 ? gait.forwardSpeed / gait.speed : 0; // +1 fwd, −1 back

    const turning =
      !reset &&
      Math.abs(Math.atan2(Math.sin(p.angle - st.lastAngle), Math.cos(p.angle - st.lastAngle))) >
        0.003;
    st.lastAngle = p.angle;
    jumpLayer?.step(
      frameDt,
      p.jump,
      p.mode !== 'down' && p.mode !== 'stun' && p.mode !== 'dunk',
      reset && !jumpActive,
    );
    // The meter of the ball he raises picks the filmed frame; the release plays out from there.
    // Only the classic shot, alone or over a layup's two steps: a hook, the floater or a layup
    // is a whole filmed move of its own.
    const classicShot = classicArms(p.shotKind);
    shotLayer?.step(
      frameDt,
      controlled && classicShot ? meter : 0,
      p.mode === 'shoot' && classicShot,
      reset,
    );
    // The filmed move the simulation plays; its shoes go back to the gait where they stand.
    const moveLegs = moveLayer?.ownsLegs() ?? false;
    moveLayer?.step(frameDt, p.move, reset);
    // Shaq's filmed jab: one foot out ahead and back on the spot, the ball in his hands.
    jabLayer?.step(frameDt, grounded ? jabReach(p.jab) : 0, p.jabFoot, reset);
    if (moveLegs && !moveLayer?.ownsLegs() && !reset)
      takeOverFeet(gait, st.previousFeet, null, GAIT_TUNING);
    pushLayer?.step(
      frameDt,
      !defensiveArmsEnabled || !contactPosture || explicitHands === 'brace'
        ? null
        : explicitHands === 'forearm'
          ? { move: st.pushSide > 0 ? 'forearm-left' : 'forearm-right', age: forearmAge }
          : { move: `both-${harness.pushTake}` satisfies PushMove, age: pushAge },
      reset,
    );
    const movingHands = explicitHands !== 'none' && explicitHands !== 'ready';
    const handGesture = lastDefensiveHandGesture(index);
    // A complete touch flick can arrive in one batch and already be neutral at render time.
    const flickedHands =
      handGesture !== null && handGesture.sequence !== st.lastDefenseGestureSequence;
    if (handGesture) st.lastDefenseGestureSequence = handGesture.sequence;
    const pressedContest = p.lastR >= 0 && p.lastR !== st.lastPrimaryPress;
    st.lastPrimaryPress = p.lastR;
    const clipHeldLegs = defense?.debug.phase !== 'inactive' && !defense?.debug.legsReleased;
    defense?.step(
      frameDt,
      lowStance && !p.chargeStance,
      (grounded || jumpActive) &&
        !controlled &&
        !receiving &&
        !awaitingPass &&
        (p.mode === 'idle' || p.mode === 'post') &&
        meter === 0 &&
        p.jab === 0 &&
        p.bite === 0,
      jumpActive || gait.moving || turning || gait.feet.some((foot) => foot.swinging),
      teleported && !jumpActive,
      movingHands,
      jumpActive || gait.moving || turning,
      // LS only hands the legs to the gait; the stance keeps its shoulders and arms.
      // RS gestures and the contest button take the arms over.
      human && (movingHands || flickedHands || pressedContest),
      // Only a new press of the stance button plays the entry again.
      p.stanceEntry,
    );
    if (clipHeldLegs && defense?.debug.legsReleased && !reset) {
      const side = p.moveVX * lx + p.moveVZ * lz;
      const sideways = Math.abs(side) > Math.abs(p.moveVX * fx + p.moveVZ * fz);
      takeOverFeet(gait, st.previousFeet, sideways ? (side > 0 ? 0 : 1) : null, GAIT_TUNING);
    }
    defense?.resetPose();
    walk?.step(
      frameDt,
      travelX * fx + travelZ * fz,
      grounded &&
        !jumpActive &&
        gait.moving &&
        gait.locomotion === 'forward' &&
        states.posture === 'upright' &&
        p.mode === 'idle' &&
        meter === 0 &&
        !p.move &&
        p.jab === 0 &&
        p.bite === 0 &&
        !sprintGait &&
        st.sprintWeight <= 0.1 &&
        !pushing,
      reset ||
        jumpActive ||
        !grounded ||
        p.mode !== 'idle' ||
        states.posture !== 'upright' ||
        meter > 0 ||
        p.jab > 0 ||
        p.bite > 0,
    );
    walk?.resetPose();
    hands.reset();
    // ---------- 3. upper-body + spine target pose (rebuilt from REST every frame) ----------
    Object.assign(target, REST);
    // arm swing counter to the legs (left arm forward while the left foot is back)
    const swing =
      Math.cos(gait.phase * Math.PI * 2) *
      G.armSwing *
      mv *
      Math.abs(along) *
      sprintScale(G.sprint.armSwingScale);
    target.lPitch = swing;
    target.rPitch = -swing;
    target.lElbow = target.rElbow = 0.25 + 0.2 * mv;
    target.lean =
      0.04 +
      (along > 0 ? 0.1 * mv : -0.04 * mv) * sprintScale(G.sprint.leanScale) +
      Math.sin(t * (exhausted ? 7 : 3)) * (exhausted ? 0.04 : 0.012);

    // look at the ball (head yaw in local frame); chest follows within anatomical limits.
    // At an inbound the ball waits on the floor; the players watch the inbounder's hands.
    const ballY = duel.ballState === 'inbound' ? config.inbound.passing.releaseHeight : duel.ball.y;
    const bx = duel.ballState === 'inactive' ? 0 : duel.ball.x - p.x,
      bz = duel.ballState === 'inactive' ? 0 : duel.ball.z - p.z;
    const ballLocalX = bx * Math.cos(p.angle) - bz * Math.sin(p.angle),
      ballLocalZ = bx * Math.sin(p.angle) + bz * Math.cos(p.angle);
    const look = Math.atan2(ballLocalX, Math.max(0.2, ballLocalZ));
    const lookFull = Math.atan2(ballLocalX, ballLocalZ);
    const trackBall =
      (duel.ballState === 'shot' || duel.ballState === 'loose') &&
      (p.mode === 'idle' || p.mode === 'post' || p.mode === 'contest') &&
      !p.chargeStance;
    st.ballLook += (Number(trackBall) - st.ballLook) * dampingFactor(14, dt);
    if (reset) st.ballLook = Number(trackBall);
    const ballSide = ballLocalX >= 0 ? 1 : -1; // +1 = ball on the character's left
    target.headYaw = trackBall ? clamp(lookFull * 0.7, -0.95, 0.95) : clamp(look * 0.55, -0.7, 0.7);
    const ballRise = duel.ballState === 'inactive' ? 0 : ballY - rig.headY;
    target.headPitch = clamp(
      trackBall
        ? -Math.atan2(ballRise, Math.max(0.35, Math.hypot(bx, bz))) * 0.7
        : (-ballRise / Math.max(1, Math.hypot(bx, bz))) * 0.4,
      -0.45,
      0.35,
    );

    switch (states.upper) {
      case 'hold':
        if (meter === 0 && p.mode !== 'post' && p.mode !== 'spin') {
          // triple threat FK base (hand IK owns the final arm pose)
          target.lPitch = target.rPitch = -0.6;
          target.lDown = target.rDown = 1.3;
          target.lElbow = target.rElbow = 1.15;
          target.lIn = target.rIn = 0.45;
          target.lean = 0.14;
        }
        break;
      case 'callForPass': {
        // one hand up on the ball side, chest and eyes on the passer
        const up = ballSide > 0;
        if (up) {
          target.lPitch = -2.5;
          target.lDown = 1.1;
          target.lElbow = 0.35;
        } else {
          target.rPitch = -2.5;
          target.rDown = 1.1;
          target.rElbow = 0.35;
        }
        target.twist = clamp(lookFull * 0.4, -0.35, 0.35);
        target.headYaw = clamp(lookFull * 0.6, -0.9, 0.9);
        break;
      }
      case 'relaxed':
        if (awaitingPass) {
          // off-ball receiver: relaxed arms, chest/head toward the actual ball
          target.twist = clamp(lookFull * 0.35, -0.3, 0.3);
          target.headYaw = clamp(lookFull * 0.6, -0.9, 0.9);
        }
        break;
      case 'deny': {
        // ball-side arm into the passing lane; the other arm bent on the receiver
        const laneLeft = ballSide > 0;
        // (down 1.3 = hanging, 0 = straight out to the side; pitch < 0 raises forward)
        const lane = { pitch: -1.3, down: 1.0, elbow: 0.35 },
          bar = { pitch: -0.75, down: 1.1, elbow: 1.2 };
        const l = laneLeft ? lane : bar,
          r = laneLeft ? bar : lane;
        target.lPitch = l.pitch;
        target.lDown = l.down;
        target.lElbow = l.elbow;
        target.rPitch = r.pitch;
        target.rDown = r.down;
        target.rElbow = r.elbow;
        target.twist = clamp(lookFull * 0.3, -0.3, 0.3);
        target.headYaw = clamp(lookFull * 0.65, -1.0, 1.0);
        target.lean = 0.2;
        break;
      }
      case 'guard': {
        // on-ball: low, arms moderately spread and bent, ball-side hand a little higher
        const high = { pitch: -1.2, down: 1.05, elbow: 0.85 },
          low = { pitch: -0.6, down: 1.1, elbow: 1.0 };
        const l = ballSide > 0 ? high : low,
          r = ballSide > 0 ? low : high;
        target.lPitch = l.pitch;
        target.lDown = l.down;
        target.lElbow = l.elbow;
        target.rPitch = r.pitch;
        target.rDown = r.down;
        target.rElbow = r.elbow;
        target.lean = 0.24;
        break;
      }
      default:
        break;
    }
    if (st.wExhausted > 0.5) {
      // hands on knees, sucking air
      target.lean = 0.5 + Math.sin(t * 7) * 0.04;
      target.lDown = target.rDown = 1.45;
      target.lPitch = target.rPitch = -0.55;
      target.lElbow = target.rElbow = 0.25;
      target.headPitch = -0.35;
    }
    if (meter > 0) {
      const r = Math.min(1, meter / GREEN_START);
      // set point: upper arms come forward to horizontal, forearms vertical → ball at the forehead
      target.lPitch = target.rPitch = -(0.6 + 1.15 * r);
      target.lDown = target.rDown = 1.3 - 0.05 * r;
      target.lElbow = target.rElbow = 0.6 + 0.45 * r;
      target.headPitch = -0.15;
    }
    switch (p.mode) {
      case 'shoot': {
        const hook = Math.hypot(rimDx, rimDz) < s.hookRange;
        target.rPitch = hook ? -3.0 : -2.75;
        target.rElbow = 0.12;
        target.rDown = 1.3;
        target.lPitch = hook ? -0.6 : -2.6;
        target.lElbow = hook ? 0.6 : 0.2;
        target.lDown = hook ? 0.8 : 1.3;
        target.headPitch = -0.3;
        target.lean = -0.04;
        break;
      }
      case 'contest': {
        // A human defender's shot button swipes one arm at a time (the hands pass below): it
        // does not throw both arms up.
        if (isHumanPlayer(index)) break;
        const up = (lft: boolean) => lft === p.hand > 0;
        target.lPitch = up(true) ? -3.05 : -2.2;
        target.lElbow = 0.05;
        target.lDown = 1.2;
        target.rPitch = up(false) ? -3.05 : -2.2;
        target.rElbow = 0.05;
        target.rDown = 1.2;
        target.lean = -0.06;
        target.headPitch = -0.15;
        break;
      }
      case 'post':
        // knees/pelvis come from the posture height + foot IK; this is arms + torso only
        target.lean = 0.38;
        if (meter === 0) {
          target.lDown = target.rDown = 0.85;
          target.lPitch = target.rPitch = -0.45;
          target.lElbow = target.rElbow = 1.6;
        }
        if (awaitingPass && opponent) {
          const gx = opponent.x - p.x,
            gz = opponent.z - p.z;
          const localX = gx * Math.cos(p.angle) - gz * Math.sin(p.angle);
          const localZ = gx * Math.sin(p.angle) + gz * Math.cos(p.angle);
          st.contactSide = contactArm(localX, st.contactSide, config.animation.contactSideDeadzone);
          const close = opponentGap < config.animation.contactReach;
          const left = st.contactSide > 0;
          // Bent contact arm shields space; the opposite open hand offers a target.
          target.lPitch = left ? (localZ > 0 ? -0.4 : 0.3) : -1.65;
          target.rPitch = left ? -1.65 : localZ > 0 ? -0.4 : 0.3;
          target.lDown = left ? (close ? 0.85 : 1.05) : 0.95;
          target.rDown = left ? 0.95 : close ? 0.85 : 1.05;
          target.lElbow = left ? 1.1 : 0.35;
          target.rElbow = left ? 0.35 : 1.1;
          target.twist = (left ? -1 : 1) * 0.18;
          target.headYaw = clamp(look, -0.9, 0.9);
        }
        break;
      case 'spin':
        target.lDown = target.rDown = 1.2;
        target.lPitch = target.rPitch = -0.9;
        target.lElbow = target.rElbow = 1.6;
        target.lean = 0.22;
        break;
      case 'stun':
        target.headYaw = Math.sin(t * 14) * 0.45;
        target.headPitch = 0.2;
        target.lDown = 0.6 + Math.sin(t * 17) * 0.4;
        target.rDown = 0.6 + Math.cos(t * 15) * 0.4;
        target.lPitch = Math.sin(t * 11) * 0.6;
        target.rPitch = Math.cos(t * 13) * 0.6;
        break;
      case 'down': {
        const twitch = Math.sin(t * 25) * 0.15;
        target.lDown = target.rDown = 0.25 + twitch;
        target.lPitch = target.rPitch = -0.2;
        target.spread = 0.25;
        target.lKnee = 0.2 + twitch;
        target.rKnee = 0.3 - twitch;
        target.lean = 0;
        target.headYaw = 0.45;
        target.headPitch = -0.2;
        break;
      }
      case 'dunk': {
        // MONSTER DUNK: both hands up and over the rim, legs tucked
        target.lPitch = target.rPitch = -3.05;
        target.lDown = target.rDown = 1.22;
        target.lElbow = target.rElbow = 0.12;
        target.headPitch = -0.35;
        target.headYaw = 0;
        target.lean = 0.12;
        const total = s.dunkJump + s.dunkHang,
          e = total - p.timer;
        const swing =
          e > s.dunkJump ? Math.sin((e - s.dunkJump) * 7) * Math.exp(-(e - s.dunkJump) * 2) : 0;
        target.lKnee = 0.9 + swing * 0.4;
        target.rKnee = 0.7 - swing * 0.4;
        target.lSwing = target.rSwing = 0.35 + swing * 0.3;
        break;
      }
    }

    // jab step without a filmed one (Chuck): shoulders and head sell it; the jabbing foot steps
    // out ahead via IK while the other stays planted
    const jabE = jabLayer ? 0 : jabReach(p.jab);
    const jabLx = p.jabX * Math.cos(p.angle) - p.jabZ * Math.sin(p.angle);
    if (jabE > 0) {
      target.lean += 0.22 * jabE;
      target.twist += jabLx * 0.45 * jabE;
      target.headYaw += jabLx * 0.35 * jabE;
    }
    // defender bites on the fake: lunges, reaches, off balance
    if (p.bite > 0) {
      const e = Math.sin(Math.PI * (1 - p.bite / config.handling.jabBite));
      const biteX = p.biteX * Math.cos(p.angle) - p.biteZ * Math.sin(p.angle);
      target.lean += 0.3 * e;
      target.twist += biteX * 0.5 * e;
      if (biteX >= 0) {
        target.lPitch = -1.4 * e;
        target.lDown = 0.9;
      } else {
        target.rPitch = -1.4 * e;
        target.rDown = 0.9;
      }
    }
    const defensiveHands =
      explicitHands === 'none' &&
      preview === null &&
      (lowStance || states.upper === 'guard' || states.upper === 'deny')
        ? 'ready'
        : explicitHands;
    if (jumpActive && !jumpLayer) {
      target.rPitch = -2.9;
      target.rDown = 1.25;
      target.rElbow = 0.15;
      target.lPitch = -0.4;
      target.lElbow = 0.7;
      if (!grounded) {
        target.lKnee = 0.25;
        target.rKnee = 0.35;
      }
    }
    if (defensiveArmsEnabled) {
      applyDefensiveArmPose(target, defensiveHands, t, pushProgress);
      if (contactPosture) {
        const handsConfig = config.defense.hands;
        const contactLean =
          defensiveHands === 'brace'
            ? handsConfig.braceContactLean * contactCloseness(opponentGap)
            : defensivePushPose(pushProgress).extension * 0.08;
        target.lean = Math.max(target.lean, handsConfig.braceLean + contactLean);
      }
    }

    // posture lean: low defensive stance; bracing leans into the blocker
    target.lean +=
      0.18 * st.wDefensive * (states.upper === 'guard' || states.upper === 'deny' ? 0 : 1);
    if (st.brace > 0.01 && opponent) {
      const behind = (opponent.x - p.x) * fx + (opponent.z - p.z) * fz < 0;
      target.lean += (behind ? -1 : 1) * PO.braceLean * st.brace;
    }

    const nudge = (t - p.nudgedAt) / config.defense.hands.nudgeDuration;
    if (nudge < 1) {
      const rock = Math.sin(Math.PI * nudge) * config.defense.hands.nudgeLean;
      target.lean += rock * Math.cos(p.nudgeYaw - p.angle);
      target.twist += rock * Math.sin(p.nudgeYaw - p.angle);
    }

    if (p.chargeStance) {
      target.lean = target.twist = 0;
    } else if (staggering && nudge >= 0.5) {
      // Once the shove has thrown the upper body, tip it forward as the gait catches the
      // backward travel.
      target.lean = Math.max(target.lean, 0.22);
    }

    // ---------- 4. smooth + apply FK (rotations rebuilt from the bind pose) ----------
    const k = dampingFactor(
      p.mode === 'dunk' || p.mode === 'shoot' || p.jab > 0 || p.bite > 0 ? 24 : 14,
      dt,
    );
    const pose = st.pose as Pose;
    for (const key in target) {
      const kk = key as keyof Pose;
      pose[kk] += (target[kk] - pose[kk]) * k;
    }

    drive(rig, 'LeftShoulder', 0, 0, 0);
    drive(rig, 'RightShoulder', 0, 0, 0);
    drive(rig, 'LeftArm', pose.lPitch, -pose.lIn, -pose.lDown, 'YXZ');
    drive(rig, 'RightArm', pose.rPitch, pose.rIn, pose.rDown, 'YXZ');
    drive(rig, 'LeftForeArm', 0, -pose.lElbow, 0);
    drive(rig, 'RightForeArm', 0, pose.rElbow, 0);
    drive(rig, 'LeftUpLeg', -pose.lSwing, 0, pose.spread);
    drive(rig, 'RightUpLeg', -pose.rSwing, 0, -pose.spread);
    drive(rig, 'LeftLeg', pose.lKnee, 0, 0);
    drive(rig, 'RightLeg', pose.rKnee, 0, 0);
    drive(rig, 'LeftFoot', -(pose.lKnee - pose.lSwing) * 0.5, 0, 0);
    drive(rig, 'RightFoot', -(pose.rKnee - pose.rSwing) * 0.5, 0, 0);
    drive(rig, 'Spine', pose.lean * 0.4, pose.twist * 0.3, 0);
    drive(rig, 'Spine1', pose.lean * 0.3, pose.twist * 0.3, 0);
    drive(rig, 'Spine2', pose.lean * 0.3, pose.twist * 0.4, 0);
    drive(rig, 'Head', pose.headPitch, pose.headYaw, 0, 'YXZ');
    if (rig.bones.Hips) rig.bones.Hips.position.copy(rig.hipsRestPosition);

    // ---------- root: facing, fall, stun wobble, dunk lift ----------
    turn.current.rotation.y = p.angle;
    st.downS += ((p.mode === 'down' ? 1 : 0) - st.downS) * dampingFactor(12, dt);
    if (p.mode === 'down') st.fallDirection = p.fallBackward ? -1 : 1;
    fall.current.rotation.x = (st.fallDirection * st.downS * Math.PI) / 2;
    fall.current.position.y = rig.hipH - st.downS * (rig.hipH - 0.24);
    fall.current.rotation.z = p.mode === 'stun' ? Math.sin(t * 22) * 0.13 : 0;

    if (p.mode === 'dunk') {
      let offX: number, offZ: number;
      const total = s.dunkJump + s.dunkHang,
        e = total - p.timer;
      const d = Math.hypot(rimDx, rimDz) || 1;
      // body hangs just in front of the grip point; the grip follows the bending rim
      const gx = hoop.gripWorld.x - (rimDx / d) * DUNK_HANG_OUT,
        gz = hoop.gripWorld.z - (rimDz / d) * DUNK_HANG_OUT;
      // As high as his arms reached the rim last frame (the hands pass corrects this one).
      const hangLift = st.dunkHang ?? Math.max(0, hoop.gripWorld.y - rig.reach);
      if (e < s.dunkJump) {
        const u = e / s.dunkJump,
          ease = 1 - (1 - u) * (1 - u);
        offX = (gx - p.x) * ease;
        offZ = (gz - p.z) * ease;
      } else {
        const h = e - s.dunkJump;
        offX = gx - p.x;
        offZ = gz - p.z;
        fall.current.rotation.x = Math.sin(h * 7) * 0.12 * Math.exp(-h * 2);
      }
      st.liftY = dunkLift(e, hangLift);
      st.offX = offX;
      st.offZ = offZ;
    } else {
      // drop back to the floor
      const g = dampingFactor(9, dt);
      st.liftY += (0 - st.liftY) * g;
      st.offX += (0 - st.offX) * g;
      st.offZ += (0 - st.offZ) * g;
    }
    // a small upper-body "sell" with the jab; the feet stay on their IK targets
    lift.current.position.set(st.offX + fx * 0.08 * jabE, st.liftY, st.offZ + fz * 0.08 * jabE);

    // ---------- 5. pelvis height + grounded foot IK ----------
    let pelvisDrop = 0,
      reachDrop = 0;
    if (legRig && grounded && st.groundReady) {
      model.updateWorldMatrix(true, true);
      const sc = scratch;
      // jab: the jabbing foot steps out ahead, the other one is the pivot
      if (jabE > 0) {
        const foot = gait.feet[p.jabFoot > 0 ? 0 : 1].target;
        foot.x += fx * 0.3 * jabE;
        foot.z += fz * 0.3 * jabE;
        foot.y += 0.05 * jabE;
      }
      // posture height: one controlled drop (no stacked crouch/knee/grounding offsets)
      pelvisDrop =
        postureDrop(st, clamp(gait.speed / config.player[legend].speed, 0, 1)) +
        // two small dips per cycle, at mid-stance
        G.bob * st.moveWeight * 0.5 * (1 - Math.cos(gait.phase * Math.PI * 4));
      const hips = legRig.hips;
      hips.getWorldPosition(sc.hip);
      // A forearm brace leans body weight on the opponent in front: hips move over the toes
      // and sink with a low opponent. A shove from the brace keeps the weight it already has.
      const facing = opponent
        ? ((opponent.x - p.x) * fx + (opponent.z - p.z) * fz) / Math.max(opponentDistance, 1e-3)
        : 0;
      const braced = contactPosture ? contactCloseness(opponentGap) * Math.max(0, facing) : 0;
      // A recorded push moves its own hips; the weight of the brace fades out under it. Without
      // a recording the hips follow the forearm across the gap that is left between the bodies.
      const { bracePress } = config.defense.hands;
      const { maxShiftForward } = config.animation.importedPush;
      const gap = clamp(opponentGap, 0, maxShiftForward);
      const press =
        defensiveHands === 'brace'
          ? braced
          : pushLayer
            ? 0
            : defensiveHands === 'forearm'
              ? Math.max(braced, (gap / bracePress) * defensivePushPose(pushProgress).contact) *
                Math.max(0, facing)
              : defensiveHands === 'push'
                ? Math.min(st.press, braced)
                : 0;
      st.press += (press - st.press) * blendK;
      st.sink += (Math.min(1, press) * (opponent?.mode === 'post' ? 1 : 0.5) - st.sink) * blendK;
      const shift = bracePress * st.press;
      // Blocked, he leans in: the hips no longer rock from side to side, which read as a shake.
      legRig.shiftPelvis(
        fx * shift,
        groundPoint.y +
          rig.hipH * (1 - pelvisDrop) -
          config.defense.hands.braceSink * st.sink -
          sc.hip.y,
        fz * shift,
      );
      // if a foot target is out of reach, lower the pelvis just enough (bone lengths kept)
      for (let i = 0; i < 2; i++) {
        const leg = legRig.legs[i];
        leg.thigh.getWorldPosition(sc.hip);
        const reach = leg.length * PO.reachSlack;
        const tg = gait.feet[i].target;
        const horizontal = Math.hypot(tg.x - sc.hip.x, tg.z - sc.hip.z);
        const need =
          horizontal >= reach
            ? sc.hip.y - tg.y
            : sc.hip.y - (tg.y + Math.sqrt(reach * reach - horizontal * horizontal));
        reachDrop = Math.max(reachDrop, need);
      }
      // bounded: an out-of-reach target is a gait bug, not a reason to squat (it is reported)
      if (reachDrop > 0) legRig.shiftPelvis(0, -Math.min(reachDrop, PO.maxReachDrop), 0);
      for (let i = 0; i < 2; i++) {
        const leg = legRig.legs[i],
          foot = gait.feet[i],
          sign = i === 0 ? 1 : -1;
        // knees track forward and slightly out; the foot is flat with its planted yaw
        sc.pole
          .set(
            fx + lx * sign * (0.45 + st.wPost * 0.35),
            0,
            fz + lz * sign * (0.45 + st.wPost * 0.35),
          )
          .normalize();
        sc.footWorld.copy(_qy.setFromAxisAngle(_up, foot.yaw)).multiply(leg.restFootQuat);
        leg.solve(foot.target, sc.pole, sc.footWorld);
      }
    } else if (
      grounded &&
      groundFeet &&
      p.mode !== 'dunk' &&
      st.liftY < 0.001 &&
      st.downS < 0.001
    ) {
      // fallback for rigs without a measurable leg chain
      groundFeet(groundPoint.y);
    }
    if (walk && walk.debug.weight > 0) {
      walk.apply(
        states.upper === 'relaxed' &&
          (!defensiveArmsEnabled || (defensiveHands === 'none' && !defenseArms.active)),
      );
      model.updateWorldMatrix(true, true);
      // The imported FK legs own the moving pose; soles stay on the existing court plane.
      // The capsule remains authoritative. Hand IK below sees the final grounded torso.
      groundFeet?.(groundPoint.y);
    }
    // RS to one side, the other arm: on the man's body in contact, else low off his hip, in his
    // stance or upright.
    const sideArms = defensiveHands === 'left' || defensiveHands === 'right';
    const onHim = sideArms && opponentGap < config.defense.hands.restArmGap;
    defense?.poseArms(
      frameDt,
      defensiveArmsEnabled && preview === null
        ? ((onHim ? SIDE_ARMS_ON_HIM[defensiveHands] : STANCE_ARMS[defensiveHands]) ?? SOLVER_ARMS)
        : SOLVER_ARMS,
      sideArms && !lowStance,
    );
    const importedDefenseActive =
      defense != null &&
      defense.debug.phase !== 'inactive' &&
      (defense.debug.phase !== 'interrupted' || defense.debug.weight > 0);
    if (importedDefenseActive) {
      const head = rig.bones.Head;
      if (head) scratch.headLook.copy(head.quaternion);
      defense.apply();
      if (head) head.quaternion.slerp(scratch.headLook, st.ballLook);
      model.updateWorldMatrix(true, true);
      // Ground the blended FK pose without applying root motion to physics.
      // During movement the lower layer fades back to the existing foot IK.
      if (grounded && defense.debug.appliedLower > 0) groundFeet?.(groundPoint.y);
      if (legRig && st.groundReady && defense.debug.legsReleased) {
        // Fading leg rotations travel with the body. Keep the blended knees, foot angles and
        // pelvis height, but hold each shoe on the court point or step arc the gait gave it.
        const sc = scratch;
        for (const [i, leg] of legRig.legs.entries()) {
          const foot = gait.feet[i];
          leg.thigh.getWorldPosition(sc.hip);
          leg.foot.getWorldPosition(sc.ankle);
          leg.shin.getWorldPosition(sc.pole).sub(sc.hip.add(sc.ankle).multiplyScalar(0.5));
          sc.ankle.x = foot.target.x;
          sc.ankle.z = foot.target.z;
          sc.ankle.y += foot.lift * defense.debug.weight;
          leg.solve(sc.ankle, sc.pole);
        }
        model.updateWorldMatrix(true, true);
      }
    }
    if (defense && (defense.debug.arms[0].weight > 0 || defense.debug.arms[1].weight > 0)) {
      defense.applyArms();
      model.updateWorldMatrix(true, true);
    }
    if (jumpLayer && jumpLayer.debug.weight > 0) {
      jumpLayer.apply(controlled || receiving);
      model.updateWorldMatrix(true, true);
      if (grounded) groundFeet?.(groundPoint.y);
    }
    if (pushLayer && pushLayer.debug.weight > 0) {
      const sc = scratch;
      pushLayer.apply(
        grounded && st.groundReady ? legRig : null,
        sc.left.set(lx, 0, lz),
        sc.forward.set(fx, 0, fz),
        opponent
          ? chestTarget(
              { ...opponent, ...bodies.players[1 - index]?.translation() },
              p,
              config.animation.importedPush.press,
              sc.chest,
              // Two hands go around a held ball, one forearm goes in under it.
              explicitHands === 'forearm' && duel.ballState === 'held' ? duel.ball : null,
            )
          : null,
        frameDt,
      );
      model.updateWorldMatrix(true, true);
    }
    if (jabLayer && jabLayer.debug.weight > 0) {
      jabLayer.apply();
      model.updateWorldMatrix(true, true);
      if (legRig && grounded && st.groundReady) {
        // The foot that does not jab is the pivot: it stays on the court where it stood, as
        // the recording's does under its own stance.
        const sc = scratch;
        const pivot = p.jabFoot > 0 ? 1 : 0;
        const leg = legRig.legs[pivot],
          foot = gait.feet[pivot];
        leg.thigh.getWorldPosition(sc.hip);
        leg.foot.getWorldPosition(sc.ankle);
        leg.shin.getWorldPosition(sc.pole).sub(sc.hip.add(sc.ankle).multiplyScalar(0.5));
        sc.ankle.x = foot.target.x;
        sc.ankle.z = foot.target.z;
        leg.solve(sc.ankle, sc.pole);
        model.updateWorldMatrix(true, true);
      }
      // The pivot holds the court; the foot that jabs leaves it.
      if (grounded) groundFeet?.(groundPoint.y);
    }
    if (moveLayer && moveLayer.debug.phase !== 'inactive') {
      moveLayer.apply();
      model.updateWorldMatrix(true, true);
    }
    if (shotLayer && shotLayer.debug.phase !== 'inactive') {
      shotLayer.apply();
      model.updateWorldMatrix(true, true);
      // The filmed shot's dip: his hips go down as the recording's do while his shoes stay where
      // they stand, so his knees bend into the shot and straighten out of it.
      const dip = shotLayer.dip();
      if (dip < 0 && !p.move && legRig && grounded && st.groundReady) {
        legRig.sink(-dip);
        model.updateWorldMatrix(true, true);
      }
    }
    locomotionDebug[index] = {
      locomotion: gait.locomotion,
      posture: states.posture,
      upper: states.upper,
      moving: gait.moving,
      speed: gait.speed,
      forwardSpeed: gait.forwardSpeed,
      sideSpeed: gait.sideSpeed,
      phase: gait.phase,
      steps: gait.steps,
      resets: st.resets,
      brace: st.brace,
      pelvisDrop,
      reachDrop,
      stride,
      grounded: grounded && st.groundReady,
      ...(movementRequests[index]
        ? {
            movement: { ...movementRequests[index]!, measuredVelocity: { x: st.velX, z: st.velZ } },
          }
        : {}),
      ...(walk ? { importedWalk: { ...walk.debug } } : {}),
      ...(defense ? { importedDefense: { ...defense.debug } } : {}),
      ...(jumpLayer ? { importedJump: { ...jumpLayer.debug } } : {}),
      ...(pushLayer ? { importedPush: { ...pushLayer.debug } } : {}),
      ...(shotLayer ? { importedShot: { ...shotLayer.debug } } : {}),
      ...(moveLayer ? { importedMove: { ...moveLayer.debug } } : {}),
      ...(jabLayer ? { importedJab: { ...jabLayer.debug } } : {}),
      feet: gait.feet.map((f, i) => {
        const actual =
          legRig?.legs[i].foot.getWorldPosition(scratch.ankle) ?? scratch.ankle.copy(f.target);
        const slidingSpeed =
          !reset && !f.swinging && st.previousPlanted[i]
            ? Math.hypot(actual.x - st.previousFeet[i].x, actual.z - st.previousFeet[i].z) /
              Math.max(frameDt, 1e-3)
            : 0;
        st.previousFeet[i].copy(actual);
        st.previousPlanted[i] = !f.swinging;
        return {
          planted: !f.swinging,
          target: { x: f.target.x, y: f.target.y, z: f.target.z },
          neutral: {
            x: scratch.neutral[i].x,
            y: scratch.neutral[i].y,
            z: scratch.neutral[i].z,
          },
          lift: f.lift,
          yaw: f.yaw,
          actual: { ...actual },
          targetError: actual.distanceTo(f.target),
          supportHeight: actual.y - (legRig?.legs[i].ankleHeight ?? 0) - groundPoint.y,
          slidingSpeed,
        };
      }),
    };
    if (blob.current) {
      const sc = (1.15 + st.downS * 0.9) / (1 + (st.liftY + p.jump.height) * 0.6);
      blob.current.scale.set(sc, sc * (1 + st.downS), 1);
      blob.current.rotation.z = -p.angle;
      blob.current.position.set(st.offX, 0.012 - p.jump.height, st.offZ);
    }

    // ---------- 6. hands: the ball controller owns the target (Slice 2) ----------
    // Hand IK runs after the body pose and owns the arms while holding/dribbling/catching.
    model.updateWorldMatrix(true, true);
    if (bodies.ballMesh) bodies.ballMesh.getWorldPosition(ballPoint);
    else ballPoint.set(duel.ball.x, duel.ball.y, duel.ball.z);
    const bodyPoint = body?.translation() ?? { x: p.x, y: bodyY, z: p.z };
    // A ball thrown to a shown hand is met there, out to the side or above the head.
    const flightCall =
      awaitingPass && duel.ballState === 'pass' ? (duel.inboundPass?.call ?? null) : null;
    inboundCatchTarget(legend, bodyPoint, p.angle, p.mode === 'post', flightCall, catchPoint);
    // hands reach for the pass only once it is close: until then the call-for-pass arm
    // (or relaxed arms) stay visible; IK then owns both arms through the catch
    const incoming = receiving;
    incomingPoint
      .copy(catchPoint)
      .lerp(
        ballPoint,
        1 -
          smoothUnit((ballPoint.distanceTo(catchPoint) - config.inbound.passing.catchRadius) / 0.4),
      );
    const filmedMove = moveLayer?.ownsArms() ?? false;
    const filmedShot = (shotLayer?.ownsArms() ?? false) || filmedMove;
    if (
      (defensiveArmsEnabled && (defensiveHands !== 'none' || defenseArms.active)) ||
      importedDefenseActive ||
      filmedShot ||
      p.mode === 'dunk'
    )
      hands.release();
    hands.update(
      incoming ? incomingPoint : ballPoint,
      controlled && !filmedShot,
      incoming,
      controlled && p.handling === 'dribble' && meter === 0,
      duel.ballControl,
      groundPoint,
      p.angle,
      Math.min(rawDt, 0.25),
    );
    const opponentPoint = bodies.players[1 - index]?.translation();
    defenseArms.update(
      defensiveHands,
      groundPoint,
      p.angle,
      opponent && opponentPoint ? { ...opponent, ...opponentPoint } : null,
      Math.min(rawDt, 0.25),
      defensiveArmsEnabled &&
        (p.chargeStance ||
          movingHands ||
          (defense?.debug.phase !== 'exit' &&
            !(importedDefenseActive && !defense.debug.armsOwned))),
      pushProgress,
      t,
      // A recorded push starts from the arms as last rendered, so it owns them from its first frame.
      !pushLayer ? 1 : pushLayer.debug.phase === 'push' ? 0 : 1 - pushLayer.debug.weight,
      st.pushSide,
      // An arm holding a filmed stance frame is left to it.
      defense
        ? [defense.debug.arms[0].pose !== null, defense.debug.arms[1].pose !== null]
        : NO_YIELD,
    );
    // A dunk: the arms up overhead as filmed (Shaq's stance frame), the palms on the ball's
    // sides and, once it is through the rim, hooked on its front edge a ball's width apart. He
    // hangs from them: his body goes as high as the arms need to reach.
    if (p.mode === 'dunk' && lift.current && floor.current) {
      const shots = config.shots;
      const e = shots.dunkJump + shots.dunkHang - p.timer;
      st.dunkArms = Math.min(1, st.dunkArms + frameDt / config.animation.dunkGrip.armsBlend);
      defense?.poseFrame('overhead', st.dunkArms);
      model.updateWorldMatrix(true, true);
      const toward = scratch.forward.set(-rimDx, 0, -rimDz);
      if (toward.lengthSq() < 1e-8) toward.set(Math.sin(p.angle), 0, Math.cos(p.angle)).negate();
      toward.normalize();
      // The height he hangs at, in front of the grip point, the palms on the rim.
      dunkGrip.aim(1, ballPoint, hoop.rimWorld, hoop.gripWorld, toward);
      const root = lift.current.getWorldPosition(scratch.root),
        ground = floor.current.getWorldPosition(scratch.ground);
      const hangX = ground.x + hoop.gripWorld.x + toward.x * DUNK_HANG_OUT - p.x,
        hangZ = ground.z + hoop.gripWorld.z + toward.z * DUNK_HANG_OUT - p.z;
      st.dunkHang = dunkGrip.hangHeight(root, hangX, hangZ) - ground.y;
      st.liftY = lift.current.position.y = dunkLift(e, st.dunkHang);
      model.updateWorldMatrix(true, true);
      const through = smoothUnit((e - shots.dunkJump) / config.animation.dunkGrip.gripBlend);
      dunkGrip.aim(through, ballPoint, hoop.rimWorld, hoop.gripWorld, toward);
      dunkGrip.solve(st.dunkArms);
      model.updateWorldMatrix(true, true);
    } else {
      st.dunkArms = 0;
      st.dunkHang = null;
    }
    // The shot button in defense: a swipe at the ball, one arm at a time. That arm takes the
    // stance's filmed hands-up frame, up at his head above the ball, and slaps down onto it and
    // on toward his waist; the other one the spread-out frame.
    if (p.swipe) {
      const weight = swipeArm.weight(p.swipe.time);
      defense?.poseFrame('spread', weight, p.swipe.hand === 0 ? 1 : 0);
      defense?.poseFrame('overhead', weight * swipeArm.raised(p.swipe.time), p.swipe.hand);
      model.updateWorldMatrix(true, true);
      swipeArm.solve(
        p.swipe.hand,
        p.swipe.time,
        ballPoint,
        scratch.forward.set(Math.sin(p.angle), 0, Math.cos(p.angle)),
        rig.bones.Head?.getWorldPosition(scratch.hip).y,
        rig.bones.Hips?.getWorldPosition(scratch.hip).y,
      );
      model.updateWorldMatrix(true, true);
    }
    const blockTarget =
      jumpActive &&
      !!opponent &&
      !controlled &&
      !receiving &&
      (opponent.charge > 0 ||
        opponent.mode === 'shoot' ||
        (duel.ballState === 'shot' && duel.flight.shooter === 1 - index));
    if (blockTarget && p.jump.phase === 'airborne') {
      const solver = defenseArms.solvers[1];
      solver.solve(
        ballPoint,
        scratch.ankle.set(fx, 0, fz),
        _up,
        scratch.pole.set(-lx, 0.2, -lz),
        0.75,
        { minFlex: 5, maxFlex: 130, maxTwist: 80, maxWrist: 45 },
        frameDt,
      );
    }
    model.updateWorldMatrix(true, true);
    p.jump.handToBallDistance = blockTarget
      ? hands.arms[1].socket.getWorldPosition(scratch.ankle).distanceTo(ballPoint)
      : null;
    p.jump.contactObserved =
      blockTarget &&
      p.jump.phase === 'airborne' &&
      p.jump.handToBallDistance !== null &&
      p.jump.handToBallDistance <= config.ball.radius + 0.05;
    p.jump.blockResult = !blockTarget
      ? 'no-target'
      : p.jump.contactObserved
        ? 'contact-preview'
        : 'out-of-reach';
    p.jump.context = blockTarget
      ? 'block-preview'
      : duel.ballState === 'loose' &&
          Math.hypot(duel.ball.x - hoop.rimWorld.x, duel.ball.z - hoop.rimWorld.z) <
            config.shots.dunkRange
        ? 'rebound-ready'
        : 'vertical';
    if (locomotionDebug[index])
      locomotionDebug[index]!.contact = {
        ...defenseArms.debug,
        target: { ...defenseArms.debug.target },
        forearm: { ...defenseArms.debug.forearm },
      };
    forearmContacts[index] =
      (defensiveHands === 'brace' || defensiveHands === 'forearm' || defensiveHands === 'push') &&
      defenseArms.contactArms.length > 0 &&
      !preview
        ? {
            time: t,
            actor: { x: groundPoint.x, y: groundPoint.y, z: groundPoint.z, angle: p.angle },
            mode: defensiveHands,
            arms: defenseArms.contactArms.map(({ elbow, wrist }) => ({
              elbow: { ...elbow },
              wrist: { ...wrist },
            })),
          }
        : null;
    if (
      import.meta.env.DEV &&
      defensiveHands === 'push' &&
      defenseArms.active &&
      pushEvidence[index]
    )
      pushEvidence[index]!.animationPerformed = true;
    model.updateWorldMatrix(true, true);
    // Compatibility diagnostic, never used as an attachment target by the ball controller.
    const gripPoint = controlled ? ballPoint : catchPoint;
    p.grip.x = gripPoint.x;
    p.grip.y = gripPoint.y;
    p.grip.z = gripPoint.z;
    p.grip.ok = controlled || incoming;
    p.gripOffset.x = gripPoint.x - bodyPoint.x;
    p.gripOffset.y = gripPoint.y - bodyPoint.y;
    p.gripOffset.z = gripPoint.z - bodyPoint.z;

    // ---------- face: blinks, gaze, jaw ----------
    if (t > st.blinkAt) {
      st.blink = 1;
      st.blinkAt = t + 2.2 + ((index * 7919 + Math.floor(t * 13)) % 30) / 10;
    }
    st.blink = Math.max(0, st.blink - dt * 7);
    const blink = p.mode === 'down' || p.mode === 'stun' ? 0.7 : Math.sin(st.blink * Math.PI);
    st.gx += (clamp(look * 1.4, -1, 1) - st.gx) * dampingFactor(10, dt);
    st.gy += (clamp((ballY - rig.headY) * 0.6, -1, 1) - st.gy) * dampingFactor(10, dt);
    const talking =
      duel.speaker === index && t < duel.messageUntil - config.effects.textDuration + 1.2;
    const jawTarget =
      p.mode === 'dunk'
        ? 0.85
        : p.mode === 'down'
          ? 0.45 + Math.sin(t * 9) * 0.1
          : p.mode === 'stun'
            ? 0.5
            : talking
              ? 0.2 + Math.abs(Math.sin(t * 13)) * 0.35
              : exhausted
                ? 0.3 + Math.sin(t * 7) * 0.15
                : meter > 0
                  ? 0.12
                  : 0;
    st.jaw += (jawTarget - st.jaw) * dampingFactor(18, dt);
    st.face.blinkLeft = st.face.blinkRight = blink;
    st.face.jawOpen = st.jaw;
    st.face.gazeX = st.gx;
    st.face.gazeY = st.gy;
    face(st.face);
    if (import.meta.env.DEV)
      motionAudit.pose(
        index,
        {
          mode: p.mode,
          phase: {
            remaining: p.timer,
            push: pushProgress,
            ball: duel.ballControl.phase,
          },
          defense: defensiveArmsEnabled ? defensiveHands : 'none',
          locomotion: locomotionDebug[index],
          layers: {
            base: 'procedural-fk',
            legs:
              moveLayer && moveLayer.debug.appliedLower > 0
                ? `imported-move:${moveLayer.debug.clip}`
                : jumpLayer && jumpLayer.debug.weight > 0
                  ? `imported-jump:${jumpLayer.debug.clip}`
                  : jumpActive
                    ? 'procedural-small-jump'
                    : defense && defense.debug.appliedLower > 0 && !defense.debug.legsReleased
                      ? `imported-defense:${defense.debug.clip}`
                      : walk && walk.debug.weight > 0
                        ? `imported-walk:${walk.debug.clip}`
                        : sprintGait && gait.moving
                          ? 'procedural-sprint'
                          : 'procedural-gait',
            feet: grounded ? 'foot-grounding' : 'airborne-pose',
            torso:
              moveLayer && moveLayer.debug.phase !== 'inactive'
                ? `imported-move:${moveLayer.debug.clip}`
                : shotLayer && shotLayer.debug.phase !== 'inactive'
                  ? `imported-shot:${shotLayer.debug.clip}`
                  : jumpLayer && jumpLayer.debug.appliedUpper > 0
                    ? `imported-jump:${jumpLayer.debug.clip}`
                    : pushLayer && pushLayer.debug.weight > 0
                      ? `imported-push:${pushLayer.debug.clip}`
                      : importedDefenseActive
                        ? `imported-defense:${defense.debug.clip}`
                        : 'procedural-posture',
            arms: filmedMove
              ? `imported-move:${moveLayer?.debug.clip}`
              : filmedShot
                ? `imported-shot:${shotLayer?.debug.clip}`
                : pushLayer && pushLayer.debug.phase === 'push'
                  ? `imported-push:${pushLayer.debug.clip}`
                  : defensiveArmsEnabled &&
                      defense &&
                      !defenseArms.engaged &&
                      (defense.debug.arms[0].weight > 0 || defense.debug.arms[1].weight > 0)
                    ? `imported-defense-frames:${defense.debug.clip}`
                    : defensiveArmsEnabled && defenseArms.active
                      ? 'defensive-arm-ik'
                      : controlled || incoming
                        ? 'ball-hand-ik'
                        : blockTarget && p.jump.phase === 'airborne'
                          ? 'jump-block-ik'
                          : jumpLayer && jumpLayer.debug.weight > 0
                            ? `imported-jump:${jumpLayer.debug.clip}`
                            : jumpActive
                              ? 'procedural-small-jump'
                              : importedDefenseActive
                                ? `imported-defense:${defense.debug.clip}`
                                : walk && walk.debug.appliedArms > 0
                                  ? `imported-walk:${walk.debug.clip}`
                                  : 'procedural-fk',
            head:
              moveLayer && moveLayer.debug.phase !== 'inactive'
                ? 'imported-move'
                : shotLayer && shotLayer.debug.phase !== 'inactive'
                  ? 'imported-shot'
                  : jumpLayer && jumpLayer.debug.appliedUpper > 0
                    ? 'imported-jump'
                    : importedDefenseActive
                      ? 'imported-defense'
                      : 'procedural-look',
          },
        },
        rig.bones,
        defenseArms,
        hands,
      );
  }, -50);

  return (
    <group
      ref={floor}
      name={`character-${index}`}
      position-y={-bodyY}
      visible={!inspection || index === 0}
    >
      <mesh ref={blob} rotation-x={-Math.PI / 2} position-y={0.012} renderOrder={1}>
        <planeGeometry args={[1, 1]} />
        <meshBasicMaterial map={shadowTexture} transparent depthWrite={false} opacity={0.85} />
      </mesh>
      <HandContactDebug arms={hands.arms} />
      <group ref={lift}>
        <group ref={turn}>
          <group ref={fall} position-y={rig.hipH}>
            <primitive object={model} position-y={-rig.hipH} dispose={null} />
          </group>
        </group>
      </group>
    </group>
  );
}
