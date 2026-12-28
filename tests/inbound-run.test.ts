import assert from 'node:assert/strict';
import test from 'node:test';
import { config } from '../src/game/data/gameConfig';
import { duel } from '../src/game/entities/Duel';
import { court, dt, input, restY, worldToStick } from './helpers/court';

/**
 * The human receiver at an inbound runs himself free with the sprint and calls for the ball
 * with X: the imaginary inbounder throws it to where his hands will be, not where they were.
 */
const runs = [
  { title: 'along the sideline', way: [1, 0], keep: true },
  { title: 'toward the rim', way: [-1, -0.4], keep: true },
  { title: 'up to the ball, to the line', way: [0.3, 1], keep: true },
  { title: 'and stopping as he calls', way: [1, 0], keep: false },
] as const;

for (const { title, way, keep } of runs)
  test(`a receiver sprinting ${title} catches the inbound`, async (t) => {
    const { player, opponent, setup, step } = await court(t, true);
    setup('shaq');
    player.setTranslation({ x: 7, y: restY, z: 4.5 }, true);
    opponent!.setTranslation({ x: 3, y: restY, z: -2 }, true);
    step(Math.ceil(config.inbound.positionTime / dt) + 2);
    assert.equal(duel.inboundStage, 'pass');
    const stick = worldToStick(way[0], way[1]);
    input().setAction('sprint', true);
    input().setAxis(stick.x, stick.z);
    step(30);
    const p = duel.players[0];
    assert.ok(Math.hypot(p.moveVX, p.moveVZ) > 5, 'He is at a run when he calls.');
    if (!keep) {
      input().setAxis(0, 0);
      input().setAction('sprint', false);
    }
    const at = player.translation();
    input().setAction('inbound', true);
    step(1);
    input().setAction('inbound', false);
    const pass = duel.inboundPass!;
    assert.equal(duel.ballState, 'pass');
    if (keep)
      assert.ok(
        Math.hypot(pass.target.x - at.x, pass.target.z - at.z) > 0.8,
        'Thrown ahead of him, where the run takes his hands.',
      );
    for (let tick = 0; tick < 90 && duel.ballState === 'pass'; tick++) step(1);
    assert.equal(pass.outcome, 'caught');
    assert.equal(duel.owner, 0);
  });

test('a receiver standing still still gets the inbound at his hands', async (t) => {
  const { player, opponent, setup, step } = await court(t, true);
  setup('shaq');
  player.setTranslation({ x: 7, y: restY, z: 4.5 }, true);
  opponent!.setTranslation({ x: 3, y: restY, z: -2 }, true);
  step(Math.ceil(config.inbound.positionTime / dt) + 2);
  input().setAction('inbound', true);
  step(1);
  input().setAction('inbound', false);
  const pass = duel.inboundPass!;
  const hands = { x: pass.target.x, z: pass.target.z };
  const body = player.translation();
  assert.ok(Math.hypot(hands.x - body.x, hands.z - body.z) < 0.6, 'No lead for a man standing.');
  for (let tick = 0; tick < 90 && duel.ballState === 'pass'; tick++) step(1);
  assert.equal(pass.outcome, 'caught');
});
