import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3 } from 'three';
import { config } from '../src/game/data/gameConfig';
import {
  classifyLocomotion,
  createGaitState,
  stepGait,
  takeOverFeet,
  type GaitState,
  type GaitTuning,
} from '../src/game/entities/gait';

const tuning: GaitTuning = {
  startSpeed: 0.18,
  stopSpeed: 0.08,
  sector: (50 * Math.PI) / 180,
  sectorMargin: (10 * Math.PI) / 180,
  settleDistance: 0.07,
  settleYaw: 0.6,
  settleDuration: 0.22,
  settleLift: 0.04,
  maxStanceOffset: 0.42,
  minFootGap: 0.16,
  startDistance: 0.12,
};
const ANKLE = 0.09,
  HALF_HIP = 0.12;

test('planted feet follow capsule settling vertically without horizontal sliding or replanting', () => {
  const gait = createGaitState();
  const neutral: [Vector3, Vector3] = [
    new Vector3(0.12, ANKLE + 0.03, 0),
    new Vector3(-0.12, ANKLE + 0.03, 0),
  ];
  const input = {
    dt: 1 / 60,
    travelX: 0,
    travelZ: 0,
    velocityX: 0,
    velocityZ: 0,
    angle: 0,
    neutral,
    step: { stride: 0.4, lift: 0.1 },
    reset: true,
    bodyX: 0,
    bodyZ: 0,
  };
  stepGait(gait, input, tuning);
  neutral.forEach((v) => {
    v.y = ANKLE - 0.001;
  });
  stepGait(gait, { ...input, reset: false }, tuning);
  gait.feet.forEach((foot, i) => {
    assert.equal(foot.target.y, ANKLE - 0.001);
    assert.equal(foot.target.x, neutral[i].x);
    assert.equal(foot.target.z, 0);
    assert.equal(foot.swinging, false);
  });
  assert.equal(gait.steps, 0);
});

test('a stance clip hands the feet over where the shoes stand and the near foot leads sideways', () => {
  const neutral: [Vector3, Vector3] = [
    new Vector3(HALF_HIP, ANKLE, 0),
    new Vector3(-HALF_HIP, ANKLE, 0),
  ];
  // the authored stance stands wider and staggered compared with the gait's own anchors
  const shoes = [new Vector3(0.21, ANKLE, 0.03), new Vector3(-0.19, ANKLE, -0.02)];
  const rest = { travelX: 0, travelZ: 0, velocityX: 0, velocityZ: 0, bodyX: 0, bodyZ: 0 };
  for (const [direction, lead] of [
    [1, 0],
    [-1, 1],
  ] as const) {
    const gait = createGaitState();
    const step = { stride: 0.4, lift: 0.1 };
    stepGait(gait, { dt: 1 / 60, ...rest, angle: 0, neutral, step, reset: true }, tuning);
    takeOverFeet(gait, shoes, lead, tuning);
    assert.deepEqual(
      gait.feet.map((f) => f.swinging),
      [lead === 0, lead === 1],
    );
    let bodyX = 0;
    let previous = gait.feet.map((f) => f.target.clone());
    previous.forEach((point, i) => assert.ok(point.distanceTo(shoes[i]) < 1e-9));
    for (let frame = 1; frame <= 30; frame++) {
      const speed = Math.min(0.9, frame * 0.1);
      const travelX = (direction * speed) / 60;
      bodyX += travelX;
      const wasPlanted = gait.feet.map((f) => !f.swinging);
      stepGait(
        gait,
        {
          dt: 1 / 60,
          travelX,
          travelZ: 0,
          velocityX: direction * speed,
          velocityZ: 0,
          angle: 0,
          neutral: [
            new Vector3(bodyX + HALF_HIP, ANKLE, 0),
            new Vector3(bodyX - HALF_HIP, ANKLE, 0),
          ],
          step,
          reset: false,
          bodyX,
          bodyZ: 0,
        },
        tuning,
      );
      gait.feet.forEach((f, i) => {
        if (wasPlanted[i] && !f.swinging)
          assert.ok(f.target.distanceTo(previous[i]) < 1e-9, `foot ${i} slid at frame ${frame}`);
      });
      assert.ok(
        gait.feet.some((f) => !f.swinging),
        'one foot always carries the body',
      );
      previous = gait.feet.map((f) => f.target.clone());
    }
    assert.ok(gait.steps >= 2, 'the trailing foot follows');
  }

  // Without a sideways command nothing is lifted: the shoes simply stay where they are.
  const still = createGaitState();
  const step = { stride: 0.4, lift: 0.1 };
  stepGait(still, { dt: 1 / 60, ...rest, angle: 0, neutral, step, reset: true }, tuning);
  takeOverFeet(still, shoes, null, tuning);
  still.feet.forEach((f, i) => {
    assert.equal(f.swinging, false);
    assert.ok(f.target.distanceTo(shoes[i]) < 1e-9);
  });
});

