import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { Quaternion, Texture, Vector3 } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { loadCharacter } from './helpers/loadCharacter';
import { ANIMATION_PATHS } from '../src/game/assets/manifest';
import { config } from '../src/game/data/gameConfig';
import { aimPush, createImportedPush, type PushMove } from '../src/game/entities/importedPush';
import { createLegRig } from '../src/game/entities/legRig';

const tuning = config.animation.importedPush;
const { pushForearm, pushBoth, pushBoth45 } = ANIMATION_PATHS;
const loader = new GLTFLoader();
loader.register(() => ({ name: 'CPUPush', loadTexture: async () => new Texture() }));
const recordings = Promise.all(
  [pushForearm, pushBoth, pushBoth45].map(async (path) => {
    const bytes = await readFile(`public/${path}`);
    return loader.parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      '',
    );
  }),
);

const LEFT = new Vector3(1, 0, 0),
  FORWARD = new Vector3(0, 0, 1);

async function shaq(t: TestContext) {
  const active = await loadCharacter('shaq');
  t.after(active.dispose);
  const assets = await recordings;
  const layer = createImportedPush(active.model, assets);
  const legs = createLegRig(active.model, active.bones)!;
  const at = (name: string) => active.bones[name].getWorldPosition(new Vector3());
  /** One rendered frame: the gait rebuilds its pose, then the push goes over it. */
  const frame = (
    dt: number,
    request: { move: PushMove; age: number } | null,
    target: Vector3 | null = null,
    reset = false,
  ) => {
    layer.step(dt, request, reset);
    active.reset();
    layer.apply(legs, LEFT, FORWARD, target, dt);
    active.model.updateMatrixWorld(true);
  };
  return { ...active, assets, layer, legs, at, frame };
}

test('the filmed pushes only rotate Shaq’s own bones, the held one loops without a seam and its left arm mirrors the right', async (t) => {
  const { assets, layer, at, frame } = await shaq(t);
  const clips = assets.flatMap(({ animations }) => animations);
  assert.deepEqual(
    clips.map(({ name, duration }) => [name, +duration.toFixed(3)]),
    [
      ['SHAQ_PUSH_FOREARM_RIGHT_V01', config.defense.hands.forearmCycle],
      ['SHAQ_PUSH_FOREARM_LEFT_V01', config.defense.hands.forearmCycle],
      ['SHAQ_PUSH_BOTH_HANDS_90_V01', 1],
      ['SHAQ_PUSH_BOTH_HANDS_45_V01', 1],
    ],
  );
  const first = new Quaternion(),
    last = new Quaternion();
  for (const clip of clips) {
    assert.ok(clip.tracks.every((track) => track.name.endsWith('.quaternion')));
    if (!clip.name.includes('FOREARM')) continue;
    for (const { name, values } of clip.tracks) {
      first.fromArray(values, 0).normalize();
      last.fromArray(values, values.length - 4).normalize();
      assert.ok(first.angleTo(last) < 0.002, `${clip.name} ${name} jumps when it repeats`);
    }
  }
  for (const move of ['forearm-right', 'forearm-left', 'both-90', 'both-45'] as const)
    assert.ok(layer.has(move));
  for (const age of [0, 0.36, 0.8, 1.2]) {
    const reach = (['forearm-right', 'forearm-left'] as const).map((move) => {
      frame(1, { move, age });
      const hips = at('Hips');
      return ['Hand', 'ForeArm', 'Arm'].flatMap((joint) =>
        (move === 'forearm-right' ? ['Right', 'Left'] : ['Left', 'Right']).map((side) =>
          at(side + joint).sub(hips),
        ),
      );
    });
    reach[0].forEach((right, i) => {
      const left = reach[1][i];
      const gap = right.distanceTo(new Vector3(-left.x, left.y, left.z));
      assert.ok(gap < 0.03, `joint ${i} at ${age} s is ${gap} m from its mirror image`);
    });
  }
});

test('the aim bends the filmed arm to a lower or higher chest and stops at the limits of the body', () => {
  const reach = {
    spine: { y: 0.1, z: 0 },
    shoulder: { y: 0.45, z: 0.05 },
    contact: { y: 0.5, z: 0.55 },
  };
  /** Side view of the arm after the trunk leans and the shoulder drops the arm. */
  const contactOf = ({ lean, drop, shift }: ReturnType<typeof aimPush>) => {
    const turn = (y: number, z: number, angle: number) => [
      y * Math.cos(angle) - z * Math.sin(angle),
      y * Math.sin(angle) + z * Math.cos(angle),
    ];
    const trunk = turn(reach.shoulder.y - reach.spine.y, reach.shoulder.z - reach.spine.z, lean);
    const arm = turn(
      reach.contact.y - reach.shoulder.y,
      reach.contact.z - reach.shoulder.z,
      lean + drop,
    );
    return { y: reach.spine.y + trunk[0] + arm[0], z: reach.spine.z + trunk[1] + arm[1] + shift };
  };
  for (const height of [0.5, 0.35, 0.2]) {
    const relaxed = contactOf(aimPush(reach, { height, distance: 0.6 }));
    assert.ok(Math.abs(relaxed.y - height) < 1e-6, `arm meets ${height}: ${relaxed.y}`);
    assert.ok(Math.abs(relaxed.z - 0.6) < 1e-6, `hips close the gap: ${relaxed.z}`);
  }
  const low = aimPush(reach, { height: -1, distance: 5 });
  assert.equal(low.lean, tuning.maxLean);
  assert.equal(low.drop, tuning.maxLower);
  assert.equal(low.shift, tuning.maxShiftForward);
  const high = aimPush(reach, { height: 2, distance: 0 });
  assert.equal(high.lean, tuning.lean);
  assert.equal(high.drop, -tuning.maxRaise);
  assert.equal(high.shift, -tuning.maxShiftBack);
});

