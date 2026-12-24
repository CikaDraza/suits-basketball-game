import assert from 'node:assert/strict';
import test from 'node:test';
import { deriveStates, type PostureInput } from '../src/game/entities/posture';

const input: PostureInput = {
  mode: 'idle',
  controlled: false,
  handling: 'hold',
  receiving: false,
  ballState: 'held',
  inboundOwner: 1,
  inboundStage: 'pass',
  slot: 0,
  opponentHasBall: true,
  opponentDistance: 1.3,
  guardRange: 3.2,
  autoGuard: false,
  sinceRequest: Infinity,
  sinceCut: Infinity,
  callForPass: { fallback: 'none', requestHold: 1, cutHold: 1 },
};
test('nearby possession leaves human defenders upright until they request stance or contact', () => {
  assert.deepEqual(deriveStates(input), { posture: 'upright', upper: 'relaxed' });
  assert.deepEqual(deriveStates({ ...input, autoGuard: true }), {
    posture: 'defensive',
    upper: 'guard',
  });
  assert.deepEqual(deriveStates({ ...input, mode: 'post', opponentDistance: 4 }), {
    posture: 'post',
    upper: 'guard',
  });
  assert.equal(deriveStates({ ...input, contactReady: true }).posture, 'post');
  assert.deepEqual(deriveStates({ ...input, mode: 'post', controlled: true }), {
    posture: 'post',
    upper: 'hold',
  });
  assert.deepEqual(deriveStates({ ...input, ballState: 'inbound' }), {
    posture: 'defensive',
    upper: 'deny',
  });
});