interface Run {
  speed: number;
  /** travel direction relative to facing (rad): 0 forward, π backward, π/2 strafe left */
  heading: number;
  stride: number;
  lift?: number;
  sprint?: boolean;
  seconds: number;
  rate: number;
  turnRate?: number;
  origin?: Vector3;
}

/** Drive the gait with a synthetic body and record per-frame foot data. */
function run(
  { speed, heading, stride, lift = 0.1, sprint, seconds, rate, turnRate = 0, origin }: Run,
  state?: GaitState,
) {
  const gait = state ?? createGaitState();
  const body = origin?.clone() ?? new Vector3();
  let angle = 0;
  const neutral: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  const frames: {
    planted: boolean[];
    targets: Vector3[];
    lifts: number[];
    angle: number;
    body: Vector3;
    vx: number;
    vz: number;
  }[] = [];
  const dt = 1 / rate;
  for (let i = 0; i < seconds * rate; i++) {
    angle += turnRate * dt;
    const dir = angle + heading;
    const vx = Math.sin(dir) * speed,
      vz = Math.cos(dir) * speed;
    body.x += vx * dt;
    body.z += vz * dt;
    const lx = Math.cos(angle),
      lz = -Math.sin(angle);
    neutral[0].set(body.x + lx * HALF_HIP, ANKLE, body.z + lz * HALF_HIP);
    neutral[1].set(body.x - lx * HALF_HIP, ANKLE, body.z - lz * HALF_HIP);
    stepGait(
      gait,
      {
        dt,
        travelX: vx * dt,
        travelZ: vz * dt,
        velocityX: vx,
        velocityZ: vz,
        angle,
        neutral,
        step: { stride, lift, sprint },
        reset: i === 0 && !state,
        bodyX: body.x,
        bodyZ: body.z,
      },
      tuning,
    );
    frames.push({
      planted: gait.feet.map((f) => !f.swinging),
      targets: gait.feet.map((f) => f.target.clone()),
      lifts: gait.feet.map((f) => f.lift),
      angle,
      body: body.clone(),
      vx,
      vz,
    });
  }
  return { gait, frames };
}

for (const rate of [15, 20, 30, 60]) {
  test(`@${rate}Hz sprint: both ankles swing and land in short steps with a fixed support foot`, () => {
    const gaitConfig = config.animation.gait;
    const lift = gaitConfig.lift.forward * gaitConfig.sprint.liftScale;
    for (const [legend, speed, stride] of [
      ['shaq', 6.55, 0.682],
      ['chuck', 7.68, 0.644],
    ] as const) {
      // Chuck exceeds Character's per-frame reset distance at full speed at 15 Hz.
      if (speed / rate > gaitConfig.snapDistance) continue;
      const params = { speed, heading: 0, stride, lift, sprint: true, seconds: 1, rate };
      const warmup = run(params);
      const start = warmup.frames.at(-1)!;
      const startSteps = warmup.gait.steps;
      const { gait, frames } = run({ ...params, origin: start.body }, warmup.gait);
      const lifted = [0, 0];
      const landed = [0, 0];
      const peak = [0, 0];
      let previous = start;
      for (const frame of frames) {
        assert.ok(frame.planted.some(Boolean), `${legend}: both feet are airborne`);
        for (let i = 0; i < 2; i++) {
          const target = frame.targets[i];
          assert.ok(Math.abs(target.y - ANKLE - frame.lifts[i]) < 1e-9);
          assert.ok(frame.lifts[i] >= 0 && frame.lifts[i] <= lift, `${legend}: lift out of bounds`);
          if (frame.planted[i]) {
            assert.equal(target.y, ANKLE);
            assert.ok(Math.abs(target.z - frame.body.z) <= tuning.maxStanceOffset + 1e-9);
            if (previous.planted[i]) assert.ok(target.equals(previous.targets[i]), 'support slid');
            else {
              landed[i]++;
              assert.ok(Math.abs(target.z - frame.body.z - stride / 2) < 1e-9);
            }
          } else if (frame.lifts[i] > 0) {
            lifted[i]++;
            peak[i] = Math.max(peak[i], frame.lifts[i]);
            if (previous.planted[i])
              assert.ok(target.z > previous.targets[i].z, 'no forward swing');
          }
        }
        previous = frame;
      }
      assert.ok(
        landed.every((count) => count >= 3),
        `${legend}: landings ${landed}`,
      );
      assert.ok(
        lifted.every((count) => count >= 3),
        `${legend}: lifted frames ${lifted}`,
      );
      assert.ok(
        peak.every((height) => height >= 0.02),
        `${legend}: lift peaks ${peak}`,
      );

      const walkStride = stride / gaitConfig.sprint.strideScale;
      const walk = run({
        ...params,
        speed: config.player[legend].speed,
        stride: walkStride,
        sprint: false,
      });
      const steps = gait.steps - startSteps;
      assert.ok(steps > walk.gait.steps, `${legend}: ${steps} sprint steps vs ${walk.gait.steps}`);
      assert.ok(speed / steps < walkStride, `${legend}: sprint step distance ${speed / steps}`);
    }
  });
}

