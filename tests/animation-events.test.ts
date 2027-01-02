import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import {
  CONTACT_TAKES,
  contactSample,
  crossedEvent,
  stealId,
} from '../src/game/simulation/animationEvents';
import { createDuelState } from '../src/game/simulation/runtime';
import { connectPads, court, dt, input, restY, worldToStick } from './helpers/court';

test('one defensive action selects the post swipe only behind a low ball, with shot priority', () => {
  const p = createDuelState(['shaq', 'chuck']).players[1];
  assert.equal(stealId(p, true, 1), 'stealHigh');
  p.mode = 'post';
  assert.equal(stealId(p, false, 1), 'stealHigh');
  assert.equal(stealId(p, true, 1), 'stealMid');
  assert.equal(stealId(p, true, 2), 'stealHigh');
  p.charge = 0.1;
  assert.equal(stealId(p, true, 1), 'stealHigh');
});

test('each take reaches its authored contact frame once even when a tick skips the marker', () => {
  for (const id of ['stealHigh', 'stealMid', 'pickupLooseBall'] as const) {
    const { from, to, contact, duration, events } = CONTACT_TAKES[id],
      at = events.handBallContact!;
    assert.equal(contactSample(id, 0), from / 60);
    assert.equal(contactSample(id, at), contact / 60);
    assert.equal(contactSample(id, duration), to / 60);
    assert.equal(crossedEvent(id, 'handBallContact', at - 0.05, at + 0.05), true);
    assert.equal(crossedEvent(id, 'handBallContact', at, at + dt), false);
    assert.equal(crossedEvent(id, 'ballRelease', 0, duration), false);
  }
});

for (const legend of ['shaq', 'chuck'] as const) {
  for (const speed of [0, 0.55])
    test(
      legend + ' approaches a loose ball at ' + speed + ' m/s, catches on contact, then rises',
      async (t) => {
        const { ball, setup, step } = await court(t);
        const p = setup(legend, 'live');
        const loose = { x: p.x, y: config.ball.radius, z: p.z + 0.86 };
        duel.owner = -1;
        duel.ballState = 'loose';
        duel.looseTimer = 0;
        Object.assign(duel.ball, loose);
        ball.setTranslation(loose, true);
        ball.setLinvel({ x: 0, y: 0, z: speed }, true);
        ball.setGravityScale(1, true);
        step(5);
        const away = worldToStick(0, -1);
        input().setAxis(away.x, away.z);
        step(2);
        assert.equal(duel.owner, -1);
        assert.equal(p.pickup, null);
        const toward = worldToStick(0, 1);
        input().setAxis(toward.x, toward.z);
        for (let i = 0; i < 60 && !p.pickup; i++) step(1);
        const state = () => p.pickup;
        assert.ok(state(), 'enters the pickup zone');
        const at = CONTACT_TAKES.pickupLooseBall.events.handBallContact!;
        while (state() && state()!.time + dt < at) {
          assert.equal(duel.owner, -1);
          step(1);
        }
        const count = duel.pickups;
        assert.equal(duel.owner, -1);
        step(1);
        assert.equal(duel.owner, 0);
        assert.equal(state()?.caught, true);
        assert.ok(duel.ball.y < 0.18);
        step(13);
        assert.ok(duel.ball.y > 0.3);
        assert.equal(p.handling, 'hold');
        step(45);
        assert.equal(p.pickup, null);
        assert.equal(duel.pickups, count + 1);
        assert.equal(p.handling, 'dribble');
      },
    );
}

test('a crossed pickup marker cannot award a ball that rolled out of reach', async (t) => {
  const { ball, setup, step } = await court(t);
  const p = setup('chuck', 'live');
  duel.owner = -1;
  duel.ballState = 'loose';
  duel.looseTimer = 0;
  const loose = { x: p.x, y: config.ball.radius, z: p.z + 0.8 };
  Object.assign(duel.ball, loose);
  ball.setTranslation(loose, true);
  ball.setLinvel({ x: 0, y: 0, z: 0 }, true);
  const toward = worldToStick(0, 1);
  input().setAxis(toward.x, toward.z);
  step(20);
  assert.ok(p.pickup);
  loose.x += 2;
  ball.setTranslation(loose, true);
  Object.assign(duel.ball, loose);
  step(12);
  assert.equal(p.pickup.caught, false);
  assert.equal(duel.owner, -1);
});

test('the same button starts a low post steal or a high frontal swipe without changing possession', async (t) => {
  connectPads(t);
  const { setup, player, opponent, step } = await court(t, true);
  for (const post of [false, true]) {
    input().flush();
    const defender = setup('shaq', 'live');
    const o = duel.players[1];
    duel.owner = 1;
    defender.angle = Math.PI / 2;
    o.angle = post ? Math.PI / 2 : -Math.PI / 2;
    o.mode = post ? 'post' : 'idle';
    o.handling = 'hold';
    player.setTranslation({ x: 6, y: restY, z: 0 }, true);
    opponent!.setTranslation({ x: 6.75, y: restY, z: 0 }, true);
    step(10);
    input().setAction('actionA', true);
    step(1);
    assert.equal(defender.swipe?.id, post ? 'stealMid' : 'stealHigh');
    assert.equal(defender.swipe?.hit, false);
    assert.equal(duel.owner, 1);
    input().setAction('actionA', false);
    player.setTranslation({ x: 3, y: restY, z: 0 }, true);
    step(Math.ceil(config.defense.swipe.hit / dt) + 1);
    assert.equal(defender.swipe?.hit, true);
    assert.equal(duel.owner, 1);
  }
});

test('a post steal requires reach at the marker, including the shorter reach of Chuck', async (t) => {
  connectPads(t);
  const { setup, player, opponent, step } = await court(t, true);
  for (const legend of ['shaq', 'chuck'] as const) {
    for (const gap of [0.53, 0.62, 0.75]) {
      input().flush();
      const defender = setup(legend, 'live');
      const o = duel.players[1];
      duel.owner = 1;
      defender.angle = o.angle = Math.PI / 2;
      o.mode = 'post';
      o.handling = 'hold';
      player.setTranslation({ x: 6, y: restY, z: 0 }, true);
      opponent!.setTranslation({ x: 6 + gap, y: restY, z: 0 }, true);
      step(10);
      input().setAction('actionA', true);
      step(1);
      input().setAction('actionA', false);
      step(Math.ceil(config.defense.swipe.hit / dt) - 1);
      assert.equal(defender.swipe?.id, 'stealMid');
      assert.equal(defender.swipe.hit, false);
      assert.equal(duel.owner, 1);
      // Hold the probability draws constant (strip, then knock loose) to isolate reach.
      duel.seed = 1976;
      step(1);
      assert.equal(defender.swipe.hit, true);
      const reached = gap === 0.53 || (gap === 0.62 && legend === 'shaq');
      assert.equal(duel.owner, reached ? -1 : 1);
      assert.equal(duel.ballState, reached ? 'loose' : 'held');
    }
  }
});
