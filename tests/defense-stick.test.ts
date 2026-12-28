import assert from 'node:assert/strict';
import test from 'node:test';
import { duel, opponentOnScreen } from '../src/game/entities/Duel';
import { connectPads, court, input, restY } from './helpers/court';

/**
 * On defense the right stick moves his arms against the man he guards as the screen shows him:
 * toward him raises the hands (or the forearm in reach), away from him raises them too, and a
 * side stretches that arm out, whichever way his body faces as he walks.
 */
test('a defender facing away from the man with the ball reads the right stick toward him on screen', async (t) => {
  connectPads(t); // a second player who does nothing, so the CPU stands
  const harness = await court(t, true);
  const { player, setup, step } = harness;
  const p = setup('shaq', 'live');
  duel.owner = 1;
  // The man is between him and the rim: not guarding him, his body stays as it was turned.
  harness.opponent!.setTranslation({ x: 5.5, y: restY, z: 0.5 }, true);
  player.setTranslation({ x: 8.5, y: restY, z: 0.5 }, true);
  step(2);
  // His body faces up the court along the sideline, a quarter turn off the man with the ball.
  p.angle = 0;
  step(1);
  const toward = opponentOnScreen(0)!;
  const length = Math.hypot(toward.x, toward.z);
  const ahead = { x: toward.x / length, z: toward.z / length };
  const flick = (x: number, z: number) => {
    input().setSkillAxis(0, 0, 'down');
    step(1);
    input().setSkillAxis(x, z, 'change');
    step(2);
    const hands = p.defenseHands;
    input().setSkillAxis(0, 0, 'up');
    step(2);
    return hands;
  };
  assert.ok(Math.abs(p.angle) < 0.2, `still facing along the sideline: ${p.angle.toFixed(2)}`);
  assert.equal(flick(ahead.x, ahead.z), 'up', 'toward him on screen: both hands up');
  assert.equal(flick(-ahead.x, -ahead.z), 'up', 'away from him: both hands up');
  // A quarter turn of the stick to the left of the line to him is his left arm.
  assert.equal(flick(-ahead.z, ahead.x), 'left');
  assert.equal(flick(ahead.z, -ahead.x), 'right');
  input().flush();
});