test('releasing sprint returns to walking swings', () => {
  const params = { heading: 0, seconds: 1, rate: 20 };
  const sprint = run({ ...params, speed: 7.68, stride: 0.644, lift: 0.0715, sprint: true });
  const walk = run(
    { ...params, speed: 3.1, stride: 0.715, origin: sprint.frames.at(-1)!.body },
    sprint.gait,
  );
  const walking = walk.frames.slice(params.rate / 2);
  for (const i of [0, 1]) {
    assert.ok(
      walking.some((f) => f.lifts[i] > 0.04),
      `foot ${i} did not return to a walk swing`,
    );
  }
});

test('stopping during a sprint swing settles both feet', () => {
  const params = { heading: 0, seconds: 1, rate: 20 };
  const sprint = run({ ...params, speed: 7.68, stride: 0.644, lift: 0.0715, sprint: true });
  const last = sprint.frames.at(-1)!;
  assert.ok(last.lifts.some((height) => height > 0));
  const stopped = run({ ...params, speed: 0, stride: 0.715, origin: last.body }, sprint.gait);
  assert.equal(stopped.gait.moving, false);
  const settled = stopped.frames.slice(params.rate / 2);
  for (const frame of settled) {
    assert.ok(frame.planted.every(Boolean));
    assert.ok(frame.lifts.every((height) => height === 0));
    assert.ok(frame.targets.every((target) => Math.abs(target.z - last.body.z) < 0.07));
    assert.ok(frame.targets.every((target, i) => target.equals(settled[0].targets[i])));
  }
});

for (const rate of [20, 60, 120]) {
  test(`@${rate}Hz forward/backward/strafe: stance feet are world-fixed, feet alternate, never cross, swing goes the travel way`, () => {
    // per-direction strides as calibrated in game-config (× ~1 m leg length)
    for (const [heading, label, stride] of [
      [0, 'forward', 0.6],
      [Math.PI, 'backward', 0.42],
      [Math.PI / 2, 'strafe', 0.36],
      [-Math.PI / 2, 'strafe', 0.36],
    ] as const) {
      const { gait, frames } = run({ speed: 2, heading, stride, seconds: 3, rate });
      assert.equal(gait.locomotion, label, `${label} classification`);
      // ~ one step per stride of travel; a lateral shuffle may add closing steps
      const expected = 6 / stride;
      assert.ok(
        gait.steps >= expected - 2 && gait.steps <= expected * (label === 'strafe' ? 1.4 : 1) + 2,
        `${label}: ${gait.steps} steps for 6 m (stride ${stride})`,
      );
      let swingForwardWhileBackward = 0;
      for (let k = 1; k < frames.length; k++) {
        const a = frames[k - 1],
          b = frames[k];
        assert.ok(!(!b.planted[0] && !b.planted[1]), `${label}: both feet in the air`);
        for (let i = 0; i < 2; i++) {
          if (a.planted[i] && b.planted[i])
            assert.ok(
              a.targets[i].distanceTo(b.targets[i]) < 1e-9,
              `${label}: planted foot ${i} slid`,
            );
          const fx = Math.sin(b.angle),
            fz = Math.cos(b.angle);
          const along =
            (b.targets[i].x - a.targets[i].x) * fx + (b.targets[i].z - a.targets[i].z) * fz;
          if (label === 'backward' && !b.planted[i] && along > 1e-6) swingForwardWhileBackward++;
        }
        // left foot stays on the left of the right foot (facing frame), with spacing
        const lx = Math.cos(b.angle),
          lz = -Math.sin(b.angle);
        const across =
          (b.targets[0].x - b.targets[1].x) * lx + (b.targets[0].z - b.targets[1].z) * lz;
        assert.ok(across > tuning.minFootGap - 1e-6, `${label}: feet crossed (${across})`);
      }
      assert.equal(swingForwardWhileBackward, 0, 'a swing foot moved forward while backpedalling');
      assert.ok(
        frames.some((f) => f.lifts.some((l) => l > 0.09)),
        `${label}: swing foot never lifted`,
      );
    }
  });

  test(`@${rate}Hz stop: feet settle under the body, then no stepping in place; turning in place replants`, () => {
    const moving = run({ speed: 2.2, heading: 0, stride: 0.6, seconds: 1.3, rate });
    const stopped = run({ speed: 0, heading: 0, stride: 0.6, seconds: 1.5, rate }, moving.gait);
    const settledAt = stopped.frames.findIndex(
      (_f, k) => k > 0 && stopped.frames.slice(k).every((g) => g.planted[0] && g.planted[1]),
    );
    assert.ok(settledAt >= 0 && settledAt / rate < 0.8, `settled after ${settledAt / rate}s`);
    const steps = stopped.gait.steps;
    const still = run({ speed: 0, heading: 0, stride: 0.6, seconds: 1, rate }, stopped.gait);
    assert.equal(still.gait.steps, steps, 'stepped in place while idle');
    for (const f of still.frames) assert.ok(f.lifts.every((l) => l === 0));
    // turn 120° in place over 0.8 s: feet must replant toward the new facing
    const turned = run(
      { speed: 0, heading: 0, stride: 0.6, seconds: 1.6, rate, turnRate: (2.1 / 0.8) * 0.5 },
      still.gait,
    );
    assert.ok(turned.gait.steps > steps, 'no replant while turning in place');
  });
}

