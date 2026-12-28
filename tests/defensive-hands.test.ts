import assert from 'node:assert/strict';
import test from 'node:test';
import {
  readDefensiveHands,
  hasRaisedDefensiveHands,
  createDefensiveHandInput,
  shownDefensiveHands,
} from '../src/game/input/defensiveHands';
import { defensivePushImpulse } from '../src/game/simulation/defensivePush';
import { createDefensiveArmContact } from '../src/game/entities/defensiveArmContact';
import { createHandContactPose } from '../src/game/entities/handContactPose';
import { config } from '../src/game/data/gameConfig';
import { loadCharacter } from './helpers/loadCharacter';
import { PerspectiveCamera, Vector3 } from 'three';
import {
  applyDefensiveArmPose,
  type DefensiveArmPose,
} from '../src/game/entities/defensiveArmPose';

test('defensive actions use equal visible sectors and preserve accepted anatomical sides through turns', () => {
  for (const yaw of [0, 0.6, Math.PI / 2, Math.PI, -1.2])
    for (const pitch of [0.15, 0.4, 0.999999])
      for (let i = 0; i < 8; i++) {
        const facing = (i * Math.PI) / 4,
          camera = new PerspectiveCamera(),
          flat = Math.sqrt(1 - pitch * pitch);
        camera.position.set(Math.sin(yaw) * flat, pitch, Math.cos(yaw) * flat);
        camera.lookAt(0, 0, 0);
        camera.updateMatrixWorld(true);
        const forward = new Vector3(Math.sin(facing), 0, Math.cos(facing)).transformDirection(
          camera.matrixWorldInverse,
        );
        const angle = Math.atan2(forward.y, forward.x);
        for (const [offset, expected] of [
          [0, 'up'],
          // Away from the man both hands go up, as at the end of the filmed stance.
          [Math.PI, 'up'],
          [Math.PI / 2, 'left'],
          [-Math.PI / 2, 'right'],
        ] as const) {
          const vector = { x: Math.cos(angle + offset), z: Math.sin(angle + offset) };
          assert.equal(readDefensiveHands(vector, facing, yaw, pitch), expected);
          assert.equal(
            readDefensiveHands(vector, facing + Math.PI, yaw, pitch, expected),
            expected,
          );
        }
      }
});

test('accepted defense locks direction, side and facing until neutral and rejects held input after lifecycle changes', () => {
  const input = createDefensiveHandInput();
  const base = {
    device: 'pad',
    version: 0,
    enabled: true,
    time: 1,
    vector: { x: 0, z: 0 },
    facing: 0,
    cameraAngle: 0,
    verticalScale: 1,
  };
  assert.equal(
    input.sample({ ...base, vector: { x: 1, z: 0 } }),
    'none',
    'startup requires neutral',
  );
  input.sample(base);
  assert.equal(input.sample({ ...base, time: 1.1, vector: { x: 1, z: 0 } }), 'left');
  for (const facing of [Math.PI / 4, Math.PI / 2, Math.PI, Math.PI * 2])
    assert.equal(
      input.sample({ ...base, time: 1.2, facing, cameraAngle: 1.2, vector: { x: -0.4, z: 0 } }),
      'left',
    );
  assert.equal(input.debug.facing, 0);
  input.sample({ ...base, time: 1.3, facing: Math.PI });
  assert.equal(
    input.sample({ ...base, time: 1.4, facing: Math.PI, vector: { x: 1, z: 0 } }),
    'right',
  );
  for (const lifecycle of [{ enabled: false }, { version: 1 }, { device: 'another-pad' }]) {
    input.sample({ ...base, time: 2, vector: { x: 1, z: 0 }, ...lifecycle });
    assert.equal(
      input.sample({ ...base, time: 2.1, vector: { x: 1, z: 0 }, ...lifecycle, enabled: true }),
      'none',
    );
    input.sample({ ...base, time: 2.2, ...lifecycle, enabled: true });
    assert.equal(
      input.sample({ ...base, time: 2.3, vector: { x: 1, z: 0 }, ...lifecycle, enabled: true }),
      'left',
    );
  }
});

test('RS never shoves: two quick flicks either way are two plain hand commands', () => {
  const events: string[] = [];
  const input = createDefensiveHandInput(({ stage, action }) => {
    if (stage === 'accepted') events.push(action ?? '');
  });
  const sample = (z: number, time: number) =>
    input.sample({
      device: 'pad',
      version: 0,
      enabled: true,
      time,
      vector: { x: 0, z },
      facing: 0,
      cameraAngle: 0,
      verticalScale: 1,
    });
  sample(0, 0);
  assert.equal(sample(-1, 0.1), 'up');
  sample(0, 0.15);
  assert.equal(sample(-1, 0.22), 'up');
  sample(0, 0.3);
  assert.equal(sample(1, 0.4), 'up', 'away from the man: both hands up');
  sample(0, 0.45);
  assert.equal(sample(1, 0.5), 'up');
  assert.deepEqual(events, ['defense_up', 'defense_up', 'defense_up', 'defense_up']);
  assert.equal('takePush' in input, false, 'the two-hand shove is L1 held with R1 twice');
});