test('either push meets the chest it is aimed at while both shoes and all bone lengths stay put', async (t) => {
  const { bones, layer, legs, at, frame } = await shaq(t);
  frame(1, null, null, true);
  const shoes = legs.legs.map(({ foot }) => ({
    at: foot.getWorldPosition(new Vector3()),
    turn: foot.getWorldQuaternion(new Quaternion()),
  }));
  const lengths = () =>
    Object.entries(bones)
      .filter(([name]) => name !== 'Hips')
      .flatMap(([, bone]) => [...bone.position.toArray(), ...bone.scale.toArray()]);
  const authored = lengths();
  for (const [move, arms, contact] of [
    ['forearm-right', ['Right'], 0.36],
    ['forearm-left', ['Left'], 0.36],
    ['both-90', ['Left', 'Right'], 0.34],
    ['both-45', ['Left', 'Right'], 0.34],
  ] as const)
    // From a hold low under the ball to an upright chest, measured from Shaq's own hips.
    for (const rise of [0.2, 0.4]) {
      const chest = at('Hips').add(new Vector3(0, rise, 0.6));
      const allowed = arms.length > 1 ? 0.08 : 0.045;
      let miss = Infinity;
      for (let age = 0; age < 0.7; age += 1 / 60) {
        frame(1 / 60, { move, age }, chest, age === 0);
        legs.legs.forEach(({ foot }, i) => {
          const drift = foot.getWorldPosition(new Vector3()).distanceTo(shoes[i].at);
          assert.ok(drift < 0.002, `${move}: shoe ${i} slid ${drift} m at ${age} s`);
          assert.ok(foot.getWorldQuaternion(new Quaternion()).angleTo(shoes[i].turn) < 0.01);
        });
        if (Math.abs(age - contact) > 1 / 60) continue;
        const reached = arms.map((side) => {
          const hand = at(`${side}Hand`);
          return arms.length > 1 ? hand : hand.add(at(`${side}ForeArm`)).multiplyScalar(0.5);
        });
        miss = Math.min(
          miss,
          Math.max(...reached.map(({ y, z }) => Math.hypot(y - chest.y, z - chest.z))),
        );
      }
      assert.ok(miss < allowed, `${move} ends ${miss} m from a chest ${rise} m above the hips`);
      assert.ok(layer.debug.weight === 1 && layer.debug.phase === 'push');
      frame(1, null);
    }
  lengths().forEach((value, i) => assert.ok(Math.abs(value - authored[i]) < 1e-9));
});

test('a push starts from the last rendered arms, changes arm without a jump and gives the body back', async (t) => {
  const { layer, at, frame } = await shaq(t);
  const chest = new Vector3(0, 1.3, 0.6);
  frame(1, null, null, true);
  const rest = at('RightHand');
  let previous = { left: at('LeftHand'), right: at('RightHand') },
    fastest = 0;
  const play = (seconds: number, move: PushMove | null) => {
    for (let age = 0; age < seconds; age += 1 / 60) {
      frame(1 / 60, move && { move, age }, chest);
      const now = { left: at('LeftHand'), right: at('RightHand') };
      fastest = Math.max(
        fastest,
        now.left.distanceTo(previous.left),
        now.right.distanceTo(previous.right),
      );
      previous = now;
    }
  };
  play(0.5, 'forearm-right');
  play(0.72, 'both-90');
  play(0.05, null);
  play(0.4, 'forearm-left');
  play(0.6, null);
  // The rig rests in a T-pose here; a cut instead of a blend moves a hand over a metre.
  assert.ok(fastest < 0.35, `a hand moved ${fastest} m in one frame`);
  assert.equal(layer.debug.weight, 0);
  assert.equal(layer.debug.phase, 'inactive');
  assert.ok(at('RightHand').distanceTo(rest) < 1e-6, 'nothing of the push is left behind');
});

test('a second shove starts over, a held push repeats, and a build without the comparison take ignores it', async (t) => {
  const { layer, model, assets, frame } = await shaq(t);
  frame(1, { move: 'both-90', age: 0.5 });
  assert.equal(layer.debug.weight, 1);
  frame(1 / 60, { move: 'both-90', age: 0.02 });
  assert.ok(layer.debug.weight < 0.2, 'a new shove blends in from the old one');
  assert.equal(layer.debug.time, 0.02);
  frame(1, { move: 'forearm-right', age: 1.45 });
  frame(1 / 60, { move: 'forearm-right', age: 1.6 });
  assert.equal(layer.debug.weight, 1, 'the loop has no blend of its own');
  assert.ok(Math.abs(layer.debug.time - 0.1) < 1e-6);
  frame(1 / 60, null, null, true);
  assert.equal(layer.debug.weight, 0, 'a reset ends it at once');

  const shipped = createImportedPush(model, assets.slice(0, 2));
  assert.equal(shipped.has('both-45'), false);
  shipped.step(1, { move: 'both-45', age: 0 }, false);
  assert.equal(shipped.debug.phase, 'inactive');
  const partial = createImportedPush(model, assets.slice(0, 1));
  assert.equal(partial.has('forearm-right'), true);
  assert.equal(partial.has('both-90'), false);
  assert.throws(() => createImportedPush(model, []), /Missing verified push clips/);
});
