// node --import tsx scripts/measure-rig-contacts.mjs chuck
// Offline calibration for the fixed-step ball simulation. Only sampled contact points,
// no second skeleton or animation curves. Uses the same layer composition as Character.
import { writeFile } from 'node:fs/promises';
import { format, resolveConfig } from 'prettier';
import { Quaternion, Vector3 } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { CHARACTERS, RECORDINGS } from '../src/game/assets/manifest.ts';
import { createLibrary, mapRig } from '../src/game/assets/animationLibrary.ts';
import { config } from '../src/game/data/gameConfig.ts';
import { createFootGrounding } from '../src/game/entities/footGrounding.ts';
import { createPalmSocket } from '../src/game/entities/palmSockets.ts';
import { createImportedMove } from '../src/game/entities/importedMove.ts';
import { shotUpperTracks } from '../src/game/entities/shotTracks.ts';
import { moveRate, moveTiming } from '../src/game/simulation/shotMoves.ts';
import { shotClipTime } from '../src/game/simulation/shotMotion.ts';
import moves from '../src/game/data/shaq-moves.json' with { type: 'json' };
import { load } from './lib/compact-shaq-clip.mjs';

const legend = process.argv[2] ?? 'chuck';
const profile = CHARACTERS[legend];
const active = await load('public/' + profile.model);
const model = clone(active.scene);
mapRig(model, profile);
const ids = ['shot', 'hookLeft', 'hookRight', 'layupLeft', 'layupRight'];
const paths = new Set(
  ids.flatMap((id) => [RECORDINGS[id].path, profile.overrides?.[id]?.path].filter(Boolean)),
);
const assets = new Map(
  await Promise.all([...paths].map(async (path) => [path, await load('public/' + path)])),
);
const library = createLibrary(profile, active.scene, model, assets);
const clips = ids.map((id) => library.resolve(id));
if (clips.some((clip) => !clip)) throw new Error('Missing source for contact calibration');
const bone = (name) => model.getObjectByName('mixamorig' + name);
const ground = createFootGrounding(model, bone('Hips'), bone('LeftFoot'), bone('RightFoot'), {
  skinnedContacts: true,
});
if (!ground) throw new Error('No skinned soles');
const layer = createImportedMove(model, [{ scene: model, animations: clips }]);
const upper = shotUpperTracks(model, model, clips).tracks;
const hands = ['Left', 'Right'].map((side) =>
  createPalmSocket(model.getObjectByName('mixamorig' + side + 'Hand'), legend, side),
);
const q = new Quaternion();
const ball = (hand) =>
  hands[hand]
    .getWorldPosition(new Vector3())
    .addScaledVector(
      new Vector3(0, 0, 1).applyQuaternion(hands[hand].getWorldQuaternion(q)),
      config.ball.radius,
    );
const both = () => ball(0).lerp(ball(1), 0.5);
const smooth = (x) => x * x * (3 - 2 * x);
const mm = (p) => p.toArray().map((v) => Math.round(v * 1000));
const fps = moves.fps;
function shot(time, weight = 1) {
  for (const { bone, sample } of upper)
    bone.quaternion.slerp(q.fromArray(sample.evaluate(time)).normalize(), weight);
  model.updateMatrixWorld(true);
}
const points = [];
for (let i = 0; i <= Math.ceil(config.animation.importedShot.setTime * fps); i++) {
  shot(i / fps);
  points.push(...mm(both()));
}
const calibration = { shot: points };
for (const [clip, recording] of Object.entries(moves.moves)) {
  const path = [];
  const rate = moveRate(clip),
    timing = moveTiming(clip);
  const hook = clip.startsWith('hook') || clip.startsWith('runningFloater');
  const start = hook ? 2.85 : 3.25;
  for (let i = 0; i < recording.frames.length / moves.stride; i++) {
    const time = recording.from + i / fps;
    layer.step(1, { clip, time }, false);
    layer.apply();
    model.updateMatrixWorld(true);
    ground(0, true);
    model.updateMatrixWorld(true);
    if (clip.startsWith('layupJumper')) {
      const meter = Math.max(0, (time - timing.start) / rate);
      shot(shotClipTime(meter), smooth(Math.min(1, meter / config.animation.importedShot.blendIn)));
      path.push(...mm(both()));
    } else {
      const weight = smooth(Math.min(1, Math.max(0, (time - start) / 0.2)));
      path.push(...mm(both().lerp(ball(recording.hand > 0 ? 0 : 1), weight)));
    }
  }
  calibration[clip] = path;
}
const output = 'src/game/data/' + legend + '-contacts.json';
await writeFile(
  output,
  await format(JSON.stringify(calibration), { ...(await resolveConfig(output)), parser: 'json' }),
);
console.log(output, Object.keys(calibration).length, 'trajectories (mm)');