test('a held forward stick pushes an opponent within reach, raises both hands otherwise and stays one command', () => {
  const events: string[] = [];
  const input = createDefensiveHandInput(({ stage, action, held }) => {
    if (stage === 'accepted') events.push(`${action}${held ? ' held' : ''}`);
  });
  const sample = (x: number, z: number, time: number, opponentNear: boolean) =>
    input.sample({
      device: 'pad',
      version: 0,
      enabled: true,
      time,
      vector: { x, z },
      facing: Math.PI,
      cameraAngle: 0,
      verticalScale: 1,
      opponentNear,
    });
  sample(0, 0, 0, true);
  assert.equal(sample(0, 1, 0.1, true), 'forearm');
  assert.equal(sample(0, 1, 0.9, false), 'forearm', 'a push that makes room goes on');
  assert.equal(sample(0, 0, 1, true), 'none');
  assert.equal(sample(0, 1, 2, false), 'up');
  assert.equal(sample(0, 1, 2.1, true), 'forearm', 'hands come down into the push on arrival');
  assert.equal(sample(0, 1, 2.2, false), 'forearm');
  sample(0, 0, 2.3, true);
  // Only a forward stick depends on the distance; away from him both hands go up.
  assert.equal(sample(0, -1, 3, true), 'up');
  sample(0, 0, 3.1, true);
  assert.notEqual(sample(1, 0, 4, true), 'forearm');
  sample(0, 0, 4.1, true);
  assert.deepEqual(events.splice(0), [
    'defense_forearm',
    'defense_up',
    'defense_forearm held',
    'defense_up',
    'defense_right',
  ]);

  // Hands raised away from him stay up when he walks into the man: only a stick held toward
  // him turns into the forearm.
  sample(0, -1, 5, false);
  assert.equal(sample(0, -1, 5.1, true), 'up');
  sample(0, 0, 5.2, true);
  // Two quick flicks toward him are the forearm twice, never a shove.
  assert.equal(sample(0, 1, 6, true), 'forearm');
  sample(0, 0, 6.05, true);
  assert.equal(sample(0, 1, 6.15, true), 'forearm');
  assert.deepEqual(events, ['defense_up', 'defense_forearm', 'defense_forearm']);
});

test('forearm shove reaches only a nearby opponent ahead and respects relative mass', () => {
  const from = { x: 0, z: 0, angle: 0, mass: 150 };
  const impulse = defensivePushImpulse(from, { x: 0, z: 1, mass: 138 })!;
  assert.equal(impulse.x, 0);
  assert.equal(impulse.z, (config.defense.hands.pushSpeed * 150) / 138);
  assert.equal(defensivePushImpulse(from, { x: 0, z: -1, mass: 138 }), null);
  assert.equal(defensivePushImpulse(from, { x: 1, z: 0, mass: 138 }), null);
  assert.equal(defensivePushImpulse(from, { x: 0, z: 3, mass: 138 }), null);
  const single = defensivePushImpulse(
    from,
    { x: 0, z: 1, mass: 138 },
    config.defense.hands.forearmSpeed,
  )!;
  assert.ok(single.z > 0 && single.z < impulse.z * 0.7, 'one forearm is weaker than two');
  const rotated = defensivePushImpulse({ ...from, angle: Math.PI / 2 }, { x: 1, z: 0, mass: 150 })!;
  assert.ok(
    Math.abs(rotated.x - config.defense.hands.pushSpeed) < 1e-8 && Math.abs(rotated.z) < 1e-8,
    'the shove follows the body forward direction at impact',
  );
});

for (const legend of ['shaq', 'chuck'] as const) {
  test(`${legend}: lateral palms face forward and brace keeps one horizontal contact forearm with an opposite balance arm`, async (context) => {
    const asset = await loadCharacter(legend);
    context.after(asset.dispose);
    const hands = createHandContactPose(asset.model, legend);
    const defense = createDefensiveArmContact(hands.arms, legend, [
      asset.bones.LeftUpLeg,
      asset.bones.RightUpLeg,
    ]);
    const floor = new Vector3();
    for (const mode of ['left', 'right', 'brace'] as const) {
      for (let n = 0; n < 60; n++) {
        asset.reset();
        defense.update(mode, floor, 0, { x: 0, z: 1, legend }, 1 / 60, true);
      }
      const selected = [hands.arms[mode === 'right' ? 1 : 0]];
      for (const arm of selected) {
        assert.ok(
          mode === 'brace' || arm.debug.normal.z > 0.85,
          `${mode} palm faces forward: ${arm.debug.normal.z}`,
        );
        assert.ok(arm.debug.wristBend <= 65.1);
        assert.ok(arm.debug.error < 0.04, `${mode} target reachable: ${arm.debug.error}`);
        if (mode === 'brace') {
          const elbow = arm.fore.getWorldPosition(new Vector3());
          const wrist = arm.hand.getWorldPosition(new Vector3());
          assert.ok(
            wrist.z > elbow.z && Math.abs(wrist.y - elbow.y) < defense.solvers[0].foreLength * 0.3,
            `contact forearm is horizontal and forward: elbow ${elbow.z}, wrist ${wrist.z}`,
          );
          assert.ok(Math.abs(hands.arms[1].debug.palm.x) > 0.6, 'opposite arm covers the side');
        }
      }
    }
  });
}