test('locomotion classification has sector hysteresis', () => {
  const near = (deg: number) => [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
  const [f, s] = near(55); // just past the 50° forward sector
  assert.equal(classifyLocomotion(f, s, 'forward', tuning), 'forward');
  assert.equal(classifyLocomotion(f, s, 'idle', tuning), 'strafe');
  const [b1, b2] = near(128);
  assert.equal(classifyLocomotion(b1, b2, 'backward', tuning), 'backward');
  assert.equal(classifyLocomotion(b1, b2, 'strafe', tuning), 'strafe');
});

test('speed hysteresis: hovering between the stop and start speeds does not toggle stepping', () => {
  let state = run({ speed: 0, heading: 0, stride: 0.6, seconds: 0.2, rate: 60 }).gait;
  for (let k = 0; k < 20; k++) {
    state = run(
      { speed: k % 2 ? 0.12 : 0.15, heading: 0, stride: 0.6, seconds: 0.1, rate: 60 },
      state,
    ).gait;
    assert.equal(state.moving, false);
  }
});

test('step counts and settled positions agree across 20/60/120 Hz', () => {
  const results = [20, 60, 120].map((rate) => {
    const a = run({ speed: 1.8, heading: 0.4, stride: 0.55, seconds: 2, rate });
    const b = run({ speed: 0, heading: 0, stride: 0.55, seconds: 1, rate }, a.gait);
    return { steps: a.gait.steps, feet: b.gait.feet.map((f) => f.planted.clone()) };
  });
  for (const r of results) {
    assert.ok(Math.abs(r.steps - results[1].steps) <= 2, `steps ${r.steps} vs ${results[1].steps}`);
    for (let i = 0; i < 2; i++)
      assert.ok(r.feet[i].distanceTo(results[1].feet[i]) < 0.09, 'settled feet diverge by rate');
  }
});

test('low frame rates with fast, short steps (post shuffle at 8–12 Hz, turning) never starve a leg', () => {
  for (const rate of [8, 10, 12]) {
    for (const heading of [Math.PI, Math.PI / 2, 0.7]) {
      const { gait, frames } = run({
        speed: 2.4,
        heading,
        stride: 0.35,
        seconds: 4,
        rate,
        turnRate: 0.9,
      });
      const airborne = [0, 0];
      let worst = 0,
        longestAir = 0;
      for (const f of frames) {
        for (let i = 0; i < 2; i++) {
          const lx = Math.cos(f.angle),
            lz = -Math.sin(f.angle);
          const side = i === 0 ? 1 : -1;
          const nx = f.body.x + lx * HALF_HIP * side,
            nz = f.body.z + lz * HALF_HIP * side;
          if (f.planted[i])
            worst = Math.max(worst, Math.hypot(f.targets[i].x - nx, f.targets[i].z - nz));
          airborne[i] = f.planted[i] ? 0 : airborne[i] + 1;
          longestAir = Math.max(longestAir, airborne[i]);
        }
      }
      const reach = tuning.maxStanceOffset + 2.4 / rate;
      assert.ok(worst <= reach + 1e-6, `@${rate}Hz heading ${heading}: stance offset ${worst}`);
      assert.ok(longestAir <= 3, `@${rate}Hz: a foot stayed airborne ${longestAir} frames`);
      assert.ok(gait.steps > (2.4 * 4 * 0.8) / 0.35, `@${rate}Hz: only ${gait.steps} steps`);
    }
  }
});

test('contact jitter (shoved back and forth ±4 cm while blocked) never starts a walk', () => {
  for (const rate of [20, 60]) {
    const gait = createGaitState();
    const neutral: [Vector3, Vector3] = [new Vector3(), new Vector3()];
    let previous = 0;
    for (let i = 0; i < rate * 3; i++) {
      const t = i / rate;
      const x = 0.04 * Math.sin(t * Math.PI * 2 * 3);
      const v = (x - previous) * rate;
      neutral[0].set(x + HALF_HIP, ANKLE, 0);
      neutral[1].set(x - HALF_HIP, ANKLE, 0);
      stepGait(
        gait,
        {
          dt: 1 / rate,
          travelX: x - previous,
          travelZ: 0,
          velocityX: v,
          velocityZ: 0,
          netSpeed: Math.abs(v),
          angle: 0,
          neutral,
          step: { stride: 0.5, lift: 0.1 },
          reset: i === 0,
          bodyX: x,
          bodyZ: 0,
        },
        tuning,
      );
      previous = x;
      assert.equal(gait.moving, false, `@${rate}Hz started walking at ${t.toFixed(2)} s`);
    }
  }
});

test('a shot pivot keeps one shoe on its spot, turning on it, while the other steps round', () => {
  const gait = createGaitState();
  const side = 0.15;
  const neutral: [Vector3, Vector3] = [new Vector3(), new Vector3()];
  const stand = (x: number, z: number, angle: number) => {
    const lx = Math.cos(angle),
      lz = -Math.sin(angle);
    neutral[0].set(x + lx * side, ANKLE, z + lz * side);
    neutral[1].set(x - lx * side, ANKLE, z - lz * side);
  };
  let angle = 0,
    x = 0,
    z = 0;
  stand(x, z, angle);
  const base = { dt: 1 / 60, step: { stride: 0.4, lift: 0.1 }, neutral };
  stepGait(
    gait,
    {
      ...base,
      travelX: 0,
      travelZ: 0,
      velocityX: 0,
      velocityZ: 0,
      angle,
      bodyX: x,
      bodyZ: z,
      reset: true,
    },
    tuning,
  );
  // Half a turn to his left in 0.4 s on the left shoe: the body circles it.
  const spot = gait.feet[0].planted.clone();
  const turnFrames = 24;
  for (let frame = 0; frame < turnFrames + 40; frame++) {
    const turning = frame < turnFrames;
    const fromX = x,
      fromZ = z;
    if (turning) angle += Math.PI / turnFrames;
    x = spot.x - side * Math.cos(angle);
    z = spot.z + side * Math.sin(angle);
    stand(x, z, angle);
    stepGait(
      gait,
      {
        ...base,
        travelX: x - fromX,
        travelZ: z - fromZ,
        velocityX: (x - fromX) * 60,
        velocityZ: (z - fromZ) * 60,
        angle,
        bodyX: x,
        bodyZ: z,
        reset: false,
        pivot: turning ? 0 : null,
      },
      tuning,
    );
    if (!turning) continue;
    assert.equal(gait.moving, false, 'a pivot is no walk');
    assert.equal(gait.feet[0].swinging, false);
    assert.equal(gait.feet[0].lift, 0);
    assert.ok(Math.hypot(gait.feet[0].target.x - spot.x, gait.feet[0].target.z - spot.z) < 1e-9);
    assert.equal(gait.feet[0].yaw, angle, 'the pivot shoe turns with him');
  }
  assert.ok(gait.steps >= 1, 'the free foot stepped round');
  gait.feet.forEach((foot, i) =>
    assert.ok(
      Math.hypot(foot.target.x - neutral[i].x, foot.target.z - neutral[i].z) <=
        tuning.settleDistance,
      `foot ${i} stands under him again`,
    ),
  );
});
