// Run: node --import tsx scripts/prepare-shaq-moves.mjs
//
// 1. Shrinks two Blender exports of Shaq's filmed moves to their skeleton and clip, every
//    recorded key unchanged (see scripts/lib/compact-shaq-clip.mjs):
//    - public/models/animations/shaq_hook.glb: in the post, two steps back (right foot, left
//      foot), a turn on the left foot and a right-hand hook. The left-hand hook is its mirror
//      image (scripts/lib/mirror-clip.mjs), written beside it as `shaq_hook_left`.
//    - public/models/animations/shaq_layup.glb, clip `shaq_layup_right`: the layup's two steps
//      in, off the left foot, the right knee up and the ball up with the right hand: off a
//      sprint the layup, and also the one-hand floater. Its mirror image, `shaq_layup_left`, is
//      the left-hand layup.
// 2. Measures each move on the game's Shaq, whole body, frame by frame: where his hips go and
//    which way they face (the game moves his body along it), how high they ride, which way his
//    shoulders face, and where the ball is: between his palms while both hold it, then on the
//    shooting palm. The simulation
//    and the renderer play the same frames from src/game/data/shaq-moves.json; which frames
//    each shot uses is config.animation.moves.
//    Two of the layup's moves take their arms from another recording over its two steps:
//    - the two steps into the classic shot (outside the paint): from the meter's start the
//      classic shot's upper body (shaq_shoot_clean.glb) rises with the meter, as the classic
//      shot's layer plays it (src/game/entities/importedShot.ts);
//    - the running floater: the hook's arms for the hand with the ball, same second.
// 3. Measures the jab: the layup's first step, the right foot out while the left one stays
//    down (animation.moves.jab): where his hips and that foot go. The simulation carries the
//    ball with them; the renderer plays the step's legs, hips and back (importedJab.ts).
import { writeFile } from 'node:fs/promises';
import { Quaternion, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { format, resolveConfig } from 'prettier';
import { config } from '../src/game/data/gameConfig.ts';
import { MOVE_ARMS } from '../src/game/entities/importedMove.ts';
import { isolateWalkingCharacter } from '../src/game/entities/importedWalk.ts';
import { createPalmSocket } from '../src/game/entities/palmSockets.ts';
import { shotUpperTracks } from '../src/game/entities/shotTracks.ts';
import { GREEN_END, GREEN_START, shotClipTime } from '../src/game/simulation/shotMotion.ts';
import { compactShaqClip, load } from './lib/compact-shaq-clip.mjs';
import { mirrorClip } from './lib/mirror-clip.mjs';

const PATH = 'src/game/data/shaq-moves.json';
const FPS = 60;
const HOOK = 'public/models/animations/shaq_hook_clean.glb';
const LAYUP = 'public/models/animations/shaq_layup_clean.glb';
const SHOT = 'public/models/animations/shaq_shoot_clean.glb';
const tuning = config.animation.moves;
/**
 * The meter takes the two steps into the classic shot from here, the steps going on at the
 * layup's `rate` while its arms rise at their own meter: the green meets the ball at his
 * forehead at `forehead` of the steps. Its arms hold from `set`.
 */
const PULL_UP_RATE = tuning.layupJumper.rate;
const PULL_UP = tuning.layupJumper.forehead - GREEN_START * PULL_UP_RATE;
const PULL_UP_SET = PULL_UP + GREEN_END * PULL_UP_RATE;
/**
 * The frames kept per move. `arms` lays another recording's arms over the two steps; `shot`
 * the classic shot's upper body from the meter's start.
 */
const layup = (clip, hand, extra = {}) => ({
  file: LAYUP,
  clip,
  hand,
  from: tuning.layup.from,
  to: tuning.layup.end,
  ...extra,
});
const MOVES = {
  hookRight: { file: HOOK, clip: 'shaq_hook', hand: 'Right', from: 1.5, to: 3.767 },
  hookLeft: { file: HOOK, clip: 'shaq_hook_left', hand: 'Left', from: 1.5, to: 3.767 },
  floater: { file: LAYUP, clip: 'shaq_layup_right', hand: 'Right', from: 2.4, to: 3.6 },
  layupRight: layup('shaq_layup_right', 'Right'),
  layupLeft: layup('shaq_layup_left', 'Left'),
  layupJumperRight: layup('shaq_layup_right', 'Right', { shot: PULL_UP, rate: PULL_UP_RATE }),
  layupJumperLeft: layup('shaq_layup_left', 'Left', { shot: PULL_UP, rate: PULL_UP_RATE }),
  runningFloaterRight: layup('shaq_layup_right', 'Right', { arms: 'shaq_hook' }),
  runningFloaterLeft: layup('shaq_layup_left', 'Left', { arms: 'shaq_hook_left' }),
};
/**
 * The ball is between both palms up to `both`, on the shooting palm from `palm`, and handed
 * over in between. `shot` is where the ball starts to rise for the shot, `release` the frame
 * the hand lets it go: around it the ball's way across the court is the aim. The classic shot
 * is let go from both hands at its set point; there his hips face the rim, as in that shot.
 */
const HOOK_BALL = { shot: 2.4, both: 2.85, palm: 3.05, release: 3.45 };
const LAYUP_BALL = { shot: tuning.layup.from, both: 3.25, palm: 3.45, release: 3.6 };
const PULL_UP_BALL = {
  shot: tuning.layup.from,
  // Both palms hold it to the end.
  both: 99,
  palm: 100,
  release: PULL_UP_SET,
  aimByHips: true,
};
const FLOATER_BALL = { ...HOOK_BALL, shot: tuning.layup.from };
const BALL = {
  hookRight: HOOK_BALL,
  hookLeft: HOOK_BALL,
  floater: { shot: 2.4, both: 3.25, palm: 3.45, release: 3.6 },
  layupRight: LAYUP_BALL,
  layupLeft: LAYUP_BALL,
  layupJumperRight: PULL_UP_BALL,
  layupJumperLeft: PULL_UP_BALL,
  runningFloaterRight: FLOATER_BALL,
  runningFloaterLeft: FLOATER_BALL,
};

const reports = [
  await compactShaqClip({
    clip: 'shaq_hook',
    input: 'public/models/animations/shaq_hook.glb',
    output: HOOK,
    derive: (skeleton, clip) => [mirrorClip(skeleton, clip, 'shaq_hook_left')],
  }),
  await compactShaqClip({
    clip: 'shaq_layup_right',
    input: 'public/models/animations/shaq_layup.glb',
    output: LAYUP,
    derive: (skeleton, clip) => [mirrorClip(skeleton, clip, 'shaq_layup_left')],
  }),
];

const active = await load('public/models/shaquille_oneal.glb');
const recordings = {
  [HOOK]: await load(HOOK),
  [LAYUP]: await load(LAYUP),
};
const shotRecording = await load(SHOT);
const forehead = config.player.shaq.height - config.ball.foreheadOffset;
const smooth = (x) => x * x * (3 - 2 * x);
const round = (value) => Math.round(value * 1e4) / 1e4;
const wrap = (angle) => Math.atan2(Math.sin(angle), Math.cos(angle));

function measure(name, move) {
  const model = clone(active.scene);
  isolateWalkingCharacter(model);
  const bones = {};
  model.traverse((node) => node.isBone && (bones[node.name.replace(/^mixamorig:?/, '')] = node));
  const clip = recordings[move.file].animations.find((candidate) => candidate.name === move.clip);
  if (!clip) throw new Error(`Missing ${move.clip} in ${move.file}`);
  const bind = (from, filter = () => true) =>
    from.tracks.flatMap((track) => {
      const [node, property] = track.name.split('.');
      const bone = bones[node.replace(/^mixamorig:?/, '')];
      if (!bone) throw new Error(`Missing bone for ${track.name}`);
      if (property === 'quaternion' && filter(bone))
        return [{ bone, property, sample: track.createInterpolant() }];
      if (property === 'position' && bone === bones.Hips && filter(bone))
        return [{ bone, property, sample: track.createInterpolant() }];
      return [];
    });
  const tracks = bind(clip);
  // The running floater's arms: a hook's, the same second, turning in from `armsFrom`.
  const armsClip = move.arms
    ? recordings[HOOK].animations.find((candidate) => candidate.name === move.arms)
    : null;
  if (move.arms && !armsClip) throw new Error(`Missing ${move.arms} in ${HOOK}`);
  const arms = armsClip ? bind(armsClip, (bone) => MOVE_ARMS.test(bone.name)) : [];
  // The two steps into the classic shot: its upper body as the classic shot's layer plays it.
  const upper =
    move.shot === undefined
      ? []
      : shotUpperTracks(model, shotRecording.scene, shotRecording.animations).tracks.map(
          (track) => ({ ...track, from: new Quaternion() }),
        );
  const palms = {
    Left: createPalmSocket(bones.LeftHand, 'shaq', 'Left'),
    Right: createPalmSocket(bones.RightHand, 'shaq', 'Right'),
  };
  model.updateWorldMatrix(true, true);
  const restInverse = bones.Hips.getWorldQuaternion(new Quaternion()).invert();
  // The game keeps his hips over this spot of his body and turns the body instead of them.
  const restHips = bones.Hips.getWorldPosition(new Vector3());
  const ankle = bones.LeftFoot.getWorldPosition(new Vector3()).y,
    toe = bones.LeftToeBase.getWorldPosition(new Vector3()).y;
  const turn = new Quaternion(),
    facing = new Vector3(),
    point = new Vector3(),
    normal = new Vector3(),
    across = new Vector3();
  const armsTuning = tuning.runningFloater;
  const blendIn = config.animation.importedShot.blendIn;
  const sampled = new Quaternion();
  const pose = (time) => {
    for (const track of tracks) {
      const value = track.sample.evaluate(time);
      if (track.property === 'quaternion') track.bone.quaternion.fromArray(value).normalize();
      else track.bone.position.fromArray(value);
    }
    const into = smooth(
      Math.min(1, Math.max(0, (time - armsTuning.armsFrom) / armsTuning.armsBlend)),
    );
    if (into > 0)
      for (const track of arms)
        track.bone.quaternion.slerp(
          sampled.fromArray(track.sample.evaluate(time)).normalize(),
          into,
        );
    if (upper.length && time >= move.shot) {
      // From the pose he has when the meter starts, as the classic shot's layer blends in: the
      // meter's seconds, while the steps under it play `rate` of theirs a second.
      const charge = (time - move.shot) / move.rate;
      const weight = smooth(Math.min(1, charge / blendIn));
      const at = shotClipTime(charge);
      for (const track of upper)
        track.bone.quaternion.slerpQuaternions(
          track.from,
          sampled.fromArray(track.sample.evaluate(at)).normalize(),
          weight,
        );
    }
    model.updateWorldMatrix(true, true);
    facing.set(0, 0, 1).applyQuaternion(bones.Hips.getWorldQuaternion(turn).multiply(restInverse));
    // His chest: square to the line from his left shoulder to his right one, level.
    across.subVectors(
      bones.RightArm.getWorldPosition(point),
      bones.LeftArm.getWorldPosition(new Vector3()),
    );
    return {
      yaw: Math.atan2(facing.x, facing.z),
      shoulders: Math.atan2(across.z, -across.x),
      hips: bones.Hips.getWorldPosition(new Vector3()),
    };
  };
  const palmBall = (side) => {
    const socket = palms[side];
    normal.set(0, 0, 1).applyQuaternion(socket.getWorldQuaternion(turn));
    return socket.getWorldPosition(new Vector3()).addScaledVector(normal, config.ball.radius);
  };
  const ball = BALL[name];
  if (upper.length) {
    // The upper body he has at the meter's start: the classic shot blends in from it.
    pose(move.shot - 1e-6);
    for (const track of upper) track.from.copy(track.bone.quaternion);
  }
  const frames = [];
  const shoulders = [];
  const balls = [];
  let start,
    previousYaw,
    unwrapped,
    hipsAim,
    sink = 0;
  for (let frame = Math.round(move.from * FPS); frame <= Math.round(move.to * FPS); frame++) {
    const time = Math.min(clip.duration, frame / FPS);
    const { yaw, shoulders: chest, hips } = pose(time);
    if (!start) {
      start = { yaw, x: hips.x, z: hips.z };
      unwrapped = 0;
    } else unwrapped += wrap(yaw - previousYaw);
    previousYaw = yaw;
    // Which way his shoulders face, from the same start: the twist above his hips added.
    shoulders.push(unwrapped + wrap(chest - yaw));
    const both = palmBall('Left').add(palmBall('Right')).multiplyScalar(0.5);
    const held = both.lerp(
      palmBall(move.hand),
      smooth(Math.min(1, Math.max(0, (time - ball.both) / (ball.palm - ball.both)))),
    );
    balls.push({ time, at: held.clone() });
    // Where the hips go, in the frame he faced when the move began: x to his left, z ahead.
    const dx = hips.x - start.x,
      dz = hips.z - start.z;
    const left = dx * Math.cos(start.yaw) - dz * Math.sin(start.yaw),
      ahead = dx * Math.sin(start.yaw) + dz * Math.cos(start.yaw);
    // The ball in the frame his hips face now, from his body: the hips at their rest spot.
    const bx = held.x - hips.x,
      bz = held.z - hips.z;
    frames.push(
      unwrapped,
      left,
      ahead,
      hips.y,
      bx * Math.cos(yaw) - bz * Math.sin(yaw) + restHips.x,
      held.y,
      bx * Math.sin(yaw) + bz * Math.cos(yaw) + restHips.z,
    );
    if (ball.aimByHips && Math.abs(time - ball.release) < 0.5 / FPS) hipsAim = unwrapped;
    if (time >= ball.shot)
      for (const side of ['Left', 'Right'])
        sink = Math.min(
          sink,
          bones[`${side}Foot`].getWorldPosition(point).y - ankle,
          bones[`${side}ToeBase`].getWorldPosition(point).y - toe,
        );
  }
  const rising = balls.findIndex(({ time, at }) => time >= ball.shot && at.y >= forehead);
  if (rising < 1) throw new Error(`${name}: the ball never reaches the forehead`);
  const below = balls[rising - 1],
    above = balls[rising];
  const measured =
    below.time + ((forehead - below.at.y) / (above.at.y - below.at.y)) * (above.time - below.time);
  // The classic shot's arms meet the green at the forehead by its own meter (shotClipTime).
  const foreheadTime = upper.length ? move.shot + GREEN_START * move.rate : measured;
  const late = balls.find(({ time }) => time >= ball.release - 1e-6) ?? balls.at(-1);
  const early = balls.find(({ time }) => time >= late.time - 0.1 - 1e-6);
  // The aim: where the releasing hand carries the ball across the court, from the start's facing;
  // for the classic shot's arms, where his hips face when it goes.
  const aim = ball.aimByHips
    ? hipsAim
    : wrap(Math.atan2(late.at.x - early.at.x, late.at.z - early.at.z) - start.yaw);
  if (aim === undefined) throw new Error(`${name}: no frame at the release`);
  return {
    clip: move.clip,
    hand: move.hand === 'Left' ? 1 : -1,
    from: move.from,
    foreheadTime: round(foreheadTime),
    release: round(ball.release),
    aim: round(aim),
    // Keeps his shoes on the court where the recording lets them dip below it.
    floor: round(Math.max(0, -sink)),
    ...(move.arms ? { arms: move.arms } : {}),
    frames: frames.map(round),
    shoulders: shoulders.map(round),
    measuredForehead: round(measured),
  };
}

/**
 * The jab: the layup's first step (animation.moves.jab), the right foot out ahead and down while
 * the left one stays where it stands. Per frame, from the first one and in the frame his hips
 * faced then: where his hips go and where the right foot goes, to his left and ahead. A jab with
 * the left foot is its mirror image.
 */
function measureJab() {
  const { from, to } = tuning.jab;
  const model = clone(active.scene);
  isolateWalkingCharacter(model);
  const bones = {};
  model.traverse((node) => node.isBone && (bones[node.name.replace(/^mixamorig:?/, '')] = node));
  const clip = recordings[LAYUP].animations.find(({ name }) => name === 'shaq_layup_right');
  if (!clip) throw new Error(`Missing shaq_layup_right in ${LAYUP}`);
  const tracks = clip.tracks.flatMap((track) => {
    const [node, property] = track.name.split('.');
    const bone = bones[node.replace(/^mixamorig:?/, '')];
    if (!bone) throw new Error(`Missing bone for ${track.name}`);
    return property === 'quaternion' || (property === 'position' && bone === bones.Hips)
      ? [{ bone, property, sample: track.createInterpolant() }]
      : [];
  });
  model.updateWorldMatrix(true, true);
  const restInverse = bones.Hips.getWorldQuaternion(new Quaternion()).invert();
  const facing = new Vector3();
  const frames = [];
  let start;
  for (let frame = Math.round(from * FPS); frame <= Math.round(to * FPS); frame++) {
    for (const track of tracks) {
      const value = track.sample.evaluate(frame / FPS);
      if (track.property === 'quaternion') track.bone.quaternion.fromArray(value).normalize();
      else track.bone.position.fromArray(value);
    }
    model.updateWorldMatrix(true, true);
    const hips = bones.Hips.getWorldPosition(new Vector3()),
      foot = bones.RightFoot.getWorldPosition(new Vector3());
    if (!start) {
      facing
        .set(0, 0, 1)
        .applyQuaternion(bones.Hips.getWorldQuaternion(new Quaternion()).multiply(restInverse));
      start = { yaw: Math.atan2(facing.x, facing.z), hips, foot };
    }
    // To his left and ahead, as the moves' hips are.
    const local = (point, origin) => {
      const dx = point.x - origin.x,
        dz = point.z - origin.z;
      return [
        dx * Math.cos(start.yaw) - dz * Math.sin(start.yaw),
        dx * Math.sin(start.yaw) + dz * Math.cos(start.yaw),
      ];
    };
    frames.push(...local(hips, start.hips), ...local(foot, start.foot));
  }
  return { clip: clip.name, from, to, stride: 4, frames: frames.map(round) };
}

const measured = Object.fromEntries(
  Object.entries(MOVES).map(([name, move]) => [name, measure(name, move)]),
);
const jab = measureJab();
// The measured forehead only goes to the report: JSON leaves out what is undefined.
const moves = Object.fromEntries(
  Object.entries(measured).map(([name, move]) => [name, { ...move, measuredForehead: undefined }]),
);
await writeFile(
  PATH,
  await format(JSON.stringify({ fps: FPS, stride: 7, moves, jab }), {
    ...(await resolveConfig(PATH)),
    parser: 'json',
  }),
);
console.log(
  JSON.stringify(
    {
      reports,
      path: PATH,
      moves: Object.fromEntries(
        Object.entries(moves).map(([name, move]) => [
          name,
          {
            foreheadTime: move.foreheadTime,
            measuredForehead: measured[name].measuredForehead,
            release: move.release,
            aim: move.aim,
            floor: move.floor,
            frames: move.frames.length / 7,
          },
        ]),
      ),
      jab: {
        frames: jab.frames.length / jab.stride,
        hipsAhead: jab.frames.at(-3),
        footAhead: jab.frames.at(-1),
        footLeft: jab.frames.at(-2),
      },
    },
    null,
    2,
  ),
);