test('defensive hands release on neutral, reject invalid input, and distinguish a held pose from a new deflection', () => {
  assert.equal(readDefensiveHands({ x: 0, z: 0 }, 0, 0, 1, 'wave'), 'none');
  assert.equal(readDefensiveHands({ x: 0.4, z: 0 }, 0, 0, 1), 'none');
  assert.equal(readDefensiveHands({ x: 0.4, z: 0 }, 0, 0, 1, 'left'), 'left');
  assert.equal(readDefensiveHands({ x: NaN, z: 1 }, 0, 0, 1, 'up'), 'none');
  assert.equal(readDefensiveHands({ x: 1, z: 0 }, 0, 0, 0, 'right'), 'none');
  assert.equal(hasRaisedDefensiveHands('left'), false);
  assert.equal(hasRaisedDefensiveHands('right'), false);
  assert.equal(hasRaisedDefensiveHands('none'), false);
  assert.equal(hasRaisedDefensiveHands('up'), true);
  assert.equal(hasRaisedDefensiveHands('wave'), true);
});

test('the hands the model shows are the hands the game counts: only both up over the head are raised', () => {
  const man = (over: Partial<Parameters<typeof shownDefensiveHands>[0]> = {}) => ({
    chargeStance: false,
    stanceContest: false,
    mode: 'idle',
    defenseHands: 'none' as const,
    ...over,
  });
  const raised = (...args: Parameters<typeof shownDefensiveHands>) =>
    hasRaisedDefensiveHands(shownDefensiveHands(...args));
  // The shot button held low in his stance: both hands up. Upright it raises nothing.
  assert.equal(shownDefensiveHands(man({ stanceContest: true, mode: 'post' }), false), 'up');
  assert.equal(raised(man({ stanceContest: true, mode: 'post' }), false), true);
  assert.equal(raised(man({ stanceContest: true }), false), false);
  // The right stick: away from the man both up; a forearm or one arm out wide are not.
  assert.equal(raised(man({ defenseHands: 'up' }), false), true);
  for (const hands of ['forearm', 'brace', 'left', 'right', 'wide'] as const)
    assert.equal(raised(man({ defenseHands: hands, mode: 'post' }), false), false, hands);
  // A two-hand push or taking a charge show their own arms, whatever else is held.
  assert.equal(shownDefensiveHands(man({ defenseHands: 'up' }), true), 'push');
  assert.equal(raised(man({ defenseHands: 'up', chargeStance: true }), false), false);
  // A receiver's call shows only with the stick at rest.
  assert.equal(shownDefensiveHands(man(), false, 'left'), 'left');
  assert.equal(shownDefensiveHands(man({ defenseHands: 'up' }), false, 'left'), 'up');
});

test('lateral FK entry keeps the opposite arm guarding and waving moves both raised arms', () => {
  const pose: DefensiveArmPose = {
    lDown: 1.3,
    rDown: 1.3,
    lPitch: 0,
    rPitch: 0,
    lElbow: 0.15,
    rElbow: 0.15,
    lIn: 0,
    rIn: 0,
  };
  applyDefensiveArmPose(pose, 'left', 0);
  assert.equal(pose.lDown, 0);
  assert.ok(pose.rDown > 1.25 && pose.rElbow < 0.35, 'opposite arm hangs in the ready guard');
  applyDefensiveArmPose(pose, 'right', 0);
  assert.equal(pose.rDown, 0);
  assert.ok(pose.lDown > 1.25 && pose.lElbow < 0.35, 'opposite arm hangs in the ready guard');
  applyDefensiveArmPose(pose, 'up', 0);
  assert.ok(pose.lPitch < -2.8 && pose.rPitch < -2.8);
  applyDefensiveArmPose(pose, 'wave', 0.1);
  const left = pose.lDown,
    right = pose.rDown;
  applyDefensiveArmPose(pose, 'wave', 0.3);
  assert.ok(Math.abs(left - pose.lDown) > 0.2);
  assert.ok(Math.abs(right - pose.rDown) > 0.2);
  assert.ok(pose.lPitch < -2.8 && pose.rPitch < -2.8);
});
