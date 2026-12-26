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
  autoDeny: false,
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
});

test('an inbound defender walks upright until the stance button, while the CPU still denies', () => {
  for (const ballState of ['inbound', 'pass']) {
    const inbound = { ...input, ballState, opponentHasBall: false };
    assert.deepEqual(deriveStates(inbound), { posture: 'upright', upper: 'relaxed' });
    assert.deepEqual(deriveStates({ ...inbound, mode: 'post' }), {
      posture: 'post',
      upper: 'deny',
    });
    assert.deepEqual(deriveStates({ ...inbound, autoDeny: true }), {
      posture: 'defensive',
      upper: 'deny',
    });
    // An RS brace or push still sets the feet for contact.
    assert.equal(deriveStates({ ...inbound, contactReady: true }).posture, 'post');
    // The receiver keeps his own rules: upright, or the seal from his stance button.
    assert.deepEqual(deriveStates({ ...inbound, slot: 1, autoDeny: true }), {
      posture: 'upright',
      upper: 'relaxed',
    });
  }
});
