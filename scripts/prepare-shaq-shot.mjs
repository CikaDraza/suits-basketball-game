// Run: node --import tsx scripts/prepare-shaq-shot.mjs [<recording.glb>]
// Without an argument it reads public/models/animations/shaq_shoot.glb.
//
// 1. Shrinks the supplied Blender export of Shaq's filmed shot to its skeleton and clip, with
//    every recorded key unchanged (see scripts/lib/compact-shaq-clip.mjs).
// 2. Measures where the ball sits between his palms in every recorded frame, as the game
//    poses it: the clip's upper body on the standing Shaq, his hips and feet left alone.
//    The simulation holds the ball there while he raises it, so the ball is in the filmed
//    hands instead of the hands reaching for a ball. Which frames play is
//    config.animation.importedShot.
// 3. Measures his hips' height above the court in every frame, with the clip's hips position on
//    the game's Shaq: the dip of his knees into the shot and back up (simulation/shotMotion.ts).
import { writeFile } from 'node:fs/promises';
import { format, resolveConfig } from 'prettier';
import { PropertyBinding, Quaternion, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { config } from '../src/game/data/gameConfig.ts';
import { isolateWalkingCharacter } from '../src/game/entities/importedWalk.ts';
import { createPalmSocket } from '../src/game/entities/palmSockets.ts';
import { shotUpperTracks } from '../src/game/entities/shotTracks.ts';
import { compactShaqClip, load } from './lib/compact-shaq-clip.mjs';

const OUTPUT = 'public/models/animations/shaq_shoot_clean.glb';
const PATH = 'src/game/data/shaq-shot-path.json';
const FPS = 60;

const report = await compactShaqClip({
  clip: 'shaq_shoot',
  input: process.argv[2] ?? 'public/models/animations/shaq_shoot.glb',
  output: OUTPUT,
});

const [active, clean] = await Promise.all([
  load('public/models/shaquille_oneal.glb'),
  load(OUTPUT),
]);
const model = clone(active.scene);
isolateWalkingCharacter(model);
const { clip, tracks } = shotUpperTracks(model, clean.scene, clean.animations);
const bone = (name) => model.getObjectByName(`mixamorig${name}`);
const palms = [createPalmSocket(bone('LeftHand'), 'shaq', 'Left')];
palms.push(createPalmSocket(bone('RightHand'), 'shaq', 'Right'));
model.updateWorldMatrix(true, true);
const hipsHeight = bone('Hips').getWorldPosition(new Vector3()).y;
const hipsTrack = clip.tracks.find((track) => {
  const parsed = PropertyBinding.parseTrackName(track.name);
  return (
    parsed.propertyName === 'position' &&
    PropertyBinding.findNode(model, parsed.nodeName) === bone('Hips')
  );
});
if (!hipsTrack) throw new Error('The shot has no hips position');
const hipsAt = hipsTrack.createInterpolant();
const hipsRest = bone('Hips').position.clone();
const forehead = config.player.shaq.height - config.ball.foreheadOffset;

// The last key closes the loop back to the first pose; the shot itself ends one frame before.
const frames = Math.round(clip.duration * FPS);
const points = [];
const heights = [];
const hips = [];
const ball = new Vector3(),
  palm = new Vector3(),
  normal = new Vector3(),
  turn = new Quaternion();
for (let frame = 0; frame < frames; frame++) {
  for (const track of tracks)
    track.bone.quaternion.fromArray(track.sample.evaluate(frame / FPS)).normalize();
  model.updateWorldMatrix(true, true);
  // Each palm meets the ball one radius out of it; between two palms that is the ball's centre.
  ball.set(0, 0, 0);
  for (const socket of palms) {
    normal.set(0, 0, 1).applyQuaternion(socket.getWorldQuaternion(turn));
    ball.add(socket.getWorldPosition(palm).addScaledVector(normal, config.ball.radius));
  }
  ball.multiplyScalar(0.5);
  points.push(...ball.toArray().map((value) => Math.round(value * 1e4) / 1e4));
  heights.push(ball.y);
  bone('Hips').position.fromArray(hipsAt.evaluate(frame / FPS));
  model.updateWorldMatrix(true, true);
  hips.push(Math.round(bone('Hips').getWorldPosition(palm).y * 1e4) / 1e4);
  bone('Hips').position.copy(hipsRest);
}
const rise = heights.findIndex((height) => height >= forehead);
if (rise < 1) throw new Error('The recorded ball never rises to the forehead');
const foreheadTime =
  (rise - 1 + (forehead - heights[rise - 1]) / (heights[rise] - heights[rise - 1])) / FPS;

// Written the way the format check expects it, so a fresh run leaves CI green.
await writeFile(
  PATH,
  await format(
    JSON.stringify({
      clip: clip.name,
      fps: FPS,
      hipsHeight: Math.round(hipsHeight * 1e4) / 1e4,
      foreheadTime: Math.round(foreheadTime * 1e4) / 1e4,
      points,
      hips,
    }),
    { ...(await resolveConfig(PATH)), parser: 'json' },
  ),
);
console.log(
  JSON.stringify({ ...report, path: PATH, frames, foreheadTime, forehead, hipsHeight }, null, 2),
);
