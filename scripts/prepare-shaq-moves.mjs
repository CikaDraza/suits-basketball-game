// Run: node --import tsx scripts/prepare-shaq-moves.mjs
//
// 1. Shrinks two Blender exports of Shaq's filmed moves to their skeleton and clip, every
//    recorded key unchanged (see scripts/lib/compact-shaq-clip.mjs):
//    - public/models/animations/shaq_hook.glb: in the post, two steps back (right foot, left
//      foot), a turn on the left foot and a right-hand hook. The left-hand hook is its mirror
//      image (scripts/lib/mirror-clip.mjs), written beside it as `shaq_hook_left`.
//    - public/models/animations/shaq_layout.glb: two steps in, off the left foot, the right knee
//      up and the ball up with the right hand: the one-hand floater.
// 2. Measures each move on the game's Shaq, whole body, frame by frame: where his hips go and
//    which way they face (the game moves his body along it), how high they ride, and where the
//    ball is: between his palms while both hold it, then on the shooting palm. The simulation
//    and the renderer play the same frames from src/game/data/shaq-moves.json; which frames
//    each shot uses is config.animation.moves.
import { writeFile } from 'node:fs/promises';
import { Quaternion, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { format, resolveConfig } from 'prettier';
import { config } from '../src/game/data/gameConfig.ts';
import { isolateWalkingCharacter } from '../src/game/entities/importedWalk.ts';
import { createPalmSocket } from '../src/game/entities/palmSockets.ts';
import { compactShaqClip, load } from './lib/compact-shaq-clip.mjs';
import { mirrorClip } from './lib/mirror-clip.mjs';

const PATH = 'src/game/data/shaq-moves.json';
const FPS = 60;
const HOOK = 'public/models/animations/shaq_hook_clean.glb';
const FLOATER = 'public/models/animations/shaq_layout_clean.glb';
/**
 * The frames kept per move. The ball is between both palms up to `both`, on the shooting palm
 * from `palm`, and handed over in between. `shot` is where the ball starts to rise for the shot,
 * `release` the frame the hand lets it go: around it the ball's way across the court is the aim.
 */
const MOVES = {
  hookRight: { file: HOOK, clip: 'shaq_hook', hand: 'Right', from: 1.5, to: 3.767 },
  hookLeft: { file: HOOK, clip: 'shaq_hook_left', hand: 'Left', from: 1.5, to: 3.767 },
  floater: { file: FLOATER, clip: 'shaq_layout', hand: 'Right', from: 2.4, to: 3.6 },
};
const BALL = {
  hookRight: { shot: 2.4, both: 2.85, palm: 3.05, release: 3.45 },
  hookLeft: { shot: 2.4, both: 2.85, palm: 3.05, release: 3.45 },
  floater: { shot: 2.4, both: 3.25, palm: 3.45, release: 3.6 },
};

const reports = [
  await compactShaqClip({
    clip: 'shaq_hook',
    input: 'public/models/animations/shaq_hook.glb',
    output: HOOK,
    derive: (skeleton, clip) => [mirrorClip(skeleton, clip, 'shaq_hook_left')],
  }),
  await compactShaqClip({
    clip: 'shaq_layout',
    input: 'public/models/animations/shaq_layout.glb',
    output: FLOATER,
  }),
];

const active = await load('public/models/shaquille_oneal.glb');
const recordings = {
  [HOOK]: await load(HOOK),
  [FLOATER]: await load(FLOATER),
};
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
  const tracks = clip.tracks.flatMap((track) => {
    const [node, property] = track.name.split('.');
    const bone = bones[node.replace(/^mixamorig:?/, '')];
    if (!bone) throw new Error(`Missing bone for ${track.name}`);
    if (property === 'quaternion' || (property === 'position' && bone === bones.Hips))
      return [{ bone, property, sample: track.createInterpolant() }];
    return [];
  });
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
    normal = new Vector3();
  const pose = (time) => {
    for (const track of tracks) {
      const value = track.sample.evaluate(time);
      if (track.property === 'quaternion') track.bone.quaternion.fromArray(value).normalize();
      else track.bone.position.fromArray(value);
    }
    model.updateWorldMatrix(true, true);
    facing.set(0, 0, 1).applyQuaternion(bones.Hips.getWorldQuaternion(turn).multiply(restInverse));
    return {
      yaw: Math.atan2(facing.x, facing.z),
      hips: bones.Hips.getWorldPosition(new Vector3()),
    };
  };
  const palmBall = (side) => {
    const socket = palms[side];
    normal.set(0, 0, 1).applyQuaternion(socket.getWorldQuaternion(turn));
    return socket.getWorldPosition(new Vector3()).addScaledVector(normal, config.ball.radius);
  };
  const ball = BALL[name];
  const frames = [];
  const balls = [];
  let start,
    previousYaw,
    unwrapped,
    sink = 0;
  for (let frame = Math.round(move.from * FPS); frame <= Math.round(move.to * FPS); frame++) {
    const time = Math.min(clip.duration, frame / FPS);
    const { yaw, hips } = pose(time);
    if (!start) {
      start = { yaw, x: hips.x, z: hips.z };
      unwrapped = 0;
    } else unwrapped += wrap(yaw - previousYaw);
    previousYaw = yaw;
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
  const foreheadTime =
    below.time + ((forehead - below.at.y) / (above.at.y - below.at.y)) * (above.time - below.time);
  const late = balls.find(({ time }) => time >= ball.release - 1e-6) ?? balls.at(-1);
  const early = balls.find(({ time }) => time >= late.time - 0.1 - 1e-6);
  // The aim: where the releasing hand carries the ball across the court, from the start's facing.
  const aim = wrap(Math.atan2(late.at.x - early.at.x, late.at.z - early.at.z) - start.yaw);
  return {
    clip: move.clip,
    hand: move.hand === 'Left' ? 1 : -1,
    from: move.from,
    foreheadTime: round(foreheadTime),
    release: ball.release,
    aim: round(aim),
    // Keeps his shoes on the court where the recording lets them dip below it.
    floor: round(Math.max(0, -sink)),
    frames: frames.map(round),
  };
}

const moves = Object.fromEntries(
  Object.entries(MOVES).map(([name, move]) => [name, measure(name, move)]),
);
await writeFile(
  PATH,
  await format(JSON.stringify({ fps: FPS, stride: 7, moves }), {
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
            aim: move.aim,
            floor: move.floor,
            frames: move.frames.length / 7,
          },
        ]),
      ),
    },
    null,
    2,
  ),
);
